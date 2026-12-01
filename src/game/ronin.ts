/**
 * Ronin midboss: tuning and the pure decision rules (no Three.js, no DOM), so
 * they can be unit tested. The stateful behaviour lives in game.ts
 * (`updateRonin` and friends) and reads everything from here.
 *
 * Rules:
 * - two phases, `hpPerPhase` hits each; every hit removes exactly one;
 * - bullets never hurt him: he parries every ranged attack;
 * - he is only vulnerable in the recovery after his slow heavy cut;
 * - up close he always answers with the sword: melee has its own short
 *   cooldown, separate from the pause between his other attacks (#13);
 * - from mid range he closes in with a dash on every difficulty: a charge
 *   marked on the ground, then a real run along the lane (#13);
 * - every hit makes him dash away and loose a quick volley of arrows;
 * - shurikens when the player runs away from him at mid range;
 * - phase 2: faster everything, a quick frontal cut, and he creeps forward
 *   even while time is stopped; after a hit, arrows also rain from the sky;
 * - Impossible only: the dash opens a combo — two shurikens to the sides to
 *   funnel the player, then the heavy cut (which still opens the vulnerable
 *   window).
 */

import type { Difficulty } from './difficulty';

export type RoninPhase = 1 | 2;
/** rush and flank only exist inside the combo */
export type RoninAttack = 'heavy' | 'quickcut' | 'shuriken' | 'rush' | 'flank';
/** What the choice can start: a single attack, or the whole combo. */
export type RoninChoice = RoninAttack | 'combo';

/** The combo after its opening rush, in order. */
export const COMBO_FOLLOWUP: readonly RoninAttack[] = ['flank', 'heavy'];

/** A value per phase: [phase 1, phase 2]. */
export type PerPhase = readonly [number, number];

export interface RoninTuning {
  hpPerPhase: number;
  /** walking speed in world time */
  approachSpeed: PerPhase;
  /** phase 2 only: metres per real second while the world is stopped */
  stillCreep: number;
  /**
   * Pause between attacks (world time), per difficulty: only Impossible keeps
   * him attacking back to back.
   */
  attackCooldown: Record<Difficulty, PerPhase>;
  /**
   * Shortest pause before he cuts again when the player is in sword range
   * (world time), per difficulty. Much shorter than attackCooldown: standing
   * next to him is never safe (#13).
   */
  meleeCooldown: Record<Difficulty, PerPhase>;
  /** at or inside this distance he uses the sword */
  meleeRange: number;
  /**
   * Hits the Iai (the special) costs him: more with his guard down (the
   * opening after the heavy cut), fewer with it up. It is never a one-shot.
   */
  iaiHits: { open: number; guarded: number };
  /** shurikens only up to this distance */
  shurikenRange: number;
  /** player speed away from him (m/s) that counts as running away */
  fleeSpeed: number;
  /** shurikens and arrows leave his hand this far from his centre (he is big) */
  throwOffset: number;
  heavy: {
    windup: PerPhase;
    range: number;
    halfArc: number;
    /** the vulnerable window after the cut */
    recovery: PerPhase;
  };
  quickcut: {
    windup: number;
    length: number;
    width: number;
    /** shortest pause after it; the difficulty's attackCooldown wins when longer */
    recovery: number;
    /** he runs the cut's length at this speed (m/s, world time) */
    speed: number;
  };
  shuriken: {
    windup: PerPhase;
    count: PerPhase;
    spread: number;
    speed: PerPhase;
  };
  arrows: {
    count: PerPhase;
    gap: PerPhase;
    speed: number;
    lead: number;
  };
  dash: {
    distance: number;
    time: number;
  };
  /** phase 2: arrows fall on marked spots while he fires the volley */
  skyArrows: {
    count: PerPhase;
    radius: number;
    /** world seconds from the mark to the impact */
    fuse: number;
    /** metres between the marks, sideways to his line to the player */
    spacing: number;
    /** seconds of player movement the centre mark leads */
    lead: number;
  };
  /**
   * The dash that closes the distance, on every difficulty (#13). He charges
   * with the lane marked on the ground, then runs it at `speed`: he stops
   * `stopShort` before the player's spot and his blade reaches `reach` past
   * where he stops, so the lane is length + reach long.
   */
  rush: {
    /** he dashes from this band of distances */
    minRange: number;
    maxRange: number;
    /**
     * Charge before he goes (world seconds), per difficulty. It is the player's
     * reaction time, so the difficulty's windup multiplier does not shorten it.
     */
    windup: Record<Difficulty, number>;
    /** world seconds before he can dash again */
    cooldown: Record<Difficulty, number>;
    /** m/s, world time: fast, but a run the player can see and sidestep */
    speed: number;
    stopShort: number;
    reach: number;
    maxLength: number;
    width: number;
  };
  /** Impossible only: the dash chains into two side shurikens and the heavy cut */
  combo: {
    /** world seconds before a dash can open the combo again */
    cooldown: number;
    /** the two shurikens fly at aim ± angle, leaving the centre open */
    flank: { windup: number; angle: number; speed: number };
  };
}

