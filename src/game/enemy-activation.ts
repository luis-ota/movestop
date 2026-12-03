export const ENEMY_SPAWN_GRACE_SECONDS = 0.65;

export function initialEnemyFireDelay(roll: number): number {
  return 1.1 + roll * 1.2;
}

export function initialEnemyStrafe(roll: number): -1 | 1 {
  return roll < 0.5 ? -1 : 1;
}

/** The tick that crosses zero still belongs to spawn grace. */
export function consumeEnemySpawnGrace(enemy: { grace: number }, bodyDt: number): boolean {
  if (enemy.grace > 0) {
    enemy.grace -= bodyDt;
    return true;
  }
  return false;
}
