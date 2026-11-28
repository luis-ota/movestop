import Stripe from 'stripe';
import { createHash } from 'node:crypto';
import { PAYMENT_PACKS, isPaymentPack } from '../../src/shared/payments';
import { securedHeaders } from '../security';
import { buyerHash, PaymentMismatchError, PaymentStore } from './store';
import { PostgresPaymentDatabase } from './database';

export interface PaymentConfig {
  key: string;
  webhookSecret: string;
  origin: string;
  database: string;
  live: boolean;
}

export function paymentConfig(env: Record<string, string | undefined>): PaymentConfig | null {
  if (env.PAYMENTS_ENABLED !== '1') return null;
  const required = ['STRIPE_RESTRICTED_KEY', 'STRIPE_WEBHOOK_SECRET', 'PAYMENTS_PUBLIC_URL', 'DATABASE_URL'];
  for (const name of required) if (!env[name]?.trim()) throw new Error(`Missing ${name}`);
  const key = env.STRIPE_RESTRICTED_KEY!;
  if (!/^rk_(test|live)_/.test(key)) throw new Error('STRIPE_RESTRICTED_KEY must be a restricted key');
  const live = key.startsWith('rk_live_');
  if (live && env.PAYMENTS_ALLOW_LIVE !== '1') throw new Error('Live payments require PAYMENTS_ALLOW_LIVE=1');
  if (!env.STRIPE_WEBHOOK_SECRET!.startsWith('whsec_')) throw new Error('Invalid STRIPE_WEBHOOK_SECRET');
  const url = new URL(env.PAYMENTS_PUBLIC_URL!);
  if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('PAYMENTS_PUBLIC_URL must be an HTTPS origin');
  }
  let database: URL;
  try { database = new URL(env.DATABASE_URL!); }
  catch { throw new Error('Invalid DATABASE_URL'); }
  if (!['postgres:', 'postgresql:'].includes(database.protocol)) throw new Error('DATABASE_URL must use PostgreSQL');
  return { key, live, webhookSecret: env.STRIPE_WEBHOOK_SECRET!, origin: url.origin, database: env.DATABASE_URL! };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: securedHeaders({
    'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer',
  }) });
}

export class PaymentService {
  private readonly buckets = new Map<string, { count: number; until: number }>();
  constructor(readonly config: PaymentConfig, readonly store: PaymentStore, readonly stripe: Stripe) {}

  async handle(req: Request, ip: string): Promise<Response> {
    const path = new URL(req.url).pathname;
    try {
      if (path === '/api/payments/webhook') return await this.webhook(req);
      if (path === '/api/payments/config' && req.method === 'GET') return json({ enabled: true, live: this.config.live });
      if (!['/api/payments/checkout', '/api/payments/receipts', '/api/payments/spend'].includes(path)) return json({ error: 'Not found' }, 404);
      // Strict configured origin, never a client-controlled Host or redirect URL.
      if (req.headers.get('origin') !== this.config.origin) return json({ error: 'Forbidden origin' }, 403);
      const now = Date.now();
      if (this.buckets.size > 10_000) {
        for (const [key, value] of this.buckets) if (value.until <= now) this.buckets.delete(key);
        if (this.buckets.size > 10_000) return json({ error: 'Try again later' }, 429);
      }
      let bucket = this.buckets.get(ip);
      if (!bucket || bucket.until <= now) { bucket = { count: 0, until: now + 60_000 }; this.buckets.set(ip, bucket); }
      if (++bucket.count > 30) return json({ error: 'Too many requests' }, 429);
      // Only the exact `Bearer <key>` form is accepted; a bare key is not a credential.
      const authorization = req.headers.get('authorization') ?? '';
      if (!authorization.startsWith('Bearer ')) return json({ error: 'Invalid recovery key' }, 401);
      let buyer: string;
      try { buyer = buyerHash(authorization.slice('Bearer '.length)); } catch { return json({ error: 'Invalid recovery key' }, 401); }
      if (path === '/api/payments/receipts' && req.method === 'POST') return json({ receipts: await this.store.receipts(buyer), wallet: await this.store.wallet(buyer) });
      if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
      if (req.headers.get('content-type')?.split(';')[0] !== 'application/json') return json({ error: 'Expected JSON' }, 415);
      const raw = await req.text();
      if (raw.length > 2048) return json({ error: 'Request too large' }, 413);
      let body: Record<string, unknown>;
      try { body = JSON.parse(raw); } catch { return json({ error: 'Invalid JSON' }, 400); }
      if (path === '/api/payments/spend') {
        if (!body || typeof body.item !== 'string' || typeof body.requestId !== 'string' || !/^[a-f0-9-]{36}$/.test(body.requestId)) return json({ error: 'Invalid purchase request' }, 400);
        try { await this.store.spend(buyer, body.requestId, body.item); }
        catch { return json({ error: 'Purchase rejected. Check your paid balance or contact support.' }, 409); }
        return json({ wallet: await this.store.wallet(buyer) });
      }
      if (!body || !isPaymentPack(body.pack) || typeof body.requestId !== 'string' || !/^[a-f0-9-]{36}$/.test(body.requestId)) {
        return json({ error: 'Invalid checkout request' }, 400);
      }
      const order = await this.store.create(body.requestId, buyer, body.pack);
      if (order.status !== 'pending') return json({ error: 'Order is no longer pending' }, 409);
      if (order.session) {
        const session = await this.stripe.checkout.sessions.retrieve(order.session);
        // An expired or completed session has no URL; never hand the browser a null destination.
        if (!session.url) return json({ error: 'Order is no longer pending' }, 409);
        return json({ url: session.url, order: order.id });
      }
      // Stripe may prune idempotency keys after 24 hours; never recreate an uncertain old order.
      if (Date.now() - order.created_at > 23 * 60 * 60 * 1000) return json({ error: 'Order requires support review' }, 409);
      const pack = PAYMENT_PACKS[body.pack];
      const label = `movestop_${Array.from(createHash('sha256').update(order.id).digest().subarray(0, 8), (byte) => String.fromCharCode(97 + byte % 26)).join('')}`;
      const session = await this.stripe.checkout.sessions.create({
        mode: 'payment', client_reference_id: order.id,
        metadata: { order_id: order.id, application: 'movestop' },
        payment_intent_data: { metadata: { order_id: order.id, application: 'movestop' } },
        line_items: [{ quantity: 1, price_data: { currency: 'brl', unit_amount: order.amount, product_data: { name: `MOVESTOP ${pack.name}` } } }],
        success_url: `${this.config.origin}/?payment=return`,
        cancel_url: `${this.config.origin}/?payment=cancelled`,
        integration_identifier: label,
      }, { idempotencyKey: `movestop:${order.id}` });
      await this.store.attach(order.id, session.id);
      return json({ url: session.url, order: order.id });
    } catch {
      // Never serialize provider errors: they can contain personal or request data.
      console.error('[payments] Request failed');
      return json({ error: 'Payment service unavailable. Please retry.' }, 503);
    }
  }

