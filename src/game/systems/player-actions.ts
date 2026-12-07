import { ACTION_KICK } from '../timeflow';
import { recolorBulletMesh } from '../voxel';
import { audio } from '../audio';
import { BULLET_PARRY_HALF_ARC, BULLET_PARRY_REACH, canParryBullet, inCone, moveCircle, nextCombo, resolveCircle } from '../movement';
import { clamp, PLAYER_RADIUS, type PlayerState, type Bullet } from '../game-types';
import { BASE_PLAYER_STATS } from '../player-stats';
import { damageRock } from './arena';
import { damageEnemy, hasLOS, killEnemy } from './enemies';
import { hitRonin } from './ronin-boss';
import { destroyHazard } from './hazards';
import { clearEnemyBulletsNear, removeBullet } from './bullets';
import { damageBoss, isClockmakerFrozen } from './clockmaker-boss';
import { igniteBarrel } from './pickups';

import type { Game } from '../game';

export function tryDash(g: Game): void {
  if (g.mode === 'duel') return;
  const p = g.player;
  if (!p || g.state !== 'playing' || p.dashCd > 0 || isClockmakerFrozen(g)) return;
  const move = g.getMoveVector();
  let dx = move.x;
  let dz = move.z;
  if (dx === 0 && dz === 0) {
    const a = g.aimAngle(p);
    dx = Math.sin(a);
    dz = Math.cos(a);
  }
  const stats = g.playerStats;
  const dashDuration = stats?.dashDuration ?? BASE_PLAYER_STATS.dashDuration;
  p.dashTime = dashDuration;
  p.dashX = dx;
  p.dashZ = dz;
  p.dashCd = stats?.dashCooldown ?? p.dashMax;
  p.parryRecovery = 0;
  g.dashGhostTimer = 0;
  p.invuln = Math.max(p.invuln, stats?.dashInvuln ?? BASE_PLAYER_STATS.dashInvuln);
  for (let i = 0; i < 3; i++) {
    g.fx.afterimage(p.x - dx * i * 0.22, p.z - dz * i * 0.22, p.angle, g.loadout.skin.accent);
  }
  g.fx.sparks(p.x, 0.18, p.z, 0xf1eee4, 7, 3);
  g.fx.dust(p.x, p.z, 0xbfae8c, 5);
  g.fx.ring(p.x, p.z, g.loadout.trail.color, 1.0, 0.3);
  audio.dash();
  g.shake = Math.max(g.shake, 0.08);
}

/**
 * An action makes the world move a little (#7): it keeps running at the
 * action pace for `seconds` of real time, and starts at once.
 */
export function pulseTime(g: Game, p: PlayerState, seconds: number): void {
  p.actionPulse = Math.max(p.actionPulse, seconds);
  g.timeScale = Math.max(g.timeScale, ACTION_KICK);
}

export function tryShoot(g: Game): void {
  if (g.mode === 'duel') return;
  const p = g.player;
  if (!p || g.state !== 'playing' || p.fireCd > 0) return;
  const stats = g.playerStats;
  if (p.ammo <= 0) {
    audio.empty();
    p.fireCd = stats?.emptyFireCooldown ?? BASE_PLAYER_STATS.emptyFireCooldown;
    g.emitHud();
    return;
  }
  if (!g.sandbox?.infiniteAmmo) p.ammo -= 1;
  p.fireCd = stats?.fireCooldown ?? BASE_PLAYER_STATS.fireCooldown;
  pulseTime(g, p, p.fireCd);
  g.faceAim(p);
  const dx = Math.sin(p.angle);
  const dz = Math.cos(p.angle);
  const sx = p.x + dx * 0.58;
  const sz = p.z + dz * 0.58;
  const spread = 0.01;
  const a = p.angle + (Math.random() - 0.5) * spread;
  g.spawnBullet(sx, sz, a, 17.5, 'player', 0x7ff7ef, g.loadout.trail.color, 1, false, null);
  g.fx.sparks(sx, 0.56, sz, g.loadout.trail.color, 4, 3.2);
  g.shake = Math.max(g.shake, 0.075);
  audio.shoot();
  g.emitHud();
}

