import { describe, expect, test } from 'bun:test';
import { DEFAULT_MOUSE, defaultProfile, loadControls, normalizeControls, padFamily, padKey, saveControls, swapBinding } from '../src/game/control-preferences';
import { installMouseInput } from '../src/game/mouse-input';
import { ControllerInput, sampleController, type ControllerPad } from '../src/game/controller-input';
import { CampaignInput } from '../src/game/campaign-input';
import { DuelInput } from '../src/multiplayer/duel-input';
import type { Game } from '../src/game/game';
import type { DuelClient } from '../src/multiplayer/duel-client';

class Target {
  handlers = new Map<string, ((e: any) => void)[]>();
  addEventListener(type: string, fn: (e: any) => void) { this.handlers.set(type, [...this.handlers.get(type) ?? [], fn]); }
  emit(type: string, values: Record<string, unknown> = {}) { const e = { type, pointerType: 'mouse', button: 0, clientX: 10, clientY: 20, target: this, prevented: false, preventDefault() { this.prevented = true; }, ...values }; for (const fn of this.handlers.get(type) ?? []) fn(e); return e; }
}

describe('control preferences', () => {
  test('normalizes old and hostile data, with unique bounded indices and safe profile keys', () => {
    expect(normalizeControls(null).mouse).toEqual(DEFAULT_MOUSE);
    const controls = normalizeControls(JSON.parse('{"mouse":{"shoot":2,"slash":2},"profiles":{"__proto__":{"axes":[1,2,3,4]},"pad-ab":{"buttons":{"shoot":99},"axes":[99,-1,0,1],"deadzone":99}}}'));
    expect(Object.getPrototypeOf(controls.profiles)).toBeNull();
    expect(Object.keys(controls.profiles)).toEqual(['pad-ab']);
    expect(controls.profiles['pad-ab'].axes).toEqual([0, 1, 2, 3]);
    expect(controls.profiles['pad-ab'].deadzone).toBe(0.8);
    expect(controls.profiles['pad-ab'].buttons.shoot).toBe(7);
    const mouse = { ...controls.mouse }; swapBinding(mouse, 'shoot', 2);
    expect(mouse.shoot).toBe(2); expect(mouse.slash).toBe(0);
    expect(padFamily('Sony DualSense')).toBe('playstation'); expect(padFamily('Xbox Controller')).toBe('xbox'); expect(padFamily('unknown')).toBe('generic');
    expect(padKey('__proto__', '')).toMatch(/^pad-[0-9a-f]+$/);
  });
  test('control settings persist separately and tolerate unavailable storage', () => {
    const old = globalThis.localStorage; let stored: string | null = null;
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => stored, setItem: (_key: string, value: string) => { stored = value; } } });
    try {
      const controls = loadControls(); swapBinding(controls.mouse, 'shoot', 2);
      const key = padKey('test', 'standard'); controls.profiles[key] = defaultProfile(); controls.profiles[key].buttons.slash = 8;
      saveControls(controls); expect(loadControls().mouse.shoot).toBe(2); expect(loadControls().profiles[key].buttons.slash).toBe(8);
      Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem() { throw Error('denied'); }, setItem() { throw Error('denied'); } } });
      expect(loadControls().mouse).toEqual(DEFAULT_MOUSE); expect(() => saveControls(controls)).not.toThrow();
    } finally { if (old === undefined) Reflect.deleteProperty(globalThis, 'localStorage'); else Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: old }); }
  });
  test('nonstandard devices require explicit profile and respect configured axes and buttons', () => {
    const pad: ControllerPad = { id: 'generic', mapping: '', connected: true, index: 1, axes: [0, 1, 0, 0], buttons: Array.from({ length: 16 }, (_, i) => ({ pressed: i === 5, value: i === 5 ? 1 : 0 })) };
    expect(sampleController([pad]).index).toBeNull();
    const profile = defaultProfile(); profile.axes = [1, 0, 2, 3]; profile.invert[0] = true; profile.buttons.slash = 5;
    const sample = sampleController([pad], undefined, () => profile);
    expect(sample.move.x).toBe(-1); expect(sample.slash).toBe(true);
  });
  test('reconnection and device replacement rearm held trigger', () => {
    const fire: boolean[] = [];
    const input = new ControllerInput({ move() {}, aim() {}, fire: on => fire.push(on), action() {}, clear: () => fire.push(false) });
    const pad = (id: string, pressed: boolean): ControllerPad => ({ id, mapping: 'standard', connected: true, index: 0, axes: [], buttons: Array.from({ length: 8 }, (_, i) => ({ pressed: i === 7 && pressed, value: i === 7 && pressed ? 1 : 0 })) });
    input.update([pad('a', false)]); input.update([pad('a', true)]); expect(fire.at(-1)).toBe(true);
    input.update([pad('b', true)]); expect(fire.at(-1)).toBe(false);
    input.update([pad('b', false)]); input.update([pad('b', true)]); expect(fire.at(-1)).toBe(true);
  });
});

test('shared production mouse listener routes campaign and duel, releases original binding, and ignores controls', () => {
  const win = new Target(); const canvas = new Target(); const bindings = { ...DEFAULT_MOUSE }; let active = true; let duelMode = false;
  const events: string[] = [];
  const campaign = new CampaignInput({ setTouchMove() {}, setTouchAim() {}, setTouchFire: on => events.push(`campaign fire ${on}`), inputShoot: () => events.push('campaign shot'), setPointerAimActive() {}, setPointerPosition() {} });
  const duel = new DuelInput({ setFiring: (on: boolean) => events.push(`duel fire ${on}`), action: (action: string) => events.push(`duel ${action}`), setAim() {} } as unknown as DuelClient, { setDuelFiring() {}, duelLocalAction() {}, setDuelAim() {} } as unknown as Game);
  installMouseInput(win as unknown as Window, canvas as unknown as HTMLCanvasElement, () => active, () => bindings, {
    aim() {}, fire: on => duelMode ? duel.setFiring(on, 'mouse') : campaign.setFire('mouse', on),
    action: action => { if (duelMode) duel.action(action); else events.push(`campaign ${action}`); },
  });
  win.emit('pointerdown', { target: canvas, button: 2 }); expect(events).toContain('campaign slash'); win.emit('pointerup', { target: canvas, button: 2 });
  win.emit('pointerdown', { target: canvas, button: 0 }); expect(events).toContain('campaign shot');
  swapBinding(bindings, 'shoot', 2); win.emit('pointerup', { target: canvas, button: 0 }); expect(events.at(-1)).toBe('campaign fire false');
  const before = events.length; win.emit('pointerdown', { target: { tagName: 'BUTTON' }, button: 2 }); expect(events.length).toBe(before);
  active = false; expect(canvas.emit('contextmenu').prevented).toBe(false); win.emit('pointerdown', { target: canvas, button: 2 }); expect(events.length).toBe(before);
  active = true; expect(canvas.emit('contextmenu').prevented).toBe(true);
  duelMode = true; win.emit('pointerdown', { target: canvas, button: 0 }); expect(events).toContain('duel slash');
  win.emit('pointerup', { target: canvas, button: 0 }); win.emit('pointerdown', { target: canvas, button: 2 }); expect(events).toContain('duel fire true'); expect(events).toContain('duel shoot');
  win.emit('blur'); expect(events.at(-1)).toBe('duel fire false');
});
