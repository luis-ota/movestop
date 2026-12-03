import { expect, test } from 'bun:test';
import { enemyDropsAmmo } from '../src/game/ammo-drop';
import { getDifficulty } from '../src/game/difficulty';
import { createSpawnRandom } from '../src/game/spawn';
import { COMBAT_SEED } from './support/level-one-trace';

test('the first kill in the completion trace consumes the draw before the tick-128 shot', () => {
  const combat = createSpawnRandom(COMBAT_SEED);
  for (let i = 0; i < 5; i++) combat.next(); // two initial gunners, then first player shot
  const baseAim = Math.atan2(5.54362779643685 - 3.0711047926804045, 0.8159669745545871 + 1.411895613400599);
  const spreadRoll = (vx: number, vz: number) => (Math.atan2(vx, vz) - baseAim) / 0.01 + 0.5;
  // Projected from the paired tick-128 samples in Instabox run 47022921104.
  expect(spreadRoll(13.02106101747544, 11.69196176777796)).toBeCloseTo(combat.next(), 12);

  const replay = createSpawnRandom(COMBAT_SEED);
  for (let i = 0; i < 5; i++) replay.next();
  expect(enemyDropsAmmo('gunner', getDifficulty('normal').ammoDropMult, replay.next)).toBe(false);
  expect(replay.next()).toBeCloseTo(spreadRoll(12.956314667981967, 11.763669080020712), 12);
});

test('disabled levels skip the draw, but guaranteed drops still advance the stream', () => {
  let draws = 0;
  const random = () => (++draws, 0.99);
  expect(enemyDropsAmmo('shield', 1, random, { noAmmoDrops: true, boss: {} })).toBe(false);
  expect(draws).toBe(0);
  expect(enemyDropsAmmo('shield', 1, random)).toBe(true);
  expect(enemyDropsAmmo('gunner', 1, random, { boss: {} })).toBe(true);
  expect(enemyDropsAmmo('gunner', 1, random)).toBe(false);
  expect(draws).toBe(3);
});
