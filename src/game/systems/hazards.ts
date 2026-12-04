import * as THREE from 'three';
import { clockDt } from '../clockmaker';
import { audio } from '../audio';
import { resolveCircle } from '../movement';
import { clamp, SKY_ARROW_HEIGHT, SKY_ARROW_GEO, SKY_ARROW_MAT, type Enemy, type GroundHazard, type Boss } from '../game-types';
import { damageRock } from './arena';
import { hitPlayer } from './player-actions';
import { damageEnemy, hasLOS } from './enemies';
import { igniteBarrel } from './pickups';
import type { Game } from '../game';

export function createMortarHazard(g: Game, e: Enemy): void {
  const p = g.player!;
  const mortar = e.def.mortar;
  if (!mortar) return;
  const x = p.x + p.vx * e.def.lead;
  const z = p.z + p.vz * e.def.lead;
  const target = { x, z };
  resolveCircle(target, 0.16, g.colliders);
  createHazard(g, 'mortar', target.x, target.z, mortar.radius, mortar.fuse, 'real', e);
  g.fx.ring(target.x, target.z, 0xff8a24, mortar.radius, 0.45);
  audio.enemyShoot();
}

export function placeWards(g: Game, e: Enemy): void {
  const p = g.player!;
  const wards = e.def.wards;
  if (!wards) return;
  const angle = Math.atan2(p.x - e.x, p.z - e.z);
  for (let i = 1; i <= wards.count; i++) {
    const distance = i * wards.spacing;
    const x = e.x + Math.sin(angle) * distance;
    const z = e.z + Math.cos(angle) * distance;
    if (distance > wards.maxDistance || !hasLOS(g, e.x, e.z, x, z)) break;
    createHazard(g, 'ward', x, z, wards.radius, wards.fuse, 'world', e);
  }
  audio.enemyShoot();
}

export function createHazard(g: Game, 
  kind: GroundHazard['kind'],
  x: number,
  z: number,
  radius: number,
  duration: number,
  clock: GroundHazard['clock'],
  owner: Enemy | null,
  bossOwner: Boss | null = null,
): void {
  const color = kind === 'mortar' ? 0xff6a2c : kind === 'skyarrow' ? 0xff3b2e : 0xe8d7a1;
  const group = new THREE.Group();
  group.position.set(x, 0, z);
  const disc = new THREE.Mesh(
    new THREE.CircleGeometry(radius, 40),
    // flat on the ground: one pass draws both faces (see FLAT_TRANSPARENT in fx.ts)
    new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.12,
      depthWrite: false,
      side: THREE.DoubleSide,
      forceSinglePass: true,
    }),
  );
  disc.rotation.x = -Math.PI / 2;
  disc.position.y = 0.035;
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(radius * 0.88, radius, 48),
    new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.7,
      depthWrite: false,
      side: THREE.DoubleSide,
      forceSinglePass: true,
    }),
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.045;
  group.add(disc, ring);
  let drop: THREE.Mesh | null = null;
  if (kind === 'skyarrow') {
    drop = new THREE.Mesh(SKY_ARROW_GEO, SKY_ARROW_MAT);
    drop.position.y = SKY_ARROW_HEIGHT;
    group.add(drop);
  }
  g.gameGroup.add(group);
  const armed = kind === 'mortar' || kind === 'skyarrow';
  g.hazards.push({ kind, x, z, radius, age: 0, duration, clock, armed, active: true, owner, bossOwner, mesh: group, disc, ring, drop });
}

export function updateHazards(g: Game, realDt: number, simDt: number): void {
  const p = g.player!;
  for (const h of g.hazards) {
    if (!h.active) continue;
    if (h.kind === 'ward' && !h.armed) {
      if (Math.hypot(p.x - h.x, p.z - h.z) < h.radius * 0.7 && hasLOS(g, h.x, h.z, p.x, p.z)) {
        h.armed = true;
        g.fx.ring(h.x, h.z, 0xe8d7a1, h.radius, 0.25);
        audio.parry();
      }
    }
    if (!h.armed) {
      (h.ring.material as THREE.MeshBasicMaterial).opacity = 0.42 + Math.sin(g.realTime * 5 + h.x) * 0.12;
      continue;
    }
    h.age += clockDt(h.clock, simDt, realDt);
    const t = clamp(h.age / h.duration, 0, 1);
    (h.disc.material as THREE.MeshBasicMaterial).opacity = 0.1 + t * 0.24;
    (h.ring.material as THREE.MeshBasicMaterial).opacity = 0.55 + t * 0.45;
    h.ring.scale.setScalar(0.94 + t * 0.08);
    // the arrow falls faster as it nears the ground
    if (h.drop) h.drop.position.y = 0.65 + (SKY_ARROW_HEIGHT - 0.65) * (1 - t * t);
    if (h.age < h.duration) continue;
    h.active = false;
    explodeHazard(g, h);
    removeHazard(g, h);
  }
  if (g.hazards.some((h) => !h.active)) g.hazards = g.hazards.filter((h) => h.active);
}

export function explodeHazard(g: Game, h: GroundHazard): void {
  const p = g.player!;
  const color = h.kind === 'mortar' ? 0xff6a2c : h.kind === 'skyarrow' ? 0xff3b2e : 0xe8d7a1;
  g.fx.shock(h.x, h.z, color, h.kind === 'mortar' ? h.radius * 1.8 : h.radius * 1.35);
  g.shake = Math.max(g.shake, h.kind === 'mortar' ? 0.38 : 0.2);
  audio.hit();
  if (h.kind === 'skyarrow') {
    // it falls straight down: no line of sight needed, and it only threatens the player
    if (Math.hypot(p.x - h.x, p.z - h.z) < h.radius) hitPlayer(g);
    g.fx.sparks(h.x, 0.3, h.z, 0xffe7a8, 6, 3);
    return;
  }
  if (Math.hypot(p.x - h.x, p.z - h.z) < h.radius && hasLOS(g, h.x, h.z, p.x, p.z)) hitPlayer(g);
  for (const e of g.enemies) {
    if (!e.alive || Math.hypot(e.x - h.x, e.z - h.z) >= h.radius) continue;
    if (!hasLOS(g, h.x, h.z, e.x, e.z)) continue;
    damageEnemy(g, e, h.kind === 'mortar' ? 2 : 1);
  }
  for (const barrel of g.barrels) {
    if (barrel.alive && Math.hypot(barrel.x - h.x, barrel.z - h.z) < h.radius * 1.25) igniteBarrel(g, barrel);
  }
  for (const rock of g.rocks) {
    if (Math.hypot(rock.x - h.x, rock.z - h.z) < h.radius * 1.15) damageRock(g, rock, 99);
  }
}

export function destroyHazard(g: Game, h: GroundHazard): void {
  if (!h.active) return;
  h.active = false;
  removeHazard(g, h);
  g.fx.sparks(h.x, 0.45, h.z, 0xffe4a8, 8, 4);
  g.fx.ring(h.x, h.z, 0xffe4a8, h.radius * 0.7, 0.25);
  g.focus = Math.min(100, g.focus + 2);
}

export function removeHazard(g: Game, h: GroundHazard): void {
  g.gameGroup.remove(h.mesh);
  h.disc.geometry.dispose();
  (h.disc.material as THREE.Material).dispose();
  h.ring.geometry.dispose();
  (h.ring.material as THREE.Material).dispose();
}

export function clearHazards(g: Game): void {
  for (const h of g.hazards) if (h.active) removeHazard(g, h);
  g.hazards = [];
}
