import { findItem, findPack } from '../game/catalog';
import { formatBRL, recoveryKey, paidWallet, savedRecoveryKey, paymentsAvailable } from '../game/payments';
import { purchaseSource } from '../game/shop-economy';
import { coin, fmtCoins, itemPreview, packPreview } from './ui-shared';
import { toast } from './effects';
import type { UI } from './ui';

export function openItemModal(ui: UI, id: string): void {
  const item = findItem(id);
  if (!item) return;
  const save = ui.getSave();
  const missing = Math.max(0, item.price - save.coins);
  const source = purchaseSource(item.price, save.coins, paidWallet(), paymentsAvailable(), item.id !== 'skin-daimyo');
  const balance = source === 'paid' ? paidWallet().balance : save.coins;
  ui.itemQuote = source ? { item: item.id, source, price: item.price, balance } : null;
  const remaining = balance - item.price;
  ui.modal.innerHTML = `<div class="modal-panel">
    <div class="modal-head">
      <span class="modal-kicker">Desbloquear item</span>
      <button class="modal-close" data-action="close-modal" aria-label="Fechar">×</button>
    </div>
    <div class="modal-preview">${itemPreview(item)}</div>
    <h3>${item.name}</h3>
    <p class="m-desc">${item.type === 'skin' ? `<b>${item.perkName}</b> · ${item.perkDesc}<br>` : ''}${item.desc}</p>
    <div class="checkout-line"><span class="k">Preço</span><span class="v">${coin}${fmtCoins(item.price)}</span></div>
    ${
      source
        ? `<div class="coin-big" style="justify-content:flex-start"><span class="k" style="font-family:var(--mono);font-size:9px;letter-spacing:.14em;opacity:.55">${source === 'paid' ? 'Paid' : 'Earned'} coins after</span><span class="n" style="font-size:22px">${fmtCoins(remaining)}</span></div><button class="btn wide" data-action="confirm-item" data-source="${source}" data-id="${item.id}">Confirm with ${source} coins</button>`
        : `<div class="demo-note">Not enough coins · ${fmtCoins(missing)} more needed. Complete levels to earn coins.</div>${paymentsAvailable() ? '<button class="btn gold wide" data-action="go-packs">View coin packs</button>' : ''}`
    }
    <button class="btn ghost sm wide" style="margin-top:8px" data-action="close-modal">Cancelar</button>
  </div>`;
  ui.modal.classList.add('active');
}

export async function openCheckout(ui: UI, packId: string): Promise<void> {
  if (!paymentsAvailable()) return;
  const pack = findPack(packId);
  if (!pack) return;
  let configuration: { enabled?: boolean; live?: boolean } = {};
  try {
    const response = await fetch('/api/payments/config', { signal: AbortSignal.timeout(5000) });
    if (response.ok) configuration = await response.json();
  } catch { /* Disabled until the server confirms availability. */ }
  if (!configuration.enabled) {
    toast(ui, 'Payments are not available yet. No charge has been made.', true);
    return;
  }
  let key: string;
  try { key = recoveryKey(); }
  catch {
    toast(ui, 'Enable browser storage before purchasing so your recovery key can be saved.', true);
    return;
  }
  ui.currentPackId = packId;
  ui.afterModalRefresh = false;
  ui.modal.innerHTML = `<div class="modal-panel">
    <div class="modal-head">
      <span class="modal-kicker">${configuration.live ? 'Live checkout' : 'Test checkout · no real charge'}</span>
      <button class="modal-close" data-action="close-modal" aria-label="Close">×</button>
    </div>
    <div class="modal-preview">${packPreview(pack)}</div>
    <h3>${pack.name}</h3>
    <div class="coin-big"><span class="coin-glyph"></span><span class="n">${fmtCoins(pack.coins)}</span>${pack.bonus ? `<span class="bonus">${pack.bonus}</span>` : ''}</div>
    <p class="m-desc">${pack.coins} paid coins${pack.includes ? `<br><b>Includes:</b> ${pack.includes.map((i) => findItem(i)?.name ?? i).join(' + ')}` : ''}</p>
    <div class="checkout-line"><span class="k">Total</span><span class="v">${formatBRL(pack.priceCents)}</span></div>
    <p class="m-desc">Available payment methods are shown by Stripe. Coins are credited only after server confirmation. Save ui key to recover your wallet on another device.</p>
    <label>Private recovery key <input type="text" readonly value="${key}" autocomplete="off" spellcheck="false" style="width:100%"></label>
    <label><input type="checkbox" id="payment-key-saved"> I saved my recovery key securely.</label>
    <div class="modal-actions">
      <button class="btn wide" data-action="confirm-pack" data-id="${pack.id}">Continue to Stripe · ${formatBRL(pack.priceCents)}</button>
      <button class="btn ghost sm wide" data-action="close-modal">Not now</button>
    </div>
  </div>`;
  ui.modal.classList.add('active');
}

