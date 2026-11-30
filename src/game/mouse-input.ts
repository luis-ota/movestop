import { COMBAT_ACTIONS, type CombatAction, type CombatBindings } from './control-preferences';

/** One mouse adapter for campaign and duel. Releases retain the binding used on press. */
export function installMouseInput(target: Window, canvas: HTMLCanvasElement, active: () => boolean, bindings: () => CombatBindings, sink: {
  aim(x: number, y: number): void; fire(on: boolean): void; action(action: Exclude<CombatAction, 'shoot'>): void; feedback?(action: CombatAction): void;
}): { release(): void } {
  const held = new Map<number, CombatAction>();
  const release = () => { if ([...held.values()].includes('shoot')) sink.fire(false); held.clear(); };
  let lastTouch = -Infinity;
  target.addEventListener('pointerdown', e => { if (e.pointerType === 'touch') lastTouch = Date.now(); }, true);
  target.addEventListener('pointerup', e => { if (e.pointerType === 'touch') lastTouch = Date.now(); }, true);
  const fromTouch = (e: MouseEvent) => {
    const capabilities = (e as MouseEvent & { sourceCapabilities?: { firesTouchEvents?: boolean } | null }).sourceCapabilities;
    return capabilities ? capabilities.firesTouchEvents === true : Date.now() - lastTouch < 800;
  };
  canvas.addEventListener('contextmenu', e => { if (active()) e.preventDefault(); });
  // Unlike pointerdown/up, mouse events fire for every button in a chord.
  target.addEventListener('mousedown', e => {
    if (fromTouch(e) || e.target !== canvas || !active() || held.has(e.button)) return;
    const action = COMBAT_ACTIONS.find(a => bindings()[a] === e.button);
    if (!action) return;
    const firing = [...held.values()].includes('shoot');
    e.preventDefault(); held.set(e.button, action); sink.aim(e.clientX, e.clientY);
    sink.feedback?.(action);
    if (action === 'shoot') { if (!firing) sink.fire(true); } else sink.action(action);
  });
  target.addEventListener('mouseup', e => {
    if (fromTouch(e)) return;
    const action = held.get(e.button); held.delete(e.button);
    if (action === 'shoot' && ![...held.values()].includes('shoot')) sink.fire(false);
  });
  target.addEventListener('pointercancel', e => { if (e.pointerType !== 'touch') release(); });
  target.addEventListener('blur', release);
  return { release };
}
