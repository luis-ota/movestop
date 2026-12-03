import { expect, test } from 'bun:test';
import { campaignStars } from '../src/game/campaign-rules';
import { createLevelOneExperiment, LEVEL_ONE_EXPERIMENT, levelOneMoveIntent, type LevelOneIntent } from '../src/game/headless-level-one';

type Experiment = ReturnType<typeof createLevelOneExperiment>;
type Snapshot = ReturnType<Experiment['snapshot']>;
const idle: LevelOneIntent = { moveX: 0, moveZ: 0, aimX: 0, aimZ: 0, fire: false };

test('movement clamps finite axes before applying the inclusive browser dead zone', () => {
  const below = 0.11999999999999998, above = 0.12000000000000001;
  expect(levelOneMoveIntent(below, 0)).toEqual({ x: 0, z: 0 });
  expect(levelOneMoveIntent(0.12, 0)).toEqual({ x: 0, z: 0 });
  expect(levelOneMoveIntent(above, 0)).toEqual({ x: above, z: 0 });
  const clamped = Math.hypot(1, 0.1);
  expect(levelOneMoveIntent(2, 0.1)).toEqual({ x: 1 / clamped, z: 0.1 / clamped });
  expect(levelOneMoveIntent(-2, 0.1)).toEqual({ x: -1 / clamped, z: 0.1 / clamped });
});

function clearIntent(state: Snapshot): LevelOneIntent {
  const enemy = state.enemies.find(item => item.hp > 0);
  if (!enemy) return idle;
  const dx = enemy.x - state.player.x, dz = enemy.z - state.player.z;
  const range = Math.hypot(dx, dz);
  // Flank the first wall and move around the lower end of the maze to reach
  // the last enemy. Use only aim, movement and fire; no state injection.
  const [moveX, moveZ] = state.tick < 95 ? [0, -1] : state.kills < 3 ? [dx, dz]
    : state.player.z <= 3 ? [0, 1] : state.player.x >= -3 ? [-1, 0] : [dx, dz];
  const magnitude = Math.max(1, Math.hypot(moveX, moveZ));
  return { moveX: moveX / magnitude, moveZ: moveZ / magnitude,
    aimX: dx, aimZ: dz, fire: state.tick >= 95 && range < 2.5 && range > 0.8 };
}

test('movement and aimed shots clear the two real Level 1 waves in the experiment', () => {
  const game = createLevelOneExperiment();
  const inputs: LevelOneIntent[] = [];
  for (let i = 0; i < 800; i++) {
    const input = clearIntent(game.snapshot());
    inputs.push(input);
    if (game.tick(input)) break;
  }
  const result = game.snapshot();
  expect(result.outcome).toEqual({ kind: 'clear', ticks: 661, elapsedMs: 11_017, stars: 3 });
  expect({ wave: result.wave, kills: result.kills, hp: result.player.hp, ammo: result.player.ammo })
    .toEqual({ wave: 2, kills: 4, hp: 1, ammo: 5 });

  // Rendering can sample once, every other tick, or in uneven batches. It
  // cannot advance authoritative ticks or consume the gameplay random stream.
  for (const batches of [[1], [2], [0, 5, 1, 7]]) {
    const replay = createLevelOneExperiment();
    for (let frame = 0, consumed = 0; consumed < inputs.length; frame++) {
      for (let batch = batches[frame % batches.length]; batch > 0 && consumed < inputs.length; batch--) {
        replay.tick(inputs[consumed++]);
      }
      const renderCopy = replay.snapshot();
      renderCopy.player.x = Math.random();
      renderCopy.enemies.length = 0;
    }
    expect(replay.snapshot()).toEqual(result);
    expect(replay.tick(idle)).toEqual(result.outcome);
    expect(replay.snapshot()).toEqual(result);
  }
});

test('enemy projectiles can end the attempt without stars or a clear', () => {
  const game = createLevelOneExperiment();
  let result = null;
  for (let i = 0; !result && i < 650; i++) {
    const { player, enemies } = game.snapshot();
    const enemy = enemies.find(item => item.hp > 0)!;
    let x = i < 95 ? 0 : enemy.x - player.x;
    let z = i < 95 ? -1 : enemy.z - player.z;
    if (i >= 95 && Math.hypot(x, z) < 1) [x, z] = [z, -x];
    const length = Math.hypot(x, z) || 1;
    result = game.tick({ ...idle, moveX: x / length, moveZ: z / length });
  }
  expect(result).toEqual({ kind: 'death', ticks: 390 });
  expect(game.snapshot().player.hp).toBe(0);
  expect(game.tick(idle)).toEqual(result);
});

test('inactive world time never stops the attempt budget; malformed or claimed values cannot clear it', () => {
  const game = createLevelOneExperiment();
  const malformed = { ...idle, moveX: NaN, moveZ: Infinity, aimX: Infinity, fire: true,
    elapsedMs: 1, stars: 3, kind: 'clear' };
  for (let i = 1; i < LEVEL_ONE_EXPERIMENT.maxTicks; i++) expect(game.tick(malformed)).toBeNull();
  expect(game.snapshot()).toMatchObject({ scale: 0, kills: 0, bullets: [], player: { x: -5, z: 0, ammo: 9 } });
  expect(game.tick(malformed)).toEqual({ kind: 'timeout', ticks: LEVEL_ONE_EXPERIMENT.maxTicks });
  const ended = game.snapshot();
  for (let i = 0; i < 10; i++) game.tick(clearIntent(ended));
  expect(game.snapshot()).toEqual(ended);
});

test('movement normalizes extreme finite input and projectile state stays bounded', () => {
  const bounded = createLevelOneExperiment(), extreme = createLevelOneExperiment();
  const diagonal = { ...idle, moveX: 1, moveZ: -1, aimX: 1, aimZ: -1, fire: true };
  for (let i = 0; i < 140; i++) {
    bounded.tick(diagonal);
    extreme.tick({ ...diagonal, moveX: Number.MAX_VALUE, moveZ: -Number.MAX_VALUE,
      aimX: Number.MAX_VALUE, aimZ: -Number.MAX_VALUE });
    expect(extreme.snapshot().bullets.length).toBeLessThanOrEqual(LEVEL_ONE_EXPERIMENT.maxProjectiles);
  }
  expect(extreme.snapshot()).toEqual(bounded.snapshot());
  expect([30, 30.001, 48, 48.001].map(seconds => campaignStars(seconds, 30))).toEqual([3, 2, 2, 1]);
});

test('exhausting the projectile budget ends the attempt without a clear or stars', () => {
  const game = createLevelOneExperiment(Object.freeze({ projectileLimitForTest: 1 }));
  const fire = { ...idle, aimZ: 1, fire: true };
  // Standing still keeps the first shot in flight while the fire cooldown runs.
  for (let tick = 1; tick <= 13; tick++) expect(game.tick(fire)).toBeNull();
  expect(game.snapshot().bullets).toHaveLength(1);
  expect(game.snapshot().player.fireCd).toBeGreaterThan(0);

  const result = game.tick(fire);
  expect(result).toEqual({ kind: 'budget-exceeded', ticks: 14 });
  const terminal = game.snapshot();
  expect(terminal.outcome).toEqual(result);
  expect(terminal.bullets).toHaveLength(1);
  expect(game.tick({ ...fire, moveZ: 1 })).toEqual(result);
  expect(game.snapshot()).toEqual(terminal);
  expect(LEVEL_ONE_EXPERIMENT.maxProjectiles).toBe(96);
});
