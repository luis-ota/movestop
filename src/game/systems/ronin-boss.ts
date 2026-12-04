import * as THREE from 'three';
import { byPhase, COMBO_FOLLOWUP, chooseRoninAttack, roninHealthAfterHits, rushLength, skyArrowTargets, type RoninAttack, type RoninTuning } from '../ronin';
import { audio } from '../audio';
import { inCone, resolveCircle } from '../movement';
import { clamp, PLAYER_RADIUS, angleLerp, type Enemy, type RoninMarks, type RoninState } from '../game-types';
import { hitPlayer } from './player-actions';
import { hasLOS, killEnemy, moveEnemy, seekEnemy, tryEnemySfx } from './enemies';
import { createHazard } from './hazards';

import type { Game } from '../game';

export function createRoninState(g: Game, tuning: RoninTuning, color: number, x: number, z: number): RoninState {
  return {
    tuning,
    phase: 1,
    mode: 'stalk',
    attack: null,
    last: null,
    timer: 0,
    timerMax: 0,
    cooldown: byPhase(tuning.attackCooldown[g.difficulty.id], 1),
    aim: 0,
    dashX: 0,
    dashZ: 0,
    volleyLeft: 0,
    queue: [],
    comboCd: tuning.combo.cooldown * 0.5,
    rushLength: 0,
    meleeCd: 0,
    rushCd: tuning.rush.cooldown[g.difficulty.id] * 0.5,
    run: { left: 0, speed: 0, width: 0, reach: 0, hit: false, ghost: 0, then: 'combo' },
    marks: buildRoninMarks(g, tuning, color, x, z),
  };
}

/**
 * Everything he can do is drawn on the ground before it happens: an aura
 * that always marks him, the heavy cut's sector, the quick cut's lane and
 * one line per shuriken or arrow.
 */
export function buildRoninMarks(g: Game, t: RoninTuning, color: number, x: number, z: number): RoninMarks {
  const group = new THREE.Group();
  group.position.set(x, 0.05, z);
  const flat = (mat: THREE.MeshBasicMaterial, geo: THREE.BufferGeometry): THREE.Mesh => {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.rotation.x = -Math.PI / 2;
    return mesh;
  };
  const flatMat = (c: number, opacity: number) =>
    new THREE.MeshBasicMaterial({
      color: c,
      transparent: true,
      opacity,
      depthWrite: false,
      side: THREE.DoubleSide,
      forceSinglePass: true,
    });

  const auraMat = flatMat(color, 0.55);
  const aura = flat(auraMat, new THREE.RingGeometry(1.15, 1.32, 48));
  group.add(aura);

  const attackMat = flatMat(0xff4a3a, 0.2);
  // a pivot per shape: rotating the pivot by the aim angle points the shape at +Z → aim
  const heavy = new THREE.Group();
  heavy.add(flat(attackMat, new THREE.CircleGeometry(t.heavy.range, 40, -Math.PI / 2 - t.heavy.halfArc, t.heavy.halfArc * 2)));
  const quickGeo = new THREE.PlaneGeometry(t.quickcut.width, t.quickcut.length);
  quickGeo.translate(0, -t.quickcut.length / 2, 0); // after the -90° tilt it reaches forward
  const quick = new THREE.Group();
  quick.add(flat(attackMat, quickGeo));
  const lanes: THREE.Group[] = [];
  // lanes start where the projectiles leave his hand, not at his centre
  const laneLength = t.shurikenRange + 2;
  const laneGeo = new THREE.PlaneGeometry(0.09, laneLength);
  laneGeo.translate(0, -(laneLength / 2 + t.throwOffset), 0);
  for (let i = 0; i < 5; i++) {
    const lane = new THREE.Group();
    lane.add(flat(attackMat, laneGeo));
    lanes.push(lane);
  }
  for (const g of [heavy, quick, ...lanes]) {
    g.visible = false;
    group.add(g);
  }
  g.gameGroup.add(group);
  return { group, aura, auraMat, heavy, quick, lanes, attackMat };
}

