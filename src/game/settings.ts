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
  'Enter', 'Backspace', 'CapsLock', 'Backquote', 'Minus', 'Equal', 'BracketLeft', 'BracketRight', 'Backslash', 'Semicolon', 'Quote', 'Comma', 'Period', 'Slash',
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
  const candidates = ACTIONS.map((action) => raw[action]);
  const keys: Partial<KeyBindings> = {};
  const used = new Set<string>();
  const assign = (action: KeyAction, code: string) => {
    keys[action] = code;
    used.add(code);
  };
  // Preserve unambiguous saved bindings before considering any defaults, including swaps.
  for (const action of ACTIONS) {
    const code = raw[action];
    if (typeof code === 'string' && KEY_OPTIONS.includes(code) && candidates.indexOf(code) === candidates.lastIndexOf(code)) {
      assign(action, code);
    }
  }
  // Keep as many remaining defaults as possible before assigning any spare keys.
  for (const action of ACTIONS) {
    if (!keys[action] && !used.has(DEFAULT_KEYS[action])) assign(action, DEFAULT_KEYS[action]);
  }
  for (const action of ACTIONS) {
    if (!keys[action]) assign(action, KEY_OPTIONS.find((code) => !used.has(code))!);
  }
  return { reducedMotion: input.reducedMotion === true, keys: keys as KeyBindings };
}