export function trySlash(g: Game): void {
  if (g.mode === 'duel') return;
  const p = g.player;
  if (!p || g.state !== 'playing' || p.slashCd > 0 || isClockmakerFrozen(g)) return;
  g.faceAim(p);
  const dashing = p.dashTime > 0;
  // slashCombo stores the index of the NEXT hit (it used to be incremented twice, skipping hit 2)
  const combo = nextCombo(p.slashWindow, p.slashCombo);
  const finisher = combo === 2 || dashing;
  const radius = dashing ? 3.1 : finisher ? 2.75 : 1.95;
  // half-angle of the swing: 1.35rad each side = 155 degrees in front
  const halfArc = finisher ? Math.PI : 1.35;
  const stats = g.playerStats;
  p.slashCd = dashing
    ? (stats?.dashSlashCooldown ?? BASE_PLAYER_STATS.dashSlashCooldown)
    : (stats?.slashCooldown ?? BASE_PLAYER_STATS.slashCooldown);
  p.slashTime = stats?.slashDuration ?? BASE_PLAYER_STATS.slashDuration;
  pulseTime(g, p, p.slashCd);
  p.slashCombo = finisher ? 0 : combo + 1;
  p.slashWindow = stats?.slashComboWindow ?? BASE_PLAYER_STATS.slashComboWindow;
  p.avatar.slash(combo, dashing);
  const lunge = dashing ? 0.7 : 0.32;
  g.movePlayer(p, Math.sin(p.angle) * lunge, Math.cos(p.angle) * lunge);

  let hits = 0;
  let cleared = 0;
  for (const e of g.enemies) {
    if (!e.alive) continue;
    const d = Math.hypot(e.x - p.x, e.z - p.z);
    if (d > radius + e.def.radius) continue;
    if (!inCone(p.x, p.z, p.angle, e.x, e.z, halfArc)) continue;
    if (!hasLOS(g, p.x, p.z, e.x, e.z)) continue;
    const slashDamage = e.type === 'shield' || finisher || dashing ? 2 : 1;
    damageEnemy(g, e, slashDamage);
    hits++;
  }
  for (const b of g.bullets) {
    if (!b.alive || b.owner !== 'enemy') continue;
    if (!(finisher || dashing) && cleared >= 3) break;
    const d = Math.hypot(b.x - p.x, b.z - p.z);
    if (d > radius + 0.2) continue;
    if (!inCone(p.x, p.z, p.angle, b.x, b.z, halfArc)) continue;
    if (!hasLOS(g, p.x, p.z, b.x, b.z)) continue;
    // only a timed parry sends bullets back (#15); the swing just cuts them
    removeBullet(g, b);
    cleared++;
  }
  for (const rock of g.rocks) {
    if (!rock.collider.active) continue;
    if (Math.hypot(rock.x - p.x, rock.z - p.z) > radius + 0.44) continue;
    if (!inCone(p.x, p.z, p.angle, rock.x, rock.z, halfArc)) continue;
    if (!hasLOS(g, p.x, p.z, rock.x, rock.z)) continue;
    damageRock(g, rock, 2);
    hits++;
  }
  for (const h of g.hazards) {
    if (!h.active || h.kind !== 'ward') continue;
    if (Math.hypot(h.x - p.x, h.z - p.z) > radius + 0.3) continue;
    if (!inCone(p.x, p.z, p.angle, h.x, h.z, halfArc)) continue;
    if (!hasLOS(g, p.x, p.z, h.x, h.z)) continue;
    destroyHazard(g, h);
    hits++;
  }
  if (g.boss && g.boss.alive) {
    const d = Math.hypot(g.boss.x - p.x, g.boss.z - p.z);
    if (d < radius + 1.2 && inCone(p.x, p.z, p.angle, g.boss.x, g.boss.z, halfArc)) {
      damageBoss(g);
      hits++;
    }
  }
  for (const barrel of g.barrels) {
    if (!barrel.alive) continue;
    if (Math.hypot(barrel.x - p.x, barrel.z - p.z) >= radius) continue;
    if (!hasLOS(g, p.x, p.z, barrel.x, barrel.z)) continue;
    if (inCone(p.x, p.z, p.angle, barrel.x, barrel.z, halfArc)) igniteBarrel(g, barrel);
  }
  if (hits > 0 || cleared > 0) {
    g.focus = Math.min(100, g.focus + hits * 7 + cleared * 4 + (dashing ? 5 : 0));
    g.shake = Math.max(g.shake, finisher ? 0.34 : 0.18);
    g.fx.sparks(p.x + Math.sin(p.angle) * 0.8, 0.6, p.z + Math.cos(p.angle) * 0.8, 0xfff1cf, 7, 4);
  }
  g.fx.slash(p.x, p.z, p.angle, g.loadout.skin.accent, radius, finisher);
  audio.slash(hits + cleared > 0);
  g.emitHud();
}

