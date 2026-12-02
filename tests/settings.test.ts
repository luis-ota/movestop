import { describe, expect, test } from 'bun:test';
import { ACTIONS, DEFAULT_KEYS, KEY_OPTIONS, bindingLabel, mappedKey, normalizeSettings, reducedMotionEnabled } from '../src/game/settings';
import { updateBindingHints } from '../src/ui/binding-hints';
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

  test('reserves M for mute, including in persisted settings', () => {
    expect(KEY_OPTIONS).not.toContain('KeyM');
    expect(normalizeSettings({ keys: { ...DEFAULT_KEYS, slash: 'KeyM' } }).keys.slash).toBe('KeyF');
  });

  test('reserves Tab for focus navigation and recovers persisted Tab bindings', () => {
    expect(KEY_OPTIONS).not.toContain('Tab');
    const keys = normalizeSettings({ keys: { ...DEFAULT_KEYS, shoot: 'Tab', slash: 'KeyZ' } }).keys;
    expect(keys.shoot).toBe('Space');
    expect(keys.slash).toBe('KeyZ');
  });

  test('maps new keys and suppresses old bindings without disabling default aliases', () => {
    const keys = { ...DEFAULT_KEYS, up: 'KeyZ' };
    expect(mappedKey('KeyZ', keys)).toBe('KeyW');
    expect(mappedKey('KeyW', keys)).toBeNull();
    expect(mappedKey('ArrowUp', keys)).toBeNull();
    expect(mappedKey('KeyQ', keys)).toBe('KeyQ');
    expect(mappedKey('Escape', keys)).toBe('Escape');
  });

  test('formats labels and writes them as text rather than markup', () => {
    const keys = { ...DEFAULT_KEYS, up: 'ArrowUp', slash: '<img>' };
    expect(bindingLabel('move', keys)).toBe('Up arrow / A / S / D');
    const element = { dataset: { binding: 'slash' }, textContent: '', innerHTML: 'unchanged' };
    const root = { querySelectorAll: () => [element] } as unknown as ParentNode;
    updateBindingHints(root, keys);
    expect(element.textContent).toBe('<img>');
    expect(element.innerHTML).toBe('unchanged');
  });

  test('either the local or system preference enables reduced motion', () => {
    expect(reducedMotionEnabled(false, false)).toBe(false);
    expect(reducedMotionEnabled(true, false)).toBe(true);
    expect(reducedMotionEnabled(false, true)).toBe(true);
  });
});
