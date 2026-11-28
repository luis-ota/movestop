import { describe, expect, it } from 'bun:test';
import { CooldownFeedback, TouchFireSources, cooldownProgress, loadDragToFire, saveDragToFire } from '../src/ui/mobile-controls';

describe('mobile controls', () => {
  it('normalizes and clamps cooldown progress', () => {
    expect(cooldownProgress(0, 0)).toBe(1);
    expect(cooldownProgress(0.1, 0.2)).toBe(0.5);
    expect(cooldownProgress(0.3, 0.2)).toBe(0);
    expect(cooldownProgress(1, 0)).toBe(0);
    expect(cooldownProgress(NaN, 1)).toBe(1);
  });

  it('tracks observed cooldown starts, recovery, and subsequent starts', () => {
    const feedback = new CooldownFeedback();
    expect(feedback.update(0.2)).toBe(0);
    expect(feedback.update(0.1)).toBe(0.5);
    expect(feedback.update(0)).toBe(1);
    expect(feedback.update(0.16)).toBe(0);
    expect(feedback.update(0.08)).toBe(0.5);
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
