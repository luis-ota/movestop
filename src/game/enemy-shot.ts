import type { Point } from './movement';

/** Ordinary enemy shots track at release; a sniper keeps its committed line. */
export function enemyShotAngle(from: Point, player: Point & { vx: number; vz: number },
  lead: number, spread: number, roll: number, lockedAngle?: number): number {
  const tx = player.x + player.vx * lead;
  const tz = player.z + player.vz * lead;
  const aim = lockedAngle ?? Math.atan2(tx - from.x, tz - from.z);
  return aim + (roll - 0.5) * spread * 2;
}

export const ENEMY_SHOT_OFFSET = 0.52;
