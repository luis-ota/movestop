import * as THREE from 'three';
import { CAMERA_RIG } from '../game-types';
import type { Game } from '../game';

const _wanted = new THREE.Vector3();
const _look = new THREE.Vector3();

export function updateCamera(g: Game, dt: number): void {
  if (g.mode === 'menu') {
    g.menuAngle += dt * 0.1;
    const r = 11.5;
    const h = 7.4;
    _wanted.set(Math.sin(g.menuAngle) * r, h, Math.cos(g.menuAngle) * r);
    g.camera.position.lerp(_wanted, 1 - Math.exp(-dt * 3));
    g.camera.lookAt(0, 0.9, 0);
    return;
  }
  const p = g.player;
  if (!p) return;
  const aspect = g.camera.aspect;
  const fit = aspect >= 1.25 ? 1 : Math.min(1.55, 1.3 / Math.max(0.6, aspect));
  const ahead = 0.08;
  const baseX = p.x + (p.aimX - p.x) * ahead;
  const baseZ = p.z;
  const rig = CAMERA_RIG;
  _wanted.set(baseX, rig.height * fit, baseZ + rig.back * fit);
  _look.set(baseX, rig.lookY, baseZ - rig.lookAhead);
  if (g.camSnap) {
    g.camera.position.copy(_wanted);
    g.camLook.copy(_look);
    g.camSnap = false;
  } else {
    const k = 1 - Math.exp(-dt * 4.2);
    g.camera.position.lerp(_wanted, k);
    g.camLook.lerp(_look, k);
  }
  g.dir.position.set(p.x - 10, 18, p.z + 13);
  g.dir.target.position.set(p.x, 0, p.z);
  g.shake = Math.max(0, g.shake - dt * 2.4);
  const s = g.reduceMotion ? 0 : g.shake * g.shake;
  if (s === 0) g.shakeOffset.set(0, 0, 0);
  else g.shakeOffset.set((Math.random() - 0.5) * s * 1.6, (Math.random() - 0.5) * s * 1.2, (Math.random() - 0.5) * s * 1.6);
  g.camera.position.add(g.shakeOffset);
  g.camera.lookAt(g.camLook.x + g.shakeOffset.x * 0.4, g.camLook.y, g.camLook.z + g.shakeOffset.z * 0.4);
}

export function updateMenuCamera(g: Game, dt?: number): void {
  g.menuAngle = g.reduceMotion ? 0 : Math.sin(g.realTime * 0.11) * 0.48;
  const narrow = g.camera.aspect < 0.91;
  _wanted.set((narrow ? 2.9 : 0.55) + g.menuAngle, 3.5, 9.1);
  if (dt === undefined) g.camera.position.copy(_wanted);
  else g.camera.position.lerp(_wanted, 1 - Math.exp(-dt * 3));
  g.camera.lookAt(narrow ? 2.8 : -1.15, 1.65, -2.6);
  g.dir.position.set(-12, 18, 12);
  g.dir.target.position.set(0, 0, 0);
}

export function updateDuelCamera(g: Game, dt: number): void {
  const p = g.player;
  const remote = g.duelRemote;
  if (!p || !remote) return;
  const mx = (p.x + remote.x) / 2;
  const mz = (p.z + remote.z) / 2;
  const sep = Math.min(14, Math.hypot(p.x - remote.x, p.z - remote.z));
  _wanted.set(mx, 6.85 + sep * 0.08, mz + 8.1 + sep * 0.14);
  _look.set(mx, 1.05, mz - 0.65);
  if (g.camSnap) {
    g.camera.position.copy(_wanted);
    g.camLook.copy(_look);
    g.camSnap = false;
  } else {
    const k = 1 - Math.exp(-dt * 3.6);
    g.camera.position.lerp(_wanted, k);
    g.camLook.lerp(_look, k);
  }
  g.dir.position.set(mx - 10, 18, mz + 13);
  g.dir.target.position.set(mx, 0, mz);
  g.shake = Math.max(0, g.shake - dt * 2.4);
  const s = g.reduceMotion ? 0 : g.shake * g.shake;
  if (s === 0) g.shakeOffset.set(0, 0, 0);
  else g.shakeOffset.set((Math.random() - 0.5) * s * 1.4, (Math.random() - 0.5) * s, (Math.random() - 0.5) * s * 1.4);
  g.camera.position.add(g.shakeOffset);
  g.camera.lookAt(g.camLook.x + g.shakeOffset.x * 0.4, g.camLook.y, g.camLook.z + g.shakeOffset.z * 0.4);
}
