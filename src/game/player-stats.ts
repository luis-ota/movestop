import type { SkinDef } from './catalog';
import { getDifficulty, playerMaxHpFor, startingAmmoFor, type Difficulty } from './difficulty';
import type { Game } from './game';

export const BASE_PLAYER_STATS = {
  maxHp: 1,
  maxAmmo: 16,
  fireCooldown: 0.2,
  emptyFireCooldown: 0.22,
  dashCooldown: 1.5,
  slashCooldown: 0.26,
  dashSlashCooldown: 0.16,
  specialCooldown: 0.9,
  parryCooldown: 1.8,
  dashDuration: 0.16,
  dashInvuln: 0.16,
  slashDuration: 0.26,
  slashComboWindow: 0.58,
  specialInvuln: 1.0,
  specialPulse: 0.35,
  parryRadius: 1.9,
  specialReach: 3.3,
  kitsuneSpecialReach: 4.4,
} as const;

export interface PlayerStatsInput {
  skin: Pick<SkinDef, 'id' | 'extraHp' | 'parryMult' | 'dashMult'>;
  upgrades: readonly string[];
  difficulty: Difficulty;
  levelAmmo: number;
}

export interface PlayerStats {
  maxHp: number;
  startingAmmo: number;
  maxAmmo: number;
  fireCooldown: number;
  emptyFireCooldown: number;
  dashCooldown: number;
  slashCooldown: number;
  dashSlashCooldown: number;
  specialCooldown: number;
  parryCooldown: number;
  dashDuration: number;
  dashInvuln: number;
  slashDuration: number;
  slashComboWindow: number;
  specialInvuln: number;
  specialPulse: number;
  parryWindow: number;
  bulletParryWindow: number;
  parryRecovery: number;
  hitInvuln: number;
  parryRadius: number;
  specialReach: number;
}

/**
 * Computes derived player stats (health, starting ammo, cooldowns, windows, and reach)
 * from base values, selected skin, upgrades, difficulty, and level ammo.
 */
export function computePlayerStats(input: PlayerStatsInput): PlayerStats {
  const diff = getDifficulty(input.difficulty);
  const upgrades = new Set(input.upgrades);

  const maxHp = playerMaxHpFor(
    BASE_PLAYER_STATS.maxHp + (input.skin.extraHp ?? 0) + (upgrades.has('up-kabuto') ? 1 : 0),
    input.difficulty,
  );
  // The powder upgrade adds to a loaded level; an unarmed level stays unarmed.
  const startingAmmo = startingAmmoFor(
    input.levelAmmo > 0 ? input.levelAmmo + (upgrades.has('up-polvora') ? 2 : 0) : 0,
    input.difficulty,
  );
  const parryRadius =
    BASE_PLAYER_STATS.parryRadius *
    (input.skin.parryMult ?? 1) *
    (upgrades.has('up-ukaeshi') ? 1.2 : 1);
  const dashCooldown =
    BASE_PLAYER_STATS.dashCooldown *
    (input.skin.dashMult ?? 1) *
    (upgrades.has('up-hayai') ? 0.65 : 1);
  const parryCooldown = BASE_PLAYER_STATS.parryCooldown * (upgrades.has('up-ukaeshi') ? 0.6 : 1);
  const specialReach =
    input.skin.id === 'skin-kitsune'
      ? BASE_PLAYER_STATS.kitsuneSpecialReach
      : BASE_PLAYER_STATS.specialReach;

  return {
    maxHp,
    startingAmmo,
    maxAmmo: BASE_PLAYER_STATS.maxAmmo,
    fireCooldown: BASE_PLAYER_STATS.fireCooldown,
    emptyFireCooldown: BASE_PLAYER_STATS.emptyFireCooldown,
    dashCooldown,
    slashCooldown: BASE_PLAYER_STATS.slashCooldown,
    dashSlashCooldown: BASE_PLAYER_STATS.dashSlashCooldown,
    specialCooldown: BASE_PLAYER_STATS.specialCooldown,
    parryCooldown,
    dashDuration: BASE_PLAYER_STATS.dashDuration,
    dashInvuln: BASE_PLAYER_STATS.dashInvuln,
    slashDuration: BASE_PLAYER_STATS.slashDuration,
    slashComboWindow: BASE_PLAYER_STATS.slashComboWindow,
    specialInvuln: BASE_PLAYER_STATS.specialInvuln,
    specialPulse: BASE_PLAYER_STATS.specialPulse,
    parryWindow: diff.parryWindow,
    bulletParryWindow: diff.bulletParryWindow,
    parryRecovery: diff.parryRecovery,
    hitInvuln: diff.invulnTime,
    parryRadius,
    specialReach,
  };
}

const DEFAULT_SKIN: PlayerStatsInput['skin'] = {
  id: 'skin-ronin',
  extraHp: 0,
  parryMult: 1,
  dashMult: 1,
};

/**
 * Returns the active cached `PlayerStats` on `g`, or derives a complete `PlayerStats`
 * from `g.loadout`, `g.difficulty`, and `g.level` for minimal test doubles.
 */
export function resolvePlayerStats(g: Game): PlayerStats {
  if (g.playerStats) return g.playerStats;
  const stats = computePlayerStats({
    skin: g.loadout?.skin ?? DEFAULT_SKIN,
    upgrades: g.loadout?.upgrades ?? [],
    difficulty: g.loadout?.difficulty ?? g.difficulty?.id ?? 'normal',
    levelAmmo: g.level?.ammo ?? 0,
  });
  if (g.difficulty && !g.loadout?.difficulty) {
    return {
      ...stats,
      parryWindow: g.difficulty.parryWindow ?? stats.parryWindow,
      bulletParryWindow: g.difficulty.bulletParryWindow ?? stats.bulletParryWindow,
      parryRecovery: g.difficulty.parryRecovery ?? stats.parryRecovery,
      hitInvuln: g.difficulty.invulnTime ?? stats.hitInvuln,
    };
  }
  return stats;
}
