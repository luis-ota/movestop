export interface PaidWallet { balance: number; items: string[]; review: boolean }
export interface PaymentReceipt { id: string; pack: string; status: string; revoked: boolean }
/** The public build marker is the same value used by all client payment gates. */
export const STRIPE_ENABLED = ((globalThis as typeof globalThis & { __MOVESTOP_STRIPE_ENABLED__: boolean }).__MOVESTOP_STRIPE_ENABLED__ = import.meta.env.VITE_STRIPE_ENABLED === '1');
let available = false;
export function paymentsAvailable(): boolean { return STRIPE_ENABLED && available; }
async function checkAvailability(): Promise<boolean> {
  if (!STRIPE_ENABLED) return false;
  try {
    const response = await fetch('/api/payments/config', { signal: AbortSignal.timeout(5000) });
    available = response.ok && (await response.json()).enabled === true;
  } catch { available = false; }
  return available;
}
async function requirePayments(): Promise<void> {
  if (!await checkAvailability()) throw new Error('Payments are unavailable.');
}
const KEY = 'movestop.payment-recovery.v1';
let wallet: PaidWallet = { balance: 0, items: [], review: false };
let onChange: () => void = () => {};

export function paidWallet(): PaidWallet { return wallet; }

/**
 * Orders wallet responses by request issue time. A response is applied only if no
 * newer-issued response was applied first, so a slow earlier sync cannot overwrite
 * a balance from a later purchase or restore.
 */
export function createWalletGate(): { issue(): number; accept(ticket: number): boolean } {
  let issued = 0;
  let applied = 0;
  return {
    issue: () => ++issued,
    accept(ticket: number): boolean {
      if (ticket < applied) return false;
      applied = ticket;
      return true;
    },
  };
}
const walletGate = createWalletGate();
/** The valid key saved in this browser, or null. Never creates a key. */
export function savedRecoveryKey(): string | null {
  const saved = localStorage.getItem(KEY);
  return saved && /^[a-f0-9]{64}$/.test(saved) ? saved : null;
}

export function recoveryKey(): string {
  if (!paymentsAvailable()) throw new Error('Payments are unavailable.');
  const saved = localStorage.getItem(KEY);
  if (saved && /^[a-f0-9]{64}$/.test(saved)) return saved;
  const key = Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) => byte.toString(16).padStart(2, '0')).join('');
  localStorage.setItem(KEY, key);
  return key;
}

async function request(path: string, body: object, secret = recoveryKey()) {
  const response = await fetch(`/api/payments/${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${secret}` },
    body: JSON.stringify(body), signal: AbortSignal.timeout(20_000),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(typeof result.error === 'string' ? result.error : 'Payment request failed');
  return result;
}

export async function syncPayments(): Promise<PaymentReceipt[]> {
  if (!STRIPE_ENABLED || !await checkAvailability()) return [];
  if (!localStorage.getItem(KEY)) return [];
  const ticket = walletGate.issue();
  const result = await request('receipts', {});
  if (walletGate.accept(ticket)) {
    wallet = result.wallet;
    onChange();
  }
  return result.receipts;
}

/** Thrown before any network call when a restore would replace a different local key. */
export class RecoveryKeyReplacementError extends Error {
  constructor() { super('A different recovery key is already saved in this browser.'); this.name = 'RecoveryKeyReplacementError'; }
}

/** A different valid key already saved here would be lost by a restore. */
export function replacementRequired(existing: string | null, incoming: string): boolean {
  return existing !== null && /^[a-f0-9]{64}$/.test(existing) && existing !== incoming;
}

export async function restorePayments(key: string, options: { replaceExisting?: boolean } = {}): Promise<void> {
  if (!STRIPE_ENABLED) throw new Error('Payments are unavailable.');
  if (!/^[a-f0-9]{64}$/.test(key)) throw new Error('Recovery keys contain exactly 64 lowercase hexadecimal characters.');
  // Check before the network call: the user must back up and confirm the replacement first.
  if (replacementRequired(localStorage.getItem(KEY), key) && !options.replaceExisting) throw new RecoveryKeyReplacementError();
  await requirePayments();
  const ticket = walletGate.issue();
  const result = await request('receipts', {}, key);
  if (!result.receipts?.length) throw new Error('No purchases found for this key.');
  localStorage.setItem(KEY, key);
  if (walletGate.accept(ticket)) {
    wallet = result.wallet;
    onChange();
  }
}

export function observePayments(callback: () => void): void {
  if (!STRIPE_ENABLED) return;
  onChange = callback;
  void syncPayments().then(() => onChange()).catch(() => {});
  window.addEventListener('focus', () => { void syncPayments().catch(() => {}); });
  // Bounded refresh while visible; never create payment grants from browser state.
  let remaining = new URLSearchParams(location.search).get('payment') === 'return' ? 12 : 0;
  const timer = window.setInterval(() => {
    if (!remaining || document.hidden) return;
    remaining--;
    void syncPayments().catch(() => {});
    if (!remaining) window.clearInterval(timer);
  }, 5000);
  if (!remaining) window.clearInterval(timer);
}

export async function purchasePack(pack: { id: string }): Promise<{ ok: boolean; pendingVerification: boolean }> {
  await requirePayments();
  // Persist before leaving the page so network retries reuse the same order. The
  // pending ID is scoped to the recovery key that owns it: after a restore to a
  // different key, reusing the old ID would be rejected as another buyer's order.
  const secret = recoveryKey();
  const scope = secret.slice(0, 12);
  const pendingKey = `movestop.checkout.${pack.id}`;
  const saved = sessionStorage.getItem(pendingKey);
  const savedId = saved?.startsWith(`${scope}:`) ? saved.slice(scope.length + 1) : '';
  const id = /^[a-f0-9-]{36}$/.test(savedId) ? savedId : crypto.randomUUID();
  sessionStorage.setItem(pendingKey, `${scope}:${id}`);
  const result = await request('checkout', { pack: pack.id, requestId: id }, secret);
  if (typeof result.url !== 'string' || new URL(result.url).origin !== 'https://checkout.stripe.com') throw new Error('Invalid checkout destination');
  sessionStorage.removeItem(pendingKey);
  location.assign(result.url);
  return { ok: true, pendingVerification: true };
}

export async function buyPaidItem(item: string, stillValid: () => boolean = () => true): Promise<void> {
  await requirePayments();
  if (!stillValid()) throw new Error('Purchase quote changed. Review and confirm again.');
  const ticket = walletGate.issue();
  const result = await request('spend', { item, requestId: crypto.randomUUID() });
  if (walletGate.accept(ticket)) {
    wallet = result.wallet;
    onChange();
  }
}

export function formatBRL(cents: number): string {
  return (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}
