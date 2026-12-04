import * as THREE from 'three';
import type { CloakTuning, StalkTuning, StrikeTuning } from '../levels';
import { dodgeDirection } from '../dodge';
import { clockDt } from '../clockmaker';
import { audio } from '../audio';
import { inCone, moveCircle, segAABB } from '../movement';
import { clamp, damp, NO_THREATS, ENEMY_TURN_RATE, LOS_BREAK_DELAY, ENEMY_FIRE_JITTER, angleLerp, type Collider, type Enemy, type Bullet } from '../game-types';
import { hitPlayer } from './player-actions';
import { hitRonin, updateRonin } from './ronin-boss';
import { createMortarHazard, placeWards } from './hazards';

import { dropAmmo } from './pickups';
import type { Game } from '../game';

export function moveEnemy(g: Game, e: Enemy, dx: number, dz: number): void {
  if (dx === 0 && dz === 0) return;
  const r = e.def.radius;
  moveCircle(e, dx, dz, r, g.colliders);
  const maxX = g.halfW - 0.5 - r + 0.2;
  const maxZ = g.halfH - 0.5 - r + 0.2;
  e.x = clamp(e.x, -maxX, maxX);
  e.z = clamp(e.z, -maxZ, maxZ);
}

/**
 * Walk toward a goal near the player (the player by default). The arena's
 * flow field picks the route around cover, on every difficulty; without a
 * route (unreachable goal) it falls back to the straight line, sliding along
 * cover instead of grinding into it.
 */
export function seekEnemy(g: Game, 
  e: Enemy,
  dirX: number,
  dirZ: number,
  pace: number,
  simDt: number,
  goalX = g.player?.x,
  goalZ = g.player?.z,
): void {
  if (g.nav && goalX !== undefined && goalZ !== undefined) {
    const route = g.nav.direction(g.colliders, e.x, e.z, e.def.radius, goalX, goalZ);
    if (route) {
      dirX = route.x;
      dirZ = route.z;
    }
  }
  const bx = e.x;
  const bz = e.z;
  moveEnemy(g, e, dirX * pace * simDt, dirZ * pace * simDt);
  if (Math.hypot(e.x - bx, e.z - bz) < 1e-4) {
    const side = e.strafeDir;
    moveEnemy(g, e, dirZ * side * pace * 0.85 * simDt, -dirX * side * pace * 0.85 * simDt);
    if (Math.hypot(e.x - bx, e.z - bz) < 1e-4) e.strafeDir *= -1;
  }
}

export function hasLOS(g: Game, x0: number, z0: number, x1: number, z1: number, ignore?: Collider): boolean {
  const dx = x1 - x0;
  const dz = z1 - z0;
  for (const c of g.colliders) {
    if (!c.active || c.kind === 'boss' || c === ignore) continue;
    const t = segAABB(x0, z0, dx, dz, c.minX, c.maxX, c.minZ, c.maxZ);
    if (t < 0.999) return false;
  }
  return true;
}

export function losEnd(g: Game, x0: number, z0: number, x1: number, z1: number): number {
  const dx = x1 - x0;
  const dz = z1 - z0;
  let best = 1;
  for (const c of g.colliders) {
    if (!c.active || c.kind === 'boss') continue;
    const t = segAABB(x0, z0, dx, dz, c.minX, c.maxX, c.minZ, c.maxZ);
    if (t < best) best = t;
  }
  return best;
}