export function hideRoninAttackMarks(g: Game, r: RoninState): void {
  r.marks.heavy.visible = false;
  r.marks.quick.visible = false;
  for (const lane of r.marks.lanes) lane.visible = false;
}

export function showRoninLanes(g: Game, r: RoninState, aim: number, count: number, spread: number): void {
  r.marks.lanes.forEach((lane, i) => {
    lane.visible = i < count;
    lane.rotation.y = aim + (i - (count - 1) / 2) * spread;
  });
}

/**
 * The ronin's whole pattern. Attacks charge and land in world time; in
 * phase 2 his walk also creeps forward while the world is stopped.
 */
export function updateRonin(g: Game, 
  e: Enemy,
  r: RoninState,
  simDt: number,
  realDt: number,
  dist: number,
  dirX: number,
  dirZ: number,
  targetAngle: number,
  see: boolean,
): void {
  const p = g.player!;
  const t = r.tuning;
  const marks = r.marks;
  marks.group.position.set(e.x, 0.05, e.z);

  // aura: gold in phase 1, red in phase 2, pulsing white while he can be hit
  const auraColor = r.mode === 'recover' ? 0xffffff : r.phase === 2 ? 0xff3b2e : e.def.color;
  marks.auraMat.color.setHex(auraColor);
  marks.auraMat.opacity = r.mode === 'recover' ? 0.55 + Math.sin(g.realTime * 14) * 0.3 : 0.55;

  switch (r.mode) {
    case 'stalk': {
      r.cooldown = Math.max(0, r.cooldown - simDt);
      r.comboCd = Math.max(0, r.comboCd - simDt);
      r.meleeCd = Math.max(0, r.meleeCd - simDt);
      r.rushCd = Math.max(0, r.rushCd - simDt);
      e.avatar.setCharge(0);
      const stillDt = r.phase === 2 ? Math.max(0, realDt - simDt) : 0;
      if (dist > t.meleeRange * 0.85) {
        const pace = byPhase(t.approachSpeed, r.phase) * g.difficulty.enemySpeedMult;
        // seekEnemy moves pace × dt: pass the distance as dt with a unit pace
        const step = pace * simDt + t.stillCreep * stillDt;
        if (step > 0) seekEnemy(g, e, dirX, dirZ, 1, step);
      }
      if (stillDt > 0) {
        // the general turn runs on world time; the phase-2 creep turns him too
        e.angle = angleLerp(e.angle, targetAngle, Math.min(1, stillDt * 3));
        e.avatar.group.rotation.y = e.angle;
      }
      if (!see) break;
      const awaySpeed = p.vx * dirX + p.vz * dirZ; // dir points from him to the player
      const choice = chooseRoninAttack(
        {
          dist,
          phase: r.phase,
          awaySpeed,
          last: r.last,
          roll: Math.random(),
          meleeReady: r.meleeCd <= 0,
          rangedReady: r.cooldown <= 0,
          rushReady: r.rushCd <= 0,
          comboReady: g.difficulty.id === 'impossible' && r.comboCd <= 0,
        },
        t,
      );
      if (choice === 'combo') {
        r.queue = [...COMBO_FOLLOWUP];
        r.comboCd = t.combo.cooldown;
        startRoninAttack(g, e, r, 'rush', targetAngle);
      } else if (choice) {
        startRoninAttack(g, e, r, choice, targetAngle);
      }
      break;
    }
    case 'windup': {
      r.timer -= simDt;
      // shurikens follow the player while charging; the cuts commit to one direction
      if (r.attack === 'shuriken') {
        r.aim = targetAngle;
        showRoninLanes(g, r, r.aim, byPhase(t.shuriken.count, r.phase), t.shuriken.spread);
      } else if (r.attack === 'flank') {
        r.aim = targetAngle;
        showRoninLanes(g, r, r.aim, 2, t.combo.flank.angle * 2);
      }
      e.angle = r.aim;
      e.avatar.group.rotation.y = e.angle;
      const charge = clamp(1 - r.timer / Math.max(0.01, r.timerMax), 0, 1);
      e.avatar.setCharge(charge);
      marks.attackMat.opacity = 0.14 + charge * 0.5;
      if (!see) {
        // like every other committed attack, breaking line of sight cancels it
        r.mode = 'stalk';
        r.cooldown = 0.4;
        r.meleeCd = 0.4;
        r.queue.length = 0;
        hideRoninAttackMarks(g, r);
        e.avatar.setCharge(0);
        break;
      }
      if (r.timer <= 0) releaseRoninAttack(g, e, r, dist);
      break;
    }
    case 'recover': {
      r.timer -= simDt;
      e.avatar.setCharge(0);
      if (r.timer <= 0) endRoninAttack(g, r);
      break;
    }
    case 'run':
      updateRoninRun(g, e, r, simDt);
      break;
    case 'dash': {
      r.timer -= simDt;
      const speed = t.dash.distance / t.dash.time;
      moveEnemy(g, e, r.dashX * speed * simDt, r.dashZ * speed * simDt);
      if (r.timer <= 0) {
        r.mode = 'volley';
        r.volleyLeft = byPhase(t.arrows.count, r.phase);
        r.timer = byPhase(t.arrows.gap, r.phase);
        rainRoninArrows(g, e, r);
      }
      break;
    }
    case 'volley': {
      r.timer -= simDt;
      showRoninLanes(g, r, targetAngle, 1, 0);
      marks.attackMat.opacity = 0.45;
      e.angle = targetAngle;
      e.avatar.group.rotation.y = e.angle;
      if (r.timer > 0) break;
      fireRoninProjectile(g, e, 'arrow');
      r.volleyLeft--;
      r.timer = byPhase(t.arrows.gap, r.phase);
      if (r.volleyLeft <= 0) {
        endRoninAttack(g, r);
        hideRoninAttackMarks(g, r);
      }
      break;
    }
  }
}