export async function confirmCheckout(ui: UI): Promise<void> {
  if (!paymentsAvailable()) return;
  if (!ui.currentPackId) return;
  if (!ui.modal.querySelector<HTMLInputElement>('#payment-key-saved')?.checked) {
    toast(ui, 'Save your recovery key before continuing.', true);
    return;
  }
  const pack = findPack(ui.currentPackId);
  if (!pack) return;
  const payBtn = ui.modal.querySelector('[data-action="confirm-pack"]') as HTMLButtonElement | null;
  if (payBtn) {
    payBtn.disabled = true;
    payBtn.innerHTML = '<span class="spinner"></span> Processing…';
  }
  const result = await ui.actions.confirmPack(pack.id);
  if (!result.ok) {
    ui.modal.innerHTML = `<div class="modal-panel">
      <div class="modal-head"><span class="modal-kicker">CHECKOUT</span><button class="modal-close" data-action="close-modal">×</button></div>
      <h3>Checkout unavailable.</h3>
      <p class="m-desc">No payment has been confirmed. Please retry later.</p>
      <button class="btn wide" data-action="buy-pack" data-id="${pack.id}">Retry</button>
      <button class="btn ghost sm wide" style="margin-top:8px" data-action="close-modal">Cancel</button>
    </div>`;
    return;
  }
  if (result.pending) {
    ui.modal.innerHTML = `<div class="modal-panel">
      <div class="modal-head"><span class="modal-kicker">STRIPE CHECKOUT</span><button class="modal-close" data-action="close-modal">×</button></div>
      <h3>Continue on Stripe.</h3>
      <p class="m-desc">Paid coins appear after server confirmation. Use Refresh purchases if the payment is still pending after returning.</p>
      <button class="btn wide" data-action="close-modal">Close</button>
    </div>`;
    return;
  }
}

export function finishRestore(ui: UI): void {
  ui.pendingRestoreKey = null;
  closeModal(ui);
  ui.refreshCurrent();
  toast(ui, 'Paid wallet restored.', true);
}

export function showReplacementStep(ui: UI): void {
  const current = savedRecoveryKey() ?? '';
  ui.modal.innerHTML = `<div class="modal-panel">
    <div class="modal-head"><span class="modal-kicker">Replace recovery key</span><button class="modal-close" data-action="close-modal" aria-label="Close">×</button></div>
    <h3>Replace the key in ui browser?</h3>
    <p class="m-desc">This browser already has a different recovery key. After replacing it, the key below will no longer open ui browser's paid wallet. Save it before continuing.</p>
    <label>Current recovery key <input type="text" readonly value="${current}" autocomplete="off" spellcheck="false" style="width:100%"></label>
    <label><input type="checkbox" id="payment-replace-backup"> I saved my current recovery key securely.</label>
    <button class="btn wide" data-action="restore-payments-replace">Replace and restore</button>
    <button class="btn ghost sm wide" data-action="close-modal">Cancel</button>
  </div>`;
  ui.modal.classList.add('active');
}

export function closeModal(ui: UI): void {
  ui.itemQuote = null;
  ui.pendingRestoreKey = null;
  ui.modal.classList.remove('active');
  ui.modal.innerHTML = '';
  if (ui.afterModalRefresh) {
    ui.afterModalRefresh = false;
    ui.refreshCurrent();
  }
}
