import { describe, expect, test } from 'bun:test';
import { sampleController, type ControllerPad } from '../src/game/controller-input';

function pad(axes = [0, 0, 0, 0], pressed: number[] = [], index = 0): ControllerPad {
  return { index, connected: true, mapping: 'standard', axes, buttons: Array.from({ length: 16 }, (_, i) => ({ pressed: pressed.includes(i), value: pressed.includes(i) ? 1 : 0 })) };
}

describe('controller input', () => {
  test('applies a radial deadzone and bounds movement and aim', () => {
    const idle = sampleController([pad([0.1, 0.1, 0.2, 0])]);
    expect(idle.move).toEqual({ x: 0, z: 0 });
    expect(idle.aim).toEqual({ x: 0, z: 0 });
    const active = sampleController([pad([1, 1, 0, -1])]);
    expect(Math.hypot(active.move.x, active.move.z)).toBeCloseTo(1);
    expect(active.aim.z).toBe(-1);
    expect(sampleController([pad([0.6, 0, NaN, 0])]).move.x).toBeCloseTo(0.5);
  });

  test('fires continuously while discrete actions trigger once per press', () => {
    const first = sampleController([pad([], [0, 2, 3, 4, 7])]);
    expect([first.fire, first.slash, first.parry, first.dash, first.special]).toEqual([true, true, true, true, true]);
    const held = sampleController([pad([], [0, 2, 3, 4, 7])], first);
    expect([held.fire, held.slash, held.parry, held.dash, held.special]).toEqual([true, false, false, false, false]);
    const released = sampleController([pad()], held);
    const again = sampleController([pad([], [2])], released);
    expect(again.slash).toBe(true);
    expect(again.fire).toBe(false);
  });

  test('absent, disconnected and nonstandard pads release all input', () => {
    const previous = sampleController([pad([1, 0, 1, 0], [7, 2])]);
    for (const pads of [[], [null], [{ ...pad(), connected: false }], [{ ...pad(), mapping: '' }]]) {
      const state = sampleController(pads, previous);
      expect(state.index).toBeNull();
      expect(state.move).toEqual({ x: 0, z: 0 });
      expect(state.fire).toBe(false);
      expect(state.slash).toBe(false);
    }
  });

  test('keeps one controller selected and treats simultaneous buttons independently', () => {
    const first = sampleController([pad([], [2], 1)]);
    const second = sampleController([pad([], [4], 0), pad([], [2, 4], 1)], first);
    expect(second.index).toBe(1);
    expect(second.slash).toBe(false);
    expect(second.parry).toBe(true);
    const replacement = sampleController([pad([], [2], 0)], second);
    expect(replacement.slash).toBe(true);
  });
});
