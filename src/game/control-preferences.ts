export const COMBAT_ACTIONS = ['shoot', 'slash', 'parry', 'dash', 'special'] as const;
export type CombatAction = typeof COMBAT_ACTIONS[number];
export type CombatBindings = Record<CombatAction, number>;
export const DEFAULT_MOUSE: CombatBindings = { shoot: 0, slash: 2, parry: 1, dash: 3, special: 4 };
export const DEFAULT_PAD: CombatBindings = { shoot: 7, slash: 2, parry: 4, dash: 0, special: 3 };
export interface PadProfile { buttons: CombatBindings; axes: [number, number, number, number]; invert: [boolean, boolean, boolean, boolean]; deadzone: number }
export interface ControlPreferences { mouse: CombatBindings; profiles: Record<string, PadProfile> }
const STORAGE_KEY = 'movestop.controls.v1';
export function defaultProfile(): PadProfile { return { buttons: { ...DEFAULT_PAD }, axes: [0, 1, 2, 3], invert: [false, false, false, false], deadzone: 0.2 }; }
function bindings(value: unknown, defaults: CombatBindings, max: number): CombatBindings {
  const raw = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  const result = { ...defaults };
  const valid = COMBAT_ACTIONS.every(a => Number.isInteger(raw[a]) && (raw[a] as number) >= 0 && (raw[a] as number) <= max);
  if (valid && new Set(COMBAT_ACTIONS.map(a => raw[a])).size === COMBAT_ACTIONS.length) for (const a of COMBAT_ACTIONS) result[a] = raw[a] as number;
  return result;
}
export function padKey(id: string, mapping: string): string {
  // Hash device IDs: no user-controlled object keys or persistent raw identifiers.
  let hash = 2166136261;
  for (const c of `${mapping}:${id}`.slice(0, 512)) hash = Math.imul(hash ^ c.charCodeAt(0), 16777619);
  return `pad-${(hash >>> 0).toString(16)}`;
}
export function normalizeControls(value: unknown): ControlPreferences {
  const raw = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  const profiles: Record<string, PadProfile> = Object.create(null);
  const input = raw.profiles && typeof raw.profiles === 'object' ? raw.profiles as Record<string, unknown> : {};
  for (const key of Object.keys(input).filter(k => /^pad-[0-9a-f]{1,8}$/.test(k)).slice(0, 32)) {
    const p = input[key]; if (!p || typeof p !== 'object') continue;
    const v = p as Record<string, unknown>; const base = defaultProfile();
    if (Array.isArray(v.axes) && v.axes.length === 4 && v.axes.every(n => Number.isInteger(n) && n >= 0 && n <= 31)) base.axes = [...v.axes] as PadProfile['axes'];
    if (Array.isArray(v.invert) && v.invert.length === 4 && v.invert.every(n => typeof n === 'boolean')) base.invert = [...v.invert] as PadProfile['invert'];
    if (typeof v.deadzone === 'number' && Number.isFinite(v.deadzone)) base.deadzone = Math.max(0.05, Math.min(0.8, v.deadzone));
    base.buttons = bindings(v.buttons, DEFAULT_PAD, 31); profiles[key] = base;
  }
  return { mouse: bindings(raw.mouse, DEFAULT_MOUSE, 4), profiles };
}
export function loadControls(): ControlPreferences { try { return normalizeControls(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null')); } catch { return normalizeControls(null); } }
export function saveControls(value: ControlPreferences): void { try { localStorage.setItem(STORAGE_KEY, JSON.stringify(value)); } catch { /* In-memory settings still work. */ } }
export function swapBinding(bindings: CombatBindings, action: CombatAction, button: number): void {
  const other = COMBAT_ACTIONS.find(a => a !== action && bindings[a] === button);
  if (other) bindings[other] = bindings[action];
  bindings[action] = button;
}
export function mouseLabel(button: number): string { return ['Left mouse', 'Middle mouse', 'Right mouse', 'Mouse 4', 'Mouse 5'][button] ?? `Mouse ${button + 1}`; }
export function padFamily(id: string): 'xbox' | 'playstation' | 'generic' { return /xbox|xinput/i.test(id) ? 'xbox' : /playstation|dualshock|dualsense|sony/i.test(id) ? 'playstation' : 'generic'; }
export function padLabel(index: number, family: ReturnType<typeof padFamily>): string {
  const names = family === 'playstation' ? ['Cross', 'Circle', 'Square', 'Triangle', 'L1', 'R1', 'L2', 'R2'] : family === 'xbox' ? ['A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT'] : [];
  return names[index] ?? `Button ${index + 1}`;
}