export function updateEnemies(g: Game, simDt: number, realDt: number): void {
  const p = g.player!;
  const level = g.level!;
  const windupMult = (g.loadout.skin.enemyWindupMult ?? 1) * g.difficulty.enemyWindupMult;
  // one flow field toward the player for every enemy (cheap: rebuilt only on change)
  g.nav?.update(g.colliders, p.x, p.z);
  // bullets enemies may sidestep: the player's own and the ones the player parried
  const threats = g.difficulty.enemyDodge
    ? g.bullets.filter((b) => b.alive && b.owner !== 'enemy')
    : NO_THREATS;

  for (const e of g.enemies) {
    if (!e.alive) continue;
    e.avatar.group.position.x = e.x;
    e.avatar.group.position.z = e.z;
    e.avatar.animate(realDt, g.timeScale);
    e.bashRecovery = Math.max(0, e.bashRecovery - realDt);
    // the body clock drives grace, turning and movement ('world' for everyone but the statue)
    const bodyDt = clockDt(e.def.clock ?? 'world', simDt, realDt);
    const cloak = e.def.cloak;
    if (cloak) updateCloak(g, e, cloak, simDt, realDt);
    if (e.grace > 0) {
      e.grace -= bodyDt;
      e.avatar.setCharge(0);
      continue;
    }
    const dx = p.x - e.x;
    const dz = p.z - e.z;
    const dist = Math.hypot(dx, dz) || 1e-6;
    const dirX = dx / dist;
    const dirZ = dz / dist;
    const targetAngle = Math.atan2(dirX, dirZ);
    e.angle = angleLerp(e.angle, targetAngle, Math.min(1, bodyDt * ENEMY_TURN_RATE));
    e.avatar.group.rotation.y = e.angle;
    const see = hasLOS(g, e.x, e.z, p.x, p.z) && dist < e.def.sightRange;
    const lunge = e.def.lunge;

    if (updateDodge(g, e, simDt, threats)) continue;

    // the midboss runs its own state machine (it never uses the shared windup)
    if (e.ronin) {
      updateRonin(g, e, e.ronin, simDt, realDt, dist, dirX, dirZ, targetAngle, see);
      continue;
    }

    if (e.windup > 0) {
      e.windup = Math.max(0, e.windup - clockDt(e.windupClock, simDt, realDt));
      e.charge = clamp(1 - e.windup / Math.max(0.01, e.windupMax), 0, 1);
      e.avatar.setCharge(e.charge);
      const laser = e.def.laser;
      if (laser && e.laser && e.laserMat) {
        e.laser.visible = true;
        // The laser tracks the player until `lockAt`, then promises one fixed line.
        if (e.charge < laser.lockAt) e.aimAngle = targetAngle;
        const reach = laser.length;
        const t = losEnd(g, e.x, e.z, e.x + Math.sin(e.aimAngle) * reach, e.z + Math.cos(e.aimAngle) * reach);
        const ex = e.x + Math.sin(e.aimAngle) * reach * t;
        const ez = e.z + Math.cos(e.aimAngle) * reach * t;
        const pos = e.laser.geometry.getAttribute('position') as THREE.BufferAttribute;
        pos.setXYZ(0, e.x, 1.02, e.z);
        pos.setXYZ(1, ex, 0.6, ez);
        pos.needsUpdate = true;
        e.laserMat.opacity = 0.15 + e.charge * 0.8;
      }
      // Common shots and uncommitted melee can be denied by breaking sight.
      if (!see && e.attackKind !== 'mortar') {
        e.windup = 0;
        e.charge = 0;
        e.avatar.setCharge(0);
        if (e.laser) e.laser.visible = false;
        if (e.laserMat) e.laserMat.opacity = 0;
        if (e.attackKind === 'shot') e.fireTimer += LOS_BREAK_DELAY;
        continue;
      }
      if (e.windup <= 0) {
        if (e.attackKind === 'shot') {
          enemyFire(g, e, dist);
          e.burstLeft = e.def.burst - 1;
          e.burstTimer = e.def.burstGap;
        } else if (e.attackKind === 'bash') {
          shieldBash(g, e, dist);
        } else if (e.attackKind === 'lunge' && lunge) {
          e.lungeTime = lunge.duration;
          e.lungeX = Math.sin(e.aimAngle);
          e.lungeZ = Math.cos(e.aimAngle);
          e.lungeCd = lunge.cooldown * g.difficulty.enemyFireMult;
          g.fx.ring(e.x, e.z, 0xff9a1f, 1.1, 0.3);
          audio.slash(true);
        } else if (e.attackKind === 'wards') {
          placeWards(g, e);
        } else if (e.attackKind === 'grab') {
          statueGrab(g, e, dist);
        } else if (e.attackKind === 'strike') {
          ninjaStrike(g, e, dist);
        }
        if (e.laser) e.laser.visible = false;
        if (e.laserMat) e.laserMat.opacity = 0;
        e.fireTimer =
          (e.def.fireEvery / level.fireScale) * g.difficulty.enemyFireMult + Math.random() * ENEMY_FIRE_JITTER;
        e.avatar.setCharge(0);
        e.charge = 0;
      }
      continue;
    }

    if (e.burstLeft > 0) {
      e.burstTimer -= simDt;
      if (e.burstTimer <= 0) {
        enemyFire(g, e, dist);
        e.burstLeft--;
        e.burstTimer = e.def.burstGap;
      }
      continue;
    }

    // movement and attack commitment
    const stalk = e.def.stalk;
    if (stalk) {
      updateStalker(g, e, stalk, bodyDt, dist, dirX, dirZ, targetAngle, see);
      continue;
    }
    const strike = e.def.strike;
    if (strike) {
      updateStriker(g, e, strike, simDt, dist, targetAngle, see);
      continue;
    }

    if (lunge) {
      e.lungeCd = Math.max(0, e.lungeCd - simDt);
      if (e.lungeTime > 0) {
        e.lungeTime -= simDt;
        const step = lunge.speed * g.difficulty.enemySpeedMult * simDt;
        moveEnemy(g, e, e.lungeX * step, e.lungeZ * step);
        if (Math.hypot(e.x - p.x, e.z - p.z) < lunge.contactRange) hitPlayer(g);
        e.avatar.setCharge(1);
      } else if (e.lungeCd <= 0 && dist < lunge.triggerRange) {
        e.attackKind = 'lunge';
        e.windupClock = 'real';
        e.windup = lunge.windup * Math.max(lunge.minWindupMult, g.difficulty.enemyWindupMult);
        e.windupMax = e.windup;
        e.aimAngle = targetAngle;
        e.charge = 0;
        g.fx.ring(e.x, e.z, 0xff9a1f, 1.45, 0.5);
        tryEnemySfx(g);
      } else {
        seekEnemy(g, e, dirX, dirZ, e.def.moveSpeed * g.difficulty.enemySpeedMult, simDt);
        e.avatar.setCharge(e.lungeCd < 0.45 ? 0.5 : 0);
      }
      continue;
    }

    const bash = e.def.bash;
    const reposition = e.def.reposition;
    const kite = e.def.kite;
    if (bash) {
      if (e.bashRecovery <= 0 && dist > bash.holdDistance) {
        const pace = (see ? e.def.moveSpeed : e.def.moveSpeed * bash.blindPaceMult) * g.difficulty.enemySpeedMult;
        seekEnemy(g, e, dirX, dirZ, pace, simDt);
      }
    } else if (reposition) {
      if (!see && dist > reposition.minDistance) {
        seekEnemy(g, e, dirX, dirZ, reposition.speed * g.difficulty.enemySpeedMult, simDt);
      }
    } else if (kite) {
      if (see) {
        const perpX = dirZ;
        const perpZ = -dirX;
        let mx = perpX * e.def.strafe * e.strafeDir;
        let mz = perpZ * e.def.strafe * e.strafeDir;
        if (dist > kite.approachBeyond) {
          mx += dirX * kite.approachSpeed;
          mz += dirZ * kite.approachSpeed;
        } else if (dist < kite.retreatWithin) {
          mx -= dirX * kite.retreatSpeed;
          mz -= dirZ * kite.retreatSpeed;
        }
        mx *= g.difficulty.enemySpeedMult;
        mz *= g.difficulty.enemySpeedMult;
        const beforeX = e.x;
        const beforeZ = e.z;
        moveEnemy(g, e, mx * simDt, mz * simDt);
        if (Math.abs(e.x - beforeX) < 1e-4 && Math.abs(e.z - beforeZ) < 1e-4) e.strafeDir *= -1;
      } else {
        const pace = (dist > kite.seekFar ? kite.seekFarSpeed : kite.seekNearSpeed) * g.difficulty.enemySpeedMult;
        seekEnemy(g, e, dirX, dirZ, pace, simDt);
      }
    }

    e.fireTimer -= simDt;
    if (!see || e.fireTimer > 0 || e.bashRecovery > 0) continue;
    e.aimAngle = targetAngle;
    const mortar = e.def.mortar;
    if (bash && dist < bash.triggerRange) {
      e.attackKind = 'bash';
      e.windupClock = 'real';
      e.windup = bash.windup * Math.max(bash.minWindupMult, g.difficulty.enemyWindupMult);
      e.windupMax = e.windup;
      g.fx.ring(e.x, e.z, 0xff6a3d, 1.8, 0.55);
      tryEnemySfx(g);
    } else if (mortar) {
      e.attackKind = 'mortar';
      e.windupClock = 'real';
      e.windup = e.def.windup * Math.max(mortar.minWindupMult, g.difficulty.enemyWindupMult);
      e.windupMax = e.windup;
      createMortarHazard(g, e);
      tryEnemySfx(g);
    } else if (e.def.wards) {
      e.attackKind = 'wards';
      e.windupClock = 'world';
      e.windup = e.def.windup * windupMult;
      e.windupMax = e.windup;
      tryEnemySfx(g);
    } else {
      e.attackKind = 'shot';
      e.windupClock = 'world';
      e.windup = e.def.windup * windupMult;
      e.windupMax = e.windup;
      if (e.type === 'sniper') tryEnemySfx(g, 0.1);
    }
    e.charge = 0;
  }
}

