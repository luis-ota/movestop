const STORAGE_KEY = 'movestop.dragToFire';
import type { DuelSnapshot } from '../shared/duel';

type StorageAccess = Pick<Storage, 'getItem' | 'setItem'>;

export function loadDragToFire(storage: StorageAccess): boolean {
  try { return storage.getItem(STORAGE_KEY) === 'true'; } catch { return false; }
}

export function saveDragToFire(storage: StorageAccess, enabled: boolean): void {
  try { storage.setItem(STORAGE_KEY, String(enabled)); } catch { /* Storage may be unavailable. */ }
}

/** Report only the current authoritative remaining time, never an inferred duration. */
export function cooldownFeedback(remaining: number): { state: 'ready' | 'cooling' | 'unknown'; label: string } {
  if (!Number.isFinite(remaining) || remaining < 0) return { state: 'unknown', label: 'Unavailable' };
  if (remaining === 0) return { state: 'ready', label: 'Ready' };
  return { state: 'cooling', label: `Cooling ${(Math.ceil(remaining * 100) / 100).toFixed(2)}s` };
}

export interface TouchHudValues {
  ammo: number | null;
  dash: number | null;
  parry: number | null;
  fireCooldown: number | null;
  slashCooldown: number | null;
}

export const emptyTouchHud = (): TouchHudValues => ({ ammo: null, dash: null, parry: null, fireCooldown: null, slashCooldown: null });

export function duelTouchHud(snapshot: DuelSnapshot, localId: string): TouchHudValues {
  const player = snapshot.players.find((entry) => entry.id === localId);
  if (!player) return emptyTouchHud();
  return { ammo: player.ammo, dash: player.dash, parry: player.parry, fireCooldown: null, slashCooldown: null };
}

export function renderTouchHud(root: Pick<HTMLElement, 'querySelector'>, hud: TouchHudValues): void {
  const ammo = root.querySelector<HTMLElement>('.touch-ammo');
  if (ammo) ammo.textContent = hud.ammo !== null && Number.isFinite(hud.ammo) ? `${hud.ammo} ammo` : '-- ammo';
  for (const [action, progress] of [['dash', hud.dash], ['parry', hud.parry]] as const) {
    const button = root.querySelector<HTMLElement>(`.t-${action}`);
    if (!button) continue;
    const valid = progress !== null && Number.isFinite(progress);
    button.classList.toggle('cooldown-unknown', !valid);
    button.classList.toggle('cooling', valid && progress < 1);
    button.style.setProperty('--touch-ready', `${valid ? Math.round(Math.max(0, Math.min(1, progress)) * 100) : 0}%`);
    const status = button.querySelector<HTMLElement>('.touch-cooldown');
    if (status) status.textContent = valid ? '' : 'Unavailable';
    button.setAttribute('aria-label', `${action === 'dash' ? 'Dash' : 'Parry'}, ${valid ? (progress < 1 ? 'Cooling down' : 'Ready') : 'Unavailable'}`);
  }
  for (const [action, remaining] of [['fire', hud.fireCooldown], ['slash', hud.slashCooldown]] as const) {
    const button = root.querySelector<HTMLElement>(`.t-${action}`);
    if (!button) continue;
    const feedback = cooldownFeedback(remaining ?? NaN);
    button.classList.toggle('cooling', feedback.state === 'cooling');
    button.classList.toggle('cooldown-unknown', feedback.state === 'unknown');
    const status = button.querySelector<HTMLElement>('.touch-cooldown');
    if (status) status.textContent = feedback.label;
    const state = feedback.state === 'cooling' ? `${feedback.label} remaining` : feedback.label;
    button.setAttribute('aria-label', `${action === 'fire' ? 'Fire' : 'Slash'}, ${state}`);
  }
}

export function bindTouchLifecycle(win: EventTarget, doc: EventTarget & { hidden: boolean }, reset: () => void): void {
  win.addEventListener('blur', reset);
  doc.addEventListener('visibilitychange', () => { if (doc.hidden) reset(); });
}

/** Adapts touch aim and fire to the existing campaign API without sharing ownership. */
export class CampaignTouchAdapter {
  private aim: { x: number; z: number } | null = null;
  private firing = false;
  private direction = { x: 0, z: -1 };
  constructor(private readonly game: { setTouchAim(x: number, z: number, fire?: boolean): void; setTouchFire(on: boolean): void }) {}
  updateDirection(x: number, z: number): void { if (!this.aim) this.direction = { x, z }; }
  setAim(x: number, z: number): void {
    this.aim = x || z ? { x, z } : null;
    if (this.aim) {
      this.direction = this.aim;
      this.game.setTouchAim(x, z, false);
      if (this.firing) this.game.setTouchFire(true);
    } else {
      this.game.setTouchFire(false);
      if (this.firing) this.game.setTouchFire(true);
    }
  }
  setFire(on: boolean): void {
    this.firing = on;
    if (on) this.game.setTouchAim(this.direction.x, this.direction.z, true);
    else {
      this.game.setTouchFire(false);
      if (this.aim) this.game.setTouchAim(this.aim.x, this.aim.z, false);
    }
  }
}

/** Keep firing until every independent input source has released. */
export class TouchFireSources {
  private button = false;
  private aim = false;

  constructor(private readonly onChange: (on: boolean) => void) {}

  set(source: 'button' | 'aim', on: boolean): void {
    const wasFiring = this.button || this.aim;
    this[source] = on;
    const firing = this.button || this.aim;
    if (wasFiring !== firing) this.onChange(firing);
  }

  reset(): void {
    const wasFiring = this.button || this.aim;
    this.button = this.aim = false;
    if (wasFiring) this.onChange(false);
  }
}
