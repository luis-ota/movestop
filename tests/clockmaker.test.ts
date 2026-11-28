import { describe, expect, test } from 'bun:test';
import { CLOCKMAKER, clockmakerAttack, clockmakerClock, clockmakerPhase, clockmakerPosition, fanAngles } from '../src/game/clockmaker';

describe('clockmaker rules', () => {
  test('health thirds select distinct clocks, including their boundaries', () => {
    expect([15, 10, 5, 0].map((hp) => clockmakerPhase(hp, 15))).toEqual([1, 2, 3, 3]);
    expect([1, 2, 3].map((phase) => clockmakerClock(phase as 1 | 2 | 3))).toEqual(['world', 'inverted', 'real']);
  });

  test('patterns introduce mines and a parryable freeze in later phases', () => {
    expect([0, 1, 2].map((turn) => clockmakerAttack(1, turn))).toEqual(['fan', 'fan', 'fan']);
    expect([0, 1].map((turn) => clockmakerAttack(2, turn))).toEqual(['fan', 'mines']);
    expect([0, 1, 2, 3].map((turn) => clockmakerAttack(3, turn))).toEqual(['fan', 'mines', 'freeze', 'fan']);
  });

  test('cardinal destinations cycle around the arena and fan is symmetric', () => {
    const points = [0, 1, 2, 3, 4].map((turn) => clockmakerPosition(3, 7, turn));
    expect(points[0].x).toBeCloseTo(3);
    expect(points[0].z).toBeCloseTo(3);
    expect(points[1].x).toBeCloseTo(7);
    expect(points[2].z).toBeCloseTo(11);
    expect(points[3].x).toBeCloseTo(-1);
    expect(points[4]).toEqual(points[0]);
    const angles = fanAngles(1, 5);
    expect(angles[0] + angles[4]).toBeCloseTo(2);
    expect(angles[2]).toBe(1);
  });

  test('each difficulty has positive and increasingly aggressive phase cadences', () => {
    for (const cadence of Object.values(CLOCKMAKER.attackCooldown)) {
      expect(cadence[0]).toBeGreaterThan(cadence[1]);
      expect(cadence[1]).toBeGreaterThan(cadence[2]);
      expect(cadence[2]).toBeGreaterThan(0);
    }
    expect(CLOCKMAKER.attackCooldown.impossible[2]).toBeLessThan(CLOCKMAKER.attackCooldown.easy[2]);
  });
});
