import { describe, expect, test } from 'bun:test';
import { installKeyboardMapping } from '../src/game/keyboard-mapping';
import { DEFAULT_KEYS } from '../src/game/settings';
import { guardGlobalKeyDown } from '../src/game/keyboard-context';
import { DuelInput } from '../src/multiplayer/duel-input';
import type { DuelClient } from '../src/multiplayer/duel-client';
import { Game } from '../src/game/game';

type Handler = (event: FakeKey) => void;
class FakeKey {
  stopped = false;
  defaultPrevented = false;
  target: EventTarget | null = null;
  code: string;
  key: string;
  repeat: boolean;
  ctrlKey = false;
  altKey = false;
  metaKey = false;
  constructor(public type: string, init: KeyboardEventInit = {}) {
    this.code = init.code ?? '';
    this.key = init.key ?? '';
    this.repeat = init.repeat ?? false;
  }
  preventDefault(): void { this.defaultPrevented = true; }
  stopImmediatePropagation(): void { this.stopped = true; }
}
class FakeWindow {
  private listeners = new Map<string, { fn: Handler; capture: boolean }[]>();
  addEventListener(type: string, fn: Handler, capture = false): void {
    const list = this.listeners.get(type) ?? [];
    list.push({ fn, capture });
    this.listeners.set(type, list);
  }
  removeEventListener(type: string, fn: Handler): void {
    this.listeners.set(type, (this.listeners.get(type) ?? []).filter((item) => item.fn !== fn));
  }
  dispatchEvent(event: FakeKey): boolean {
    event.target ??= this as unknown as EventTarget;
    const list = [...(this.listeners.get(event.type) ?? [])].sort((a, b) => Number(b.capture) - Number(a.capture));
    for (const { fn } of list) { fn(event); if (event.stopped) break; }
    return !event.defaultPrevented;
  }
}
const makeEvent = (type: string, init: KeyboardEventInit) => new FakeKey(type, init) as unknown as KeyboardEvent;