export function shieldBash(g: Game, e: Enemy, dist: number): void {
  const p = g.player!;
  const bash = e.def.bash;
  if (!bash) return;
  e.bashRecovery = bash.recovery;
  g.fx.slash(e.x, e.z, e.aimAngle, 0xff6a3d, 1.9, false);
  audio.slash(true);
  g.shake = Math.max(g.shake, 0.2);
  if (dist < bash.hitRange && inCone(e.x, e.z, e.aimAngle, p.x, p.z, bash.halfArc) && hasLOS(g, e.x, e.z, p.x, p.z)) {
    hitPlayer(g);
  }
}

/**
 * Statue: its body clock is inverted, so it walks only while the player
 * stands still and freezes the moment they move, mid-step or mid-grab.
 */
export function updateStalker(g: Game, 
  e: Enemy,
  stalk: StalkTuning,
  bodyDt: number,
  dist: number,
  dirX: number,
  dirZ: number,
  targetAngle: number,
  see: boolean,
): void {
  e.attackCd = Math.max(0, e.attackCd - bodyDt);
  if (e.attackCd > 0) return;
  if (see && dist < stalk.triggerRange) {
    e.attackKind = 'grab';
    e.windupClock = 'inverted';
    e.windup = stalk.windup * Math.max(stalk.minWindupMult, g.difficulty.enemyWindupMult);
    e.windupMax = e.windup;
    e.aimAngle = targetAngle;
    e.charge = 0;
    g.fx.ring(e.x, e.z, e.def.color, stalk.hitRange, 0.5);
    tryEnemySfx(g);
    return;
  }
  seekEnemy(g, e, dirX, dirZ, stalk.speed * g.difficulty.enemySpeedMult, bodyDt);
  // the eyes glow while it is awake, which is exactly while the player is still
  e.avatar.setCharge(0.35 * (1 - g.timeScale));
}

