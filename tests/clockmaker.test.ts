import { describe, expect, test } from 'bun:test';
import { CLOCKMAKER, beamAngles, beamHits, clockDt, clockmakerAttack, clockmakerClock, clockmakerElapsed, clockmakerPhase, clockmakerPosition, clockmakerTempo, clockmakerWindup, fanAngles, forBossAttacks, hourWaves, parryClockmakerFreeze, projectileDt, rainSpots } from '../src/game/clockmaker';

describe('clockmaker rules', () => {
  test('health thirds select distinct clocks, including their boundaries', () => {
    expect([15, 10, 5, 0].map((hp) => clockmakerPhase(hp, 15))).toEqual([1, 2, 3, 3]);
    expect([1, 2, 3].map((phase) => clockmakerClock(phase as 1 | 2 | 3))).toEqual(['world', 'inverted', 'real']);
  });

  test('patterns add sky rain, the hour lasers and a parryable freeze in later phases', () => {
    expect([0, 1, 2].map((turn) => clockmakerAttack(1, turn))).toEqual(['beam', 'beam', 'beam']);
    expect([0, 1, 2, 3].map((turn) => clockmakerAttack(2, turn))).toEqual(['beam', 'rain', 'hours', 'beam']);
    expect([0, 1, 2, 3, 4].map((turn) => clockmakerAttack(3, turn))).toEqual(['hours', 'beam', 'rain', 'freeze', 'hours']);
  });

  test('he attacks faster as he loses health, but a telegraph keeps a reaction floor', () => {
    expect(clockmakerTempo(15, 15)).toBe(1);
    expect(clockmakerTempo(0, 15)).toBeCloseTo(CLOCKMAKER.maxTempo);
    expect(clockmakerTempo(5, 15)).toBeGreaterThan(clockmakerTempo(10, 15));
    expect(clockmakerWindup(1, 1)).toBe(CLOCKMAKER.windup[0]);
    expect(clockmakerWindup(3, CLOCKMAKER.maxTempo)).toBeLessThan(CLOCKMAKER.windup[2]);
    for (const phase of [1, 2, 3] as const) expect(clockmakerWindup(phase, 100)).toBe(CLOCKMAKER.minWindup);
  });

  test('his clock never stalls: a player who never stops, or never moves, still gets attacked', () => {
    // phase II runs while the player stands still; a player who keeps moving used to freeze him for good
    expect(clockmakerElapsed(2, 1, 1)).toBeCloseTo(CLOCKMAKER.minPace);
    // phase I runs while the player moves; standing still forever used to do the same
    expect(clockmakerElapsed(1, 0, 1)).toBeCloseTo(CLOCKMAKER.minPace);
    // on his own clock he runs at full speed
    expect(clockmakerElapsed(1, 1, 1)).toBe(1);
    expect(clockmakerElapsed(2, 0, 1)).toBe(1);
    expect(clockmakerElapsed(3, 0, 1)).toBe(1);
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

  test('a laser crosses the whole arena at any distance, only ahead of him, within its width', () => {
    // aimed along +z from the origin
    expect(beamHits(0, 3, 0, 0, 0, 0.3)).toBe(true);
    expect(beamHits(0, 60, 0, 0, 0, 0.3)).toBe(true); // no range limit (and no wall check)
    expect(beamHits(0, -3, 0, 0, 0, 0.3)).toBe(false); // behind him
    expect(beamHits(CLOCKMAKER.beamWidth / 2 + 0.29, 5, 0, 0, 0, 0.3)).toBe(true);
    expect(beamHits(CLOCKMAKER.beamWidth / 2 + 0.31, 5, 0, 0, 0, 0.3)).toBe(false);
  });

  test('aimed lasers centre on the player; more of them in later phases', () => {
    for (const [i, count] of CLOCKMAKER.beamCount.entries()) {
      const angles = beamAngles(1.2, count);
      expect(angles).toHaveLength(count);
      expect(angles[(count - 1) / 2]).toBeCloseTo(1.2);
      if (i > 0) expect(count).toBeGreaterThan(CLOCKMAKER.beamCount[i - 1]);
    }
  });

  test('the hour lasers funnel: the half-hour wave covers the gaps of the first', () => {
    const [hours, halves] = hourWaves(0.4);
    expect(hours).toHaveLength(12);
    expect(halves).toHaveLength(12);
    expect(hours[0]).toBeCloseTo(0.4); // one line goes through the player
    // the safe gap between two hour lines is exactly where the next wave lands
    expect(halves[0]).toBeCloseTo((hours[0] + hours[1]) / 2);
    // far enough from him there is room for the body between two lines
    const r = 6;
    const gap = r * 2 * Math.sin(Math.PI / 24) * 2 - CLOCKMAKER.beamWidth;
    expect(gap).toBeGreaterThan(0.6);
  });

  test('sky rain marks the player and a ring around them', () => {
    expect(rainSpots(1, 2, 0, 0)).toEqual([]);
    const spots = rainSpots(1, 2, 5, 3);
    expect(spots).toHaveLength(5);
    expect(spots[0]).toEqual({ x: 1, z: 2 });
    for (const spot of spots.slice(1)) expect(Math.hypot(spot.x - 1, spot.z - 2)).toBeCloseTo(CLOCKMAKER.rainSpread);
    // the marks leave room to stand between them
    expect(CLOCKMAKER.rainSpread).toBeGreaterThan(CLOCKMAKER.rainRadius * 2);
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
