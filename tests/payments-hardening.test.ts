import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test';
import Stripe from 'stripe';
import { PGlite } from '@electric-sql/pglite';
import { PaymentStore, buyerHash } from '../server/payments/store';
import { PaymentService, type PaymentConfig } from '../server/payments/service';
import type { PaymentDatabase, PaymentQuery } from '../server/payments/database';
import { createWalletGate, replacementRequired, restorePayments, RecoveryKeyReplacementError, STRIPE_ENABLED } from '../src/game/payments';

// Regression tests for the payment audit. PGlite runs in WASM: no network, no
// listening port, no production database, no real Stripe call.
const secret = 'c'.repeat(64);
const buyer = buyerHash(secret);
const id = '22222222-2222-4222-8222-222222222222';
const config: PaymentConfig = { key: 'rk_test_fake', webhookSecret: 'whsec_test', origin: 'https://movestop.example', database: 'postgresql://unused/test', live: false };
const postgres = new PGlite();
const adapter: PaymentDatabase = {
  query: async <T>(text: string, values?: unknown[]) => postgres.query<T>(text, values),
  transaction: async <T>(callback: (sql: PaymentQuery) => Promise<T>) => postgres.transaction(async (tx) => callback({
    query: async <R>(text: string, values?: unknown[]) => tx.query<R>(text, values),
  })),
  close: async () => {},
};
const store = new PaymentStore(adapter);
const service = () => {
  const stripe = new Stripe(config.key);
  return { stripe, service: new PaymentService(config, store, stripe) };
};

beforeAll(async () => { await store.migrate(); });
beforeEach(async () => { await postgres.exec('TRUNCATE payment_events,payment_spends,payment_grants,payment_orders,payment_buyers CASCADE'); });
afterAll(async () => { await postgres.close(); });

const receipts = (authorization: string | null) => new Request(`${config.origin}/api/payments/receipts`, {
  method: 'POST',
  headers: { Origin: config.origin, ...(authorization === null ? {} : { Authorization: authorization }) },
});

describe('recovery key transport', () => {
  it('accepts only the exact Bearer scheme', async () => {
    const { service: payments } = service();
    expect((await payments.handle(receipts(secret), 'test')).status).toBe(401);
    expect((await payments.handle(receipts(`Basic ${secret}`), 'test')).status).toBe(401);
    expect((await payments.handle(receipts(null), 'test')).status).toBe(401);
    expect((await payments.handle(receipts(`Bearer ${secret}`), 'test')).status).toBe(200);
  });
});

describe('checkout session reuse', () => {
  it('never returns a null redirect for a pending order whose session has no URL', async () => {
    const { stripe, service: payments } = service();
    await store.create(id, buyer, 'pack-500');
    await store.attach(id, 'cs_closed');
    stripe.checkout.sessions.retrieve = (async () => ({ id: 'cs_closed', url: null })) as unknown as typeof stripe.checkout.sessions.retrieve;
    const response = await payments.handle(new Request(`${config.origin}/api/payments/checkout`, {
      method: 'POST',
      headers: { Origin: config.origin, Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ pack: 'pack-500', requestId: id }),
    }), 'test');
    expect(response.status).toBe(409);
    expect(await response.json()).not.toHaveProperty('url');
  });
});

describe('webhook permanent versus transient failures', () => {
  it('answers 400 and grants nothing when a signed paid event contradicts the order amount', async () => {
    const { stripe, service: payments } = service();
    await store.create(id, buyer, 'pack-500'); await store.attach(id, 'cs_test_order');
    const payload = JSON.stringify({ id: 'evt_mismatch', type: 'checkout.session.completed', livemode: false,
      data: { object: { id: 'cs_test_order', metadata: { order_id: id }, payment_status: 'paid', amount_total: 1, currency: 'brl', payment_intent: 'pi_test' } } });
    const signature = await stripe.webhooks.generateTestHeaderStringAsync({ payload, secret: config.webhookSecret });
    const response = await payments.handle(new Request(`${config.origin}/api/payments/webhook`, { method: 'POST', headers: { 'stripe-signature': signature }, body: payload }), 'stripe');
    expect(response.status).toBe(400);
    expect((await store.wallet(buyer)).balance).toBe(0);
    expect((await store.get(id))?.status).toBe('pending');
  });
});

if (!STRIPE_ENABLED) {
  it('runs the enabled-client recovery safeguards in an isolated process', () => {
    const run = Bun.spawnSync([process.execPath, 'test', 'tests/payments-hardening.test.ts'], {
      env: { ...process.env, VITE_STRIPE_ENABLED: '1' }, timeout: 30_000,
    });
    if (run.exitCode !== 0) throw new Error(new TextDecoder().decode(run.stderr));
    expect(run.exitCode).toBe(0);
  }, 30_000);
} else describe('recovery key replacement safeguard (enabled client)', () => {
  const stored = new Map<string, string>();
  const originalStorage = globalThis.localStorage;
  const originalFetch = globalThis.fetch;
  let fetchCalls = 0;
  const other = 'd'.repeat(64);
  beforeEach(() => {
    stored.clear();
    fetchCalls = 0;
    (globalThis as { localStorage: unknown }).localStorage = {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => { stored.set(key, value); },
      removeItem: (key: string) => { stored.delete(key); },
    };
    globalThis.fetch = (async (url) => {
      fetchCalls += 1;
      if (String(url).endsWith('/config')) return new Response(JSON.stringify({ enabled: true }), { status: 200 });
      return new Response(JSON.stringify({ receipts: [{ id, pack: 'pack-500', status: 'paid', coins: 500, items: [], revoked: false }], wallet: { balance: 500, items: [], review: false } }), { status: 200 });
    }) as typeof fetch;
  });
  afterAll(() => {
    (globalThis as { localStorage: unknown }).localStorage = originalStorage;
    globalThis.fetch = originalFetch;
  });

  it('detects only a different valid key as a replacement', () => {
    expect(replacementRequired(null, secret)).toBe(false);
    expect(replacementRequired(secret, secret)).toBe(false);
    expect(replacementRequired(secret, other)).toBe(true);
    expect(replacementRequired('not-a-key', other)).toBe(false);
  });

  it('refuses to overwrite a different saved key without explicit confirmation, before any network call', async () => {
    stored.set('movestop.payment-recovery.v1', secret);
    await expect(restorePayments(other)).rejects.toBeInstanceOf(RecoveryKeyReplacementError);
    expect(fetchCalls).toBe(0);
    expect(stored.get('movestop.payment-recovery.v1')).toBe(secret);
  });

  it('replaces the saved key only after explicit confirmation', async () => {
    stored.set('movestop.payment-recovery.v1', secret);
    await restorePayments(other, { replaceExisting: true });
    expect(fetchCalls).toBe(2);
    expect(stored.get('movestop.payment-recovery.v1')).toBe(other);
  });

  it('restores without confirmation when no key is saved yet', async () => {
    await restorePayments(other);
    expect(stored.get('movestop.payment-recovery.v1')).toBe(other);
  });
});

describe('wallet response ordering', () => {
  it('applies responses in issue order and drops a slower, older response', () => {
    const gate = createWalletGate();
    const first = gate.issue();
    const second = gate.issue();
    expect(gate.accept(second)).toBe(true);
    expect(gate.accept(first)).toBe(false);
  });
  it('accepts a later response that arrives after an earlier one was dropped', () => {
    const gate = createWalletGate();
    const first = gate.issue();
    const second = gate.issue();
    expect(gate.accept(first)).toBe(true);
    expect(gate.accept(second)).toBe(true);
  });
});