export function statueGrab(g: Game, e: Enemy, dist: number): void {
  const p = g.player!;
  const stalk = e.def.stalk;
  if (!stalk) return;
  e.attackCd = stalk.recovery;
  g.fx.slash(e.x, e.z, e.aimAngle, e.def.color, stalk.hitRange, false);
  audio.slash(true);
  g.shake = Math.max(g.shake, 0.25);
  // an embrace, not a swing: no cone, only reach and sight
  if (dist < stalk.hitRange && hasLOS(g, e.x, e.z, p.x, p.z)) hitPlayer(g);
}

/**
 * Ninja: circles to the player's back and strikes in world time. Standing
 * still freezes the strike in plain view; a parry facing it kills the ninja.
 */
export function updateStriker(g: Game, 
  e: Enemy,
  strike: StrikeTuning,
  simDt: number,
  dist: number,
  targetAngle: number,
  see: boolean,
): void {
  const p = g.player!;
  e.attackCd = Math.max(0, e.attackCd - simDt);
  if (e.attackCd <= 0 && see && dist < strike.triggerRange) {
    e.attackKind = 'strike';
    e.windupClock = 'world';
    e.windup = strike.windup * Math.max(strike.minWindupMult, g.difficulty.enemyWindupMult);
    e.windupMax = e.windup;
    e.aimAngle = targetAngle;
    e.charge = 0;
    g.fx.ring(e.x, e.z, e.def.color, strike.hitRange, 0.45);
    tryEnemySfx(g);
    return;
  }
  // aim for the point `flankOffset` behind where the player is facing
  const tx = p.x - Math.sin(p.angle) * strike.flankOffset;
  const tz = p.z - Math.cos(p.angle) * strike.flankOffset;
  const gx = tx - e.x;
  const gz = tz - e.z;
  const gd = Math.hypot(gx, gz);
  if (gd > 0.15) seekEnemy(g, e, gx / gd, gz / gd, strike.speed * g.difficulty.enemySpeedMult, simDt, tx, tz);
  e.avatar.setCharge(0);
}

