import { expect, test } from 'bun:test';
import { canonicalLevelOneTrace, compareLevelOneTraces, replayPrototype } from './support/level-one-trace';

test('the historical comparison inputs stay fixed independently of prototype changes', () => {
  const inputs = canonicalLevelOneTrace();
  expect(inputs).toEqual(canonicalLevelOneTrace());
  expect(Object.isFrozen(inputs)).toBe(true);
  expect(inputs.every(Object.isFrozen)).toBe(true);
  expect(inputs).toHaveLength(687);
  expect(new Bun.CryptoHasher('sha256').update(JSON.stringify(inputs)).digest('hex'))
    .toBe('288a8fd39cbc6c2984e36cc54e9f7ba05cbec2b8c39b6ae2d2ca5ba3585c0237');
  expect(inputs.some(input => input.fire)).toBe(true);
  const samples = replayPrototype(inputs);
  expect(samples[0]).toMatchObject({ wave: 1, player: { hp: 2, ammo: 9 } });
  expect(compareLevelOneTraces(samples, replayPrototype(inputs)).first).toBeNull();
});

test('comparison reports per-domain first divergence and keeps each real trace end', () => {
  // Exercise the reporter only; this synthetic trace is not browser evidence.
  const prototype = replayPrototype(canonicalLevelOneTrace());
  const other = structuredClone(prototype.slice(0, 10));
  other[3].enemies[0].x += 0.03;
  other[4].player.z -= 0.01;
  other[5].player.z -= 0.03;
  other[7].playerShots += 1;
  other[8].worldSeconds += 0.02;
  other[9].outcome = 'death';
  other[6].projectiles.push({ x: 1, z: 2, vx: 3, vz: 4, life: 5, owner: 'enemy' });
  const report = compareLevelOneTraces(other, prototype);
  expect(report.first).toBe(3);
  expect(report.firstByDomain).toEqual({ enemies: 3, movement: 5, firing: 7, worldClock: 8, outcome: 9 });
  expect(report.firstProjectileDifference).toBe(6);
  expect(report.checkpoints.map(sample => sample.tick)).toEqual([0, 3, 5, 6, 7, 8, 9]);
  expect(report.terminal.browser?.outcome).toBe('death');
  expect(report.terminal.prototype).toEqual(prototype.at(-1));
});
