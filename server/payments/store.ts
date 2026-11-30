import { createHash } from 'node:crypto';
import { PAYMENT_PACKS, type PaymentPackId } from '../../src/shared/payments';
import { findItem } from '../../src/game/catalog';
import type { PaymentDatabase, PaymentQuery } from './database';

export interface PaymentOrder {
  id: string;
  buyer: string;
  pack: PaymentPackId;
  amount: number;
  coins: number;
  items: string[];
  currency: string;
  session: string | null;
  payment_intent: string | null;
  status: 'pending' | 'paid' | 'expired' | 'failed' | 'review';
  created_at: number;
}

/**
 * A signed event that contradicts the stored order (session, amount or currency).
 * This is permanent: retrying cannot make it match, so it grants nothing and the
 * webhook answers 400 instead of the transient 503 used for infrastructure failures.
 */
export class PaymentMismatchError extends Error {
  constructor() { super('Payment does not match order'); this.name = 'PaymentMismatchError'; }
}

/** Recovery secrets are never stored in plaintext, returned by this store, or logged. */
export function buyerHash(secret: string): string {
  if (!/^[a-f0-9]{64}$/.test(secret)) throw new Error('Invalid recovery key');
  return createHash('sha256').update(secret).digest('hex');
}

const MIGRATION_V1 = [
  `CREATE TABLE IF NOT EXISTS payment_buyers (id TEXT PRIMARY KEY)`,
  `CREATE TABLE IF NOT EXISTS payment_orders (
    id TEXT PRIMARY KEY, buyer TEXT NOT NULL REFERENCES payment_buyers(id), pack TEXT NOT NULL,
    amount INTEGER NOT NULL CHECK(amount>0), currency TEXT NOT NULL,
    coins INTEGER NOT NULL CHECK(coins>0), items JSONB NOT NULL,
    session TEXT UNIQUE, payment_intent TEXT,
    status TEXT NOT NULL DEFAULT 'pending', created_at DOUBLE PRECISION NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS payment_buyer ON payment_orders(buyer,created_at)`,
  `CREATE INDEX IF NOT EXISTS payment_intent ON payment_orders(payment_intent)`,
  `CREATE TABLE IF NOT EXISTS payment_events (id TEXT PRIMARY KEY, created_at DOUBLE PRECISION NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS payment_grants (
    order_id TEXT PRIMARY KEY REFERENCES payment_orders(id), buyer TEXT NOT NULL REFERENCES payment_buyers(id),
    coins INTEGER NOT NULL CHECK(coins>0), items JSONB NOT NULL, revoked BOOLEAN NOT NULL DEFAULT FALSE
  )`,
  `CREATE TABLE IF NOT EXISTS payment_spends (
    id TEXT PRIMARY KEY, buyer TEXT NOT NULL REFERENCES payment_buyers(id), item TEXT NOT NULL,
    cost INTEGER NOT NULL CHECK(cost>0), UNIQUE(buyer,item)
  )`,
];

export class PaymentStore {
  constructor(readonly db: PaymentDatabase) {}

  /** Additive migration, serialized across instances by a transaction advisory lock. */
  async migrate(): Promise<void> {
    await this.db.transaction(async (sql) => {
      await sql.query('SELECT pg_advisory_xact_lock(18362742)');
      await sql.query('CREATE TABLE IF NOT EXISTS payment_schema_migrations (version INTEGER PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())');
      if ((await sql.query('SELECT version FROM payment_schema_migrations WHERE version=1')).rows.length) return;
      for (const statement of MIGRATION_V1) await sql.query(statement);
      await sql.query('INSERT INTO payment_schema_migrations(version) VALUES(1)');
    });
  }

  async get(id: string, sql: PaymentQuery = this.db): Promise<PaymentOrder | null> {
    return (await sql.query<PaymentOrder>('SELECT * FROM payment_orders WHERE id=$1', [id])).rows[0] ?? null;
  }

  async create(id: string, buyer: string, pack: PaymentPackId): Promise<PaymentOrder> {
    return this.db.transaction(async (sql) => {
      const definition = PAYMENT_PACKS[pack];
      await sql.query('INSERT INTO payment_buyers(id) VALUES($1) ON CONFLICT DO NOTHING', [buyer]);
      await sql.query(`INSERT INTO payment_orders(id,buyer,pack,amount,currency,coins,items,created_at)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT DO NOTHING`,
      [id, buyer, pack, definition.amount, 'brl', definition.coins, JSON.stringify(definition.items), Date.now()]);
      const order = (await this.get(id, sql))!;
      if (order.buyer !== buyer || order.pack !== pack) throw new Error('Order conflict');
      return order;
    });
  }

  async attach(id: string, session: string): Promise<void> {
    await this.db.query('UPDATE payment_orders SET session=$1 WHERE id=$2 AND (session IS NULL OR session=$1)', [session, id]);
  }

  /** Lock the buyer before updating grants/spends so balance checks cannot race. */
  private async lockBuyer(sql: PaymentQuery, buyer: string): Promise<void> {
    await sql.query('SELECT id FROM payment_buyers WHERE id=$1 FOR UPDATE', [buyer]);
  }