export function ninjaStrike(g: Game, e: Enemy, dist: number): void {
  const p = g.player!;
  const strike = e.def.strike;
  if (!strike) return;
  e.attackCd = strike.recovery;
  // a parry facing the blade turns the strike into the ninja's death
  if (p.parryTime > 0 && dist < strike.hitRange + 0.4 && inCone(p.x, p.z, p.angle, e.x, e.z, 1.3)) {
    p.parryTime = 0;
    g.fx.ring(p.x, p.z, 0x2ee6d0, p.parryRadius * 0.9, 0.36);
    g.fx.sparks(e.x, 0.6, e.z, 0x2ee6d0, 10, 5);
    g.shake = Math.max(g.shake, 0.2);
    audio.parry();
    g.focus = Math.min(100, g.focus + 6);
    damageEnemy(g, e, e.hp);
    return;
  }
  g.fx.slash(e.x, e.z, e.aimAngle, e.def.color, strike.hitRange, false);
  audio.slash(true);
  if (
    dist < strike.hitRange &&
    inCone(e.x, e.z, e.aimAngle, p.x, p.z, strike.halfArc) &&
    hasLOS(g, e.x, e.z, p.x, p.z)
  ) {
    hitPlayer(g);
  }
}

/**
 * Cloak: fades while the world runs and shows itself when time stops. A
 * strike being charged is always fully visible, so no hit comes unseen.
 */
export function updateCloak(g: Game, e: Enemy, cloak: CloakTuning, simDt: number, realDt: number): void {
  const striking = e.windup > 0 && e.attackKind === 'strike';
  const target = striking ? 1 : 1 - (1 - cloak.minOpacity) * g.timeScale;
  e.visibility = damp(e.visibility, target, 14, realDt);
  e.avatar.setOpacity(e.visibility);
  if (e.visibility >= cloak.radarAbove || simDt <= 0) return;
  // while hidden it still disturbs the ground: the trail is the clue
  e.trailTimer -= simDt;
  if (e.trailTimer <= 0) {
    e.trailTimer = cloak.trailEvery;
    g.fx.dust(e.x, e.z, 0x9a90a8, 2);
  }
}

/**
 * Impossible only: a short sidestep away from an incoming bullet, in world
 * time (stopping freezes it with the bullet, so a planned shot still has a
 * chance). The bullet must have flown the reaction time first, so close shots
 * land (dodge.ts). Never while an attack is charging, bursting or lunging, and
 * never again before the cooldown. Returns true while mid-dodge (skip its AI).
 */
export function updateDodge(g: Game, e: Enemy, simDt: number, threats: readonly Bullet[]): boolean {
  const dodge = e.def.dodge;
  if (!dodge) return false;
  if (e.dodgeTime > 0) {
    e.dodgeTime -= simDt;
    const step = dodge.speed * simDt;
    moveEnemy(g, e, e.dodgeX * step, e.dodgeZ * step);
    return true;
  }
  e.dodgeCd = Math.max(0, e.dodgeCd - simDt);
  if (threats.length === 0 || e.dodgeCd > 0 || e.windup > 0 || e.burstLeft > 0 || e.lungeTime > 0) return false;
  const side = dodgeDirection(e.x, e.z, e.def.radius, threats, e.strafeDir, dodge.reaction);
  if (!side) return false;
  e.dodgeX = side.x;
  e.dodgeZ = side.z;
  e.dodgeTime = dodge.time;
  e.dodgeCd = dodge.cooldown;
  g.trace?.(`dodge:${e.type}`);
  g.fx.dust(e.x, e.z, 0xbfae8c, 3);
  return true;
}

