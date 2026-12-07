import { describe, expect, test } from 'bun:test';
import { DIFFICULTIES } from '../src/game/difficulty';
import { BASE_PLAYER_STATS, computePlayerStats } from '../src/game/player-stats';

const baseSkin = {
  id: 'skin-ronin',
  extraHp: 0,
  parryMult: 1,
  dashMult: 1,
};

describe('computePlayerStats', () => {
  test('computes baseline stats on normal difficulty with no upgrades', () => {
    const stats = computePlayerStats({
      skin: baseSkin,
      upgrades: [],
      difficulty: 'normal',
      levelAmmo: 6,
    });

    expect(stats.maxHp).toBe(2); // 1 base + 1 normal bonus
    expect(stats.startingAmmo).toBe(7); // 6 base + 1 normal bonus
    expect(stats.maxAmmo).toBe(BASE_PLAYER_STATS.maxAmmo);
    expect(stats.fireCooldown).toBe(BASE_PLAYER_STATS.fireCooldown);
    expect(stats.emptyFireCooldown).toBe(BASE_PLAYER_STATS.emptyFireCooldown);
    expect(stats.dashCooldown).toBeCloseTo(1.5);
    expect(stats.slashCooldown).toBe(BASE_PLAYER_STATS.slashCooldown);
    expect(stats.dashSlashCooldown).toBe(BASE_PLAYER_STATS.dashSlashCooldown);
    expect(stats.specialCooldown).toBe(BASE_PLAYER_STATS.specialCooldown);
    expect(stats.parryCooldown).toBeCloseTo(1.8);
    expect(stats.parryWindow).toBe(DIFFICULTIES.normal.parryWindow);
    expect(stats.bulletParryWindow).toBe(DIFFICULTIES.normal.bulletParryWindow);
    expect(stats.parryRecovery).toBe(DIFFICULTIES.normal.parryRecovery);
    expect(stats.hitInvuln).toBe(DIFFICULTIES.normal.invulnTime);
    expect(stats.parryRadius).toBeCloseTo(1.9);
    expect(stats.specialReach).toBe(BASE_PLAYER_STATS.specialReach);
  });

  test('applies difficulty windows, invulnerability, and ammo/hp scaling', () => {
    const easy = computePlayerStats({
      skin: baseSkin,
      upgrades: [],
      difficulty: 'easy',
      levelAmmo: 6,
    });
    const impossible = computePlayerStats({
      skin: baseSkin,
      upgrades: [],
      difficulty: 'impossible',
      levelAmmo: 6,
    });

    expect(easy.maxHp).toBe(2);
    expect(easy.startingAmmo).toBe(8);
    expect(easy.parryWindow).toBe(DIFFICULTIES.easy.parryWindow);
    expect(easy.bulletParryWindow).toBe(DIFFICULTIES.easy.bulletParryWindow);
    expect(easy.parryRecovery).toBe(DIFFICULTIES.easy.parryRecovery);
    expect(easy.hitInvuln).toBe(DIFFICULTIES.easy.invulnTime);

    expect(impossible.maxHp).toBe(1);
    expect(impossible.startingAmmo).toBe(4);
    expect(impossible.parryWindow).toBe(DIFFICULTIES.impossible.parryWindow);
    expect(impossible.bulletParryWindow).toBe(DIFFICULTIES.impossible.bulletParryWindow);
    expect(impossible.parryRecovery).toBe(DIFFICULTIES.impossible.parryRecovery);
    expect(impossible.hitInvuln).toBe(DIFFICULTIES.impossible.invulnTime);
  });

  test('keeps unarmed levels at 0 starting ammo even with powder upgrade and easy difficulty', () => {
    const stats = computePlayerStats({
      skin: baseSkin,
      upgrades: ['up-polvora'],
      difficulty: 'easy',
      levelAmmo: 0,
    });

    expect(stats.startingAmmo).toBe(0);
  });

  test('applies upgrades without double-counting duplicates', () => {
    const stats = computePlayerStats({
      skin: baseSkin,
      upgrades: ['up-kabuto', 'up-polvora', 'up-hayai', 'up-ukaeshi', 'up-kabuto'],
      difficulty: 'hard',
      levelAmmo: 5,
    });

    expect(stats.maxHp).toBe(2); // 1 base + 1 kabuto + 0 hard bonus
    expect(stats.startingAmmo).toBe(7); // 5 + 2 polvora + 0 hard bonus
    expect(stats.dashCooldown).toBeCloseTo(1.5 * 0.65);
    expect(stats.parryRadius).toBeCloseTo(1.9 * 1.2);
    expect(stats.parryCooldown).toBeCloseTo(1.8 * 0.6);
  });

  test('combines skin modifiers with upgrades and kitsune special reach', () => {
    const stats = computePlayerStats({
      skin: {
        id: 'skin-kitsune',
        extraHp: 1,
        parryMult: 1.35,
        dashMult: 0.6,
      },
      upgrades: ['up-hayai', 'up-ukaeshi'],
      difficulty: 'normal',
      levelAmmo: 4,
    });

    expect(stats.maxHp).toBe(3); // 1 base + 1 skin + 1 normal bonus
    expect(stats.parryRadius).toBeCloseTo(1.9 * 1.35 * 1.2);
    expect(stats.dashCooldown).toBeCloseTo(1.5 * 0.6 * 0.65);
    expect(stats.parryCooldown).toBeCloseTo(1.8 * 0.6);
    expect(stats.specialReach).toBe(BASE_PLAYER_STATS.kitsuneSpecialReach);
  });
});
