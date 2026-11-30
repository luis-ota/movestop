import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import Stripe from 'stripe';
import { PGlite } from '@electric-sql/pglite';
import { PaymentStore, buyerHash } from '../server/payments/store';
import { PaymentService, paymentConfig, type PaymentConfig } from '../server/payments/service';
import type { PaymentDatabase, PaymentQuery } from '../server/payments/database';
import { PACKS } from '../src/game/catalog';
import { PAYMENT_PACKS } from '../src/shared/payments';

const secret = 'a'.repeat(64);
const buyer = buyerHash(secret);
const id = '11111111-1111-4111-8111-111111111111';
const config: PaymentConfig = { key: 'rk_test_fake', webhookSecret: 'whsec_test', origin: 'https://movestop.example', database: 'postgresql://unused/test', live: false };
// PGlite runs PostgreSQL in WASM. No TCP socket, local server, or production database.
const postgres = new PGlite();
const adapter: PaymentDatabase = {
  query: async <T>(text: string, values?: unknown[]) => postgres.query<T>(text, values),
  transaction: async <T>(callback: (sql: PaymentQuery) => Promise<T>) => postgres.transaction(async (tx) => callback({
    query: async <R>(text: string, values?: unknown[]) => tx.query<R>(text, values),
  })),
  close: async () => {},
};
const store = new PaymentStore(adapter);
const make = () => {
  const stripe = new Stripe(config.key);
  return { stripe, service: new PaymentService(config, store, stripe) };
};
beforeAll(async () => { await store.migrate(); });
beforeEach(async () => { await postgres.exec('TRUNCATE payment_events,payment_spends,payment_grants,payment_orders,payment_buyers CASCADE'); });
afterAll(async () => { await postgres.close(); });
const checkout = (body: unknown, headers: Record<string, string> = {}) => new Request(`${config.origin}/api/payments/checkout`, {
  method: 'POST', headers: { Origin: config.origin, Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
});
const paid = async (pack: keyof typeof PAYMENT_PACKS = 'pack-500') => {
  await store.create(id, buyer, pack); await store.attach(id, 'cs_test_order');
  await store.fulfill('evt_one', id, 'cs_test_order', PAYMENT_PACKS[pack].amount, 'brl', 'pi_test');
};

describe('payment configuration', () => {
  it('is disabled by default and fails closed on partial configuration', () => {
    expect(paymentConfig({})).toBeNull();
    expect(() => paymentConfig({ PAYMENTS_ENABLED: '1' })).toThrow('Missing');
  });
  it('requires restricted keys, live opt-in, HTTPS and PostgreSQL', () => {
    const env = { PAYMENTS_ENABLED: '1', STRIPE_RESTRICTED_KEY: config.key, STRIPE_WEBHOOK_SECRET: config.webhookSecret, PAYMENTS_PUBLIC_URL: config.origin, DATABASE_URL: config.database };
    expect(paymentConfig(env)?.live).toBe(false);
    expect(() => paymentConfig({ ...env, STRIPE_RESTRICTED_KEY: 'sk_test_fake' })).toThrow('restricted');
    expect(() => paymentConfig({ ...env, STRIPE_RESTRICTED_KEY: 'rk_live_fake' })).toThrow('PAYMENTS_ALLOW_LIVE');
    expect(() => paymentConfig({ ...env, PAYMENTS_PUBLIC_URL: 'http://evil.example' })).toThrow('HTTPS');
    expect(() => paymentConfig({ ...env, DATABASE_URL: 'sqlite://data' })).toThrow('PostgreSQL');
  });
  it('matches the visible pack prices and rewards', () => {
    for (const pack of PACKS) {
      const server = PAYMENT_PACKS[pack.id as keyof typeof PAYMENT_PACKS];
      expect(server.amount).toBe(pack.priceCents);
      expect(server.coins).toBe(pack.coins);
      expect([...server.items]).toEqual(pack.includes ?? []);
    }
  });
});

describe('PostgreSQL purchase ledger', () => {
  it('runs migrations repeatedly without losing grants or spending', async () => {
    await paid('pack-founder');
    await store.spend(buyer, 'persisted-operation', 'up-polvora');
    const reopened = new PaymentStore(adapter);
    await reopened.migrate();
    expect((await reopened.wallet(buyer)).balance).toBe(780);
    expect((await reopened.wallet(buyer)).items).toContain('up-polvora');
  });
  it('hashes recovery keys and rejects invalid credentials', () => {
    expect(buyer).not.toBe(secret);
    expect(() => buyerHash('guess')).toThrow();
  });
  it('deduplicates repeated and distinct events for the same payment', async () => {
    await paid();
    await store.fulfill('evt_one', id, 'cs_test_order', 490, 'brl', 'pi_test');
    await store.fulfill('evt_two', id, 'cs_test_order', 490, 'brl', 'pi_test');
    expect((await store.wallet(buyer)).balance).toBe(500);
    expect(await store.receipts(buyer)).toHaveLength(1);
    expect(await store.receipts(buyerHash('b'.repeat(64)))).toHaveLength(0);
  });
  it('rejects mismatched payments without recording the event', async () => {
    await store.create(id, buyer, 'pack-500'); await store.attach(id, 'cs_test_order');
    await expect(store.fulfill('evt_bad', id, 'cs_other', 490, 'brl', null)).rejects.toThrow();
    await expect(store.fulfill('evt_bad', id, 'cs_test_order', 1, 'brl', null)).rejects.toThrow();
    await expect(store.fulfill('evt_bad', id, 'cs_test_order', 490, 'usd', null)).rejects.toThrow();
    expect((await store.db.query('SELECT * FROM payment_events')).rows).toHaveLength(0);
    expect((await store.wallet(buyer)).balance).toBe(0);
  });
  it('prevents conflicting order ownership and duplicate item spending', async () => {
    await paid('pack-founder');
    await expect(store.create(id, buyerHash('b'.repeat(64)), 'pack-founder')).rejects.toThrow('conflict');
    expect((await store.wallet(buyer)).items).toContain('skin-daimyo');
    await store.spend(buyer, 'operation-1', 'up-polvora');
    await store.spend(buyer, 'operation-1', 'up-polvora');
    await store.spend(buyer, 'operation-2', 'up-polvora');
    expect((await store.wallet(buyer)).balance).toBe(780);
    await expect(store.spend(buyer, 'operation-1', 'up-ukaeshi')).rejects.toThrow('conflict');
    await expect(store.spend(buyer, 'operation-3', 'skin-daimyo')).rejects.toThrow('not for sale');
  });
  it('freezes refunded wallets and never resurrects an old paid event', async () => {
    await paid();
    await store.review('pi_test');
    await store.fulfill('evt_late', id, 'cs_test_order', 490, 'brl', 'pi_test');
    expect(await store.wallet(buyer)).toEqual({ balance: 0, items: [], review: true });
    expect((await store.receipts(buyer))[0].revoked).toBe(true);
    await expect(store.spend(buyer, 'op', 'up-polvora')).rejects.toThrow('review');
  });
  it('preserves a review tombstone when refund arrives before fulfillment', async () => {
    await store.create(id, buyer, 'pack-500'); await store.attach(id, 'cs_test_order');
    await store.reviewOrder(id);
    await store.fulfill('evt_late', id, 'cs_test_order', 490, 'brl', 'pi_test');
    expect((await store.wallet(buyer)).balance).toBe(0);
    expect((await store.get(id))?.status).toBe('review');
  });
});

describe('payment HTTP boundary without network or listening ports', () => {
  it('rejects cross-origin requests and invalid credentials', async () => {
    const { service } = make();
    expect((await service.handle(checkout({}, { Origin: 'https://evil.example' }), 'test')).status).toBe(403);
    expect((await service.handle(checkout({}, { Authorization: 'Bearer guess' }), 'test')).status).toBe(401);
    expect((await service.handle(checkout({ pack: '__proto__', requestId: id }), 'test')).status).toBe(400);
  });
  it('uses server prices, fixed redirects and stable provider idempotency', async () => {
    const { service, stripe } = make();
    const calls: { params: Stripe.Checkout.SessionCreateParams; options?: Stripe.RequestOptions }[] = [];
    stripe.checkout.sessions.create = (async (params: Stripe.Checkout.SessionCreateParams, options?: Stripe.RequestOptions) => {
      calls.push({ params, options }); return { id: 'cs_test_order', url: 'https://checkout.stripe.com/test' };
    }) as typeof stripe.checkout.sessions.create;
    const result = await service.handle(checkout({ pack: 'pack-500', requestId: id, amount: 1, success_url: 'https://evil.example' }), 'test');
    expect(result.status).toBe(200);
    expect(calls[0].params.line_items![0].price_data!.unit_amount).toBe(490);
    expect(calls[0].params.success_url).toBe(`${config.origin}/?payment=return`);
    expect(calls[0].params.payment_method_types).toBeUndefined();
    expect(calls[0].options?.idempotencyKey).toBe(`movestop:${id}`);
    expect((await store.wallet(buyer)).balance).toBe(0);
  });
  it('rejects tampered signatures and grants only on a signed paid event', async () => {
    const { service, stripe } = make();
    const deliver = async (paymentStatus: string, valid = true) => {
      const payload = JSON.stringify({ id: `evt_${paymentStatus}`, type: 'checkout.session.completed', livemode: false,
        data: { object: { id: 'cs_test_order', metadata: { order_id: id }, payment_status: paymentStatus, amount_total: 490, currency: 'brl', payment_intent: 'pi_test' } } });
      const signature = await stripe.webhooks.generateTestHeaderStringAsync({ payload, secret: valid ? config.webhookSecret : 'wrong' });
      return service.handle(new Request(`${config.origin}/api/payments/webhook`, { method: 'POST', headers: { 'stripe-signature': signature }, body: payload }), 'stripe');
    };
    await store.create(id, buyer, 'pack-500'); await store.attach(id, 'cs_test_order');
    expect((await deliver('paid', false)).status).toBe(400);
    expect((await deliver('unpaid')).status).toBe(200);
    expect((await store.wallet(buyer)).balance).toBe(0);
    expect((await deliver('paid')).status).toBe(200);
    expect((await store.wallet(buyer)).balance).toBe(500);
  });
  it('limits checkout abuse per IP', async () => {
    const { service } = make();
    for (let i = 0; i < 30; i++) await service.handle(checkout({}), 'test');
    expect((await service.handle(checkout({}), 'test')).status).toBe(429);
  });
});