export function byPhase(value: PerPhase, phase: RoninPhase): number {
  return value[phase - 1];
}

export interface AttackChoiceInput {
  dist: number;
  phase: RoninPhase;
  /** player velocity component pointing away from the ronin (m/s) */
  awaySpeed: number;
  last: RoninAttack | null;
  /** 0..1 random roll, injected so the rule is deterministic in tests */
  roll: number;
  /** the sword is off its (short) melee cooldown */
  meleeReady?: boolean;
  /** the pause after his last attack is over (shurikens, dash) */
  rangedReady?: boolean;
  /** the dash is off its own cooldown */
  rushReady?: boolean;
  /** the combo is allowed (Impossible) and off cooldown: the dash opens it */
  comboReady?: boolean;
}

/**
 * Which attack to start now, or null to keep closing in.
 * - sword range: the sword as soon as melee is ready — the heavy cut; in
 *   phase 2 the quick cut too, never twice in a row;
 * - dash ready, the pause over and inside the dash band: the dash (the combo
 *   on Impossible); it wins over the shurikens, it is how he catches runners;
 * - pause over, mid range and the player running away: shurikens;
 * - otherwise: walk closer.
 */
export function chooseRoninAttack(input: AttackChoiceInput, t: RoninTuning): RoninChoice | null {
  const { dist, phase, awaySpeed, last, roll } = input;
  const meleeReady = input.meleeReady ?? true;
  const rangedReady = input.rangedReady ?? true;
  if (dist <= t.meleeRange) {
    if (!meleeReady) return null;
    if (phase === 1) return 'heavy';
    if (last === 'quickcut') return 'heavy';
    if (last === 'heavy') return 'quickcut';
    return roll < 0.6 ? 'quickcut' : 'heavy';
  }
  if (!rangedReady) return null;
  if (input.rushReady && dist >= t.rush.minRange && dist <= t.rush.maxRange) return input.comboReady ? 'combo' : 'rush';
  if (dist <= t.shurikenRange && awaySpeed >= t.fleeSpeed) return 'shuriken';
  return null;
}

/**
 * Health after `hits` landed in one blow. The hit that opens phase 2 ends the
 * blow: damage never spills from phase 1 into phase 2, so no single blow
 * skips a phase.
 */
export function roninHealthAfterHits(
  phase: RoninPhase,
  hp: number,
  hits: number,
  t: RoninTuning,
): { phase: RoninPhase; hp: number; dead: boolean } {
  let state = { phase, hp, dead: false };
  for (let i = 0; i < Math.max(1, Math.floor(hits)); i++) {
    state = roninHealthAfterHit(state.phase, state.hp, t);
    if (state.dead || state.phase !== phase) break;
  }
  return state;
}

/** Health after one landed hit: phase 1 rolls into a full phase 2; phase 2 at zero is death. */
export function roninHealthAfterHit(phase: RoninPhase, hp: number, t: RoninTuning): { phase: RoninPhase; hp: number; dead: boolean } {
  const left = hp - 1;
  if (left > 0) return { phase, hp: left, dead: false };
  if (phase === 1) return { phase: 2, hp: t.hpPerPhase, dead: false };
  return { phase: 2, hp: 0, dead: true };
}

/** How far he travels: up to just before the player's spot, never past `maxLength`. */
export function rushLength(dist: number, t: RoninTuning): number {
  return Math.min(t.rush.maxLength, Math.max(1, dist - t.rush.stopShort));
}

/**
 * Where the sky arrows land: the first on the (led) player spot, the rest
 * alternating to either side of the line from him to the player, so standing
 * still or sidestepping both have to be read.
 */
export function skyArrowTargets(
  px: number,
  pz: number,
  dirX: number,
  dirZ: number,
  count: number,
  spacing: number,
): { x: number; z: number }[] {
  const len = Math.hypot(dirX, dirZ) || 1;
  const sx = -dirZ / len;
  const sz = dirX / len;
  const out: { x: number; z: number }[] = [];
  for (let i = 0; i < count; i++) {
    const k = i === 0 ? 0 : Math.ceil(i / 2) * (i % 2 === 1 ? 1 : -1);
    out.push({ x: px + sx * spacing * k, z: pz + sz * spacing * k });
  }
  return out;
}
