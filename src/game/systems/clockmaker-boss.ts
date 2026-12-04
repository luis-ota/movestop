import * as THREE from 'three';
import { LevelDef } from '../levels';
import { CLOCKMAKER, beamAngles, beamHits, clockmakerAttack, clockmakerElapsed, clockmakerPhase, clockmakerPosition, clockmakerTempo, clockmakerWindup, evaluateClockmakerFreeze, forBossAttacks, hourWaves, parryClockmakerFreeze, rainSpots } from '../clockmaker';
import { BossAvatar } from '../voxel';
import { audio } from '../audio';
import { bossHpFor } from '../difficulty';
import { resolveCircle } from '../movement';
import { clamp, PLAYER_RADIUS, angleLerp, type Collider, type Boss } from '../game-types';
import { hitPlayer } from './player-actions';

import { hasLOS } from './enemies';
import { createHazard, removeHazard } from './hazards';
import { removeBullet } from './bullets';

import type { Game } from '../game';

export function spawnBoss(g: Game, level: LevelDef, x: number, z: number): void {
  if (!level.boss) return;
  const avatar = new BossAvatar(0xff3b2e);
  avatar.group.position.set(x, 0, z);
  avatar.group.scale.setScalar(1.35);
  g.gameGroup.add(avatar.group);
  const collider: Collider = {
    minX: x - 1.2,
    maxX: x + 1.2,
    minZ: z - 1.2,
    maxZ: z + 1.2,
    active: true,
    kind: 'boss',
  };
  g.colliders.push(collider);
  const bossHp = bossHpFor(level.boss.hp, g.loadout.difficulty);
  const marks = new THREE.Group();
  const ring = (radius: number, color: number) => {
    const mesh = new THREE.Mesh(new THREE.RingGeometry(radius * 0.86, radius, 48), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.75, side: THREE.DoubleSide, depthWrite: false }));
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = 0.07;
    marks.add(mesh);
    return mesh;
  };
  const dial = ring(CLOCKMAKER.radius, 0xb98b42);
  dial.position.set(x, 0.04, z);
  for (let i = 0; i < 4; i++) {
    const mark = ring(0.3, 0xffd76a);
    const point = clockmakerPosition(x, z, i);
    mark.position.set(point.x, 0.05, point.z);
  }
  const destination = ring(1.15, 0xffb02e);
  const opening = ring(1.45, 0x7ff7ef);
  const attackMark = ring(1.5, 0xff3b2e);
  const attackLane = new THREE.Group();
  // 24 lanes: twelve hour lines and twelve half-hour lines at most
  const beamLanes = Array.from({ length: 24 }, () => {
    const lane = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ color: 0xff493b, transparent: true, opacity: 0.3, side: THREE.DoubleSide, depthWrite: false }));
    lane.rotation.x = -Math.PI / 2;
    const ray = new THREE.Group();
    ray.add(lane);
    attackLane.add(ray);
    return lane;
  });
  attackLane.visible = false;
  marks.add(attackLane);
  destination.visible = opening.visible = attackMark.visible = false;
  g.gameGroup.add(marks);
  g.boss = {
    x,
    z,
    hp: bossHp,
    maxHp: bossHp,
    phase: 1,
    angle: 0,
    cooldown: 2.2,
    windup: 0,
    alive: true,
    avatar,
    collider,
    addsSpawned: 0,
    centerX: x, centerZ: z, turn: 0, attack: 'beam', targetX: x, targetZ: z,
    aim: 0, recovery: 0, freeze: 0, marks, destination, opening, attackMark, attackLane, beamLanes,
    windupMax: 1, beams: [], pendingWave: null, flash: 0,
  };
}

export function removeBoss(g: Game): void {
  const boss = g.boss;
  if (!boss) return;
  clearBossAttacks(g, boss);
  if (boss.alive) disposeBossMarks(g, boss);
  boss.alive = false;
  boss.collider.active = false;
  boss.avatar.dispose();
  g.boss = null;
}

