import { expect, test } from 'bun:test';
import { arenaCollider } from '../src/game/arena-colliders';
import { clearEnemySight, moveEnemyBody, seekEnemyBody, steerKitingEnemy } from '../src/game/enemy-steering';
import { ENEMY_DEFS } from '../src/game/levels';
import { NavGrid } from '../src/game/navigation';
import { canonicalLevelOneTrace, replayPrototype } from './support/level-one-trace';

const gunner = ENEMY_DEFS.gunner;
const kite = gunner.kite!;

test('visible gunners strafe and only approach or retreat outside the distance bands', () => {
  const arena = { halfW: 12, halfH: 12, colliders: [] };
  for (const [dist, expectedX] of [[2, -0.045], [3, 0], [8.5, 0], [9, 0.042]]) {
    const body = { x: 0, z: 0, strafeDir: 1 };
    steerKitingEnemy(arena, null, body, { x: dist, z: 0 }, gunner, kite, true, dist, 1, 0, 1, 0.1);
    expect(body.x).toBeCloseTo(expectedX, 10);
    expect(body.z).toBeCloseTo(-0.05, 10);
  }
});

test('blocked sight sends a gunner along the flow field rather than into the wall', () => {
  const arena = { halfW: 4, halfH: 4, colliders: [arenaCollider('wall', 0, 0)] };
  const nav = new NavGrid(9, 9);
  const player = { x: 2, z: 0 };
  const body = { x: -2, z: 0, strafeDir: 1 };
  nav.update(arena.colliders, player.x, player.z);
  expect(clearEnemySight(arena.colliders, body.x, body.z, player.x, player.z)).toBe(false);
  steerKitingEnemy(arena, nav, body, player, gunner, kite, false, 4, 1, 0, 1, 0.1);
  expect(body.x).toBeGreaterThan(-2);
  expect(Math.abs(body.z)).toBeGreaterThan(0);
  expect(Math.hypot(body.x + 2, body.z)).toBeCloseTo(kite.seekNearSpeed * 0.1, 10);
});

test('frozen Level 1 inputs reproduce the first measured Chromium steering checkpoint', () => {
  const results = replayPrototype(canonicalLevelOneTrace());
  expect(results[45].enemies.map(({ x, z }) => [x, z])).toEqual([[2, -3], [6, 1]]);
  // Positions captured from the unrefactored browser in run 47019700745.
  const positions = [[1.9761611715274785, -3.0119194142362606], [5.973864955396612, 1.0052270089206776]];
  for (const [index, enemy] of results[48].enemies.entries()) {
    expect(enemy.x).toBeCloseTo(positions[index][0], 10);
    expect(enemy.z).toBeCloseTo(positions[index][1], 10);
  }
  expect(results.at(-1)).toMatchObject({ tick: 687, wave: 1, kills: 0, outcome: null });
});

test('a non-gunner clamps to its own radius and retries sideways if blocked without a route', () => {
  const radius = ENEMY_DEFS.hunter.radius;
  const arena = { halfW: 4, halfH: 4, colliders: [] };
  const body = { x: 3, z: 0, strafeDir: 1 };
  moveEnemyBody(arena, body, radius, 2, 0);
  const edge = 4 - 0.5 - radius + 0.2;
  expect(body.x).toBe(edge);
  seekEnemyBody(arena, null, body, radius, 1, 0, 1, 0.1);
  expect(body.x).toBe(edge);
  expect(body.z).toBeCloseTo(-0.085, 12);
  expect(body.strafeDir).toBe(1);
  body.z = -edge;
  seekEnemyBody(arena, null, body, radius, 1, 0, 1, 0.1);
  expect(body).toEqual({ x: edge, z: -edge, strafeDir: -1 });
});