export function roninCooldown(g: Game, r: RoninState): number {
  return byPhase(r.tuning.attackCooldown[g.difficulty.id], r.phase);
}

/**
 * Back to stalking after an attack: the pause before his next ranged attack
 * or dash, and the much shorter one before the sword (#13). `floor` keeps a
 * minimum for both (the quick cut's recovery).
 */
export function endRoninAttack(g: Game, r: RoninState, floor = 0): void {
  r.mode = 'stalk';
  r.cooldown = Math.max(floor, roninCooldown(g, r));
  r.meleeCd = Math.max(floor, byPhase(r.tuning.meleeCooldown[g.difficulty.id], r.phase));
}

export function startRoninAttack(g: Game, e: Enemy, r: RoninState, attack: RoninAttack, aim: number): void {
  g.trace?.(attack);
  const t = r.tuning;
  const windupMult = Math.max(0.75, g.difficulty.enemyWindupMult);
  const windup =
    attack === 'heavy'
      ? byPhase(t.heavy.windup, r.phase)
      : attack === 'quickcut'
        ? t.quickcut.windup
        : attack === 'flank'
          ? t.combo.flank.windup
          : byPhase(t.shuriken.windup, r.phase);
  r.mode = 'windup';
  r.attack = attack;
  r.aim = aim;
  // the dash charge is the player's reaction time: per difficulty, never shortened (#13)
  r.timer = attack === 'rush' ? t.rush.windup[g.difficulty.id] : windup * windupMult;
  if (attack === 'rush') r.rushCd = t.rush.cooldown[g.difficulty.id];
  r.timerMax = r.timer;
  hideRoninAttackMarks(g, r);
  if (attack === 'heavy') {
    r.marks.heavy.visible = true;
    r.marks.heavy.rotation.y = aim;
  } else if (attack === 'quickcut' || attack === 'rush') {
    const p = g.player!;
    r.rushLength = attack === 'rush' ? rushLength(Math.hypot(p.x - e.x, p.z - e.z), t) : t.quickcut.length;
    r.marks.quick.visible = true;
    r.marks.quick.rotation.y = aim;
    // the lane is built at the quick cut's size; stretch it to g rush
    const widthScale = attack === 'rush' ? t.rush.width / t.quickcut.width : 1;
    const reach = attack === 'rush' ? t.rush.reach : 0;
    r.marks.quick.scale.set(widthScale, 1, (r.rushLength + reach) / t.quickcut.length);
  } else if (attack === 'flank') {
    showRoninLanes(g, r, aim, 2, t.combo.flank.angle * 2);
  } else {
    showRoninLanes(g, r, aim, byPhase(t.shuriken.count, r.phase), t.shuriken.spread);
  }
  g.fx.ring(e.x, e.z, r.phase === 2 ? 0xff3b2e : e.def.color, 1.6, 0.45);
  tryEnemySfx(g);
}