export function disposeBossMarks(g: Game, boss: Boss): void {
  g.gameGroup.remove(boss.marks);
  boss.marks.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.geometry.dispose();
    (mesh.material as THREE.Material).dispose();
  });
}

export function updateBoss(g: Game, simDt: number, dt: number): void {
  const boss = g.boss;
  if (!boss || !boss.alive) return;
  const p = g.player!;
  // his clock never fully stops: a player who never stops (or never moves) cannot stall him
  const elapsed = clockmakerElapsed(boss.phase, simDt, dt);
  boss.freeze = Math.max(0, boss.freeze - dt);
  boss.avatar.animate(dt, g.timeScale);
  boss.avatar.group.position.set(boss.x, 0, boss.z);
  boss.angle = angleLerp(boss.angle, Math.atan2(p.x - boss.x, p.z - boss.z), Math.min(1, dt * 2));
  boss.avatar.group.rotation.y = boss.angle;
  if (boss.flash > 0) {
    boss.flash -= dt;
    if (boss.flash <= 0) hideBossLanes(g, boss, boss.pendingWave === null);
  }
  // the half-hour wave of 'hours' keeps its own fuse, even during his opening
  if (boss.pendingWave) {
    boss.pendingWave.delay -= elapsed;
    if (boss.pendingWave.delay <= 0) {
      const wave = boss.pendingWave.angles;
      boss.pendingWave = null;
      fireBossBeams(g, boss, wave, 12);
    }
  }
  if (boss.recovery > 0) {
    boss.recovery = Math.max(0, boss.recovery - dt);
    syncBossOpening(g, boss);
    return;
  }
  const tempo = clockmakerTempo(boss.hp, boss.maxHp);
  if (boss.windup > 0) {
    boss.windup -= elapsed;
    boss.avatar.setCharge(clamp(1 - boss.windup / boss.windupMax, 0, 1));
    if (boss.windup > 0) return;
    boss.destination.visible = boss.attackMark.visible = false;
    boss.x = boss.targetX;
    boss.z = boss.targetZ;
    boss.avatar.group.position.set(boss.x, 0, boss.z);
    Object.assign(boss.collider, { minX: boss.x - 1.2, maxX: boss.x + 1.2, minZ: boss.z - 1.2, maxZ: boss.z + 1.2 });
    if (boss.attack === 'freeze') {
      const guard = evaluateClockmakerFreeze(
        { x: p.x, z: p.z, angle: p.angle, radius: p.parryRadius, time: p.parryTime, recovery: p.parryRecovery, focus: g.focus },
        boss, boss.attackMark.position, hasLOS(g, p.x, p.z, boss.x, boss.z),
      );
      if (guard.hit && guard.parried) {
        p.parryTime = guard.time;
        p.parryRecovery = guard.recovery;
        g.focus = guard.focus;
        g.fx.ring(p.x, p.z, 0x2ee6d0, p.parryRadius * 0.9, 0.36);
        g.fx.sparks(p.x, 0.7, p.z, 0xffd76a, 10, 5);
        g.shake = Math.max(g.shake, 0.14);
        g.emitHud();
      } else if (guard.hit) boss.freeze = 0.65;
    } else if (boss.attack === 'beam' || boss.attack === 'hours') {
      fireBossBeams(g, boss, boss.beams, 0);
    }
    g.fx.shock(boss.x, boss.z, 0xffb02e, 2);
    audio.enemyShoot();
    boss.avatar.setCharge(0);
    boss.recovery = CLOCKMAKER.recovery[boss.phase - 1];
    syncBossOpening(g, boss);
    // he speeds up as he loses health
    boss.cooldown = CLOCKMAKER.attackCooldown[g.loadout.difficulty][boss.phase - 1] / tempo;
    boss.turn++;
    return;
  }
  boss.cooldown -= elapsed;
  if (boss.cooldown > 0) return;
  boss.attack = clockmakerAttack(boss.phase, boss.turn);
  const destination = clockmakerPosition(boss.centerX, boss.centerZ, boss.turn);
  destination.x = clamp(destination.x, -g.halfW + 2, g.halfW - 2);
  destination.z = clamp(destination.z, -g.halfH + 2, g.halfH - 2);
  resolveCircle(destination, 1.3, g.colliders.filter((collider) => collider !== boss.collider));
  boss.targetX = destination.x;
  boss.targetZ = destination.z;
  boss.aim = Math.atan2(p.x - destination.x, p.z - destination.z);
  boss.windup = clockmakerWindup(boss.phase, tempo);
  boss.windupMax = boss.windup;
  boss.destination.position.set(destination.x, 0.07, destination.z);
  boss.destination.visible = true;
  boss.beams = [];
  boss.pendingWave = null;
  hideBossLanes(g, boss, true);
  if (boss.attack === 'freeze') {
    boss.attackMark.position.set(p.x, 0.07, p.z);
    boss.attackMark.visible = true;
  } else if (boss.attack === 'beam') {
    boss.beams = beamAngles(boss.aim, CLOCKMAKER.beamCount[boss.phase - 1]);
    showBossLanes(g, boss, destination, boss.beams, 0, false);
  } else if (boss.attack === 'hours') {
    const [hours, halves] = hourWaves(boss.aim);
    boss.beams = hours;
    boss.pendingWave = { angles: halves, delay: Infinity }; // armed on release
    showBossLanes(g, boss, destination, hours, 0, false);
    showBossLanes(g, boss, destination, halves, 12, true);
  } else {
    // rain: arrows fall fast on marks around the player, on their own (real-time) fuse
    for (const spot of rainSpots(p.x, p.z, CLOCKMAKER.rainCount[boss.phase - 1], boss.turn)) {
      spot.x = clamp(spot.x, -g.halfW + 1, g.halfW - 1);
      spot.z = clamp(spot.z, -g.halfH + 1, g.halfH - 1);
      createHazard(g, 'skyarrow', spot.x, spot.z, CLOCKMAKER.rainRadius, CLOCKMAKER.rainFuse, 'real', null, boss);
    }
  }
  g.fx.ring(destination.x, destination.z, 0xffb02e, 1.5, 0.6);
}

