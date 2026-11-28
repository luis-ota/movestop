import { describe, expect, test } from 'bun:test';
import { ACTIONS, DEFAULT_KEYS, mappedKey, normalizeSettings } from '../src/game/settings';
import { defaultSave } from '../src/game/save';

describe('accessibility settings normalization', () => {
  test('legacy and malformed settings use independent defaults', () => {
    expect(normalizeSettings(undefined)).toEqual({ reducedMotion: false, keys: DEFAULT_KEYS });
    expect(normalizeSettings({ reducedMotion: 'true', keys: null }).reducedMotion).toBe(false);
    const save = defaultSave();
    save.accessibility.keys.up = 'KeyZ';
    expect(defaultSave().accessibility.keys.up).toBe('KeyW');
  });

  test('accepts valid remaps and complete swaps', () => {
    const keys = { ...DEFAULT_KEYS, up: 'KeyS', down: 'KeyW' };
    expect(normalizeSettings({ reducedMotion: true, keys })).toEqual({ reducedMotion: true, keys });
    expect(normalizeSettings({ keys: { up: 'KeyZ' } }).keys.up).toBe('KeyZ');
  });

  test('rejects unknown and duplicate keys without losing actions', () => {
    const settings = normalizeSettings({ keys: { up: 'Escape', down: 'KeyA', left: 'KeyZ', right: 'KeyZ' } });
    expect(settings.keys.up).toBe('KeyW');
    expect(settings.keys.down).toBe('KeyS');
    expect(new Set(ACTIONS.map((action) => settings.keys[action])).size).toBe(ACTIONS.length);
  });

  test('maps new keys and suppresses old bindings without disabling default aliases', () => {
    const keys = { ...DEFAULT_KEYS, up: 'KeyZ' };
    expect(mappedKey('KeyZ', keys)).toBe('KeyW');
    expect(mappedKey('KeyW', keys)).toBeNull();
    expect(mappedKey('ArrowUp', keys)).toBeNull();
    expect(mappedKey('KeyQ', keys)).toBe('KeyQ');
    expect(mappedKey('Escape', keys)).toBe('Escape');
  });
});