export function parriedRoninCut(g: Game, e: Enemy): boolean {
  const p = g.player!;
  if (p.parryTime <= 0 || !inCone(p.x, p.z, p.angle, e.x, e.z, 1.3)) return false;
  p.parryTime = 0;
  g.fx.ring(p.x, p.z, 0x2ee6d0, p.parryRadius * 0.9, 0.36);
  g.fx.sparks(p.x, 0.7, p.z, 0xffd76a, 10, 5);
  audio.parry();
  g.focus = Math.min(100, g.focus + 6);
  return true;
}

export function releaseRoninAttack(g: Game, e: Enemy, r: RoninState, dist: number): void {
  const p = g.player!;
  const t = r.tuning;
  const attack = r.attack;
  // a run keeps its lane on the ground while he travels it
  if (attack !== 'quickcut' && attack !== 'rush') hideRoninAttackMarks(g, r);
  e.avatar.setCharge(0);
  r.last = attack;
  r.attack = null;

  if (attack === 'heavy') {
    g.fx.slash(e.x, e.z, r.aim, e.def.color, t.heavy.range, true);
    audio.slash(true);
    g.shake = Math.max(g.shake, 0.35);
    const inReach =
      dist < t.heavy.range + PLAYER_RADIUS &&
      inCone(e.x, e.z, r.aim, p.x, p.z, t.heavy.halfArc) &&
      hasLOS(g, e.x, e.z, p.x, p.z);
    if (inReach && !parriedRoninCut(g, e)) hitPlayer(g);
    // the slow cut leaves him open: the only window where hits land
    r.mode = 'recover';
    r.timer = byPhase(t.heavy.recovery, r.phase);
    r.timerMax = r.timer;
    return;
  }

  if (attack === 'quickcut') {
    startRoninRun(g, e, r, t.quickcut.length, t.quickcut.speed, t.quickcut.width, 0, 'quickcut');
    return;
  }

  if (attack === 'rush') {
    startRoninRun(g, e, r, r.rushLength, t.rush.speed, t.rush.width, t.rush.reach, 'combo');
    return;
  }

  if (attack === 'flank') {
    // two stars at aim +/- angle: the centre stays open, toward the cut that follows
    fireRoninProjectile(g, e, 'shuriken', 2, t.combo.flank.angle * 2, t.combo.flank.speed);
    nextRoninComboStep(g, e, r);
    return;
  }

  // shurikens: one fan, every star parryable
  fireRoninProjectile(g, e, 'shuriken');
  endRoninAttack(g, r);
}

/**
 * The dash and the quick cut are runs (#13): he travels the lane at `speed`
 * in world time, so the player sees him coming, can sidestep, and stopping
 * freezes him mid-run. He used to cover the whole lane in a single frame.
 */
export function startRoninRun(g: Game, 
  e: Enemy,
  r: RoninState,
  length: number,
  speed: number,
  width: number,
  reach: number,
  then: 'combo' | 'quickcut',
): void {
  r.mode = 'run';
  r.run = { left: length, speed, width, reach, hit: false, ghost: 0, then };
  e.angle = r.aim;
  e.avatar.group.rotation.y = e.angle;
  g.fx.afterimage(e.x, e.z, r.aim, 0xff3b2e);
  audio.dash();
}