  private async webhook(req: Request): Promise<Response> {
    if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
    const raw = await req.text();
    if (raw.length > 64 * 1024) return json({ error: 'Request too large' }, 413);
    let event: Stripe.Event;
    try {
      event = await this.stripe.webhooks.constructEventAsync(raw, req.headers.get('stripe-signature') ?? '', this.config.webhookSecret);
    } catch { return json({ error: 'Invalid webhook signature' }, 400); }
    if (event.livemode !== this.config.live) return json({ error: 'Wrong payment environment' }, 400);
    if (event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded') {
      const session = event.data.object;
      if (!session.metadata?.order_id || !await this.store.get(session.metadata.order_id)) return json({ received: true });
      if (session.payment_status === 'paid') {
        try {
          await this.store.fulfill(event.id, session.metadata?.order_id ?? '', session.id, session.amount_total, session.currency,
            typeof session.payment_intent === 'string' ? session.payment_intent : session.payment_intent?.id ?? null);
        } catch (error) {
          // Permanent: the signed event contradicts the order. Answer 400 with no grant.
          // Any other error propagates to the 503 path so Stripe retries it.
          if (error instanceof PaymentMismatchError) return json({ error: 'Payment does not match order' }, 400);
          throw error;
        }
      }
    } else if (event.type === 'checkout.session.expired' || event.type === 'checkout.session.async_payment_failed') {
      await this.store.transition(event.data.object.id, event.type === 'checkout.session.expired' ? 'expired' : 'failed');
    } else if (event.type === 'charge.refunded' || event.type === 'charge.dispute.created') {
      const intent = event.data.object.payment_intent;
      if (typeof intent === 'string') {
        const payment = await this.stripe.paymentIntents.retrieve(intent);
        await this.store.reviewOrder(payment.metadata.order_id ?? '');
        await this.store.review(intent);
      }
    }
    return json({ received: true });
  }
}

export async function createPaymentService(env: Record<string, string | undefined>): Promise<PaymentService | null> {
  const config = paymentConfig(env);
  if (!config) return null;
  const store = new PaymentStore(new PostgresPaymentDatabase(config.database));
  try { await store.migrate(); }
  catch { await store.close(); throw new Error('Payment database initialization failed'); }
  return new PaymentService(config, store, new Stripe(config.key, { maxNetworkRetries: 2, timeout: 15_000 }));
}

export function disabledPayments(): Response { return json({ enabled: false, error: 'Payments are not configured' }, 503); }
