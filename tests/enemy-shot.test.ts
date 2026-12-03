import { expect, test } from 'bun:test';
import { enemyShotAngle, ENEMY_SHOT_OFFSET } from '../src/game/enemy-shot';
import { canonicalLevelOneTrace, replayPrototype } from './support/level-one-trace';

test('ordinary shots lead on release while sniper shots retain the committed angle', () => {
  const source = { x: 1, z: 2 };
  const target = { x: 1, z: 4, vx: 4, vz: -2 };
  expect(enemyShotAngle(source, target, 0.25, 0.1, 0.75)).toBeCloseTo(Math.atan2(1, 1.5) + 0.05, 12);
  expect(enemyShotAngle(source, target, 0.25, 0.1, 0.75, 0)).toBeCloseTo(0.05, 12);
  expect(ENEMY_SHOT_OFFSET).toBe(0.52);
});

test('frozen input replay records deterministic enemy projectile motion', () => {
  const inputs = canonicalLevelOneTrace();
  const samples = replayPrototype(inputs);
  const release = samples.find(sample => sample.enemyShots > 0)!;
  expect(release).toBeDefined();
  const shot = release.projectiles.find(shot => shot.owner === 'enemy')!;
  expect(Math.hypot(shot.vx, shot.vz)).toBeCloseTo(6.4 * 0.97, 12);
  expect(replayPrototype(inputs)[release.tick]).toEqual(release);
});
