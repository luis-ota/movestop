import type { CombatAction } from '../game/control-preferences';
import type { UI } from './ui';

export function showMouseFeedback(ui: UI, action: CombatAction): void {
  if (ui.active !== 'hud') return;
  ui.crosshair.classList.remove('shoot', 'parry');
  if (action !== 'shoot' && action !== 'parry') return;
  ui.crosshair.classList.add(action);
  window.setTimeout(() => ui.crosshair.classList.remove('shoot', 'parry'), 150);
}

export function toast(ui: UI, message: string, gold = false): void {
  const t = document.createElement('div');
  t.className = `toast ${gold ? 'gold' : ''}`;
  t.textContent = message;
  ui.toasts.appendChild(t);
  window.setTimeout(() => {
    t.classList.add('out');
    window.setTimeout(() => t.remove(), 320);
  }, 2300);
  while (ui.toasts.children.length > 3) {
    ui.toasts.removeChild(ui.toasts.firstElementChild!);
  }
}

export function flashHit(ui: UI): void {
  ui.hitFlash.classList.remove('hit');
  void ui.hitFlash.offsetWidth;
  ui.hitFlash.classList.add('hit');
}

export function flashDeflect(ui: UI): void {
  ui.deflectCallout.classList.remove('on');
  void ui.deflectCallout.offsetWidth;
  ui.deflectCallout.classList.add('on');
}

export function flashSpecial(ui: UI): void {
  ui.specialFlash.classList.remove('on');
  void ui.specialFlash.offsetWidth;
  ui.specialFlash.classList.add('on');
}
