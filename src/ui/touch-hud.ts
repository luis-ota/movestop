import { duelTouchHud, emptyTouchHud, renderTouchHud, saveDragToFire } from './mobile-controls';
import type { DuelSnapshot } from '../shared/duel';
import type { UI } from './ui';

export function resetTouch(ui: UI): void {
  ui.actions.touchMove(0, 0);
  ui.touchFireSources.reset();
  ui.actions.touchFire(false);
  ui.actions.touchAim(0, 0, false);
  ui.touchMoveId = -1;
  ui.touchAimId = -1;
  ui.touchFireId = -1;
  ui.root.querySelectorAll('.touch-stick, .touch-aim').forEach((el) => el.classList.remove('active', 'aiming'));
  ui.root.querySelectorAll('.touch-btn').forEach((el) => el.classList.remove('pressed'));
  const knob = ui.root.querySelector<HTMLElement>('.stick-knob');
  if (knob) knob.style.transform = 'translate(0px, 0px)';
}

export function bindTouch(ui: UI): void {
  const mode = ui.root.querySelector<HTMLButtonElement>('.touch-fire-mode')!;
  const hint = ui.root.querySelector<HTMLElement>('.aim-hint')!;
  const syncMode = () => {
    mode.setAttribute('aria-pressed', String(ui.dragToFire));
    mode.textContent = `Drag fire: ${ui.dragToFire ? 'on' : 'off'}`;
    hint.textContent = ui.dragToFire ? 'Drag to aim and fire' : 'Drag to aim';
  };
  syncMode();
  mode.addEventListener('click', (e) => {
    e.stopPropagation();
    ui.dragToFire = !ui.dragToFire;
    try { saveDragToFire(window.localStorage, ui.dragToFire); } catch { /* Keep the session preference. */ }
    ui.touchFireSources.set('aim', ui.dragToFire && ui.touchAimId !== -1);
    syncMode();
  });
  const stick = ui.root.querySelector('#touch-stick') as HTMLElement;
  const knob = ui.root.querySelector('.stick-knob') as HTMLElement;
  if (stick && knob) {
    let center = { x: 0, y: 0 };
    let radius = 40;
    const base = stick.querySelector('.stick-base') as HTMLElement;
    const update = (e: PointerEvent) => {
      const dx = e.clientX - center.x;
      const dy = e.clientY - center.y;
      const len = Math.hypot(dx, dy);
      const k = len > 0 ? Math.min(1, len / radius) : 0;
      const nx = len > 0 ? dx / len : 0;
      const ny = len > 0 ? dy / len : 0;
      knob.style.transform = `translate(${nx * radius * k}px, ${ny * radius * k}px)`;
      ui.actions.touchMove(nx * k, ny * k);
    };
    stick.addEventListener('pointerdown', (e) => {
      if (ui.touchMoveId !== -1) return;
      e.preventDefault();
      e.stopPropagation();
      ui.touchMoveId = e.pointerId;
      stick.setPointerCapture(e.pointerId);
      const rect = (base ?? stick).getBoundingClientRect();
      center = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
      radius = rect.width * 0.32;
      stick.classList.add('active');
      update(e);
    });
    stick.addEventListener('pointermove', (e) => {
      if (e.pointerId !== ui.touchMoveId) return;
      update(e);
    });
    const end = (e: PointerEvent) => {
      if (e.pointerId !== ui.touchMoveId) return;
      ui.touchMoveId = -1;
      knob.style.transform = 'translate(0px, 0px)';
      stick.classList.remove('active');
      ui.actions.touchMove(0, 0);
    };
    stick.addEventListener('pointerup', end);
    stick.addEventListener('pointercancel', end);
  }

  const aim = ui.root.querySelector('#touch-aim') as HTMLElement;
  const aimRing = ui.root.querySelector('.aim-stick') as HTMLElement;
  if (aim && aimRing) {
    let origin = { x: 0, y: 0 };
    const moveRing = (dx: number, dy: number) => {
      const len = Math.hypot(dx, dy);
      const k = len > 0 ? Math.min(1, len / 52) : 0;
      const nx = len > 0 ? dx / len : 0;
      const ny = len > 0 ? dy / len : 0;
      aimRing.style.left = `${origin.x}px`;
      aimRing.style.top = `${origin.y}px`;
      aimRing.querySelector('i')!.style.transform = `translate(${nx * 32 * k}px, ${ny * 32 * k}px)`;
    };
    aim.addEventListener('pointerdown', (e) => {
      if (ui.touchAimId !== -1) return;
      e.preventDefault();
      e.stopPropagation();
      ui.touchAimId = e.pointerId;
      aim.setPointerCapture(e.pointerId);
      origin = { x: e.clientX, y: e.clientY };
      aim.classList.add('aiming', 'used');
      moveRing(0, 0);
      // a tap aims from the centre of the action, then dragging refines it
      const cx = window.innerWidth * 0.5;
      const cy = window.innerHeight * 0.62;
      let dx = (e.clientX - cx) / (window.innerWidth * 0.3);
      let dy = (e.clientY - cy) / (window.innerHeight * 0.3);
      const len = Math.hypot(dx, dy);
      if (len < 0.22) {
        dx = 0;
        dy = -1;
      } else {
        dx /= len;
        dy /= len;
      }
      ui.actions.touchAim(dx, dy, false);
      ui.touchFireSources.set('aim', ui.dragToFire);
    });
    aim.addEventListener('pointermove', (e) => {
      if (e.pointerId !== ui.touchAimId) return;
      const dx = e.clientX - origin.x;
      const dy = e.clientY - origin.y;
      moveRing(dx, dy);
      if (Math.hypot(dx, dy) > 7) {
        const len = Math.hypot(dx, dy);
        ui.actions.touchAim(dx / len, dy / len, false);
      }
    });
    const end = (e: PointerEvent) => {
      if (e.pointerId !== ui.touchAimId) return;
      ui.touchAimId = -1;
      aim.classList.remove('aiming');
      ui.touchFireSources.set('aim', false);
      ui.actions.touchAim(0, 0, false);
    };
    aim.addEventListener('pointerup', end);
    aim.addEventListener('pointercancel', end);
    aim.addEventListener('lostpointercapture', end);
  }

  ui.root.querySelectorAll<HTMLElement>('.touch-btn').forEach((btn) => {
    const action = btn.dataset.touch;
    const fire = () => {
      if (action === 'slash') ui.actions.touchSlash();
      else if (action === 'parry') ui.actions.touchParry();
      else if (action === 'dash') ui.actions.touchDash();
      else if (action === 'special') ui.actions.touchSpecial();
      else if (action === 'fullscreen') ui.actions.fullscreen();
      else if (action === 'fire') ui.touchFireSources.set('button', true);
    };
    btn.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      if (action === 'fire' && ui.touchFireId !== -1) return;
      e.preventDefault();
      e.stopPropagation();
      if (action === 'fire') ui.touchFireId = e.pointerId;
      btn.classList.add('pressed');
      btn.setPointerCapture(e.pointerId);
      try {
        navigator.vibrate?.(action === 'special' ? 28 : 9);
      } catch {
        /* haptics are a bonus, never a requirement */
      }
      fire();
    });
    btn.addEventListener('click', (e) => {
      // Pointer actions already ran on pointerdown. Native keyboard and
      // accessibility clicks have no pointer click count.
      if (e.detail !== 0) return;
      if (action === 'fire' && ui.touchFireId !== -1) return;
      fire();
      if (action === 'fire') ui.touchFireSources.set('button', false);
    });
    const release = (e: PointerEvent) => {
      if (action === 'fire') {
        if (e.pointerId !== ui.touchFireId) return;
        ui.touchFireId = -1;
        ui.touchFireSources.set('button', false);
      }
      btn.classList.remove('pressed');
    };
    btn.addEventListener('pointerup', release);
    btn.addEventListener('pointercancel', release);
    btn.addEventListener('lostpointercapture', release);
  });
}

export function clearTouchHud(ui: UI): void {
  renderTouchHud(ui.root, emptyTouchHud());
}

export function updateDuelTouchHud(ui: UI, snapshot: DuelSnapshot, localId: string): void {
  renderTouchHud(ui.root, duelTouchHud(snapshot, localId));
}

export function setTouchIaiReady(ui: UI, ready: boolean): void {
  ui.touchIai?.classList.toggle('ready', ready);
}