export function showBossLanes(g: Game, boss: Boss, origin: { x: number; z: number }, angles: number[], first: number, faint: boolean): void {
  const length = Math.hypot(g.halfW * 2, g.halfH * 2) + 4;
  boss.attackLane.position.set(origin.x, 0.06, origin.z);
  angles.forEach((angle, i) => {
    const lane = boss.beamLanes[first + i];
    if (!lane) return;
    const material = lane.material as THREE.MeshBasicMaterial;
    material.color.setHex(faint ? 0xffb347 : 0xff493b);
    material.opacity = faint ? 0.16 : 0.3;
    lane.parent!.visible = true;
    lane.parent!.rotation.y = angle;
    lane.position.z = length / 2;
    lane.scale.set(CLOCKMAKER.beamWidth, length, 1);
  });
  boss.attackLane.visible = true;
}

export function hideBossLanes(g: Game, boss: Boss, all: boolean): void {
  boss.beamLanes.forEach((lane, i) => {
    if (all || i < 12) lane.parent!.visible = false;
  });
  if (all) boss.attackLane.visible = false;
}

/**
 * Fires a wave of lasers from where he stands: they light up across the whole
 * arena at once and pass through walls. One hit per wave; a parry facing him
 * turns it, like the freeze.
 */
export function fireBossBeams(g: Game, boss: Boss, angles: number[], firstLane: number): void {
  const p = g.player!;
  angles.forEach((_, i) => {
    const lane = boss.beamLanes[firstLane + i];
    if (!lane) return;
    const material = lane.material as THREE.MeshBasicMaterial;
    material.color.setHex(0xfff2d0);
    material.opacity = 0.9;
    lane.parent!.visible = true;
  });
  boss.attackLane.visible = true;
  boss.flash = 0.18;
  g.shake = Math.max(g.shake, 0.3);
  audio.enemyShoot();
  // the hour wave arms the half-hour one: it now counts down on his clock
  if (boss.pendingWave && firstLane === 0) boss.pendingWave.delay = CLOCKMAKER.hoursDelay;
  if (!angles.some((angle) => beamHits(p.x, p.z, boss.x, boss.z, angle, PLAYER_RADIUS))) return;
  const guard = parryClockmakerFreeze(
    { x: p.x, z: p.z, angle: p.angle, radius: p.parryRadius, time: p.parryTime, recovery: p.parryRecovery, focus: g.focus },
    boss,
    true,
  );
  if (guard.parried) {
    p.parryTime = guard.time;
    p.parryRecovery = guard.recovery;
    g.focus = guard.focus;
    g.fx.ring(p.x, p.z, 0x2ee6d0, p.parryRadius * 0.9, 0.36);
    g.fx.sparks(p.x, 0.7, p.z, 0xffd76a, 10, 5);
    g.emitHud();
    return;
  }
  hitPlayer(g);
}

