import { expect, test } from 'bun:test';
import { consumeEnemySpawnGrace, ENEMY_SPAWN_GRACE_SECONDS, initialEnemyFireDelay, initialEnemyStrafe } from '../src/game/enemy-activation';
import { createLevelOneExperiment, LEVEL_ONE_EXPERIMENT } from '../src/game/headless-level-one';
import { createSpawnRandom } from '../src/game/spawn';
import { canonicalLevelOneTrace } from './support/level-one-trace';

test('enemy initialization keeps the delay and strafe thresholds', () => {
  expect(initialEnemyFireDelay(0)).toBe(1.1);
  expect(initialEnemyFireDelay(0.5)).toBeCloseTo(1.7);
  expect(initialEnemyStrafe(0.499)).toBe(-1);
  expect(initialEnemyStrafe(0.5)).toBe(1);
});

test('grace freezes in stopped body time and includes the tick crossing zero', () => {
  const enemy = { grace: ENEMY_SPAWN_GRACE_SECONDS };
  expect(consumeEnemySpawnGrace(enemy, 0)).toBe(true);
  expect(enemy.grace).toBe(0.65);
  expect(consumeEnemySpawnGrace(enemy, 0.65)).toBe(true);
  expect(enemy.grace).toBe(0);
  expect(consumeEnemySpawnGrace(enemy, 0.01)).toBe(false);
  enemy.grace = 0.005;
  expect(consumeEnemySpawnGrace(enemy, 0.01)).toBe(true);
  expect(consumeEnemySpawnGrace(enemy, 0.01)).toBe(false);
});

test('Level 1 consumes two ordered combat draws per gunner and does not count cooldown during grace', () => {
  const game = createLevelOneExperiment();
  const random = createSpawnRandom(LEVEL_ONE_EXPERIMENT.seed ^ 0xa168);
  const initial = game.snapshot().enemies;
  expect(initial).toHaveLength(2);
  for (const enemy of initial) {
    expect(enemy.cooldown).toBe(1.1 + random.next() * 1.2);
    expect(enemy.strafeDir).toBe(random.next() < 0.5 ? -1 : 1);
  }
  const inputs = canonicalLevelOneTrace();
  for (let tick = 0; tick < 45; tick++) {
    game.tick(inputs[tick]);
    expect(game.snapshot().enemies.map(e => e.cooldown)).toEqual(initial.map(e => e.cooldown));
  }
  expect(game.snapshot().enemies[0].grace).toBeLessThanOrEqual(0);
  game.tick(inputs[45]);
  expect(game.snapshot().enemies[0].cooldown).toBeLessThan(initial[0].cooldown);
});
