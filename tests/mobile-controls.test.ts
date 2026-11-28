import { describe, expect, it } from 'bun:test';
import { cooldownFeedback, TouchFireSources, loadDragToFire, saveDragToFire } from '../src/ui/mobile-controls';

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
});