export function separateEnemies(g: Game): void {
  for (let i = 0; i < g.enemies.length; i++) {
    const a = g.enemies[i];
    if (!a.alive) continue;
    for (let j = i + 1; j < g.enemies.length; j++) {
      const b = g.enemies[j];
      if (!b.alive) continue;
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const d = Math.hypot(dx, dz);
      const min = a.def.radius + b.def.radius + 0.05;
      if (d > 1e-5 && d < min) {
        const push = ((min - d) / 2) * 0.7;
        a.x -= (dx / d) * push;
        a.z -= (dz / d) * push;
        b.x += (dx / d) * push;
        b.z += (dz / d) * push;
      }
    }
  }
}

export function tryEnemySfx(g: Game, pitch = 0): void {
  if (g.realTime - g.lastEnemySfx < 0.05) return;
  g.lastEnemySfx = g.realTime;
  audio.enemyShoot();
}

export function enemyFire(g: Game, e: Enemy, dist: number): void {
  const p = g.player!;
  const level = g.level!;
  const lead = e.def.lead;
  const tx = p.x + p.vx * lead;
  const tz = p.z + p.vz * lead;
  let angle = e.type === 'sniper' ? e.aimAngle : Math.atan2(tx - e.x, tz - e.z);
  angle += (Math.random() - 0.5) * e.def.spread * 2;
  const speed = e.def.bulletSpeed * level.speedScale * g.difficulty.enemyBulletSpeedMult;
  const sx = e.x + Math.sin(angle) * 0.52;
  const sz = e.z + Math.cos(angle) * 0.52;
  g.spawnBullet(sx, sz, angle, speed, 'enemy', e.def.color, e.def.color, 0.95, false, e);
  g.fx.sparks(sx, 0.55, sz, e.def.color, 3, 2.4);
  tryEnemySfx(g);
  if (e.type === 'sniper' && e.laser) e.laser.visible = false;
}

export function damageEnemy(g: Game, e: Enemy, amount: number): void {
  if (!e.alive || amount <= 0) return;
  // the midboss counts hits, not damage, and blocks outside its opening
  if (e.ronin) {
    hitRonin(g, e);
    return;
  }
  e.hp = Math.max(0, e.hp - amount);
  if (e.hp <= 0) {
    killEnemy(g, e);
    return;
  }
  e.avatar.flash();
  g.fx.sparks(e.x, 0.62, e.z, 0xffe3b0, 4, 3);
  g.fx.ring(e.x, e.z, e.def.color, 0.65, 0.22);
  audio.impact();
  g.shake = Math.max(g.shake, 0.08);
}

export function killEnemy(g: Game, e: Enemy): void {
  if (!e.alive) return;
  e.alive = false;
  e.avatar.group.visible = false;
  g.fx.debris(e.x, 0.5, e.z, e.def.color, 11, 4.2, 0.1);
  g.fx.sparks(e.x, 0.6, e.z, 0xffe3b0, 6, 4);
  g.fx.ring(e.x, e.z, e.def.color, 1.2, 0.4);
  audio.kill();
  g.shake = Math.max(g.shake, 0.16);
  g.kills++;
  if (g.slowmo <= 0) g.focus = Math.min(100, g.focus + 14);
  removeEnemyExtras(g, e);
  if (!g.level?.noAmmoDrops && (Math.random() < 0.34 * g.difficulty.ammoDropMult || e.type === 'shield' || e.type === 'mortar' || e.type === 'warden' || g.level?.boss)) {
    dropAmmo(g, e.x, e.z);
  }
}

export function removeEnemyExtras(g: Game, e: Enemy): void {
  if (e.ronin) e.ronin.marks.group.visible = false;
  if (!e.laser) return;
  e.laser.visible = false;
  g.gameGroup.remove(e.laser);
  e.laser.geometry.dispose();
  e.laserMat?.dispose();
  e.laser = null;
}
