import { canonicalGameKey, type KeyBindings } from './settings';
import { ignoreKeyDown, isInteractiveEvent } from './keyboard-context';

/** Adapt physical codes at the window boundary without changing gameplay authority. */
export function installKeyboardMapping(
  target: Window,
  getMode: () => string | boolean,
  getKeys: () => KeyBindings,
  makeEvent: (type: string, init: KeyboardEventInit) => KeyboardEvent = (type, init) => new KeyboardEvent(type, init),
  fire?: (on: boolean) => void,
): { release: () => void } {
  const generated = new WeakSet<KeyboardEvent>();
  const held = new Map<string, string | null>();
  const counts = new Map<string, number>();
  const blocked = new Set<string>();
  let mode = getMode();
  const dispatch = (type: 'keydown' | 'keyup', code: string): void => {
    if (code === 'Space' && fire) { fire(type === 'keydown'); return; }
    const translated = makeEvent(type, { code, bubbles: true, cancelable: true });
    generated.add(translated);
    target.dispatchEvent(translated);
  };
  const release = (): void => {
    for (const code of counts.keys()) dispatch('keyup', code);
    for (const code of held.keys()) blocked.add(code);
    held.clear();
    counts.clear();
  };
  target.addEventListener('blur', release);
  target.addEventListener('focusin', release);
  for (const type of ['keydown', 'keyup'] as const) {
    target.addEventListener(type, (event: KeyboardEvent) => {
      if (generated.has(event)) return;
      const currentMode = getMode();
      if (currentMode !== mode) { release(); mode = currentMode; }
      const physical = event.code;
      const interactive = isInteractiveEvent(event);
      if (type === 'keyup') {
        if (interactive) {
          if (held.size) release();
          blocked.delete(physical);
          return;
        }
        if (blocked.delete(physical)) { event.stopImmediatePropagation(); return; }
        if (!held.has(physical)) {
          if (canonicalGameKey(physical, getKeys()) !== undefined) event.stopImmediatePropagation();
          return;
        }
        const code = held.get(physical)!;
        held.delete(physical);
        event.preventDefault();
        event.stopImmediatePropagation();
        if (code) {
          const count = (counts.get(code) ?? 1) - 1;
          if (count === 0) { counts.delete(code); dispatch('keyup', code); }
          else counts.set(code, count);
        }
        return;
      }
      if (interactive) {
        if (held.size) release();
        return;
      }
      if (blocked.has(physical)) {
        if (event.repeat) { event.stopImmediatePropagation(); return; }
        blocked.delete(physical);
      }
      // Never reinterpret a held key after settings, focus, or modifiers change.
      if (held.has(physical)) { event.stopImmediatePropagation(); return; }
      if (!currentMode) return;
      const code = canonicalGameKey(physical, getKeys());
      if (event.repeat && code !== undefined) { event.stopImmediatePropagation(); return; }
      const modifierItself = /^(Control|Alt|Meta)(Left|Right)$/.test(physical) &&
        !(event.ctrlKey && !physical.startsWith('Control')) && !(event.altKey && !physical.startsWith('Alt')) && !(event.metaKey && !physical.startsWith('Meta'));
      if (ignoreKeyDown(event) && !modifierItself) {
        // Do not start gameplay, but leave browser shortcuts intact.
        if (code !== undefined) event.stopImmediatePropagation();
        return;
      }
      if (code === undefined) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      held.set(physical, code);
      if (code) {
        const count = counts.get(code) ?? 0;
        counts.set(code, count + 1);
        if (count === 0) dispatch('keydown', code);
      }
    }, true);
  }
  return { release };
}
