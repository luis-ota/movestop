import { describe, expect, test } from 'bun:test';
import { installKeyboardMapping } from '../src/game/keyboard-mapping';
import { DEFAULT_KEYS } from '../src/game/settings';
import { DuelInput } from '../src/multiplayer/duel-input';
import type { DuelClient } from '../src/multiplayer/duel-client';
import type { Game } from '../src/game/game';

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
    event.target = this as unknown as EventTarget;
    const list = [...(this.listeners.get(event.type) ?? [])].sort((a, b) => Number(b.capture) - Number(a.capture));
    for (const { fn } of list) { fn(event); if (event.stopped) break; }
    return !event.defaultPrevented;
  }
}
const makeEvent = (type: string, init: KeyboardEventInit) => new FakeKey(type, init) as unknown as KeyboardEvent;

describe('keyboard mapping dispatch', () => {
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
});
