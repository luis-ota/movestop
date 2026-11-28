import { describe, expect, test } from 'bun:test';
import { CLOCKMAKER, clockDt, clockmakerAttack, clockmakerClock, clockmakerPhase, clockmakerPosition, fanAngles, fanCorridors, forBossAttacks, parryClockmakerFreeze, projectileDt } from '../src/game/clockmaker';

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

describe('encounter simulation contracts', () => {
  test('boss attack clocks never replace world time for player shots or Ronin', () => {
    for (const phase of [1, 2, 3] as const) {
      for (const simDt of [0, 0.25, 1]) {
        const realDt = 1;
        const bossDt = projectileDt(clockmakerClock(phase), simDt, realDt);
        const playerBulletDt = projectileDt(null, simDt, realDt);
        const roninDt = clockDt('world', simDt, realDt);
        const invertedEnemyDt = clockDt('inverted', simDt, realDt);
        expect(playerBulletDt).toBe(simDt);
        expect(roninDt).toBe(simDt);
        expect(invertedEnemyDt).toBe(1 - simDt);
        expect(bossDt).toBe(phase === 1 ? simDt : phase === 2 ? 1 - simDt : 1);
      }
    }
  });

  test('every locked fan ray is marked for its full flight and collision width', () => {
    for (const count of CLOCKMAKER.fanCount) {
      const aim = 1.7;
      const lanes = fanCorridors(aim, count);
      const shots = fanAngles(aim, count);
      expect(lanes).toHaveLength(count);
      lanes.forEach((lane, i) => {
        expect(lane.angle).toBe(shots[i]);
        expect(lane.start).toBeLessThanOrEqual(CLOCKMAKER.bulletOffset - CLOCKMAKER.hitRadius);
        expect(lane.start + lane.length).toBeGreaterThanOrEqual(CLOCKMAKER.bulletOffset + CLOCKMAKER.bulletSpeed * CLOCKMAKER.bulletLife + CLOCKMAKER.hitRadius);
        expect(lane.width).toBeGreaterThanOrEqual(CLOCKMAKER.hitRadius * 2);
      });
    }
  });

  test('freeze parry respects facing, sight, one-use guard, recovery and focus', () => {
    const guard = { x: 0, z: 0, angle: 0, radius: 1.9, time: 0.2, recovery: 0.4, focus: 97 };
    const source = { x: 0, z: 5 };
    const hit = parryClockmakerFreeze(guard, source, true);
    expect(hit).toEqual({ parried: true, time: 0, recovery: 0.1, focus: 100 });
    expect(parryClockmakerFreeze({ ...guard, ...hit }, source, true).parried).toBe(false);
    expect(parryClockmakerFreeze({ ...guard, angle: Math.PI }, source, true).parried).toBe(false);
    expect(parryClockmakerFreeze(guard, source, false).parried).toBe(false);
    expect(parryClockmakerFreeze({ ...guard, time: 0 }, source, true).parried).toBe(false);
  });

  test.each(['replacement', 'restart', 'death'])('%s removes only pending attacks owned by that boss', () => {
    const boss = {};
    const otherBoss = {};
    const bullets = [{ bossOwner: boss, active: true }, { bossOwner: null, active: true }, { bossOwner: otherBoss, active: true }];
    const hazards = [{ bossOwner: boss, active: true }, { bossOwner: null, active: true }];
    forBossAttacks(boss, bullets, hazards, (bullet) => { bullet.active = false; }, (hazard) => { hazard.active = false; });
    expect(bullets.map((bullet) => bullet.active)).toEqual([false, true, true]);
    expect(hazards.map((hazard) => hazard.active)).toEqual([false, true]);
  });
});
