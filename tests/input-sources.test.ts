import { expect, test } from 'bun:test';
import { ControllerInput, type ControllerPad } from '../src/game/controller-input';
import { InputSources, type InputVector } from '../src/game/input-sources';

function pad(axes = [0, 0, 0, 0], buttons: number[] = []): ControllerPad {
  return { index: 0, connected: true, mapping: 'standard', axes, buttons: Array.from({ length: 16 }, (_, i) => ({ pressed: buttons.includes(i), value: buttons.includes(i) ? 1 : 0 })) };
}

function setup() {
  const output: { move: InputVector; aim: InputVector | null; fire: boolean; actions: string[]; fireEvents: boolean[] } = {
    move: { x: 0, z: 0 }, aim: null, fire: false, actions: [], fireEvents: [],
  };
  const sources = new InputSources({
    move: (v) => { output.move = v; },
    aim: (v) => { output.aim = v; },
    fire: (v) => { output.fire = v; output.fireEvents.push(v); },
  });
  const controller = new ControllerInput({
    move: (x, z) => sources.setMove('controller', x, z),
    aim: (x, z) => sources.setAim('controller', x, z),
    fire: (on) => sources.setFire('controller', on),
    action: (kind) => output.actions.push(kind),
    clear: () => sources.clear('controller'),
  });
  controller.update([pad()]);
  return { sources, controller, output };
}

test('keyboard movement and mouse fire survive controller release and disconnect', () => {
  const { sources, controller, output } = setup();
  sources.setMove('keyboard', 0, -1);
  sources.setFire('mouse', true);
  controller.update([pad([1, 0, 0, 0], [7])]);
  expect(output.move).toEqual({ x: 1, z: 0 });
  controller.update([pad()]);
  expect(output.move).toEqual({ x: 0, z: -1 });
  expect(output.fire).toBe(true);
  controller.update([pad([1, 0, 0, 0], [7])]);
  controller.update([]);
  expect(output.move).toEqual({ x: 0, z: -1 });
  expect(output.fireEvents).toEqual([true]);
  sources.setFire('mouse', false);
  expect(output.fire).toBe(false);
});

test('touch and controller compose movement, aim and firing independently', () => {
  const { sources, controller, output } = setup();
  sources.setMove('touch', 0, 1);
  sources.setAim('touch', 0, 1);
  sources.setFire('touch', true);
  controller.update([pad([1, 0, 1, 0], [7])]);
  expect(output.move).toEqual({ x: 0, z: 1 });
  expect(output.aim).toEqual({ x: 1, z: 0 });
  controller.update([pad()]);
  expect(output.aim).toEqual({ x: 0, z: 1 });
  expect(output.fire).toBe(true);
  sources.clear('touch');
  expect(output.move).toEqual({ x: 0, z: 0 });
  expect(output.fire).toBe(false);
});

test('suspend clears immediately and held actions need release after rearm', () => {
  const { controller, output } = setup();
  controller.update([pad([1, 0, 0, 0], [0, 2, 3, 4, 7])]);
  expect(output.actions).toEqual(['slash', 'parry', 'dash', 'special']);
  controller.suspend();
  expect(output.move).toEqual({ x: 0, z: 0 });
  expect(output.fire).toBe(false);
  controller.update([]);
  controller.update([pad([0, 0, 0, 0], [0, 2, 3, 4])]);
  expect(output.actions).toHaveLength(4);
  controller.update([pad()]);
  controller.update([pad([], [0, 2, 3, 4])]);
  expect(output.actions).toHaveLength(8);
});
