import type { KiteTuning } from './levels';
import { moveCircle, segAABB, type Box, type Point } from './movement';
import type { NavGrid } from './navigation';

interface Arena {
  colliders: readonly (Box & { kind: string })[];
  halfW: number;
  halfH: number;
}

type SteeringBody = Point & { strafeDir: number };

export function clearEnemySight(boxes: Arena['colliders'], x0: number, z0: number, x1: number, z1: number, ignore?: Box): boolean {
  const dx = x1 - x0, dz = z1 - z0;
  for (const c of boxes) {
    if (!c.active || c.kind === 'boss' || c === ignore) continue;
    if (segAABB(x0, z0, dx, dz, c.minX, c.maxX, c.minZ, c.maxZ) < 0.999) return false;
  }
  return true;
}

export function moveEnemyBody(arena: Arena, body: Point, radius: number, dx: number, dz: number): void {
  if (dx === 0 && dz === 0) return;
  moveCircle(body, dx, dz, radius, arena.colliders);
  const maxX = arena.halfW - 0.5 - radius + 0.2;
  const maxZ = arena.halfH - 0.5 - radius + 0.2;
  body.x = Math.max(-maxX, Math.min(body.x, maxX));
  body.z = Math.max(-maxZ, Math.min(body.z, maxZ));
}

export function seekEnemyBody(arena: Arena, nav: NavGrid | null, body: SteeringBody, radius: number,
  dirX: number, dirZ: number, pace: number, dt: number, goalX?: number, goalZ?: number): void {
  if (nav && goalX !== undefined && goalZ !== undefined) {
    const route = nav.direction(arena.colliders, body.x, body.z, radius, goalX, goalZ);
    if (route) { dirX = route.x; dirZ = route.z; }
  }
  const bx = body.x, bz = body.z;
  moveEnemyBody(arena, body, radius, dirX * pace * dt, dirZ * pace * dt);
  if (Math.hypot(body.x - bx, body.z - bz) < 1e-4) {
    const side = body.strafeDir;
    moveEnemyBody(arena, body, radius, dirZ * side * pace * 0.85 * dt, -dirX * side * pace * 0.85 * dt);
    if (Math.hypot(body.x - bx, body.z - bz) < 1e-4) body.strafeDir *= -1;
  }
}

/** Steering for an active, uncommitted ranged enemy. Sight is sampled before movement. */
export function steerKitingEnemy(arena: Arena, nav: NavGrid | null, body: SteeringBody, player: Point,
  def: { radius: number; strafe: number }, kite: KiteTuning, see: boolean,
  dist: number, dirX: number, dirZ: number, speed: number, dt: number): void {
  if (!see) {
    const pace = (dist > kite.seekFar ? kite.seekFarSpeed : kite.seekNearSpeed) * speed;
    seekEnemyBody(arena, nav, body, def.radius, dirX, dirZ, pace, dt, player.x, player.z);
    return;
  }
  let mx = dirZ * def.strafe * body.strafeDir;
  let mz = -dirX * def.strafe * body.strafeDir;
  if (dist > kite.approachBeyond) {
    mx += dirX * kite.approachSpeed;
    mz += dirZ * kite.approachSpeed;
  } else if (dist < kite.retreatWithin) {
    mx -= dirX * kite.retreatSpeed;
    mz -= dirZ * kite.retreatSpeed;
  }
  mx *= speed;
  mz *= speed;
  const beforeX = body.x, beforeZ = body.z;
  moveEnemyBody(arena, body, def.radius, mx * dt, mz * dt);
  if (Math.abs(body.x - beforeX) < 1e-4 && Math.abs(body.z - beforeZ) < 1e-4) body.strafeDir *= -1;
}
