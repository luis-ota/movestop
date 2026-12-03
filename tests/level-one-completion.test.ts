import { expect, test } from 'bun:test';
import { arenaCollider } from '../src/game/arena-colliders';
import { NavGrid } from '../src/game/navigation';
import { assertEmptyFireTrace, completionIntent, completionReport, EMPTY_FIRE_TRACE } from './support/level-one-completion';
import { canonicalLevelOneTrace, capturePrototype, type TraceSample } from './support/level-one-trace';

const initial = (): TraceSample => capturePrototype([]).samples[0];

test('completion controller emits normalized movement and aims without firing through cover', () => {
  const state = initial();
  state.enemies = [{ ...state.enemies[0], x: state.player.x + 2, z: state.player.z }];
  const before = structuredClone(state);
  const nav = new NavGrid(33, 29);
  const visible = completionIntent(state, [], nav);
  expect(visible).toMatchObject({ aimX: 1, aimZ: 0, fire: true });
  expect(Math.hypot(visible.moveX, visible.moveZ)).toBeCloseTo(1, 12);
  const wall = arenaCollider('wall', state.player.x + 1, state.player.z);
  const hidden = completionIntent(state, [wall], nav);
  expect(hidden.fire).toBe(false);
  expect(Math.hypot(hidden.moveX, hidden.moveZ)).toBeCloseTo(1, 12);
  expect(state).toEqual(before);
});

test('a real non-terminal prototype replay does not fabricate a score or an agreed verdict', () => {
  const replay = capturePrototype(canonicalLevelOneTrace());
  const result = completionReport(replay.samples, null, replay.samples, replay.outcome);
  expect(result.verdictAgreement).toBe('not comparable: missing terminal verdict');
  expect(result.terminalTickDelta).toBeNull();
  expect(result.rankedProjection).toMatchObject({ browser: null, prototype: null });
  expect(result.prototype).toMatchObject({ lastTick: 687, verdict: null, kills: 0, finalWave: 1,
    terminalTick: null, firstKillTick: null, firstWaveTransitionTick: null, elapsedMsFromTicks: null, starsFromTicks: null });
});

test('the reporter compares terminal verdicts independently from incompatible scoring clocks', () => {
  // Synthetic samples test reporting only, not Game clears or scoring parity.
  const start = initial();
  const kill = { ...start, tick: 60, kills: 1, activeSeconds: 1 };
  const nextWave = { ...kill, tick: 120, wave: 2, kills: 2, activeSeconds: 2 };
  const browserEnd = { ...nextWave, tick: 240, kills: 4, outcome: 'clear', activeSeconds: 4, worldSeconds: 3 };
  const prototypeEnd = { ...browserEnd, tick: 300, activeSeconds: 5, worldSeconds: 3.2 };
  const outcome = { kind: 'clear', ticks: 300, elapsedMs: 5000, stars: 3 } as const;
  const result = completionReport([start, kill, nextWave, browserEnd], 3, [start, kill, nextWave, prototypeEnd], outcome);
  expect(result.verdictAgreement).toBe('same terminal verdict');
  expect(result.terminalTickDelta).toBe(-60);
  expect(result.scoring).toStartWith('not comparable');
  expect(result.rankedProjection).toMatchObject({ agreement: 'different projected scores',
    browser: { elapsedMs: 4000, stars: 3 }, prototype: { elapsedMs: 5000, stars: 3 } });
  expect(result.browser).toMatchObject({ terminalTick: 240, firstKillTick: 60, firstWaveTransitionTick: 120,
    worldSeconds: 3, starsFromWorldTime: 3 });
  expect(result.prototype).toMatchObject({ terminalTick: 300, elapsedMsFromTicks: 5000, starsFromTicks: 3 });
  const death = completionReport([start, { ...browserEnd, outcome: 'death' }], null, [start, prototypeEnd], outcome);
  expect(death.verdictAgreement).toBe('different terminal verdicts');
  expect(death.browser.starsFromWorldTime).toBeNull();
  expect(death.rankedProjection.browser).toBeNull();
  const same = completionReport([start, { ...prototypeEnd, worldSeconds: 1, activeSeconds: 99 }], 1,
    [start, prototypeEnd], outcome);
  expect(same.rankedProjection).toMatchObject({ agreement: 'same projected score',
    browser: { elapsedMs: 5000, stars: 3 }, prototype: { elapsedMs: 5000, stars: 3 } });
});

test('stationary held fire exhausts ammunition and observes the dry-fire boundary without scoring', () => {
  const replay = capturePrototype(EMPTY_FIRE_TRACE);
  expect(replay.samples[104].player.ammo).toBe(1);
  expect(replay.samples[105].player.ammo).toBe(0);
  expect(replay.samples.at(-1)).toMatchObject({ tick: 150, wave: 1, kills: 0, outcome: null, player: { ammo: 0 } });
  expect(replay.outcome).toBeNull();
  assertEmptyFireTrace(replay.samples);
});

test('dry-fire validation rejects exhaustion alone, premature terminal results, and missing resets', () => {
  const { samples } = capturePrototype(EMPTY_FIRE_TRACE);
  expect(() => assertEmptyFireTrace(samples.slice(0, 106))).toThrow('Expected all 150 held-fire ticks');
  const earlyDeath = structuredClone(samples);
  earlyDeath[110].outcome = 'death';
  expect(() => assertEmptyFireTrace(earlyDeath)).toThrow('without a terminal result');
  for (const tick of [118, 131, 132]) {
    const missing = structuredClone(samples);
    missing[tick].player.fireCd = NaN;
    expect(() => assertEmptyFireTrace(missing)).toThrow(`cooldown evidence at tick ${tick}`);
  }
  const spawned = structuredClone(samples);
  spawned[118].projectiles.push({ ...spawned[117].projectiles[0] });
  expect(() => assertEmptyFireTrace(spawned)).toThrow('Unexpected projectile');
});