describe('keyboard mapping dispatch', () => {
  test('held keyboard fire is routed once and released after mapping changes', () => {
    const win = new FakeWindow();
    const keys = { ...DEFAULT_KEYS };
    const states: boolean[] = [];
    installKeyboardMapping(win as unknown as Window, () => 'campaign', () => keys, makeEvent, on => states.push(on));
    win.dispatchEvent(new FakeKey('keydown', { code: 'Space' }));
    win.dispatchEvent(new FakeKey('keydown', { code: 'Space', repeat: true }));
    keys.shoot = 'KeyZ';
    win.dispatchEvent(new FakeKey('keyup', { code: 'Space' }));
    expect(states).toEqual([true, false]);
  });
  test('remapped keyboard release on focus preserves controller and touch duel sources', () => {
    const win = new FakeWindow();
    const original = globalThis.window;
    Object.defineProperty(globalThis, 'window', { configurable: true, value: win });
    try {
      const moves: number[][] = [];
      const fires: boolean[] = [];
      const client = { setAim() {}, setMove(x: number, z: number) { moves.push([x, z]); }, action() {}, setFiring(on: boolean) { fires.push(on); } };
      const game = { setDuelAim() {}, setDuelMove() {}, duelLocalAction() {}, setDuelFiring() {} };
      const input = new DuelInput(client as unknown as DuelClient, game as unknown as Game);
      input.attach();
      installKeyboardMapping(win as unknown as Window, () => 'duel', () => ({ ...DEFAULT_KEYS, up: 'KeyZ' }), makeEvent);
      win.dispatchEvent(new FakeKey('keydown', { code: 'KeyZ' }));
      expect(moves.at(-1)).toEqual([0, -1]);
      input.setMove(1, 0, 'controller');
      input.setFiring(true, 'touch');
      input.setFiring(true, 'controller');
      const focus = new FakeKey('focusin');
      focus.target = { tagName: 'INPUT' } as unknown as EventTarget;
      win.dispatchEvent(focus);
      expect(moves.at(-1)).toEqual([1, 0]);
      expect(fires.at(-1)).toBe(true);
      input.setFiring(false, 'touch');
      expect(fires.at(-1)).toBe(true);
      input.setFiring(false, 'controller');
      expect(fires.at(-1)).toBe(false);
      input.clearSource('controller');
      expect(moves.at(-1)).toEqual([0, 0]);
      input.detach();
    } finally {
      if (original === undefined) Reflect.deleteProperty(globalThis, 'window');
      else Object.defineProperty(globalThis, 'window', { configurable: true, value: original });
    }
  });
  test('focused HUD controls retain native keys in campaign, duel and global handlers', () => {
    const win = new FakeWindow();
    const original = globalThis.window;
    Object.defineProperty(globalThis, 'window', { configurable: true, value: win });
    try {
      const keys = new Set<string>();
      let shots = 0;
      let resets = 0;
      let globals = 0;
      const game = { state: 'playing', keys, canvas: { addEventListener() {} }, releaseInputs() { resets++; keys.clear(); }, trySlash() {}, tryParry() {}, tryDash() {}, trySpecial() {}, tryShoot() { shots++; } };
      (Game.prototype as unknown as { bindInput: (this: typeof game) => void }).bindInput.call(game);
      const actions: string[] = [];
      const moves: number[][] = [];
      const client = { setAim() {}, setMove(x: number, z: number) { moves.push([x, z]); }, action(action: string) { actions.push(action); }, setFiring() {} };
      const duelGame = { setDuelAim() {}, setDuelMove() {}, duelLocalAction() {}, setDuelFiring() {} };
      const duel = new DuelInput(client as unknown as DuelClient, duelGame as unknown as Game);
      duel.attach();
      win.addEventListener('keydown', guardGlobalKeyDown(() => { globals++; }) as unknown as Handler);
      let mode = 'campaign';
      installKeyboardMapping(win as unknown as Window, () => mode, () => DEFAULT_KEYS, makeEvent);
      const button = { tagName: 'BUTTON' };
      const nested = { tagName: 'SPAN', closest: () => button };
      const roleButton = { tagName: 'DIV', closest: () => ({}) };
      for (const currentMode of ['campaign', 'duel', '']) {
        mode = currentMode;
        for (const target of [button, nested, roleButton]) {
          for (const code of ['Space', 'Enter', 'ArrowUp']) {
            for (const type of ['keydown', 'keyup']) {
              const event = new FakeKey(type, { code });
              event.target = target as unknown as EventTarget;
              win.dispatchEvent(event);
              expect(event.defaultPrevented).toBe(false);
              expect(event.stopped).toBe(false);
            }
          }
        }
      }
      const shadowEvent = new FakeKey('keydown', { code: 'Space' }) as FakeKey & { composedPath: () => EventTarget[] };
      shadowEvent.target = { tagName: 'DIV' } as unknown as EventTarget;
      shadowEvent.composedPath = () => [button as unknown as EventTarget];
      win.dispatchEvent(shadowEvent);
      expect(shadowEvent.defaultPrevented).toBe(false);
      expect(shadowEvent.stopped).toBe(false);
      expect(moves).toEqual([]);
      mode = 'campaign';
      win.dispatchEvent(new FakeKey('keydown', { code: 'KeyW' }));
      expect(keys.has('KeyW')).toBe(true);
      const focus = new FakeKey('focusin');
      focus.target = button as unknown as EventTarget;
      win.dispatchEvent(focus);
      expect(keys.size).toBe(0);
      const release = new FakeKey('keyup', { code: 'KeyW' });
      release.target = button as unknown as EventTarget;
      win.dispatchEvent(release);
      expect(release.defaultPrevented).toBe(false);
      expect(release.stopped).toBe(false);
      expect(resets).toBe(0);
      expect(shots).toBe(0);
      expect(actions).toEqual([]);
      // Only the gameplay W outside a focused control reaches the global guard.
      expect(globals).toBe(1);
      duel.detach();
    } finally {
      if (original === undefined) Reflect.deleteProperty(globalThis, 'window');
      else Object.defineProperty(globalThis, 'window', { configurable: true, value: original });
    }
  });
  test('actual campaign keyboard listener respects remapping, forms and modifiers', () => {
    const win = new FakeWindow();
    const original = globalThis.window;
    Object.defineProperty(globalThis, 'window', { configurable: true, value: win });
    try {
      const keys = new Set<string>();
      const game = { state: 'playing', keys, canvas: { addEventListener() {} }, releaseInputs() { keys.clear(); }, trySlash() {}, tryParry() {}, tryDash() {}, trySpecial() {}, tryShoot() {} };
      (Game.prototype as unknown as { bindInput: (this: typeof game) => void }).bindInput.call(game);
      let bindings = { ...DEFAULT_KEYS };
      installKeyboardMapping(win as unknown as Window, () => 'campaign', () => bindings, makeEvent);
      win.dispatchEvent(new FakeKey('keydown', { code: 'KeyW' }));
      expect(keys.has('KeyW')).toBe(true);
      bindings = { ...bindings, up: 'KeyZ' };
      win.dispatchEvent(new FakeKey('keydown', { code: 'KeyW', repeat: true }));
      win.dispatchEvent(new FakeKey('keyup', { code: 'KeyW' }));
      expect(keys.size).toBe(0);
      const form = new FakeKey('keydown', { code: 'KeyZ' });
      form.target = { tagName: 'SELECT' } as unknown as EventTarget;
      win.dispatchEvent(form);
      const shortcut = new FakeKey('keydown', { code: 'KeyZ' });
      shortcut.ctrlKey = true;
      win.dispatchEvent(shortcut);
      expect(keys.size).toBe(0);
      win.dispatchEvent(new FakeKey('keydown', { code: 'KeyZ' }));
      expect(keys.has('KeyW')).toBe(true);
      win.dispatchEvent(new FakeKey('keyup', { code: 'KeyZ' }));
      expect(keys.size).toBe(0);
    } finally {
      if (original === undefined) Reflect.deleteProperty(globalThis, 'window');
      else Object.defineProperty(globalThis, 'window', { configurable: true, value: original });
    }
  });
  test('campaign listeners receive mapped down and release, including modifier changes', () => {
    const win = new FakeWindow();
    const seen: string[] = [];
    win.addEventListener('keydown', (event) => seen.push(`down:${event.code}`));
    win.addEventListener('keyup', (event) => seen.push(`up:${event.code}`));
    installKeyboardMapping(win as unknown as Window, () => true, () => ({ ...DEFAULT_KEYS, up: 'KeyZ' }), makeEvent);
    win.dispatchEvent(new FakeKey('keydown', { code: 'KeyZ' }));
    const release = new FakeKey('keyup', { code: 'KeyZ' });
    release.ctrlKey = true;
    win.dispatchEvent(release);
    win.dispatchEvent(new FakeKey('keydown', { code: 'KeyW' }));
    expect(seen).toEqual(['down:KeyW', 'up:KeyW']);
  });

  test('actual duel adapter receives mapped movement and actions as intents', () => {
    const win = new FakeWindow();
    const original = globalThis.window;
    Object.defineProperty(globalThis, 'window', { configurable: true, value: win });
    try {
      const moves: number[][] = [];
      const actions: string[] = [];
      const client = { setAim() {}, setMove(x: number, z: number) { moves.push([x, z]); }, action(action: string) { actions.push(action); }, setFiring() {} };
      const game = { setDuelAim() {}, setDuelMove() {}, duelLocalAction() {}, setDuelFiring() {} };
      const input = new DuelInput(client as unknown as DuelClient, game as unknown as Game);
      input.attach();
      installKeyboardMapping(win as unknown as Window, () => true, () => ({ ...DEFAULT_KEYS, up: 'KeyZ', slash: 'KeyX' }), makeEvent);
      win.dispatchEvent(new FakeKey('keydown', { code: 'KeyZ' }));
      win.dispatchEvent(new FakeKey('keyup', { code: 'KeyZ' }));
      win.dispatchEvent(new FakeKey('keydown', { code: 'KeyX' }));
      expect(moves).toEqual([[0, -1], [0, 0]]);
      expect(actions).toEqual(['slash']);
      input.detach();
    } finally {
      if (original === undefined) Reflect.deleteProperty(globalThis, 'window');
      else Object.defineProperty(globalThis, 'window', { configurable: true, value: original });
    }
  });

  test('holds original default binding through remap and repeats, releasing only once', () => {
    const win = new FakeWindow();
    const seen: string[] = [];
    let keys = { ...DEFAULT_KEYS };
    win.addEventListener('keydown', (e) => seen.push(`down:${e.code}`));
    win.addEventListener('keyup', (e) => seen.push(`up:${e.code}`));
    installKeyboardMapping(win as unknown as Window, () => 'campaign', () => keys, makeEvent);
    win.dispatchEvent(new FakeKey('keydown', { code: 'KeyW' }));
    keys = { ...keys, up: 'KeyZ' };
    win.dispatchEvent(new FakeKey('keydown', { code: 'KeyW', repeat: true }));
    win.dispatchEvent(new FakeKey('keyup', { code: 'KeyW' }));
    expect(seen).toEqual(['down:KeyW', 'up:KeyW']);
  });

  test('reference counts default aliases and remapped keys for the same action', () => {
    const win = new FakeWindow();
    const seen: string[] = [];
    win.addEventListener('keydown', (e) => seen.push(`down:${e.code}`));
    win.addEventListener('keyup', (e) => seen.push(`up:${e.code}`));
    let keys = { ...DEFAULT_KEYS };
    installKeyboardMapping(win as unknown as Window, () => 'campaign', () => keys, makeEvent);
    for (const [type, code] of [['keydown', 'KeyW'], ['keydown', 'ArrowUp'], ['keyup', 'KeyW'], ['keyup', 'ArrowUp']]) {
      win.dispatchEvent(new FakeKey(type, { code }));
    }
    expect(seen).toEqual(['down:KeyW', 'up:KeyW']);
    seen.length = 0;
    win.dispatchEvent(new FakeKey('keydown', { code: 'KeyW' }));
    keys = { ...keys, up: 'KeyZ' };
    win.dispatchEvent(new FakeKey('keydown', { code: 'KeyZ' }));
    win.dispatchEvent(new FakeKey('keyup', { code: 'KeyW' }));
    win.dispatchEvent(new FakeKey('keyup', { code: 'KeyZ' }));
    expect(seen).toEqual(['down:KeyW', 'up:KeyW']);
  });

  test('releases on form focus, blur and mode changes without reactivating repeats', () => {
    const win = new FakeWindow();
    const seen: string[] = [];
    let mode = 'campaign';
    win.addEventListener('keydown', (e) => seen.push(`down:${e.code}`));
    win.addEventListener('keyup', (e) => seen.push(`up:${e.code}`));
    const mapping = installKeyboardMapping(win as unknown as Window, () => mode, () => DEFAULT_KEYS, makeEvent);
    win.dispatchEvent(new FakeKey('keydown', { code: 'KeyW' }));
    const focus = new FakeKey('focusin');
    focus.target = { tagName: 'INPUT' } as unknown as EventTarget;
    win.dispatchEvent(focus);
    win.dispatchEvent(new FakeKey('keydown', { code: 'KeyW', repeat: true }));
    win.dispatchEvent(new FakeKey('keyup', { code: 'KeyW' }));
    win.dispatchEvent(new FakeKey('keydown', { code: 'KeyW' }));
    mode = 'duel';
    win.dispatchEvent(new FakeKey('keyup', { code: 'KeyW' }));
    win.dispatchEvent(new FakeKey('keydown', { code: 'KeyW' }));
    win.dispatchEvent(new FakeKey('blur'));
    mapping.release();
    expect(seen).toEqual(['down:KeyW', 'up:KeyW', 'down:KeyW', 'up:KeyW', 'down:KeyW', 'up:KeyW']);
  });

  test('actual duel input and global shortcuts ignore forms, contenteditable and modifiers', () => {
    const win = new FakeWindow();
    const original = globalThis.window;
    Object.defineProperty(globalThis, 'window', { configurable: true, value: win });
    try {
      const actions: string[] = [];
      let mutes = 0;
      const client = { setAim() {}, setMove() {}, action(action: string) { actions.push(action); }, setFiring() {} };
      const game = { setDuelAim() {}, setDuelMove() {}, duelLocalAction() {}, setDuelFiring() {} };
      const duel = new DuelInput(client as unknown as DuelClient, game as unknown as Game);
      duel.attach();
      win.addEventListener('keydown', guardGlobalKeyDown((e) => { if (e.code === 'KeyM') mutes++; }) as unknown as Handler);
      installKeyboardMapping(win as unknown as Window, () => 'duel', () => DEFAULT_KEYS, makeEvent);
      for (const target of [{ tagName: 'INPUT' }, { tagName: 'TEXTAREA' }, { tagName: 'SELECT' }, { isContentEditable: true }]) {
        for (const code of ['KeyF', 'KeyM']) {
          const event = new FakeKey('keydown', { code });
          event.target = target as unknown as EventTarget;
          win.dispatchEvent(event);
        }
      }
      for (const modifier of ['ctrlKey', 'altKey', 'metaKey'] as const) {
        for (const code of ['KeyF', 'KeyM']) {
          const event = new FakeKey('keydown', { code });
          event[modifier] = true;
          win.dispatchEvent(event);
        }
      }
      expect(actions).toEqual([]);
      expect(mutes).toBe(0);
      win.dispatchEvent(new FakeKey('keydown', { code: 'KeyM' }));
      expect(mutes).toBe(1);
      duel.detach();
    } finally {
      if (original === undefined) Reflect.deleteProperty(globalThis, 'window');
      else Object.defineProperty(globalThis, 'window', { configurable: true, value: original });
    }
  });
});
