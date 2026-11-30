import { COMBAT_ACTIONS, type CombatAction, type CombatBindings } from './control-preferences';

/** One mouse adapter for campaign and duel. Releases retain the binding used on press. */
export function installMouseInput(target: Window, canvas: HTMLCanvasElement, active: () => boolean, bindings: () => CombatBindings, sink: {
  aim(x: number, y: number): void; fire(on: boolean): void; action(action: Exclude<CombatAction, 'shoot'>): void; feedback?(action: CombatAction): void;
}): { release(): void } {
  const held = new Map<number, CombatAction>();
  const suppressed = new Set<number>();
  let mouseDownEvidence = false;
  let mouseUpEvidence = false;
  const release = () => { if ([...held.values()].includes('shoot')) sink.fire(false); held.clear(); suppressed.clear(); mouseDownEvidence = false; mouseUpEvidence = false; };
  let lastTouch = -Infinity;
  target.addEventListener('pointerdown', e => { if (e.pointerType === 'touch') lastTouch = Date.now(); else if (e.pointerType === 'mouse') mouseDownEvidence = true; }, true);
  target.addEventListener('pointerup', e => { if (e.pointerType === 'touch') lastTouch = Date.now(); else if (e.pointerType === 'mouse') mouseUpEvidence = true; }, true);
  const touchCapability = (e: MouseEvent): boolean | undefined => {
    const capabilities = (e as MouseEvent & { sourceCapabilities?: { firesTouchEvents?: boolean } | null }).sourceCapabilities;
    return typeof capabilities?.firesTouchEvents === 'boolean' ? capabilities.firesTouchEvents : undefined;
  };
  canvas.addEventListener('contextmenu', e => { if (active()) e.preventDefault(); });
  // Unlike pointerdown/up, mouse events fire for every button in a chord.
  target.addEventListener('mousedown', e => {
    const capability = touchCapability(e);
    const touch = capability === true || (capability === undefined && !mouseDownEvidence && Date.now() - lastTouch < 800);
    mouseDownEvidence = false;
    if (touch) { suppressed.add(e.button); return; }
    suppressed.delete(e.button);
    if (e.target !== canvas || !active() || held.has(e.button)) return;
    const action = COMBAT_ACTIONS.find(a => bindings()[a] === e.button);
    if (!action) return;
    const firing = [...held.values()].includes('shoot');
    e.preventDefault(); held.set(e.button, action); sink.aim(e.clientX, e.clientY);
    sink.feedback?.(action);
    if (action === 'shoot') { if (!firing) sink.fire(true); } else sink.action(action);
  });
  target.addEventListener('mouseup', e => {
    const capability = touchCapability(e);
    const touch = capability === true || (capability === undefined && suppressed.has(e.button) && !mouseUpEvidence);
    mouseUpEvidence = false;
    if (touch) { suppressed.delete(e.button); return; }
    suppressed.delete(e.button);
    const action = held.get(e.button); held.delete(e.button);
    if (action === 'shoot' && ![...held.values()].includes('shoot')) sink.fire(false);
  });
  target.addEventListener('pointercancel', e => { if (e.pointerType !== 'touch') release(); });
  target.addEventListener('blur', release);
  return { release };
}
