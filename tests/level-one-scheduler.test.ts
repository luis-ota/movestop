import { expect, test } from 'bun:test';
import { createLevelOneExperiment } from '../src/game/headless-level-one';
import { LEVEL_ONE_SCORE_RULES } from '../src/game/ranked-level-one-score';
import { deathApproachIntent } from './support/level-one-death';
import { ATTEMPT_LIMITS, createLevelOneScheduler } from './support/level-one-scheduler';

const neutral = { moveX: 0, moveZ: 0, aimX: 0, aimZ: -1, fire: false };
const deadline = (tick: number) => Math.ceil(tick * 1_000_000 / LEVEL_ONE_SCORE_RULES.tickRate);

test('admission, input windows and disconnect are bounded and stale IDs cannot be reused', () => {
  const scheduler = createLevelOneScheduler();
  const ids = Array.from({ length: ATTEMPT_LIMITS.slots }, () => scheduler.admit()!);
  const [id] = ids;
  expect(scheduler.admit()).toBeNull();
  expect(scheduler.offer(id, 0, neutral)).toBe('invalid');
  expect(scheduler.offer(id, 1, { ...neutral, moveX: Infinity })).toBe('invalid');
  expect(scheduler.offer(id, 1, { ...neutral, moveX: 1, moveZ: 1 })).toBe('invalid');
  expect(scheduler.offer(id, 5, neutral)).toBe('ahead');
  for (const tick of [4, 2, 1, 3]) expect(scheduler.offer(id, tick, neutral)).toBe('accepted');
  expect(scheduler.offer(id, 1, { ...neutral, fire: true })).toBe('duplicate');
  expect(scheduler.inspect(id)).toEqual({ ticks: 0, queued: 4 });
  expect(scheduler.pump(deadline(1) - 1)).toEqual([]);
  expect(scheduler.inspect(id)).toEqual({ ticks: 0, queued: 4 });
  expect(scheduler.pump(deadline(1))).toEqual([]);
  expect(scheduler.inspect(id)).toEqual({ ticks: 1, queued: 3 });
  expect(scheduler.offer(id, 1, neutral)).toBe('late');
  expect(scheduler.offer(id, 5, neutral)).toBe('accepted');
  expect(scheduler.disconnect(id)).toEqual({ id, ticks: 1, verdict: 'disconnect', score: null });
  expect(scheduler.disconnect(id)).toBeNull();
  expect(scheduler.admit()).toBeGreaterThan(ids.at(-1)!);
  expect(scheduler.offer(id, 6, neutral)).toBe('inactive');
});

test('two neutral gaps are tolerated, accepted input resets the gap count, and the third aborts', () => {
  const scheduler = createLevelOneScheduler();
  const id = scheduler.admit()!;
  expect(scheduler.offer(id, 3, neutral)).toBe('accepted');
  expect(scheduler.pump(deadline(2))).toEqual([]);
  expect(scheduler.inspect(id)).toEqual({ ticks: 2, queued: 1 });
  expect(scheduler.pump(deadline(3))).toEqual([]);
  expect(scheduler.pump(deadline(5))).toEqual([]);
  expect(scheduler.pump(deadline(6))).toEqual([{ id, ticks: 5, verdict: 'missing-input', score: null }]);
  expect(scheduler.inspect(id)).toBeNull();
});

test('excessive server lag aborts without stepping and an invalid clock leaves attempts untouched', () => {
  const scheduler = createLevelOneScheduler();
  const id = scheduler.admit()!;
  scheduler.offer(id, 1, neutral);
  scheduler.pump(deadline(1));
  scheduler.pump(deadline(1) + 1);
  const newer = scheduler.admit()!;
  expect(() => scheduler.pump(deadline(1) - 1)).toThrow(RangeError);
  expect(() => scheduler.pump(Infinity)).toThrow(RangeError);
  expect(scheduler.inspect(id)).toEqual({ ticks: 1, queued: 0 });
  expect(scheduler.pump(deadline(4))).toEqual([{ id, ticks: 1, verdict: 'clock-lag', score: null }]);
  // Staggered admission owns its own deadlines: the newer slot has 49,999 us
  // elapsed, so it can catch up by two ticks without aborting.
  expect(scheduler.inspect(newer)).toEqual({ ticks: 2, queued: 0 });
});

test('only a real simulator clear projects a score; queued input is copied at admission', () => {
  const scheduler = createLevelOneScheduler();
  const id = scheduler.admit()!;
  const solo = createLevelOneExperiment();
  let finished: ReturnType<typeof scheduler.pump> = [];
  for (let i = 0; i < 800 && !finished.length; i++) {
    const { player, enemies, kills } = solo.snapshot();
    const target = enemies.find(enemy => enemy.hp > 0);
    const dx = target ? target.x - player.x : 0;
    const dz = target ? target.z - player.z : 0;
    const range = Math.hypot(dx, dz);
    const [x, z] = !target ? [0, 0] : i < 95 ? [0, -1] : kills < 3 ? [dx, dz]
      : player.z <= 3 ? [0, 1] : player.x >= -3 ? [-1, 0] : [dx, dz];
    const magnitude = Math.max(1, Math.hypot(x, z));
    const input = { moveX: x / magnitude, moveZ: z / magnitude, aimX: dx / (range || 1), aimZ: dz / (range || 1),
      fire: i >= 95 && range < 2.5 && range > 0.8, elapsedMs: 1, stars: 1 };
    expect(scheduler.offer(id, i + 1, input)).toBe('accepted');
    solo.tick(input);
    Object.assign(input, neutral);
    expect(scheduler.offer(id, i + 1, input)).toBe('duplicate');
    finished = scheduler.pump(deadline(i + 1));
  }
  expect(solo.snapshot().outcome).toEqual({ kind: 'clear', ticks: 661, elapsedMs: 11017, stars: 3 });
  expect(finished).toEqual([{ id, verdict: 'clear', ticks: 661,
    score: { ruleset: 'level-one-active-ticks-v1', elapsedMs: 11017, stars: 3 } }]);
  expect(scheduler.inspect(id)).toBeNull();
  expect(scheduler.pump(deadline(662))).toEqual([]);
});

test('interleaved simulator defeat and timeout emit no score, release slots, and emit once', () => {
  const scheduler = createLevelOneScheduler();
  const death = scheduler.admit()!, timeout = scheduler.admit()!;
  const solo = createLevelOneExperiment();
  const finished = [];
  for (let tick = 1; tick <= LEVEL_ONE_SCORE_RULES.maxTicks; tick++) {
    if (scheduler.inspect(death)) {
      const { player, enemies } = solo.snapshot();
      const input = deathApproachIntent(tick - 1, player, enemies.filter(e => e.hp > 0));
      expect(scheduler.offer(death, tick, input)).toBe('accepted');
      solo.tick(input);
    }
    expect(scheduler.offer(timeout, tick, { ...neutral, kind: 'clear', elapsedMs: 1, stars: 3 })).toBe('accepted');
    finished.push(...scheduler.pump(deadline(tick)));
  }
  expect(solo.snapshot().outcome).toEqual({ kind: 'death', ticks: 390 });
  expect(finished).toEqual([
    { id: death, verdict: 'death', ticks: 390, score: null },
    { id: timeout, verdict: 'timeout', ticks: 3600, score: null },
  ]);
  expect(scheduler.inspect(death)).toBeNull();
  expect(scheduler.inspect(timeout)).toBeNull();
  expect(scheduler.pump(deadline(3601))).toEqual([]);
});
