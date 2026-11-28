import { mappedKey, type KeyBindings } from './settings';

/** Adapt physical codes at the window boundary without changing gameplay authority. */
export function installKeyboardMapping(
  target: Window,
  isActive: () => boolean,
  getKeys: () => KeyBindings,
  makeEvent: (type: string, init: KeyboardEventInit) => KeyboardEvent = (type, init) => new KeyboardEvent(type, init),
): void {
  const generated = new WeakSet<KeyboardEvent>();
  const held = new Map<string, string | null>();
  target.addEventListener('blur', () => held.clear());
  for (const type of ['keydown', 'keyup'] as const) {
    target.addEventListener(type, (event: KeyboardEvent) => {
      if (generated.has(event)) return;
      const previous = held.get(event.code);
      const release = type === 'keyup' && held.has(event.code);
      if (!release && (!isActive() || event.ctrlKey || event.altKey || event.metaKey)) return;
      const element = event.target as HTMLElement | null;
      if (!release && (element?.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(element?.tagName ?? ''))) return;
      const code = release ? previous! : mappedKey(event.code, getKeys());
      if (type === 'keydown' && code !== event.code) held.set(event.code, code);
      if (type === 'keyup') held.delete(event.code);
      if (code === event.code) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (code) {
        const translated = makeEvent(type, { code, key: event.key, repeat: event.repeat, bubbles: true, cancelable: true });
        generated.add(translated);
        target.dispatchEvent(translated);
      }
    }, true);
  }
}
