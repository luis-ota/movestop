import type { Difficulty } from './difficulty';
import type { Clock } from './levels';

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
