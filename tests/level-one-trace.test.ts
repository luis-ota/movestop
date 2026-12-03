import { expect, test } from 'bun:test';
import { canonicalLevelOneTrace, compareLevelOneTraces, replayPrototype, TRACE_CAP } from './support/level-one-trace';

test('the frozen canonical inputs replay through both prototype waves', () => {
  const inputs = canonicalLevelOneTrace();
  expect(inputs).toEqual(canonicalLevelOneTrace());
  expect(Object.isFrozen(inputs)).toBe(true);
  expect(inputs.every(Object.isFrozen)).toBe(true);
  expect(inputs.length).toBeLessThan(TRACE_CAP);
  expect(inputs.some(input => input.fire)).toBe(true);
  const samples = replayPrototype(inputs);
  expect(samples[0]).toMatchObject({ wave: 1, player: { hp: 2, ammo: 9 } });
  expect(samples.at(-1)).toMatchObject({ tick: 687, outcome: 'clear', activeSeconds: 11.45, wave: 2, kills: 4 });
  expect(samples.at(-1)!.worldSeconds).toBeLessThan(11.45);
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
  const report = compareLevelOneTraces(other, prototype);
  expect(report.first).toBe(3);
  expect(report.firstByDomain).toEqual({ enemies: 3, movement: 5, firing: 7, worldClock: 8, outcome: 9 });
  expect(report.checkpoints.map(sample => sample.tick)).toEqual([0, 3, 5, 7, 8, 9]);
  expect(report.terminal.browser?.outcome).toBe('death');
  expect(report.terminal.prototype?.outcome).toBe('clear');
});
