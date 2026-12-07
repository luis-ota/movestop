import { describe, expect, test } from 'bun:test';
import * as THREE from 'three';
import { Game } from '../src/game/game';
import { CAMERA_RIG } from '../src/game/game-types';
import { updateCamera, updateDuelCamera, updateMenuCamera } from '../src/game/systems/camera';

function createCameraHarness(overrides: Record<string, unknown> = {}): Game {
  const game = Object.create(Game.prototype) as Game & Record<string, unknown>;
  const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 900);
  const dir = new THREE.DirectionalLight(0xffffff, 1);

  Object.defineProperty(game, 'reduceMotion', { value: false, configurable: true });
  Object.assign(game, {
    mode: 'game',
    camera,
    dir,
    menuAngle: 0,
    realTime: 2.0,
    camSnap: true,
    camLook: new THREE.Vector3(),
    shake: 0,
    shakeOffset: new THREE.Vector3(),
    player: {
      x: 2,
      z: 4,
      aimX: 12,
      aimZ: -2,
    },
    duelRemote: null,
    ...overrides,
  });

  return game;
}

describe('camera system', () => {
  test('updateCamera returns early in game mode when player is missing', () => {
    const g = createCameraHarness({ player: null });
    g.camera.position.set(1, 2, 3);
    updateCamera(g, 0.016);
    expect(g.camera.position.x).toBe(1);
    expect(g.camera.position.y).toBe(2);
    expect(g.camera.position.z).toBe(3);
  });

  test('updateCamera orbits in menu mode and advances menuAngle', () => {
    const g = createCameraHarness({ mode: 'menu', menuAngle: 0 });
    g.camera.position.set(0, 7.4, 11.5);
    updateCamera(g, 0.5);
    expect(g.menuAngle).toBeCloseTo(0.05);
    expect(g.camera.position.x).toBeGreaterThan(0);
  });

  test('updateCamera snaps immediately when camSnap is true and updates directional light', () => {
    const g = createCameraHarness({ camSnap: true, shake: 0 });
    updateCamera(g, 0.016);

    const expectedBaseX = 2 + (12 - 2) * 0.08;
    expect(g.camSnap).toBe(false);
    expect(g.camera.position.x).toBeCloseTo(expectedBaseX);
    expect(g.camera.position.y).toBeCloseTo(CAMERA_RIG.height);
    expect(g.camera.position.z).toBeCloseTo(4 + CAMERA_RIG.back);
    expect(g.camLook.x).toBeCloseTo(expectedBaseX);
    expect(g.camLook.y).toBeCloseTo(CAMERA_RIG.lookY);
    expect(g.camLook.z).toBeCloseTo(4 - CAMERA_RIG.lookAhead);
    expect(g.dir.position.x).toBe(-8);
    expect(g.dir.position.z).toBe(17);
    expect(g.dir.target.position.x).toBe(2);
    expect(g.dir.target.position.z).toBe(4);
  });

  test('updateCamera pulls back on narrow aspect ratios', () => {
    const g = createCameraHarness({ camSnap: true });
    g.camera.aspect = 0.8;
    updateCamera(g, 0.016);

    const fit = Math.min(1.55, 1.3 / 0.8);
    expect(g.camera.position.y).toBeCloseTo(CAMERA_RIG.height * fit);
    expect(g.camera.position.z).toBeCloseTo(4 + CAMERA_RIG.back * fit);
  });

  test('updateCamera smoothly lerps when camSnap is false and respects reduceMotion', () => {
    const g = createCameraHarness({ camSnap: false, shake: 1.0 });
    Object.defineProperty(g, 'reduceMotion', { value: true, configurable: true });
    g.camera.position.set(0, 0, 0);
    updateCamera(g, 0.1);

    expect(g.shake).toBeCloseTo(1.0 - 0.1 * 2.4);
    expect(g.shakeOffset.x).toBe(0);
    expect(g.shakeOffset.y).toBe(0);
    expect(g.shakeOffset.z).toBe(0);
    expect(g.camera.position.y).toBeGreaterThan(0);
    expect(g.camera.position.y).toBeLessThan(CAMERA_RIG.height);
  });

  test('updateMenuCamera snaps when dt is omitted and adapts to narrow viewports', () => {
    const wide = createCameraHarness();
    wide.camera.aspect = 1.6;
    Object.defineProperty(wide, 'reduceMotion', { value: true, configurable: true });
    updateMenuCamera(wide);
    expect(wide.menuAngle).toBe(0);
    expect(wide.camera.position.x).toBeCloseTo(0.55);
    expect(wide.camera.position.y).toBeCloseTo(3.5);
    expect(wide.camera.position.z).toBeCloseTo(9.1);

    const narrow = createCameraHarness();
    narrow.camera.aspect = 0.75;
    Object.defineProperty(narrow, 'reduceMotion', { value: true, configurable: true });
    updateMenuCamera(narrow);
    expect(narrow.camera.position.x).toBeCloseTo(2.9);
  });

  test('updateDuelCamera frames midpoint between local and remote players', () => {
    const g = createCameraHarness({
      camSnap: true,
      player: { x: -3, z: 2, aimX: 0, aimZ: 0 },
      duelRemote: { x: 3, z: -2 },
    });

    updateDuelCamera(g, 0.016);
    const sep = Math.min(14, Math.hypot(-6, 4));
    expect(g.camSnap).toBe(false);
    expect(g.camera.position.x).toBeCloseTo(0);
    expect(g.camera.position.y).toBeCloseTo(6.85 + sep * 0.08);
    expect(g.camera.position.z).toBeCloseTo(8.1 + sep * 0.14);
    expect(g.camLook.x).toBeCloseTo(0);
    expect(g.camLook.y).toBeCloseTo(1.05);
    expect(g.camLook.z).toBeCloseTo(-0.65);
  });

  test('updateDuelCamera returns early when duelRemote is missing', () => {
    const g = createCameraHarness({ duelRemote: null });
    g.camera.position.set(5, 5, 5);
    updateDuelCamera(g, 0.016);
    expect(g.camera.position.x).toBe(5);
    expect(g.camera.position.y).toBe(5);
    expect(g.camera.position.z).toBe(5);
  });

  test('updateCamera and updateDuelCamera avoid -0 shakeOffset when shake is zero or reduceMotion is enabled', () => {
    const origRandom = Math.random;
    Math.random = () => 0.1;
    try {
      const camGame = createCameraHarness({ camSnap: true, shake: 0 });
      updateCamera(camGame, 0.016);
      expect(Object.is(camGame.shakeOffset.x, 0)).toBe(true);
      expect(Object.is(camGame.shakeOffset.y, 0)).toBe(true);
      expect(Object.is(camGame.shakeOffset.z, 0)).toBe(true);

      const duelGame = createCameraHarness({
        camSnap: true,
        shake: 0.8,
        duelRemote: { x: 3, z: -2 },
      });
      Object.defineProperty(duelGame, 'reduceMotion', { value: true, configurable: true });
      updateDuelCamera(duelGame, 0.016);
      expect(Object.is(duelGame.shakeOffset.x, 0)).toBe(true);
      expect(Object.is(duelGame.shakeOffset.y, 0)).toBe(true);
      expect(Object.is(duelGame.shakeOffset.z, 0)).toBe(true);
    } finally {
      Math.random = origRandom;
    }
  });
});