export function trySpecial(g: Game): void {
  if (g.mode === 'duel') return;
  const p = g.player;
  if (!p || g.state !== 'playing' || p.specialCd > 0 || isClockmakerFrozen(g)) return;
  if (g.focus < 100) {
    audio.empty();
    return;
  }
  const stats = g.playerStats;
  g.focus = 0;
  p.specialCd = stats?.specialCooldown ?? BASE_PLAYER_STATS.specialCooldown;
  p.invuln = Math.max(p.invuln, stats?.specialInvuln ?? BASE_PLAYER_STATS.specialInvuln);
  pulseTime(g, p, stats?.specialPulse ?? BASE_PLAYER_STATS.specialPulse);
  g.faceAim(p);
  const angle = p.angle;
  const fromX = p.x;
  const fromZ = p.z;
  const reach =
    stats?.specialReach ??
    (g.loadout.skin.id === 'skin-kitsune'
      ? BASE_PLAYER_STATS.kitsuneSpecialReach
      : BASE_PLAYER_STATS.specialReach);
  // swept, so the Iai stops at the first wall instead of teleporting past it
  g.movePlayer(p, Math.sin(angle) * reach, Math.cos(angle) * reach);
  const toX = p.x;
  const toZ = p.z;
  p.avatar.iai();
  for (let i = 0; i <= 4; i++) {
    const t = i / 4;
    g.fx.afterimage(fromX + (p.x - fromX) * t, fromZ + (p.z - fromZ) * t, angle, g.loadout.skin.accent);
  }
  g.slowmo = 0.5;
  g.shake = Math.max(g.shake, 0.9);

  const len = Math.hypot(toX - fromX, toZ - fromZ) || 1;
  const vx = (toX - fromX) / len;
  const vz = (toZ - fromZ) / len;
  const killNearLine = (x: number, z: number): boolean => {
    const t = Math.max(0, Math.min(1, ((x - fromX) * vx + (z - fromZ) * vz) / len));
    return Math.hypot(x - (fromX + vx * t * len), z - (fromZ + vz * t * len)) < 1.75;
  };
  for (const e of g.enemies) {
    if (!e.alive) continue;
    if (!hasLOS(g, fromX, fromZ, e.x, e.z)) continue;
    if (!killNearLine(e.x, e.z) && Math.hypot(e.x - toX, e.z - toZ) >= 2.2) continue;
    // the midboss takes hits instead of dying: more with his guard down
    if (e.ronin) hitRonin(g, e, true, e.ronin.mode === 'recover' ? e.ronin.tuning.iaiHits.open : e.ronin.tuning.iaiHits.guarded);
    else killEnemy(g, e);
  }
  if (g.boss && g.boss.alive && (killNearLine(g.boss.x, g.boss.z) || Math.hypot(g.boss.x - toX, g.boss.z - toZ) < 2.7) && hasLOS(g, fromX, fromZ, g.boss.x, g.boss.z)) {
    damageBoss(g);
    damageBoss(g);
  }
  // the Iai cuts the bullets on its line; sending them back is the parry's job (#15)
  for (const b of g.bullets) {
    if (!b.alive || b.owner !== 'enemy') continue;
    if (!hasLOS(g, fromX, fromZ, b.x, b.z)) continue;
    if (killNearLine(b.x, b.z) || Math.hypot(b.x - toX, b.z - toZ) < 2.2) removeBullet(g, b);
  }
  for (const rock of g.rocks) {
    if (rock.collider.active && killNearLine(rock.x, rock.z)) damageRock(g, rock, 99);
  }
  for (const h of g.hazards) {
    if (!h.active || h.kind !== 'ward') continue;
    if (killNearLine(h.x, h.z) || Math.hypot(h.x - toX, h.z - toZ) < 1.4) destroyHazard(g, h);
  }
  for (const barrel of g.barrels) {
    if (barrel.alive && killNearLine(barrel.x, barrel.z)) igniteBarrel(g, barrel);
  }
  g.fx.specialLine(fromX, fromZ, toX, toZ, g.loadout.skin.accent);
  g.fx.shock(toX, toZ, g.loadout.skin.accent, 3.6);
  g.fx.ring(fromX, fromZ, 0xfff1cf, 2.2, 0.5);
  audio.special();
  g.events.onSpecial();
  g.emitHud();
}

export function tryParry(g: Game): void {
  if (g.mode === 'duel') return;
  const p = g.player;
  if (!p || g.state !== 'playing' || p.parryCd > 0 || p.parryRecovery > 0) return;
  const stats = g.playerStats;
  g.faceAim(p);
  p.parryTime = stats?.parryWindow ?? g.difficulty.parryWindow;
  p.parryAge = 0;
  p.parryCd = stats?.parryCooldown ?? p.parryMax;
  p.parryRecovery = stats?.parryRecovery ?? g.difficulty.parryRecovery;
  pulseTime(g, p, p.parryRecovery);
  p.avatar.pulseParry();
  g.fx.ring(p.x, p.z, 0x2ee6d0, p.parryRadius * 0.55, 0.22);
  audio.parry();
  g.emitHud();
}

export function parryNearby(g: Game): void {
  const p = g.player;
  if (!p || p.parryTime <= 0) return;
  for (const b of g.bullets) {
    if (!b.alive || b.owner !== 'enemy' || !b.parryable) continue;
    if (!canDeflect(g, p, b, b.x, b.z)) continue;
    deflect(g, p, b);
    return;
  }
}

