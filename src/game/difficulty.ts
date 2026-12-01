import { ENEMY_DEFS, type EnemyType } from './levels';

export type Difficulty = 'easy' | 'normal' | 'hard' | 'impossible';

export interface DifficultyDef {
  id: Difficulty;
  label: string;
  short: string;
  description: string;
  enemySpeedMult: number;
  enemyFireMult: number;
  enemyWindupMult: number;
  enemyBulletSpeedMult: number;
  enemyHpBonus: number;
  contactDamage: boolean;
  /** enemies sidestep incoming bullets (only Impossible: elsewhere a lined-up shot should land) */
  enemyDodge: boolean;
  playerHpBonus: number;
  invulnTime: number;
  parryWindow: number;
  /**
   * World seconds after raising the guard in which an arriving bullet can
   * still be deflected (#15). Much shorter than the melee parry window: a
   * deflection is a timed answer to a shot, not a shield.
   */
  bulletParryWindow: number;
  parryRecovery: number;
  ammoBonus: number;
  ammoDropMult: number;
  bossHpMult: number;
  /** share of the special's charge carried into the next level (1 = all of it) */
  focusCarry: number;
}

export const DIFFICULTIES: Record<Difficulty, DifficultyDef> = {
  easy: {
    id: 'easy',
    label: 'Fácil',
    short: 'Aprender sem pressa',
    description: 'Mais vida e munição; inimigos mais lentos e menos frequentes.',
    enemySpeedMult: 0.82,
    enemyFireMult: 1.25,
    enemyWindupMult: 1.15,
    enemyBulletSpeedMult: 0.9,
    enemyHpBonus: 0,
    contactDamage: false,
    enemyDodge: false,
    playerHpBonus: 1,
    invulnTime: 2,
    parryWindow: 0.2,
    bulletParryWindow: 0.11,
    parryRecovery: 0.14,
    ammoBonus: 2,
    ammoDropMult: 1.4,
    bossHpMult: 0.85,
    focusCarry: 1,
  },
  // between Easy and Hard on every value (tests check the progression)
  normal: {
    id: 'normal',
    label: 'Normal',
    short: 'Between Easy and Hard',
    description: 'Enemies at a middle pace: faster than Easy, slower than Hard.',
    enemySpeedMult: 0.97,
    enemyFireMult: 1.0,
    enemyWindupMult: 1.0,
    enemyBulletSpeedMult: 0.97,
    enemyHpBonus: 0,
    contactDamage: false,
    enemyDodge: false,
    playerHpBonus: 1,
    invulnTime: 1.6,
    parryWindow: 0.18,
    bulletParryWindow: 0.095,
    parryRecovery: 0.18,
    ammoBonus: 1,
    ammoDropMult: 1.15,
    bossHpMult: 1.0,
    focusCarry: 0.85,
  },
  hard: {
    id: 'hard',
    label: 'Difícil',
    short: 'O duelo de verdade',
    description: 'Inimigos mais rápidos e agressivos. Escudos levam dois tiros ou um corte.',
    enemySpeedMult: 1.12,
    enemyFireMult: 0.78,
    enemyWindupMult: 0.88,
    enemyBulletSpeedMult: 1.05,
    enemyHpBonus: 0,
    contactDamage: false,
    enemyDodge: false,
    playerHpBonus: 0,
    invulnTime: 1.25,
    parryWindow: 0.16,
    bulletParryWindow: 0.08,
    parryRecovery: 0.22,
    ammoBonus: 0,
    ammoDropMult: 0.9,
    bossHpMult: 1.15,
    focusCarry: 0.7,
  },
  impossible: {
    id: 'impossible',
    label: 'Impossível',
    short: 'Sem tempo para errar',
    description: 'Inimigos resistentes, implacáveis e com munição escassa. Cada erro cobra caro.',
    enemySpeedMult: 1.5,
    enemyFireMult: 0.42,
    enemyWindupMult: 0.6,
    enemyBulletSpeedMult: 1.3,
    enemyHpBonus: 2,
    contactDamage: true,
    enemyDodge: true,
    playerHpBonus: 0,
    invulnTime: 0.75,
    parryWindow: 0.13,
    bulletParryWindow: 0.06,
    parryRecovery: 0.28,
    ammoBonus: -2,
    ammoDropMult: 0.25,
    bossHpMult: 1.6,
    focusCarry: 0.5,
  },
};

export const DIFFICULTY_ORDER: Difficulty[] = ['easy', 'normal', 'hard', 'impossible'];

export function isDifficulty(value: unknown): value is Difficulty {
  return value === 'easy' || value === 'normal' || value === 'hard' || value === 'impossible';
}

/** the default for new saves and for any missing or unknown difficulty */
export const DEFAULT_DIFFICULTY: Difficulty = 'normal';

export function getDifficulty(value: Difficulty | undefined): DifficultyDef {
  return DIFFICULTIES[value && isDifficulty(value) ? value : DEFAULT_DIFFICULTY];
}

export function enemyHpFor(type: EnemyType, difficulty: Difficulty): number {
  const def = ENEMY_DEFS[type];
  if (def.fixedHp) return def.hp;
  return def.hp + getDifficulty(difficulty).enemyHpBonus;
}

export function playerMaxHpFor(base: number, difficulty: Difficulty): number {
  return Math.max(1, base + getDifficulty(difficulty).playerHpBonus);
}

export function startingAmmoFor(base: number, difficulty: Difficulty): number {
  // levels without ammo are unarmed by design (Desarmado, the Ronin duel): keep them at 0
  if (base <= 0) return 0;
  return Math.max(3, base + getDifficulty(difficulty).ammoBonus);
}

export function bossHpFor(base: number, difficulty: Difficulty): number {
  return Math.max(1, Math.ceil(base * getDifficulty(difficulty).bossHpMult));
}

/** Special charge a level starts with, from what the last won level ended with. */
export function carriedFocus(focus: number, difficulty: Difficulty): number {
  const clamped = Math.max(0, Math.min(100, Number.isFinite(focus) ? focus : 0));
  return Math.round(clamped * getDifficulty(difficulty).focusCarry);
}
