import { makeBulletMesh } from '../voxel';
import { DUEL_RULES, type DuelSnapshot } from '../../shared/duel';
import { damp, angleLerp } from '../game-types';
import { updateDuelCamera } from './camera';
import { collidePlayer } from './player-actions';
import type { Game } from '../game';

export function syncDuelBullets(g: Game, snap: DuelSnapshot): void {
  const alive = new Set(snap.bullets.map((b) => b.id));
  for (const [id, b] of g.duelBullets) {
    if (alive.has(id)) continue;
    g.gameGroup.remove(b.mesh); // shared resources: nothing to dispose
    g.duelBullets.delete(id);
  }
  for (const b of snap.bullets) {
    const existing = g.duelBullets.get(b.id);
    if (existing) {
      existing.targetX = b.x;
      existing.targetZ = b.z;
      existing.targetLife = b.life;
      existing.angle = b.angle;
      existing.speed = b.speed;
      existing.owner = b.owner;
      continue;
    }
    const local = b.owner === g.duelLocalId;
    const mesh = makeBulletMesh(local ? 0x7ff7ef : 0xff3b2e, local ? g.loadout.trail.color : 0xff5a3c, 1);
    mesh.position.set(b.x, 0.55, b.z);
    mesh.rotation.y = b.angle;
    g.gameGroup.add(mesh);
    g.duelBullets.set(b.id, {
      mesh,
      x: b.x,
      z: b.z,
      vx: Math.sin(b.angle) * b.speed,
      vz: Math.cos(b.angle) * b.speed,
      angle: b.angle,
      speed: b.speed,
      life: b.life,
      owner: b.owner,
      targetX: b.x,
      targetZ: b.z,
      targetLife: b.life,
    });
  }
}

export function clearDuelBullets(g: Game): void {
  for (const b of g.duelBullets.values()) g.gameGroup.remove(b.mesh);
  g.duelBullets.clear();
}

export function updateDuel(g: Game, dt: number): void {
  const p = g.player;
  const remote = g.duelRemote;
  if (!p || !remote) return;
  const snap = g.duelSnapshot;
  const live = snap?.state === 'live' && p.hp > 0;
  const move = live ? g.duelInput.move : { x: 0, z: 0 };
  if (p.dashTime > 0) {
    p.dashTime = Math.max(0, p.dashTime - dt);
    p.vx = p.dashX * DUEL_RULES.dashSpeed;
    p.vz = p.dashZ * DUEL_RULES.dashSpeed;
  } else {
    p.vx = damp(p.vx, move.x * DUEL_RULES.moveSpeed, 14, dt);
    p.vz = damp(p.vz, move.z * DUEL_RULES.moveSpeed, 14, dt);
  }
  p.x += p.vx * dt;
  p.z += p.vz * dt;
  collidePlayer(g, p);
  p.moving = Math.hypot(p.vx, p.vz) > 0.2;
  p.aimX = p.x + g.duelInput.aim.x * 7;
  p.aimZ = p.z + g.duelInput.aim.z * 7;
  if (live) p.angle = Math.atan2(g.duelInput.aim.x, g.duelInput.aim.z);
  p.avatar.group.position.set(p.x, 0, p.z);
  p.avatar.group.rotation.y = p.angle;
  p.avatar.animate(dt, p.moving, 1, p.dashTime > 0);

  const beforeRemoteX = remote.x;
  const beforeRemoteZ = remote.z;
  const k = 1 - Math.exp(-dt * 16);
  remote.x += (duelRemoteTargetX(g, remote) - remote.x) * k;
  remote.z += (duelRemoteTargetZ(g, remote) - remote.z) * k;
  const remoteSnap = snap?.players.find((x) => x.id !== g.duelLocalId);
  if (remoteSnap) {
    remote.angle = angleLerp(remote.angle, remoteSnap.angle, Math.min(1, dt * 18));
    const remoteMoving = Math.hypot(remote.x - beforeRemoteX, remote.z - beforeRemoteZ) > 0.008;
    remote.avatar.animate(dt, remoteMoving && remote.visible, 1);
  }
  remote.avatar.group.position.set(remote.x, 0, remote.z);
  remote.avatar.group.rotation.y = remote.angle;

  const simDt = dt * (snap?.timeScale ?? 0.04);
  for (const [id, b] of g.duelBullets) {
    b.life -= simDt;
    if (b.life <= 0) {
      g.gameGroup.remove(b.mesh);
      g.duelBullets.delete(id);
      continue;
    }
    b.x += b.vx * simDt;
    b.z += b.vz * simDt;
    b.x += (b.targetX - b.x) * Math.min(1, dt * 10);
    b.z += (b.targetZ - b.z) * Math.min(1, dt * 10);
    b.mesh.position.set(b.x, 0.55, b.z);
    b.mesh.rotation.y = b.angle;
  }

  g.landscape?.update(simDt, snap?.timeScale ?? 1);
  updateDuelCamera(g, dt);
  g.fx.update(dt);
  g.shake = Math.max(0, g.shake - dt * 2.4);
}

export function duelRemoteTargetX(g: Game, remote: { x: number; z: number }): number {
  return g.duelSnapshot?.players.find((p) => p.id !== g.duelLocalId)?.x ?? remote.x;
}

export function duelRemoteTargetZ(g: Game, remote: { x: number; z: number }): number {
  return g.duelSnapshot?.players.find((p) => p.id !== g.duelLocalId)?.z ?? remote.z;
}
