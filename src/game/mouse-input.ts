import { COMBAT_ACTIONS, type CombatAction, type CombatBindings } from './control-preferences';

/** One mouse adapter for campaign and duel. Releases retain the binding used on press. */
export function installMouseInput(target: Window, canvas: HTMLCanvasElement, active: () => boolean, bindings: () => CombatBindings, sink: {
  aim(x: number, y: number): void; fire(on: boolean): void; action(action: Exclude<CombatAction, 'shoot'>): void;
}): { release(): void } {
  const held = new Map<number, CombatAction>();
  const release = () => { if ([...held.values()].includes('shoot')) sink.fire(false); held.clear(); };
  canvas.addEventListener('contextmenu', e => { if (active()) e.preventDefault(); });
  target.addEventListener('pointerdown', e => {
    if (e.pointerType === 'touch' || e.target !== canvas || !active() || held.has(e.button)) return;
    const action = COMBAT_ACTIONS.find(a => bindings()[a] === e.button);
    if (!action) return;
    e.preventDefault(); held.set(e.button, action); sink.aim(e.clientX, e.clientY);
    if (action === 'shoot') sink.fire(true); else sink.action(action);
  });
  target.addEventListener('pointerup', e => {
    if (e.pointerType === 'touch') return;
    const action = held.get(e.button); held.delete(e.button);
    if (action === 'shoot') sink.fire(false);
  });
  target.addEventListener('pointercancel', release);
  target.addEventListener('blur', release);
  return { release };
}