export function canDeflect(g: Game, p: PlayerState, b: Bullet, bx: number, bz: number): boolean {
  const bulletParryWindow = g.playerStats?.bulletParryWindow ?? g.difficulty.bulletParryWindow;
  if (p.parryAge > bulletParryWindow) return false;
  const reach = p.parryRadius * BULLET_PARRY_REACH;
  if (!canParryBullet(p.x, p.z, p.angle, b.x, b.z, b.vx, b.vz, reach, bx, bz, BULLET_PARRY_HALF_ARC)) return false;
  return hasLOS(g, p.x, p.z, bx, bz);
}

export function deflect(g: Game, p: PlayerState, b: Bullet): void {
  reflectBullet(g, b, true);
  p.parryTime = 0;
  p.parryRecovery = Math.min(p.parryRecovery, 0.1);
  g.hitStop = 0.07;
  g.fx.ring(p.x, p.z, 0xffd23f, p.parryRadius * 0.9, 0.36);
  g.fx.sparks(p.x, 0.7, p.z, 0xffd76a, 16, 6);
  g.shake = Math.max(g.shake, 0.2);
  g.focus = Math.min(100, g.focus + 12);
  audio.deflect();
  g.events.onDeflect();
  g.emitHud();
}

export function tryParryBullet(g: Game, b: Bullet, bx = b.x, bz = b.z): boolean {
  const p = g.player;
  if (!p || p.parryTime <= 0 || b.owner !== 'enemy' || !b.parryable) return false;
  if (!canDeflect(g, p, b, bx, bz)) return false;
  deflect(g, p, b);
  return true;
}

/**
 * Sends an enemy bullet back as the player's. A deflection (`home`) aims at
 * whoever fired it when they are still alive and in sight; otherwise it
 * flies where the player faces.
 */
export function reflectBullet(g: Game, b: Bullet, home = false): void {
  const p = g.player!;
  const shooter = b.fromEnemy;
  const a =
    home && shooter?.alive && hasLOS(g, b.x, b.z, shooter.x, shooter.z)
      ? Math.atan2(shooter.x - b.x, shooter.z - b.z)
      : p.angle;
  b.vx = Math.sin(a) * 24;
  b.vz = Math.cos(a) * 24;
  b.owner = 'parried';
  b.fromBoss = false;
  b.bossOwner = null;
  b.bossClock = null;
  b.fromEnemy = null;
  b.life = 3;
  b.age = 0; // a new flight: enemies have to read it again
  b.mesh.rotation.y = a;
  // bullet materials are shared: switch g one to the gold set, never repaint in place
  recolorBulletMesh(b.mesh, 0xffd23f, 0xffb01c, 0xffd23f);
  g.fx.sparks(b.x, 0.55, b.z, 0xffd23f, 4, 3);
}

export function collidePlayer(g: Game, p: PlayerState): void {
  resolveCircle(p, PLAYER_RADIUS, g.colliders);
  clampPlayerToArena(g, p);
}

export function movePlayer(g: Game, p: PlayerState, dx: number, dz: number): void {
  moveCircle(p, dx, dz, PLAYER_RADIUS, g.colliders);
  clampPlayerToArena(g, p);
}

export function clampPlayerToArena(g: Game, p: PlayerState): void {
  const maxX = g.halfW - 0.5 + 0.18;
  const maxZ = g.halfH - 0.5 + 0.18;
  p.x = clamp(p.x, -maxX, maxX);
  p.z = clamp(p.z, -maxZ, maxZ);
}

export function hitPlayer(g: Game): void {
  const p = g.player;
  if (!p || g.state !== 'playing' || p.invuln > 0) return;
  g.events.onPlayerHit();
  if (g.sandbox?.invulnerable) {
    // show the hit, take nothing: lets you watch an enemy's whole pattern
    p.invuln = 0.35;
    g.fx.shock(p.x, p.z, 0xff3b2e, 1.4);
    audio.hit();
    return;
  }
  if (p.hp > 1) {
    p.hp -= 1;
    p.invuln = g.playerStats?.hitInvuln ?? g.difficulty.invulnTime;
    g.shake = Math.max(g.shake, 0.42);
    g.fx.shock(p.x, p.z, 0xff3b2e, 1.8);
    audio.hit();
    g.emitHud();
    return;
  }
  p.hp = 0;
  p.avatar.group.visible = false;
  g.state = 'dying';
  g.stateTimer = 0.95;
  g.deaths++;
  g.shake = 1.1;
  g.fx.shock(p.x, p.z, 0xff3b2e, 3.2);
  g.fx.debris(p.x, 0.6, p.z, g.loadout.skin.accent, 16, 4.5, 0.1);
  audio.lose();
  clearEnemyBulletsNear(g, p.x, p.z, 8);
  g.emitHud();
}
