import { expect, test } from 'bun:test';
import { EMPTY_FIRE_TRACE } from './support/level-one-completion';
import { assertBrowserProjectileDeath, levelOneDeathInputs } from './support/level-one-death';
import { interleaveLevelOne, LEVEL_ONE_LOAD_LIMITS } from './support/level-one-load';
import { capturePrototype } from './support/level-one-trace';

test('concurrent offline attempts reproduce solo checkpoints and fail without a score', () => {
  const inputs = levelOneDeathInputs();
  expect(inputs).toHaveLength(434);
  expect(inputs.every(input => !input.fire && Math.hypot(input.moveX, input.moveZ) <= 1 + 1e-12)).toBe(true);
  const death = interleaveLevelOne([[...inputs, ...EMPTY_FIRE_TRACE]]).results[0];
  expect(death).toMatchObject({ ticks: 434, outcome: { kind: 'death', ticks: 434 } });
  expect(death.outcome).not.toHaveProperty('stars');
  const dry = interleaveLevelOne([EMPTY_FIRE_TRACE]).results[0];
  expect(interleaveLevelOne([inputs, EMPTY_FIRE_TRACE, inputs]).results).toEqual([death, dry, death]);
  expect(interleaveLevelOne([EMPTY_FIRE_TRACE, inputs]).results).toEqual([dry, death]);
});

test('offline workload rejects unbounded input and attempt counts before running', () => {
  expect(() => interleaveLevelOne([])).toThrow(RangeError);
  expect(() => interleaveLevelOne([[]])).toThrow(RangeError);
  expect(() => interleaveLevelOne(Array(LEVEL_ONE_LOAD_LIMITS.attempts + 1).fill(EMPTY_FIRE_TRACE))).toThrow(RangeError);
  expect(() => interleaveLevelOne([Array(LEVEL_ONE_LOAD_LIMITS.ticks + 1).fill(EMPTY_FIRE_TRACE[0])])).toThrow(RangeError);
});

test('the browser death guard requires zero HP and one lethal projectile observation at the terminal tick', () => {
  // Exercise the guard only; synthetic observations do not constitute browser proof.
  const { samples } = capturePrototype(levelOneDeathInputs());
  const last = samples.at(-1)!;
  const projectile = { source: 'enemy-projectile', tick: last.tick } as const;
  expect(() => assertBrowserProjectileDeath(samples, [projectile])).not.toThrow();
  expect(() => assertBrowserProjectileDeath(samples.slice(0, -1), [])).toThrow('browser death with zero HP');
  expect(() => assertBrowserProjectileDeath([{ ...last, player: { ...last.player, hp: 1 } }], [projectile]))
    .toThrow('browser death with zero HP');
  expect(() => assertBrowserProjectileDeath(samples, [])).toThrow('lethal browser damage transition');
  expect(() => assertBrowserProjectileDeath(samples, [{ ...projectile, source: 'other' }]))
    .toThrow('lethal browser damage transition');
  expect(() => assertBrowserProjectileDeath(samples, [{ ...projectile, tick: last.tick - 1 }]))
    .toThrow('lethal browser damage transition');
});