  async fulfill(event: string, id: string, session: string, amount: number | null, currency: string | null, intent: string | null): Promise<void> {
    await this.db.transaction(async (sql) => {
      let order = await this.get(id, sql);
      if (!order) throw new Error('Unknown payment order');
      await this.lockBuyer(sql, order.buyer);
      order = (await this.get(id, sql))!;
      if (order.session !== session || amount !== order.amount || currency !== order.currency) throw new PaymentMismatchError();
      const inserted = await sql.query('INSERT INTO payment_events(id,created_at) VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING id', [event, Date.now()]);
      if (!inserted.rows.length || order.status === 'review') return;
      await sql.query(`INSERT INTO payment_grants(order_id,buyer,coins,items) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING`,
        [id, order.buyer, order.coins, JSON.stringify(order.items)]);
      await sql.query("UPDATE payment_orders SET status='paid',payment_intent=$1 WHERE id=$2", [intent, id]);
    });
  }

  async transition(session: string, status: 'failed' | 'expired'): Promise<void> {
    // Recheck the predicate after acquiring a row lock; never downgrade a paid order.
    await this.db.query("UPDATE payment_orders SET status=$1 WHERE session=$2 AND status='pending'", [status, session]);
  }

  async review(intent: string): Promise<void> {
    const orders = await this.db.query<{ id: string }>('SELECT id FROM payment_orders WHERE payment_intent=$1', [intent]);
    for (const order of orders.rows) await this.reviewOrder(order.id);
  }

  async reviewOrder(id: string): Promise<void> {
    await this.db.transaction(async (sql) => {
      const order = await this.get(id, sql);
      if (!order) return;
      await this.lockBuyer(sql, order.buyer);
      await sql.query("UPDATE payment_orders SET status='review' WHERE id=$1", [id]);
      await sql.query('UPDATE payment_grants SET revoked=TRUE WHERE order_id=$1', [id]);
    });
  }

  async wallet(buyer: string, sql: PaymentQuery = this.db): Promise<{ balance: number; items: string[]; review: boolean }> {
    // One statement gives a consistent snapshot of grants and spends.
    const result = await sql.query<{ grants: { coins: number; items: string[] }[]; spends: { cost: number; item: string }[]; review: boolean }>(`
      SELECT
        COALESCE((SELECT jsonb_agg(jsonb_build_object('coins',coins,'items',items)) FROM payment_grants WHERE buyer=$1 AND revoked=FALSE),'[]'::jsonb) AS grants,
        COALESCE((SELECT jsonb_agg(jsonb_build_object('cost',cost,'item',item)) FROM payment_spends WHERE buyer=$1),'[]'::jsonb) AS spends,
        EXISTS(SELECT 1 FROM payment_orders WHERE buyer=$1 AND status='review') AS review`, [buyer]);
    const { grants, spends, review } = result.rows[0];
    return {
      balance: Math.max(0, grants.reduce((sum, grant) => sum + grant.coins, 0) - spends.reduce((sum, spend) => sum + spend.cost, 0)),
      items: review ? [] : [...new Set([...grants.flatMap((grant) => grant.items), ...spends.map((spend) => spend.item)])],
      review,
    };
  }

  async spend(buyer: string, id: string, itemId: string): Promise<void> {
    await this.db.transaction(async (sql) => {
      const item = findItem(itemId);
      // DAIMYO is available for earned coins, but remains outside paid-wallet sales.
      if (!item || item.price <= 0 || itemId === 'skin-daimyo') throw new Error('Item is not for sale');
      await this.lockBuyer(sql, buyer);
      const previous = (await sql.query<{ buyer: string; item: string }>('SELECT buyer,item FROM payment_spends WHERE id=$1', [id])).rows[0];
      if (previous && (previous.buyer !== buyer || previous.item !== itemId)) throw new Error('Operation conflict');
      if (previous) return;
      const wallet = await this.wallet(buyer, sql);
      if (wallet.review) throw new Error('Wallet requires review');
      if (wallet.items.includes(itemId)) return;
      if (wallet.balance < item.price) throw new Error('Insufficient paid balance');
      await sql.query('INSERT INTO payment_spends(id,buyer,item,cost) VALUES($1,$2,$3,$4)', [id, buyer, itemId, item.price]);
    });
  }

  async receipts(buyer: string) {
    return (await this.db.query<{ id: string; pack: string; status: string; coins: number | null; items: string[]; revoked: boolean }>(`
      SELECT o.id,o.pack,o.status,g.coins,COALESCE(g.items,'[]'::jsonb) AS items,COALESCE(g.revoked,FALSE) AS revoked FROM payment_orders o
      LEFT JOIN payment_grants g ON g.order_id=o.id WHERE o.buyer=$1 ORDER BY o.created_at DESC LIMIT 100
    `, [buyer])).rows;
  }

  async close(): Promise<void> { await this.db.close(); }
}
