import { expect, test } from 'bun:test';
import { UI } from '../src/ui/ui';
import { bindTouch } from '../src/ui/touch-hud';
import { TouchFireSources } from '../src/ui/mobile-controls';

test('actual touch pad release, cancel and UI reset explicitly release aim', () => {
  const handlers = new Map<string, (event: any) => void>();
  const element = {
    classList: { add: () => {}, remove: () => {} },
    setPointerCapture: () => {},
    addEventListener: (name: string, callback: (event: any) => void) => handlers.set(name, callback),
  };
  const ring = { style: { left: '', top: '' }, querySelector: () => ({ style: { transform: '' } }) };
  const mode = { setAttribute() {}, addEventListener() {}, textContent: '' };
  const hint = { textContent: '' };
  const root = {
    querySelector: (selector: string) => selector === '#touch-aim' ? element : selector === '.aim-stick' ? ring : selector === '.touch-fire-mode' ? mode : selector === '.aim-hint' ? hint : null,
    querySelectorAll: () => [],
  };
  const calls: unknown[][] = [];
  const ui = Object.create(UI.prototype) as any;
  Object.assign(ui, { root, dragToFire: false, touchAimId: -1, touchMoveId: -1, actions: {
    touchMove: (...args: unknown[]) => calls.push(['move', ...args]),
    touchAim: (...args: unknown[]) => calls.push(['aim', ...args]),
    touchFire: (...args: unknown[]) => calls.push(['fire', ...args]),
  } });
  ui.touchFireSources = new TouchFireSources((on) => ui.actions.touchFire(on));
  const previous = globalThis.window;
  Object.assign(globalThis, { window: { innerWidth: 1000, innerHeight: 500 } });
  try {
    bindTouch(ui);
    const event = { pointerId: 7, clientX: 700, clientY: 250, preventDefault: () => {}, stopPropagation: () => {} };
    for (const end of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      handlers.get('pointerdown')!(event);
      calls.length = 0;
      handlers.get(end)!(event);
      expect(calls).toEqual([['aim', 0, 0, false]]);
    }
    calls.length = 0;
    ui.resetTouch();
    expect(calls).toEqual([['move', 0, 0], ['fire', false], ['aim', 0, 0, false]]);
  } finally {
    if (previous === undefined) Reflect.deleteProperty(globalThis, 'window');
    else Object.assign(globalThis, { window: previous });
  }
});
