import { describe, expect, test } from 'bun:test';
import { TutorialPreference, TUTORIAL_STORAGE_KEY, shouldShowFirstPlayTutorial } from '../src/game/tutorial-preferences';
import { createTutorialSteps, chooseTutorialDevice, tutorialController } from '../src/ui/tutorial-model';
import { DEFAULT_KEYS } from '../src/game/settings';
import { DEFAULT_MOUSE, defaultProfile, normalizeControls, padKey } from '../src/game/control-preferences';

describe('first-play presentation preference', () => {
  for (const raw of [null, '{', 'true', 'null', '{"seen":"true","version":1}', '{"seen":true,"version":2}', '{"seen":false,"version":1}']) {
    test(`missing or invalid marker remains eligible: ${raw}`, () => {
      expect(new TutorialPreference({ getItem: () => raw, setItem() {} }).hasSeen).toBe(false);
    });
  }
  test('entry does not write; finish/skip writes once and survives a new instance', () => {
    let raw: string | null = null; const writes: string[] = [];
    const storage = { getItem: (key: string) => { expect(key).toBe(TUTORIAL_STORAGE_KEY); return raw; }, setItem: (key: string, value: string) => { writes.push(key); raw = value; } };
    const preference = new TutorialPreference(storage);
    expect(preference.hasSeen).toBe(false); expect(writes).toHaveLength(0);
    expect(new TutorialPreference(storage).hasSeen).toBe(false); // Interrupted tutorial retries.
    expect(preference.markSeen()).toBe(true); expect(preference.markSeen()).toBe(true);
    expect(writes).toEqual([TUTORIAL_STORAGE_KEY]);
    expect(JSON.parse(raw!)).toEqual({ version: 1, seen: true });
    expect(new TutorialPreference(storage).hasSeen).toBe(true);
  });
  test('denied storage is session-only, nonthrowing, and eligible again after reload', () => {
    const denied = { getItem() { throw Error('denied'); }, setItem() { throw Error('denied'); } };
    const preference = new TutorialPreference(denied);
    expect(preference.markSeen()).toBe(false); expect(preference.hasSeen).toBe(true);
    expect(preference.markSeen()).toBe(false); expect(new TutorialPreference(denied).hasSeen).toBe(false);
    expect(new TutorialPreference(null).markSeen()).toBe(false);
  });
  test('only fresh campaign briefing is eligible, never online, menus, pause, or live play', () => {
    expect(shouldShowFirstPlayTutorial(false, 'briefing', false)).toBe(true);
    expect(shouldShowFirstPlayTutorial(true, 'briefing', false)).toBe(false);
    for (const state of ['briefing', 'playing', 'paused', 'other'] as const) {
      expect(shouldShowFirstPlayTutorial(false, state, true)).toBe(false);
      if (state !== 'briefing') expect(shouldShowFirstPlayTutorial(false, state, false)).toBe(false);
    }
  });
});

describe('binding-aware tutorial model', () => {
  const keys = { ...DEFAULT_KEYS, up: 'ArrowUp', shoot: 'Enter', slash: 'KeyJ', parry: 'KeyK', dash: 'ControlRight', special: 'KeyL' };
  const mouse = { ...DEFAULT_MOUSE, shoot: 2, slash: 0 };
  test('covers every core action with current keyboard and mouse labels', () => {
    const steps = createTutorialSteps({ keys, mouse, controller: null }, 'keyboard');
    const all = steps.flatMap(step => step.controls);
    expect(all.map(control => control.action)).toEqual(['move', 'aim', 'shoot', 'slash', 'parry', 'dash', 'special']);
    expect(all[0].primary.map(token => token.label)).toEqual(['Up arrow', 'A', 'S', 'D']);
    expect(all[2].primary[0].label).toBe('Enter'); expect(all[2].reference![0].label).toBe('Right mouse');
    expect(all[3].primary[0].label).toBe('J'); expect(all[4].primary[0].label).toBe('K');
    expect(all[5].primary[0].label).toBe('ControlRight'); expect(all[6].primary[0].label).toBe('L');
    const pointer = createTutorialSteps({ keys, mouse, controller: null }, 'mouse')[1].controls[0];
    expect(pointer.primary[0].label).toBe('Right mouse'); expect(pointer.reference![0].label).toBe('Enter');
  });
  test('controller detection uses supported profiles, reported-family heuristics and actual axes/buttons', () => {
    const controls = normalizeControls(null);
    const pad = { id: 'Sony DualSense', mapping: '', connected: true, index: 0, axes: [], buttons: [] };
    expect(tutorialController(pad, controls)).toBeNull();
    const profile = defaultProfile(); profile.axes = [4, 5, 2, 3]; profile.buttons.shoot = 8;
    controls.profiles[padKey(pad.id, pad.mapping)] = profile;
    const controller = tutorialController(pad, controls)!;
    const steps = createTutorialSteps({ keys, mouse, controller }, 'controller');
    expect(steps[0].controls[0].primary[0].label).toBe('Axes 4 / 5');
    expect(steps[0].controls[1].primary[0].label).toBe('Right stick');
    expect(steps[1].controls[0].primary[0].label).toBe('Button 9');
    expect(steps[1].controls[1].primary[0].label).toBe('Square');
    expect(tutorialController({ ...pad, connected: false }, controls)).toBeNull();
  });
  test('device choice is a hint, with explicit touch and controller alternatives', () => {
    expect(chooseTutorialDevice({ controller: true, coarse: false, lastInteraction: 'mouse' })).toBe('controller');
    expect(chooseTutorialDevice({ controller: false, coarse: true, lastInteraction: null })).toBe('touch');
    expect(chooseTutorialDevice({ controller: false, coarse: false, lastInteraction: 'mouse' })).toBe('mouse');
    expect(chooseTutorialDevice({ controller: false, coarse: false, lastInteraction: 'keyboard' })).toBe('keyboard');
  });
});