export function syncBossOpening(g: Game, boss: Boss): void {
  const open = boss.recovery > 0;
  const opacity = g.reduceMotion ? 0.8 : 0.5 + 0.35 * Math.sin(g.realTime * 12);
  boss.opening.position.set(boss.x, 0.07, boss.z);
  boss.opening.visible = open;
  (boss.opening.material as THREE.MeshBasicMaterial).opacity = opacity;
  boss.avatar.setVulnerable(open, opacity);
}

export function damageBoss(g: Game): void {
  const boss = g.boss;
  if (!boss || !boss.alive) return;
  if (boss.recovery <= 0) {
    g.fx.sparks(boss.x, 1.8, boss.z, 0xffd76a, 3, 2);
    return;
  }
  boss.hp -= 1;
  boss.avatar.flash();
  g.fx.sparks(boss.x, 1.8, boss.z, 0xffd76a, 8, 5);
  audio.impact();
  g.shake = Math.max(g.shake, 0.12);
  const nextPhase = clockmakerPhase(boss.hp, boss.maxHp);
  if (nextPhase > boss.phase) {
    boss.phase = nextPhase;
    // End the opening at each hand change so a burst cannot skip a phase.
    boss.recovery = 0;
    syncBossOpening(g, boss);
    g.fx.shock(boss.x, boss.z, 0xff3b2e, 3.4);
    g.shake = Math.max(g.shake, 0.6);
    audio.spawn();
  }
  if (boss.hp <= 0) {
    clearBossAttacks(g, boss);
    boss.alive = false;
    boss.collider.active = false;
    boss.avatar.dispose();
    disposeBossMarks(g, boss);
    g.fx.shock(boss.x, boss.z, 0xff3b2e, 5);
    g.fx.debris(boss.x, 1.4, boss.z, 0xffb02e, 30, 7, 0.14);
    g.fx.confetti(boss.x, boss.z);
    g.shake = 1.25;
    g.completeLevel();
  }
  g.emitHud();
}

export function clearBossAttacks(g: Game, boss: Boss): void {
  forBossAttacks(boss, g.bullets, g.hazards,
    (bullet) => { if (bullet.alive) removeBullet(g, bullet); },
    (hazard) => {
      if (!hazard.active) return;
      hazard.active = false;
      removeHazard(g, hazard);
    },
  );
  g.hazards = g.hazards.filter((hazard) => hazard.active);
}

export function isClockmakerFrozen(g: Game): boolean {
  return Boolean(g.boss?.alive && g.boss.freeze > 0);
}