export function updateRoninRun(g: Game, e: Enemy, r: RoninState, simDt: number): void {
  const run = r.run;
  const t = r.tuning;
  const step = Math.min(run.left, run.speed * simDt);
  const dx = Math.sin(r.aim);
  const dz = Math.cos(r.aim);
  if (step > 0) {
    const x0 = e.x;
    const z0 = e.z;
    moveEnemy(g, e, dx * step, dz * step);
    const moved = Math.hypot(e.x - x0, e.z - z0);
    run.left -= step;
    if (!run.hit && playerOnSegment(g, x0, z0, e.x, e.z, run.width)) roninRunHit(g, e, run);
    run.ghost -= simDt;
    if (run.ghost <= 0) {
      run.ghost = 0.05;
      g.fx.afterimage(e.x, e.z, r.aim, 0xff3b2e);
    }
    // a wall ends the run early
    if (moved < step * 0.5) run.left = 0;
  }
  // the lane shrinks behind him: its far end stays where it was marked
  r.marks.quick.scale.z = Math.max(0.01, (run.left + run.reach) / t.quickcut.length);
  if (run.left > 1e-4) return;

  // the blade reaches past where he stopped
  if (!run.hit && run.reach > 0 && playerOnSegment(g, e.x, e.z, e.x + dx * run.reach, e.z + dz * run.reach, run.width)) {
    roninRunHit(g, e, run);
  }
  g.fx.slash(e.x, e.z, r.aim, 0xff3b2e, 1.8, false);
  audio.slash(true);
  hideRoninAttackMarks(g, r);
  if (run.then === 'quickcut') endRoninAttack(g, r, t.quickcut.recovery);
  else nextRoninComboStep(g, e, r);
}

export function roninRunHit(g: Game, e: Enemy, run: RoninState['run']): void {
  run.hit = true;
  if (!parriedRoninCut(g, e)) hitPlayer(g);
}

export function playerOnSegment(g: Game, x0: number, z0: number, x1: number, z1: number, width: number): boolean {
  const p = g.player!;
  const sx = x1 - x0;
  const sz = z1 - z0;
  const len2 = sx * sx + sz * sz || 1e-6;
  const k = clamp(((p.x - x0) * sx + (p.z - z0) * sz) / len2, 0, 1);
  return Math.hypot(p.x - (x0 + sx * k), p.z - (z0 + sz * k)) < width / 2 + PLAYER_RADIUS;
}

export function nextRoninComboStep(g: Game, e: Enemy, r: RoninState): void {
  const next = r.queue.shift();
  if (!next) {
    // a plain dash (or the end of a combo): back to stalking, sword ready soon
    endRoninAttack(g, r);
    return;
  }
  const p = g.player!;
  const aim = Math.atan2(p.x - e.x, p.z - e.z);
  e.angle = aim;
  e.avatar.group.rotation.y = aim;
  startRoninAttack(g, e, r, next, aim);
}

export function rainRoninArrows(g: Game, e: Enemy, r: RoninState): void {
  const t = r.tuning.skyArrows;
  const count = byPhase(t.count, r.phase);
  if (count <= 0) return;
  const p = g.player!;
  const px = p.x + p.vx * t.lead;
  const pz = p.z + p.vz * t.lead;
  for (const spot of skyArrowTargets(px, pz, px - e.x, pz - e.z, count, t.spacing)) {
    resolveCircle(spot, 0.16, g.colliders);
    createHazard(g, 'skyarrow', spot.x, spot.z, t.radius, t.fuse, 'world', e);
  }
  g.fx.sparks(e.x, 1.6, e.z, 0xffe7a8, 6, 4);
  audio.enemyShoot();
}

