import { expect, test } from 'bun:test';
import { createDuelForfeit } from '../src/ui/duel-forfeit';

test('forfeit requires confirmation and resets its English label after timeout', () => {
  const originalDocument = globalThis.document;
  const originalWindow = globalThis.window;
  let click = () => {};
  let timeout = () => {};
  let cleared = false;
  let confirmations = 0;
  const classes = new Set<string>();
  const button = {
    type: '', className: '', textContent: '',
    classList: { add: (name: string) => classes.add(name), remove: (name: string) => classes.delete(name) },
    addEventListener: (_event: string, handler: () => void) => { click = handler; },
  };
  Object.assign(globalThis, {
    document: { createElement: () => button },
    window: { setTimeout: (handler: () => void) => { timeout = handler; return 1; }, clearTimeout: () => { cleared = true; } },
  });
  try {
    createDuelForfeit(() => { confirmations++; });
    expect(button.textContent).toBe('Leave');
    click();
    expect(button.textContent).toBe('Confirm leave');
    expect(classes.has('is-armed')).toBe(true);
    expect(confirmations).toBe(0);
    timeout();
    expect(button.textContent).toBe('Leave');
    expect(classes.has('is-armed')).toBe(false);
    click();
    click();
    expect(confirmations).toBe(1);
    expect(cleared).toBe(true);
  } finally {
    Object.assign(globalThis, { document: originalDocument, window: originalWindow });
  }
});
