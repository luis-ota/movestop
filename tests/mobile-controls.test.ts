import { describe, expect, it } from 'bun:test';
import { bindTouchLifecycle, cooldownFeedback, duelTouchHud, emptyTouchHud, renderTouchHud, TouchFireSources, loadDragToFire, saveDragToFire } from '../src/ui/mobile-controls';
import { CampaignInput } from '../src/game/campaign-input';
import { UI } from '../src/ui/ui';
import type { DuelSnapshot } from '../src/shared/duel';

describe('mobile controls', () => {
  it('shows the actual remaining time even for a first sample mid-cooldown', () => {
    expect(cooldownFeedback(0.08)).toEqual({ state: 'cooling', label: 'Cooling 0.08s' });
    expect(cooldownFeedback(0.001)).toEqual({ state: 'cooling', label: 'Cooling 0.01s' });
  });

  it('does not infer durations when consecutive cooldowns differ', () => {
    expect(cooldownFeedback(0.2)).toEqual({ state: 'cooling', label: 'Cooling 0.20s' });
    expect(cooldownFeedback(0.16)).toEqual({ state: 'cooling', label: 'Cooling 0.16s' });
    expect(cooldownFeedback(0)).toEqual({ state: 'ready', label: 'Ready' });
  });

  it('does not report invalid values as ready', () => {
    for (const value of [NaN, Infinity, -Infinity, -1]) {
      expect(cooldownFeedback(value)).toEqual({ state: 'unknown', label: 'Unavailable' });
    }
  });

  it('defaults to dedicated fire and tolerates unavailable storage', () => {
    const failing = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } };
    expect(loadDragToFire(failing)).toBe(false);
    expect(() => saveDragToFire(failing, true)).not.toThrow();
    expect(loadDragToFire({ getItem: () => 'invalid', setItem: () => {} })).toBe(false);
  });

  it('persists and restores the preference', () => {
    const values = new Map<string, string>();
    const storage = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } };
    expect(loadDragToFire(storage)).toBe(false);
    saveDragToFire(storage, true);
    expect(loadDragToFire(storage)).toBe(true);
    saveDragToFire(storage, false);
    expect(loadDragToFire(storage)).toBe(false);
  });

  it('keeps firing while either independent input remains held', () => {
    const events: boolean[] = [];
    const sources = new TouchFireSources((on) => events.push(on));
    sources.set('aim', true);
    sources.set('button', true);
    sources.set('aim', false);
    sources.set('button', false);
    sources.set('button', true);
    sources.reset();
    sources.reset();
    expect(events).toEqual([true, false, true, false]);
  });

  it('keeps a stationary aim active when fire is released, and releases aim independently', () => {
    const state = { aim: false, firing: false, x: 0, z: 0, shots: 0 };
    const game = {
      setTouchAim(x: number, z: number, fire = false) {
        if (x || z) { state.aim = true; state.x = x; state.z = z; if (fire) state.shots++; }
        else state.aim = false;
        state.firing = fire;
      },
      setTouchFire(on: boolean) { state.firing = on; },
      setTouchMove() {}, setPointerAimActive() {}, setPointerPosition() {},
      inputShoot() { state.shots++; },
    };
    const adapter = new CampaignInput(game);
    adapter.setAim('touch', 1, 0);
    adapter.setFire('touch', true);
    adapter.setFire('touch', false);
    expect(state).toEqual({ aim: true, firing: false, x: 1, z: 0, shots: 1 });
    adapter.setFire('touch', true);
    adapter.setAim('touch', 0, 0);
    expect(state.aim).toBe(false);
    expect(state.firing).toBe(true);
  });

  it('resets touch inputs synchronously on blur and hidden visibility, not visible events', () => {
    const win = new EventTarget();
    const doc = Object.assign(new EventTarget(), { hidden: false });
    let move = 1;
    let aim = true;
    let firing = false;
    let pointer = 7;
    const sources = new TouchFireSources((on) => { firing = on; });
    const reset = () => { move = 0; aim = false; sources.reset(); pointer = -1; };
    bindTouchLifecycle(win, doc, reset);
    sources.set('button', true);
    doc.dispatchEvent(new Event('visibilitychange'));
    expect(firing).toBe(true);
    win.dispatchEvent(new Event('blur'));
    expect([move, aim, firing, pointer]).toEqual([0, false, false, -1]);
    move = 1; aim = true; pointer = 9; sources.set('aim', true);
    doc.hidden = true;
    doc.dispatchEvent(new Event('visibilitychange'));
    expect([move, aim, firing, pointer]).toEqual([0, false, false, -1]);
  });

  it('renders authoritative duel values and clears unavailable and stale campaign feedback', () => {
    const elements = new Map<string, any>();
    for (const name of ['fire', 'slash', 'dash', 'parry']) {
      const classes = new Set<string>();
      const status = { textContent: '' };
      elements.set(`.t-${name}`, {
        status, classes, attributes: {} as Record<string, string>,
        classList: { toggle: (key: string, on: boolean) => on ? classes.add(key) : classes.delete(key) },
        style: { setProperty: () => {} },
        querySelector: () => status,
        setAttribute(key: string, value: string) { this.attributes[key] = value; },
      });
    }
    const ammo = { textContent: '' };
    elements.set('.touch-ammo', ammo);
    const root = { querySelector: (selector: string) => elements.get(selector) ?? null } as unknown as HTMLElement;
    renderTouchHud(root, { ammo: 99, dash: 1, parry: 1, fireCooldown: 0, slashCooldown: 0 });
    const snapshot = { players: [{ id: 'local', ammo: 3, dash: 0.25, parry: 1 }] } as DuelSnapshot;
    renderTouchHud(root, duelTouchHud(snapshot, 'local'));
    expect(ammo.textContent).toBe('3 ammo');
    expect(elements.get('.t-dash').classes.has('cooling')).toBe(true);
    expect(elements.get('.t-parry').attributes['aria-label']).toBe('Parry, Ready');
    expect(elements.get('.t-fire').status.textContent).toBe('Unavailable');
    expect(elements.get('.t-slash').status.textContent).toBe('Unavailable');
    renderTouchHud(root, duelTouchHud(snapshot, 'missing'));
    expect(ammo.textContent).toBe('-- ammo');
    expect(elements.get('.t-dash').status.textContent).toBe('Unavailable');
    renderTouchHud(root, emptyTouchHud());
    expect(elements.get('.t-parry').classes.has('cooldown-unknown')).toBe(true);
    const ui = Object.create(UI.prototype) as UI;
    Object.assign(ui, { root });
    ui.updateDuelTouchHud(snapshot, 'local');
    expect(ammo.textContent).toBe('3 ammo');
    expect(elements.get('.t-fire').status.textContent).toBe('Unavailable');
    ui.clearTouchHud();
    expect(ammo.textContent).toBe('-- ammo');
    expect(elements.get('.t-dash').status.textContent).toBe('Unavailable');
  });
});
