import * as THREE from 'three';
import { makeAmmoMesh, isSharedGeometry } from '../voxel';
import { audio } from '../audio';
import { liveCount } from '../movement';
import { resolvePlayerStats } from '../player-stats';
import type { Barrel } from '../game-types';
import { hitPlayer } from './player-actions';
import { hasLOS, killEnemy } from './enemies';
import { hitRonin } from './ronin-boss';

import type { Game } from '../game';

export function updateBarrels(g: Game, simDt: number): void {
  for (const b of g.barrels) {
    if (!b.alive || b.fuse < 0) continue;
    b.fuse -= simDt;
    if (b.fuse <= 0) explodeBarrel(g, b);
  }
}

export function igniteBarrel(g: Game, b: Barrel): void {
  if (!b.alive || b.fuse >= 0) return;
  b.fuse = 0.22;
  g.fx.sparks(b.x, 0.75, b.z, 0xffb02e, 8, 4);
  audio.impact();
}

export function explodeBarrel(g: Game, b: Barrel): void {
  if (!b.alive) return;
  b.alive = false;
  b.mesh.visible = false;
  b.collider.active = false;
  g.fx.shock(b.x, b.z, 0xff7a1a, 2.8);
  g.fx.debris(b.x, 0.6, b.z, 0xffb02e, 18, 6, 0.13);
  audio.kill();
  g.shake = Math.max(g.shake, 0.55);
  const radius = 2.05;
  for (const e of g.enemies) {
    if (!e.alive) continue;
    if (Math.hypot(e.x - b.x, e.z - b.z) > radius || !hasLOS(g, b.x, b.z, e.x, e.z, b.collider)) continue;
    // the midboss is not one-shot: an explosion cannot be parried, so it
    // lands one hit even outside his opening (then the usual dash and arrows)
    if (e.ronin) hitRonin(g, e, true);
    else killEnemy(g, e);
  }
  if (g.player && g.player.invuln <= 0) {
    if (Math.hypot(g.player.x - b.x, g.player.z - b.z) <= radius * 0.92 && hasLOS(g, b.x, b.z, g.player.x, g.player.z, b.collider)) hitPlayer(g);
  }
  for (const other of g.barrels) {
    if (other.alive && other !== b && Math.hypot(other.x - b.x, other.z - b.z) <= radius + 0.4) {
      other.fuse = other.fuse < 0 ? 0.16 : Math.min(other.fuse, 0.16);
    }
  }
}

export function updateCoins(g: Game, dt: number): void {
  for (const c of g.coins) {
    if (c.taken) continue;
    c.phase += dt;
    c.mesh.rotation.y += dt * 2.1;
    c.mesh.position.y = 0.55 + Math.sin(c.phase * 2.3) * 0.08;
  }
}

export function checkFragmentPickup(g: Game): void {
  const p = g.player!;
  for (const c of g.coins) {
    if (c.taken) continue;
    if (Math.hypot(c.x - p.x, c.z - p.z) < 0.62) {
      c.taken = true;
      c.mesh.visible = false;
      g.fragments++;
      g.fx.sparks(c.x, 0.6, c.z, 0xf2b51c, 8, 4);
      g.fx.ring(c.x, c.z, 0xf2b51c, 0.9, 0.35);
      audio.coin();
      g.emitHud();
    }
  }
}

export function dropAmmo(g: Game, x: number, z: number): void {
  // only pickups still on the floor count; collected ones used to stay in the list
  // and silently shut off every ammo drop after the 13th of a level
  g.ammoPickups = g.ammoPickups.filter((a) => !a.taken);
  if (liveCount(g.ammoPickups) > 12) return;
  const mesh = makeAmmoMesh();
  mesh.position.set(x, 0.35, z);
  g.gameGroup.add(mesh);
  g.ammoPickups.push({ mesh, x, z, taken: false, phase: Math.random() * 6 });
}

export function updateAmmoPickups(g: Game, dt: number): void {
  const p = g.player!;
  for (const a of g.ammoPickups) {
    if (a.taken) continue;
    a.phase += dt;
    a.mesh.rotation.y += dt * 2.4;
    a.mesh.position.y = 0.32 + Math.sin(a.phase * 2.7) * 0.06;
    if (Math.hypot(a.x - p.x, a.z - p.z) < 0.6) {
      a.taken = true;
      a.mesh.visible = false;
      g.gameGroup.remove(a.mesh);
      if (!isSharedGeometry(a.mesh.geometry)) a.mesh.geometry.dispose();
      (a.mesh.material as THREE.Material).dispose();
      p.ammo = Math.min(resolvePlayerStats(g).maxAmmo, p.ammo + 1);
      g.fx.sparks(a.x, 0.5, a.z, 0xf2b51c, 5, 3);
      audio.coin();
      g.emitHud();
    }
  }
}
