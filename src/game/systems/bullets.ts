import { clockmakerClock, projectileDt } from '../clockmaker';
import { makeBulletMesh } from '../voxel';
import { audio } from '../audio';
import { segAABB } from '../movement';
import { segPointT, type Collider, type Enemy, type Bullet } from '../game-types';
import { damageRock } from './arena';
import { hitPlayer, tryParryBullet } from './player-actions';
import { damageEnemy, moveEnemy } from './enemies';
import { destroyHazard } from './hazards';
import { damageBoss } from './clockmaker-boss';
import { igniteBarrel } from './pickups';
import type { Game } from '../game';

export function spawnBullet(g: Game, 
  x: number,
  z: number,
  angle: number,
  speed: number,
  owner: 'player' | 'enemy' | 'parried',
  color: number,
  trail: number,
  size: number,
  fromBoss: boolean,
  fromEnemy: Enemy | null,
  parryable = true,
): void {
  const mesh = makeBulletMesh(color, trail, size);
  mesh.position.set(x, 0.55, z);
  mesh.rotation.y = angle;
  g.gameGroup.add(mesh);
  g.bullets.push({
    mesh,
    x,
    z,
    vx: Math.sin(angle) * speed,
    vz: Math.cos(angle) * speed,
    owner,
    fromBoss,
    bossOwner: fromBoss ? g.boss : null,
    bossClock: fromBoss && g.boss ? clockmakerClock(g.boss.phase) : null,
    fromEnemy,
    parryable,
    life: 4,
    age: 0,
    alive: true,
  });
}

