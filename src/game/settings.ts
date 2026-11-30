export const ACTIONS = ['up', 'down', 'left', 'right', 'shoot', 'slash', 'parry', 'dash', 'special'] as const;
export type KeyAction = typeof ACTIONS[number];
export type KeyBindings = Record<KeyAction, string>;
export interface AccessibilitySettings {
  reducedMotion: boolean;
  keys: KeyBindings;
}

export const DEFAULT_KEYS: KeyBindings = {
  up: 'KeyW', down: 'KeyS', left: 'KeyA', right: 'KeyD',
  shoot: 'Space', slash: 'KeyF', parry: 'KeyE', dash: 'ShiftLeft', special: 'KeyR',
};
export const KEY_OPTIONS = [
  ...'ABCDEFGHIJKLNOPQRSTUVWXYZ'.split('').map((letter) => `Key${letter}`),
  ...'0123456789'.split('').map((digit) => `Digit${digit}`),
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'ShiftLeft', 'ShiftRight',
  'ControlLeft', 'ControlRight', 'AltLeft', 'AltRight', 'MetaLeft', 'MetaRight',
  'Tab', 'Enter', 'Backspace', 'CapsLock', 'Backquote', 'Minus', 'Equal', 'BracketLeft', 'BracketRight', 'Backslash', 'Semicolon', 'Quote', 'Comma', 'Period', 'Slash',
  ...Array.from({ length: 10 }, (_, i) => `Numpad${i}`), 'NumpadAdd', 'NumpadSubtract', 'NumpadMultiply', 'NumpadDivide', 'NumpadDecimal', 'NumpadEnter',
  ...Array.from({ length: 24 }, (_, i) => `F${i + 1}`), 'Insert', 'Delete', 'Home', 'End', 'PageUp', 'PageDown', 'Pause', 'PrintScreen', 'ScrollLock', 'NumLock', 'NumpadEqual', 'NumpadComma',
];

const LEGACY_KEYS: Record<string, KeyAction> = {
  ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
  ShiftRight: 'dash', KeyQ: 'parry',
  ...Object.fromEntries(ACTIONS.map((action) => [DEFAULT_KEYS[action], action])),
};

/** Returns the game code, or null when a former binding must be suppressed. */
export function mappedKey(code: string, keys: KeyBindings): string | null {
  const action = ACTIONS.find((item) => keys[item] === code);
  if (action) return DEFAULT_KEYS[action];
  const legacy = LEGACY_KEYS[code];
  return legacy && keys[legacy] !== DEFAULT_KEYS[legacy] ? null : code;
}

/** Canonical gameplay code; undefined means the key is not a gameplay binding. */
export function canonicalGameKey(code: string, keys: KeyBindings): string | null | undefined {
  const action = ACTIONS.find((item) => keys[item] === code);
  if (action) return DEFAULT_KEYS[action];
  const legacy = LEGACY_KEYS[code];
  if (!legacy) return undefined;
  return keys[legacy] === DEFAULT_KEYS[legacy] ? DEFAULT_KEYS[legacy] : null;
}

export function keyLabel(code: string): string {
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  return ({ ArrowUp: 'Up arrow', ArrowDown: 'Down arrow', ArrowLeft: 'Left arrow', ArrowRight: 'Right arrow', Space: 'Space', ShiftLeft: 'Left Shift', ShiftRight: 'Right Shift' } as Record<string, string>)[code] ?? code;
}

export function bindingLabel(action: KeyAction | 'move', keys: KeyBindings): string {
  return action === 'move'
    ? (['up', 'left', 'down', 'right'] as const).map((item) => keyLabel(keys[item])).join(' / ')
    : keyLabel(keys[action]);
}

export function reducedMotionEnabled(local: boolean, system: boolean): boolean {
  return local || system;
}

export function normalizeSettings(value: unknown): AccessibilitySettings {
  const input = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  const raw = input.keys && typeof input.keys === 'object' ? input.keys as Record<string, unknown> : {};
  const keys = { ...DEFAULT_KEYS };
  // Reserve defaults for missing actions first, so malformed or duplicate input never removes an action.
  const valid = ACTIONS.filter((action) => typeof raw[action] === 'string' && KEY_OPTIONS.includes(raw[action] as string));
  if (valid.length === ACTIONS.length && new Set(valid.map((action) => raw[action])).size === ACTIONS.length) {
    for (const action of ACTIONS) keys[action] = raw[action] as string;
    return { reducedMotion: input.reducedMotion === true, keys };
  }
  for (const action of valid) {
    const code = raw[action] as string;
    if (!ACTIONS.some((other) => other !== action && keys[other] === code)) keys[action] = code;
  }
  return { reducedMotion: input.reducedMotion === true, keys };
}
