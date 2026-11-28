import type { Difficulty } from './difficulty';
import type { Clock } from './levels';
import { canParryBullet } from './movement';

export type ClockmakerPhase = 1 | 2 | 3;
export type ClockmakerAttack = 'fan' | 'mines' | 'freeze';
export type ClockmakerPerPhase = readonly [number, number, number];

export const CLOCKMAKER = {
  attackCooldown: {
    easy: [2.1, 1.7, 1.4], normal: [1.8, 1.4, 1.1],
    hard: [1.5, 1.1, 0.8], impossible: [1.0, 0.75, 0.5],
  } satisfies Record<Difficulty, ClockmakerPerPhase>,
  windup: [1.05, 1.0, 0.9] as ClockmakerPerPhase,
  recovery: [2.8, 2.5, 2.2] as ClockmakerPerPhase,
  fanCount: [3, 5, 7] as ClockmakerPerPhase,
  radius: 4,
  bulletSpeed: 7.6,
  bulletLife: 4,
  bulletOffset: 1.25,
  hitRadius: 0.34,
};

export function clockmakerPhase(hp: number, maxHp: number): ClockmakerPhase {
  return hp <= maxHp / 3 ? 3 : hp <= maxHp * 2 / 3 ? 2 : 1;
}

/** Phase three runs independently of the player's movement. */
export function clockmakerClock(phase: ClockmakerPhase): Clock {
  return phase === 1 ? 'world' : phase === 2 ? 'inverted' : 'real';
}

export function clockmakerAttack(phase: ClockmakerPhase, turn: number): ClockmakerAttack {
  const patterns: readonly (readonly ClockmakerAttack[])[] = [
    ['fan'], ['fan', 'mines'], ['fan', 'mines', 'freeze'],
  ];
  const choices = patterns[phase - 1];
  return choices[((turn % choices.length) + choices.length) % choices.length];
}

/** Four cardinal hour marks, beginning at twelve. */
export function clockmakerPosition(x: number, z: number, turn: number, radius = CLOCKMAKER.radius): { x: number; z: number } {
  const angle = ((turn % 4) + 4) % 4 * Math.PI / 2;
  return { x: x + Math.sin(angle) * radius, z: z - Math.cos(angle) * radius };
}

export function fanAngles(aim: number, count: number, spacing = 0.18): number[] {
  return Array.from({ length: count }, (_, i) => aim + (i - (count - 1) / 2) * spacing);
}

export function clockDt(clock: Clock, simDt: number, realDt: number): number {
  if (clock === 'real') return realDt;
  if (clock === 'inverted') return Math.max(0, realDt - simDt);
  return simDt;
}

/** Null means an ordinary projectile, including a reflected boss shot. */
export function projectileDt(bossClock: Clock | null, simDt: number, realDt: number): number {
  return bossClock === null ? simDt : clockDt(bossClock, simDt, realDt);
}

/** Covers the whole flight and the player collision radius, not just its centre line. */
export function fanCorridors(aim: number, count: number): { angle: number; start: number; length: number; width: number }[] {
  const start = CLOCKMAKER.bulletOffset - CLOCKMAKER.hitRadius;
  const length = CLOCKMAKER.bulletSpeed * CLOCKMAKER.bulletLife + CLOCKMAKER.hitRadius * 2;
  return fanAngles(aim, count).map((angle) => ({ angle, start, length, width: CLOCKMAKER.hitRadius * 2 }));
}

export function belongsToBoss<T>(attack: { bossOwner: T | null }, boss: T): boolean {
  return attack.bossOwner === boss;
}

/** Shared by replacement, level reset and boss death; callbacks dispose actual resources. */
export function forBossAttacks<T, B extends { bossOwner: T | null }, H extends { bossOwner: T | null }>(
  boss: T, bullets: readonly B[], hazards: readonly H[], removeBullet: (bullet: B) => void, removeHazard: (hazard: H) => void,
): void {
  for (const bullet of bullets) if (belongsToBoss(bullet, boss)) removeBullet(bullet);
  for (const hazard of hazards) if (belongsToBoss(hazard, boss)) removeHazard(hazard);
}

/** Same incoming direction, facing cone, one-use guard and reward as a projectile parry. */
export function parryClockmakerFreeze(
  guard: { x: number; z: number; angle: number; radius: number; time: number; recovery: number; focus: number },
  source: { x: number; z: number },
  hasLineOfSight: boolean,
): { parried: boolean; time: number; recovery: number; focus: number } {
  const parried = guard.time > 0 && hasLineOfSight && canParryBullet(
    guard.x, guard.z, guard.angle, source.x, source.z,
    guard.x - source.x, guard.z - source.z, guard.radius, guard.x, guard.z,
  );
  return parried
    ? { parried, time: 0, recovery: Math.min(guard.recovery, 0.1), focus: Math.min(100, guard.focus + 6) }
    : { parried, time: guard.time, recovery: guard.recovery, focus: guard.focus };
}

/** A wall blocks both the marked impact and its parry, using the same sight result. */
export function evaluateClockmakerFreeze(
  guard: Parameters<typeof parryClockmakerFreeze>[0],
  source: { x: number; z: number },
  mark: { x: number; z: number },
  hasLineOfSight: boolean,
): ReturnType<typeof parryClockmakerFreeze> & { hit: boolean } {
  const hit = hasLineOfSight && Math.hypot(guard.x - mark.x, guard.z - mark.z) < 1.5;
  return { ...parryClockmakerFreeze(guard, source, hit), hit };
}