export function fireRoninProjectile(g: Game, e: Enemy, kind: 'shuriken' | 'arrow', fanCount?: number, fanSpread?: number, fanSpeed?: number): void {
  if (fanCount !== undefined) g.trace?.(`fan:${fanCount}`);
  const p = g.player!;
  const r = e.ronin!;
  const t = r.tuning;
  const level = g.level!;
  const bulletMult = level.speedScale * g.difficulty.enemyBulletSpeedMult;
  if (kind === 'arrow') {
    const tx = p.x + p.vx * t.arrows.lead;
    const tz = p.z + p.vz * t.arrows.lead;
    const a = Math.atan2(tx - e.x, tz - e.z);
    const sx = e.x + Math.sin(a) * t.throwOffset;
    const sz = e.z + Math.cos(a) * t.throwOffset;
    g.spawnBullet(sx, sz, a, t.arrows.speed * bulletMult, 'enemy', 0xffe7a8, e.def.color, 1.35, false, e);
    audio.enemyShoot();
    return;
  }
  const count = fanCount ?? byPhase(t.shuriken.count, r.phase);
  const spread = fanSpread ?? t.shuriken.spread;
  const speed = (fanSpeed ?? byPhase(t.shuriken.speed, r.phase)) * bulletMult;
  for (let i = 0; i < count; i++) {
    const a = r.aim + (i - (count - 1) / 2) * spread;
    const sx = e.x + Math.sin(a) * t.throwOffset;
    const sz = e.z + Math.cos(a) * t.throwOffset;
    g.spawnBullet(sx, sz, a, speed, 'enemy', 0xd8dce8, 0xb8c0d8, 0.8, false, e);
  }
  g.fx.sparks(e.x, 0.8, e.z, 0xd8dce8, 5, 3);
  audio.enemyShoot();
}

/**
 * Every damage source ends here for the ronin. Outside the recovery after
 * his heavy cut he blocks it; inside, it costs exactly one hit and throws
 * him back into a dash and an arrow volley. `unblockable` (a barrel blast)
 * lands that one hit even outside the opening; `hits` lets one blow (the
 * Iai) cost several, never spilling into the next phase.
 */
export function hitRonin(g: Game, e: Enemy, unblockable = false, hits = 1): void {
  const r = e.ronin!;
  if (r.mode !== 'recover' && !unblockable) {
    e.avatar.guard();
    g.fx.sparks(e.x, 1.0, e.z, 0xffe08a, 8, 4);
    g.fx.ring(e.x, e.z, 0xffe08a, 0.9, 0.2);
    audio.parry();
    return;
  }
  const next = roninHealthAfterHits(r.phase, e.hp, hits, r.tuning);
  e.avatar.flash();
  g.fx.sparks(e.x, 1.0, e.z, 0xffe3b0, 10, 5);
  audio.impact();
  g.shake = Math.max(g.shake, 0.25);
  if (next.dead) {
    e.hp = 0;
    killEnemy(g, e);
    g.emitHud();
    return;
  }
  if (next.phase !== r.phase) {
    g.fx.shock(e.x, e.z, 0xff3b2e, 3.6);
    g.shake = Math.max(g.shake, 0.6);
    audio.spawn();
  }
  r.phase = next.phase;
  e.hp = next.hp;
  // thrown back: dash away from the player (a little to the side), then arrows
  const p = g.player!;
  let ax = e.x - p.x;
  let az = e.z - p.z;
  const len = Math.hypot(ax, az) || 1;
  ax /= len;
  az /= len;
  const side = Math.random() < 0.5 ? -0.35 : 0.35;
  const dx = ax + az * side;
  const dz = az - ax * side;
  const dl = Math.hypot(dx, dz) || 1;
  r.mode = 'dash';
  r.dashX = dx / dl;
  r.dashZ = dz / dl;
  r.timer = r.tuning.dash.time;
  r.attack = null;
  r.queue.length = 0;
  hideRoninAttackMarks(g, r);
  g.fx.afterimage(e.x, e.z, e.angle, e.def.color);
  g.emitHud();
}
