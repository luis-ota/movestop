import { expect, test } from 'bun:test';
import { EMPTY_FIRE_TRACE } from './support/level-one-completion';
import { assertBrowserProjectileDeath, historicalFullStickInputs, historicalNoFireInputs } from './support/level-one-death';
import { interleaveLevelOne, LEVEL_ONE_LOAD_LIMITS } from './support/level-one-load';
import { capturePrototype } from './support/level-one-trace';

test('concurrent offline attempts reproduce solo checkpoints', () => {
  const inputs = historicalNoFireInputs();
  expect(inputs).toHaveLength(434);
  expect(inputs.every(input => !input.fire && Math.hypot(input.moveX, input.moveZ) <= 1 + 1e-12)).toBe(true);
  const noFire = interleaveLevelOne([inputs]).results[0];
  expect(noFire).toMatchObject({ ticks: 434, outcome: null });
  const dry = interleaveLevelOne([EMPTY_FIRE_TRACE]).results[0];
  expect(interleaveLevelOne([inputs, EMPTY_FIRE_TRACE, inputs]).results).toEqual([noFire, dry, noFire]);
  expect(interleaveLevelOne([EMPTY_FIRE_TRACE, inputs]).results).toEqual([dry, noFire]);
});

test('offline workload rejects unbounded input and attempt counts before running', () => {
  expect(() => interleaveLevelOne([])).toThrow(RangeError);
  expect(() => interleaveLevelOne([[]])).toThrow(RangeError);
  expect(() => interleaveLevelOne(Array(LEVEL_ONE_LOAD_LIMITS.attempts + 1).fill(EMPTY_FIRE_TRACE))).toThrow(RangeError);
  expect(() => interleaveLevelOne([Array(LEVEL_ONE_LOAD_LIMITS.ticks + 1).fill(EMPTY_FIRE_TRACE[0])])).toThrow(RangeError);
});

test('the browser death guard requires zero HP and one lethal projectile observation at the terminal tick', () => {
  // Exercise the guard only; synthetic observations do not constitute browser proof.
  const { samples: unfinished } = capturePrototype(historicalNoFireInputs());
  const end = unfinished.at(-1)!;
  const last = { ...end, outcome: 'death', player: { ...end.player, hp: 0 } };
  const samples = [...unfinished.slice(0, -1), last];
  const projectile = { source: 'enemy-projectile', tick: last.tick } as const;
  expect(() => assertBrowserProjectileDeath(samples, [projectile])).not.toThrow();
  expect(() => assertBrowserProjectileDeath(unfinished, [])).toThrow('browser death with zero HP');
  expect(() => assertBrowserProjectileDeath([{ ...last, player: { ...last.player, hp: 1 } }], [projectile]))
    .toThrow('browser death with zero HP');
  expect(() => assertBrowserProjectileDeath(samples, [])).toThrow('lethal browser damage transition');
  expect(() => assertBrowserProjectileDeath(samples, [{ ...projectile, source: 'other' }]))
    .toThrow('lethal browser damage transition');
  expect(() => assertBrowserProjectileDeath(samples, [{ ...projectile, tick: last.tick - 1 }]))
    .toThrow('lethal browser damage transition');
});

test('the frozen no-fire trace matches the recorded browser dead-zone checkpoint', () => {
  const inputs = historicalNoFireInputs();
  expect(new Bun.CryptoHasher('sha256').update(JSON.stringify(inputs)).digest('hex'))
    .toBe('2d004c227507b04d7fa90cb47a53583c95fd6ceebd12f1be62104caeb05133ec');
  expect(Math.hypot(inputs[273].moveX, inputs[273].moveZ)).toBeGreaterThan(0.12);
  expect(Math.hypot(inputs[274].moveX, inputs[274].moveZ)).toBeLessThan(0.12);
  const { samples } = capturePrototype(inputs);
  expect(samples[274].worldSeconds).toBeCloseTo(4.467800074959843, 12);
  expect(samples[275].worldSeconds).toBeCloseTo(4.482145207900261, 12);
  expect(samples[275].player.z).toBeCloseTo(-4.126282582348923, 12);
  expect(samples[275].projectiles[0].life).toBeCloseTo(2.418988200393103, 12);
  expect(samples.at(-1)).toMatchObject({ tick: 434, outcome: null, player: { hp: 1 } });
  expect(samples.at(-1)!.worldSeconds).toBeCloseTo(4.570245686884609, 12);
});

test('the frozen full-stick candidate reproduces the browser friendly-fire checkpoint, not a clear or defeat', () => {
  const inputs = historicalFullStickInputs();
  expect(new Bun.CryptoHasher('sha256').update(JSON.stringify(inputs)).digest('hex'))
    .toBe('3214ff4ac1060c981f219755dd17d84be5502493ebd7e260b18b695234ccfccc');
  expect(inputs).toHaveLength(434);
  expect(inputs.every(input => !input.fire && Math.abs(input.moveX) <= 1 && Math.abs(input.moveZ) <= 1 &&
    Math.abs(Math.hypot(input.moveX, input.moveZ) - 1) < 1e-12)).toBe(true);
  const replay = capturePrototype(inputs);
  expect(replay.samples[432]).toMatchObject({ kills: 0, enemyShots: 2, player: { hp: 1, ammo: 9 } });
  const hit = replay.samples[433];
  expect(hit).toMatchObject({ kills: 1, playerShots: 0, enemyShots: 1, player: { hp: 1, ammo: 9 } });
  expect(hit.enemies).toHaveLength(1);
  expect(hit.enemies[0].x).toBeCloseTo(3.4314209087999568, 12);
  expect(hit.projectiles[0].x).toBeCloseTo(0.32108601974081247, 12);
  expect(replay.samples.at(-1)).toMatchObject({ tick: 434, kills: 1, enemyShots: 1, outcome: null, player: { hp: 1 } });
  expect(replay.samples.at(-1)?.enemies).toHaveLength(1);
  expect(replay.outcome).toBeNull();
});
