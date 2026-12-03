import type { Difficulty } from './difficulty';
import type { Clock } from './levels';
import { canParryBullet } from './movement';

export type ClockmakerPhase = 1 | 2 | 3;
/**
 * beam: laser lines aimed at the player, across the whole arena and through walls
 * hours: twelve radial lasers, then a second wave on the half hours (it funnels)
 * rain: arrows dropping fast from the sky on marks around the player
 * freeze: a parryable strike on the player's spot
 */
export type ClockmakerAttack = 'beam' | 'hours' | 'rain' | 'freeze';
export type ClockmakerPerPhase = readonly [number, number, number];

export const CLOCKMAKER = {
  attackCooldown: {
    easy: [2.1, 1.7, 1.4], normal: [1.8, 1.4, 1.1],
    hard: [1.5, 1.1, 0.8], impossible: [1.0, 0.75, 0.5],
  } satisfies Record<Difficulty, ClockmakerPerPhase>,
  windup: [1.05, 1.0, 0.9] as ClockmakerPerPhase,
  /** however fast he gets, a telegraph never charges shorter than this (reaction time) */
  minWindup: 0.5,
  recovery: [2.8, 2.5, 2.2] as ClockmakerPerPhase,
  radius: 4,
  /** lasers aimed at the player, per phase, and the angle between them */
  beamCount: [1, 3, 5] as ClockmakerPerPhase,
  beamSpacing: 0.26,
  /** a laser's full width (m); the player's body is added on top */
  beamWidth: 1.0,
  /** the half-hour wave of 'hours' fires this long after the first (boss clock) */
  hoursDelay: 0.4,
  /** sky arrows per phase, their radius, spread around the player and fall time (real s) */
  rainCount: [0, 5, 7] as ClockmakerPerPhase,
  rainRadius: 1.0,
  rainSpread: 2.8,
  rainFuse: 0.85,
  /** at zero health he attacks this many times faster than at full health */
  maxTempo: 1.8,
  /** his clocks never fully stop: at least this share of real time always passes */
  minPace: 0.35,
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
    ['beam'], ['beam', 'rain', 'hours'], ['hours', 'beam', 'rain', 'freeze'],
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

/**
 * His clock with a floor: phase II runs while the player stands still and
 * phase I while they move, but at least `minPace` of real time always passes,
 * so a player who never stops (or never moves) cannot stall him forever.
 */
export function clockmakerElapsed(phase: ClockmakerPhase, simDt: number, realDt: number): number {
  return Math.max(clockDt(clockmakerClock(phase), simDt, realDt), realDt * CLOCKMAKER.minPace);
}

/** Attack speed: 1 at full health, up to `maxTempo` as his health runs out. */
export function clockmakerTempo(hp: number, maxHp: number): number {
  const lost = 1 - Math.max(0, Math.min(1, maxHp > 0 ? hp / maxHp : 0));
  return 1 + (CLOCKMAKER.maxTempo - 1) * lost;
}

/** Charge time of a telegraph at this tempo, never under the reaction floor. */
export function clockmakerWindup(phase: ClockmakerPhase, tempo: number): number {
  return Math.max(CLOCKMAKER.minWindup, CLOCKMAKER.windup[phase - 1] / tempo);
}

/** Laser lines aimed at the player. */
export function beamAngles(aim: number, count: number): number[] {
  return fanAngles(aim, count, CLOCKMAKER.beamSpacing);
}

/** The twelve hour lines, one through `aim`, and the half-hour wave between them. */
export function hourWaves(aim: number): [number[], number[]] {
  const step = Math.PI / 6;
  const hours = Array.from({ length: 12 }, (_, i) => aim + i * step);
  return [hours, hours.map((angle) => angle + step / 2)];
}

/**
 * A laser from (ox, oz) along `angle` reaches across the whole arena and through
 * walls: it hits whatever lies ahead of its origin within half its width (plus
 * the body radius), at any distance.
 */
export function beamHits(px: number, pz: number, ox: number, oz: number, angle: number, bodyRadius: number): boolean {
  const dx = px - ox;
  const dz = pz - oz;
  const along = dx * Math.sin(angle) + dz * Math.cos(angle);
  if (along < 0) return false;
  const across = Math.abs(dx * Math.cos(angle) - dz * Math.sin(angle));
  return across <= CLOCKMAKER.beamWidth / 2 + bodyRadius;
}

/** Sky-arrow marks: one on the player, the rest on a ring around them (turned each attack). */
export function rainSpots(px: number, pz: number, count: number, turn: number): { x: number; z: number }[] {
  const spots = count > 0 ? [{ x: px, z: pz }] : [];
  const ring = count - 1;
  for (let i = 0; i < ring; i++) {
    const angle = (i / ring) * Math.PI * 2 + turn * 0.7;
    spots.push({ x: px + Math.sin(angle) * CLOCKMAKER.rainSpread, z: pz + Math.cos(angle) * CLOCKMAKER.rainSpread });
  }
  return spots;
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
