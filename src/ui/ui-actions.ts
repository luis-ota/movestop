import { renderSettings } from './settings';
import { isDifficulty } from '../game/difficulty';
import { restorePayments, syncPayments, RecoveryKeyReplacementError, paymentsAvailable } from '../game/payments';
import type { ShopTab } from './ui-shared';
import { showLevels } from './screens/levels';
import { showRoster } from './screens/roster';
import { showShop } from './screens/shop';
import { closeSettings } from './screens/end';
import { closeModal, confirmCheckout, finishRestore, openCheckout, openItemModal, showReplacementStep } from './checkout-modal';
import { toast } from './effects';
import type { UI } from './ui';

export async function handle(ui: UI, action: string, el: HTMLElement): Promise<void> {
  const id = el.dataset.id ?? '';
  switch (action) {
    case 'settings':
      ui.settingsOrigin = ui.active === 'pause' ? 'pause' : 'menu';
      ui.activate('settings');
      ui.cleanupSettings = renderSettings(ui.screen('settings'), ui.getSettingsSave(), ui.controls, () => closeSettings(ui));
      break;
    case 'settings-back':
      closeSettings(ui);
      break;
    case 'play':
      ui.actions.play();
      break;
    case 'online':
      ui.actions.online();
      break;
    case 'fullscreen':
      ui.actions.fullscreen();
      break;
    case 'menu':
      ui.actions.quitToMenu();
      break;
    case 'levels':
      showLevels(ui);
      break;
    case 'roster':
      showRoster(ui);
      break;
    case 'shop':
      showShop(ui, 'personagens');
      break;
    case 'shop-tab':
      showShop(ui, (el.dataset.tab as ShopTab) ?? 'personagens');
      break;
    case 'level':
      ui.actions.selectLevel(Number(el.dataset.index));
      break;
    case 'begin':
      ui.actions.begin();
      break;
    case 'difficulty':
      if (isDifficulty(el.dataset.difficulty)) {
        ui.actions.setDifficulty(el.dataset.difficulty);
      }
      break;
    case 'pause':
      ui.actions.pause();
      break;
    case 'resume':
      ui.actions.resume();
      break;
    case 'restart':
      ui.actions.restart();
      break;
    case 'quit':
      ui.actions.quitToMenu();
      break;
    case 'retry':
      ui.actions.retry();
      break;
    case 'next':
      ui.actions.nextLevel();
      break;
    case 'revive':
      ui.actions.revive();
      break;
    case 'revive-shop':
      ui.actions.reviveShop();
      break;
    case 'item':
      openItemModal(ui, id);
      break;
    case 'equip':
      if (ui.actions.equipItem(id)) {
        toast(ui, 'Personagem equipado', false);
        ui.refreshCurrent();
      }
      break;
    case 'confirm-item': {
      const quote = ui.itemQuote;
      if (!quote || quote.item !== id || !ui.modal.contains(el) || !ui.modal.classList.contains('active')) break;
      if ((el as HTMLButtonElement).disabled) break;
      (el as HTMLButtonElement).disabled = true;
      if (await ui.actions.buyItem(id, quote)) {
        closeModal(ui);
        toast(ui, 'Item unlocked', true);
        ui.refreshCurrent();
      }
      (el as HTMLButtonElement).disabled = false;
      break;
    }
    case 'go-packs':
      if (!paymentsAvailable()) break;
      closeModal(ui);
      showShop(ui, 'moedas');
      break;
    case 'buy-pack':
      if (!paymentsAvailable()) break;
      openCheckout(ui, id);
      break;
    case 'confirm-pack':
      if (!paymentsAvailable()) break;
      void confirmCheckout(ui);
      break;
    case 'restore-payments':
      if (!paymentsAvailable()) break;
      ui.modal.innerHTML = `<div class="modal-panel">
        <h3>Restore purchases</h3>
        <p class="m-desc">Paste your private recovery key. Anyone with ui key can use your paid wallet. Never share it with support.</p>
        <label>Recovery key <input id="payment-recovery" type="password" autocomplete="off" maxlength="64" spellcheck="false"></label>
        <button class="btn wide" data-action="restore-payments-confirm">Restore</button>
        <button class="btn ghost wide" data-action="close-modal">Cancel</button>
      </div>`;
      ui.modal.classList.add('active');
      break;
    case 'restore-payments-confirm': {
      if (!paymentsAvailable()) break;
      const input = ui.modal.querySelector<HTMLInputElement>('#payment-recovery');
      if (!input) break;
      const candidate = input.value.trim();
      try {
        await restorePayments(candidate);
        finishRestore(ui);
      } catch (error) {
        if (error instanceof RecoveryKeyReplacementError) {
          // A different key is saved here: require an explicit backup confirmation first.
          ui.pendingRestoreKey = candidate;
          showReplacementStep(ui);
        } else {
          toast(ui, 'Unable to restore purchases. Check the key and retry.', true);
        }
      }
      break;
    }
    case 'restore-payments-replace': {
      if (!paymentsAvailable()) break;
      const checkbox = ui.modal.querySelector<HTMLInputElement>('#payment-replace-backup');
      const candidate = ui.pendingRestoreKey;
      if (!checkbox?.checked || !candidate) {
        toast(ui, 'Save your current recovery key and confirm before replacing it.', true);
        break;
      }
      try {
        await restorePayments(candidate, { replaceExisting: true });
        finishRestore(ui);
      } catch { toast(ui, 'Unable to restore purchases. Check the key and retry.', true); }
      break;
    }
    case 'refresh-payments':
      if (!paymentsAvailable()) break;
      try {
        await syncPayments();
        ui.refreshCurrent();
        toast(ui, 'Purchases refreshed.', true);
      } catch { toast(ui, 'Payment service is unavailable.', true); }
      break;
    case 'method': {
      const buttons = ui.modal.querySelectorAll('.method');
      buttons.forEach((b) => b.classList.remove('active'));
      el.classList.add('active');
      break;
    }
    case 'close-modal':
      closeModal(ui);
      break;
    case 'close-shop':
      ui.actions.closeShop();
      break;
    case 'mute':
      ui.actions.toggleMute();
      break;
    case 'economy':
      ui.actions.toggleEconomy();
      break;
    case 'desktop-ok':
      (ui.root.querySelector('#desktop-note') as HTMLElement).classList.remove('active');
      break;
    case 'noop':
      break;
    default:
      break;
  }
}
