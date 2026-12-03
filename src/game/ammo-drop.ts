import type { EnemyType } from './levels';

export function enemyDropsAmmo(enemy: EnemyType, dropMultiplier: number, random: () => number,
  level?: { noAmmoDrops?: boolean; boss?: unknown }): boolean {
  // A disabled drop consumes no draw; guaranteed drops still consume one.
  return !level?.noAmmoDrops && (random() < 0.34 * dropMultiplier ||
    enemy === 'shield' || enemy === 'mortar' || enemy === 'warden' || Boolean(level?.boss));
}