export function updateBullets(g: Game, simDt: number, realDt: number): void {
  const p = g.player!;
  if (!p) return;
  for (const b of g.bullets) {
    if (!b.alive) continue;
    const bulletDt = projectileDt(b.bossClock, simDt, realDt);
    b.life -= bulletDt;
    b.age += bulletDt;
    if (b.life <= 0) {
      removeBullet(g, b);
      continue;
    }
    const x0 = b.x;
    const z0 = b.z;
    const dx = b.vx * bulletDt;
    const dz = b.vz * bulletDt;
    if (Math.abs(dx) < 1e-9 && Math.abs(dz) < 1e-9) {
      b.mesh.position.set(b.x, 0.55, b.z);
      continue;
    }
    const x1 = x0 + dx;
    const z1 = z0 + dz;

    // nearest solid
    let wallT = 1;
    let wallHit: Collider | null = null;
    for (const c of g.colliders) {
      if (!c.active || c.kind === 'boss') continue;
      const t = segAABB(x0, z0, dx, dz, c.minX, c.maxX, c.minZ, c.maxZ);
      if (t < wallT) {
        wallT = t;
        wallHit = c;
      }
    }

    // entities before the wall
    let hitSomething = false;
    if (b.owner === 'player' || b.owner === 'parried') {
      for (const h of g.hazards) {
        if (!h.active || h.kind !== 'ward') continue;
        const t = segPointT(x0, z0, dx, dz, h.x, h.z);
        if (t > wallT) continue;
        const hx = x0 + dx * t;
        const hz = z0 + dz * t;
        if (Math.hypot(hx - h.x, hz - h.z) > 0.34) continue;
        destroyHazard(g, h);
        removeBullet(g, b);
        hitSomething = true;
        break;
      }
      if (hitSomething) continue;
      for (const e of g.enemies) {
        if (!e.alive) continue;
        const t = segPointT(x0, z0, dx, dz, e.x, e.z);
        if (t > wallT) continue;
        const px = x0 + dx * t;
        const pz = z0 + dz * t;
        if (Math.hypot(px - e.x, pz - e.z) > e.def.radius + 0.06) continue;
        // stone and the ronin's blade turn bullets away
        if (e.def.stalk || e.ronin) {
          deflectBullet(g, e, b, px, pz);
          hitSomething = true;
          break;
        }
        if (e.type === 'shield') {
          const fwdX = Math.sin(e.angle);
          const fwdZ = Math.cos(e.angle);
          const vlen = Math.hypot(b.vx, b.vz) || 1;
          const dot = (b.vx / vlen) * fwdX + (b.vz / vlen) * fwdZ;
          if (dot < -0.25) {
            g.fx.sparks(px, 0.6, pz, 0xffe08a, 6, 4);
            audio.impact();
            removeBullet(g, b);
            hitSomething = true;
            break;
          }
        }
        // a deflected shot is a master's shot: it kills outright (#15)
        damageEnemy(g, e, b.owner === 'parried' ? e.hp : 1);
        removeBullet(g, b);
        hitSomething = true;
        break;
      }
      if (!hitSomething && g.boss && g.boss.alive) {
        const t = segPointT(x0, z0, dx, dz, g.boss.x, g.boss.z);
        if (t <= wallT) {
          const bx = x0 + dx * t;
          const bz = z0 + dz * t;
          if (Math.hypot(bx - g.boss.x, bz - g.boss.z) < 1.05) {
            damageBoss(g);
            removeBullet(g, b);
            hitSomething = true;
          }
        }
      }
    } else if (b.owner === 'enemy') {
      if (!b.fromBoss) {
        for (const e of g.enemies) {
          if (!e.alive || e === b.fromEnemy) continue;
          const t = segPointT(x0, z0, dx, dz, e.x, e.z);
          if (t > wallT) continue;
          const px = x0 + dx * t;
          const pz = z0 + dz * t;
          if (Math.hypot(px - e.x, pz - e.z) <= e.def.radius + 0.05) {
            if (e.def.stalk || e.ronin) {
              deflectBullet(g, e, b, px, pz);
            } else {
              damageEnemy(g, e, 1);
              removeBullet(g, b);
            }
            hitSomething = true;
            break;
          }
        }
      }
      if (!hitSomething) {
        const t = segPointT(x0, z0, dx, dz, p.x, p.z);
        if (t <= wallT) {
          const px = x0 + dx * t;
          const pz = z0 + dz * t;
          if (Math.hypot(px - p.x, pz - p.z) < 0.34) {
            if (p.invuln <= 0 && !tryParryBullet(g, b, px, pz)) hitPlayer(g);
            removeBullet(g, b);
            hitSomething = true;
          }
        }
      }
    }
    if (hitSomething) continue;

    if (wallHit && wallT < 1) {
      const px = x0 + dx * wallT;
      const pz = z0 + dz * wallT;
      if (wallHit.kind === 'barrel' && wallHit.barrel && wallHit.barrel.alive) {
        igniteBarrel(g, wallHit.barrel);
      } else if (wallHit.kind === 'rock' && wallHit.rock) {
        damageRock(g, wallHit.rock, 1);
      } else {
        g.fx.sparks(px, 0.55, pz, b.owner === 'enemy' ? 0xff6a4d : g.loadout.trail.color, 3, 2.2);
      }
      removeBullet(g, b);
      continue;
    }

    b.x = x1;
    b.z = z1;
    b.mesh.position.set(b.x, 0.55, b.z);
    b.mesh.rotation.y = Math.atan2(b.vx, b.vz);
  }
  // dead bullets used to pile up in the array for the whole level
  if (g.bullets.some((b) => !b.alive)) g.bullets = g.bullets.filter((b) => b.alive);
}

/**
 * Bullets that do no damage: stone shoves the statue back a little, the
 * ronin parries with the blade (no push).
 */
export function deflectBullet(g: Game, e: Enemy, b: Bullet, px: number, pz: number): void {
  const push = e.def.stalk?.bulletPush ?? 0;
  if (push > 0) {
    const vlen = Math.hypot(b.vx, b.vz) || 1;
    moveEnemy(g, e, (b.vx / vlen) * push, (b.vz / vlen) * push);
  }
  if (e.ronin) {
    e.avatar.guard();
    g.fx.sparks(px, 0.9, pz, 0xffe08a, 8, 4);
    audio.parry();
  } else {
    g.fx.sparks(px, 0.6, pz, 0xd8d4c8, 6, 4);
    audio.impact();
  }
  removeBullet(g, b);
}

export function removeBullet(g: Game, b: Bullet): void {
  b.alive = false;
  // geometry and materials are shared (see makeBulletMesh): only leave the scene
  g.gameGroup.remove(b.mesh);
}

export function clearEnemyBulletsNear(g: Game, x: number, z: number, r: number): void {
  for (const b of g.bullets) {
    if (!b.alive || b.owner !== 'enemy') continue;
    if (Math.hypot(b.x - x, b.z - z) < r) removeBullet(g, b);
  }
}

export function clearBullets(g: Game): void {
  for (const b of g.bullets) if (b.alive) removeBullet(g, b);
  g.bullets = [];
}
