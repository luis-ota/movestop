import type { Box } from './movement';

export type ArenaColliderKind = 'wall' | 'crate' | 'barrel' | 'rock';

/** Cover near the initial player position is omitted to keep the camera foreground open. */
export function omitArenaCover(x: number, z: number, spawnX: number, spawnZ: number): boolean {
  return z > spawnZ + 2 && Math.abs(x - spawnX) < 9;
}

/** Initial collision bounds for an arena grid object. */
export function arenaCollider(kind: ArenaColliderKind, x: number, z: number): Box & { kind: ArenaColliderKind } {
  const half = { wall: 0.5, crate: 0.43, barrel: 0.37, rock: 0.44 }[kind];
  return { minX: x - half, maxX: x + half, minZ: z - half, maxZ: z + half, active: true, kind };
}
