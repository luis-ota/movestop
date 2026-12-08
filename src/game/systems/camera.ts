import * as THREE from 'three';
import { CAMERA_RIG } from '../game-types';
import type { Game } from '../game';

export const CAM_POV_MIN = 0;
export const CAM_POV_MAX = 1;

export interface CameraPovParams {
  height: number;
  back: number;
  lookY: number;
  lookAhead: number;
  shoulder: number;
  aimLead: number;
  fov: number;
}

export const CAM_POV_MIN_PARAMS: CameraPovParams = {
  height: CAMERA_RIG.height,
  back: CAMERA_RIG.back,
  lookY: CAMERA_RIG.lookY,
  lookAhead: CAMERA_RIG.lookAhead,
  shoulder: 0,
  aimLead: 0.08,
  fov: 60,
};

export const CAM_POV_MAX_PARAMS: CameraPovParams = {
  height: 2.35,
  back: 2.6,
  lookY: 1.05,
  lookAhead: 5.5,
  shoulder: 0.65,
  aimLead: 0.2,
  fov: 74,
};

const _wanted = new THREE.Vector3();
const _look = new THREE.Vector3();

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function clampCamPov(value: number): number {
  if (!Number.isFinite(value)) return CAM_POV_MIN;
  const clamped = Math.min(CAM_POV_MAX, Math.max(CAM_POV_MIN, value));
  return clamped === 0 ? 0 : clamped;
}

function syncCameraFov(camera: THREE.PerspectiveCamera, fov: number): void {
  if (Math.abs(camera.fov - fov) > 1e-4) {
    camera.fov = fov;
    camera.updateProjectionMatrix();
  }
}

function stepCamPov(g: Game, dt: number): number {
  const target = clampCamPov(g.camPovTarget ?? CAM_POV_MIN);
  g.camPovTarget = target;
  const current = clampCamPov(g.camPov ?? target);
  let next: number;
  if (g.camSnap || g.reduceMotion || dt <= 0) {
    next = target;
  } else {
    const alpha = 1 - Math.exp(-Math.max(0, dt) * 10);
    const delta = target - current;
    next = Math.abs(delta) < 1e-4 ? target : current + delta * alpha;
  }
  const pov = clampCamPov(next);
  g.camPov = pov;
  syncCameraFov(g.camera, lerp(CAM_POV_MIN_PARAMS.fov, CAM_POV_MAX_PARAMS.fov, pov));
  return pov;
}

export function updateCamera(g: Game, dt: number): void {
  if (g.mode === 'menu') {
    syncCameraFov(g.camera, CAM_POV_MIN_PARAMS.fov);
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
  const pov = stepCamPov(g, dt);
  const aspect = g.camera.aspect;
  const rawFit = aspect >= 1.25 ? 1 : Math.min(1.55, 1.3 / Math.max(0.6, aspect));
  const fit = lerp(rawFit, 1, pov);
  const ahead = lerp(CAM_POV_MIN_PARAMS.aimLead, CAM_POV_MAX_PARAMS.aimLead, pov);
  const baseX = p.x + (p.aimX - p.x) * ahead;
  const baseZ = p.z;
  const height = lerp(CAM_POV_MIN_PARAMS.height, CAM_POV_MAX_PARAMS.height, pov) * fit;
  const back = lerp(CAM_POV_MIN_PARAMS.back, CAM_POV_MAX_PARAMS.back, pov) * fit;
  const lookY = lerp(CAM_POV_MIN_PARAMS.lookY, CAM_POV_MAX_PARAMS.lookY, pov);
  const lookAhead = lerp(CAM_POV_MIN_PARAMS.lookAhead, CAM_POV_MAX_PARAMS.lookAhead, pov);
  const shoulder = lerp(CAM_POV_MIN_PARAMS.shoulder, CAM_POV_MAX_PARAMS.shoulder, pov);
  _wanted.set(baseX + shoulder, height, baseZ + back);
  _look.set(baseX + shoulder * 0.25, lookY, baseZ - lookAhead);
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
  syncCameraFov(g.camera, CAM_POV_MIN_PARAMS.fov);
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
  const pov = stepCamPov(g, dt);
  const mx = (p.x + remote.x) / 2;
  const mz = (p.z + remote.z) / 2;
  const sep = Math.min(14, Math.hypot(p.x - remote.x, p.z - remote.z));
  const baseX = p.x + (p.aimX - p.x) * CAM_POV_MAX_PARAMS.aimLead;
  _wanted.set(
    lerp(mx, baseX + CAM_POV_MAX_PARAMS.shoulder, pov),
    lerp(6.85 + sep * 0.08, CAM_POV_MAX_PARAMS.height, pov),
    lerp(mz + 8.1 + sep * 0.14, p.z + CAM_POV_MAX_PARAMS.back, pov),
  );
  _look.set(
    lerp(mx, baseX + CAM_POV_MAX_PARAMS.shoulder * 0.25, pov),
    lerp(1.05, CAM_POV_MAX_PARAMS.lookY, pov),
    lerp(mz - 0.65, p.z - CAM_POV_MAX_PARAMS.lookAhead, pov),
  );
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
