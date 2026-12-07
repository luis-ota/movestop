import * as THREE from 'three';
import { cachedGeo, isSharedGeometry, makeGridTexture, registerSharedGeometry, safeMatTextures } from './voxel-primitives';
import { PlayerAvatar } from './player-avatar';
import { BossAvatar, EnemyAvatar } from './enemy-avatar';

export { PlayerAvatar, EnemyAvatar, BossAvatar, makeGridTexture, isSharedGeometry };

export function makeCoinMesh(): THREE.Mesh {
  const geo = cachedGeo('pickup:coin', () => {
    const pts = [
      new THREE.Vector2(0.04, -0.025),
      new THREE.Vector2(0.11, -0.022),
      new THREE.Vector2(0.15, -0.036),
      new THREE.Vector2(0.175, -0.032),
      new THREE.Vector2(0.175, 0.032),
      new THREE.Vector2(0.15, 0.036),
      new THREE.Vector2(0.11, 0.022),
      new THREE.Vector2(0.04, 0.025),
    ];
    const g = new THREE.LatheGeometry(pts, 12);
    g.rotateX(Math.PI / 2);
    return g;
  });
  const mat = new THREE.MeshStandardMaterial({
    color: 0xf6c026,
    emissive: 0xe89a14,
    emissiveIntensity: 0.72,
    roughness: 0.26,
    metalness: 0.78,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = true;
  return mesh;
}

export function makeAmmoMesh(): THREE.Mesh {
  const geo = cachedGeo('pickup:ammo', () => {
    const pts = [
      new THREE.Vector2(0.0, -0.14),
      new THREE.Vector2(0.095, -0.14),
      new THREE.Vector2(0.095, 0.04),
      new THREE.Vector2(0.068, 0.1),
      new THREE.Vector2(0.03, 0.16),
      new THREE.Vector2(0.0, 0.165),
    ];
    return new THREE.LatheGeometry(pts, 10);
  });
  const tex = safeMatTextures();
  const mat = new THREE.MeshStandardMaterial({
    color: 0x3b3d46,
    map: tex?.damascus ?? null,
    emissive: 0xf2b51c,
    emissiveIntensity: 0.48,
    roughness: 0.36,
    metalness: 0.65,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = true;
  return mesh;
}

// Bullets share geometry and materials. There are only a handful of sizes and
// colors, and creating (then disposing) two geometries and two materials per
// shot made every volley re-upload buffers and re-check shaders. These caches
// live for the whole session and are never disposed.
const bulletGeos = new Map<string, THREE.BufferGeometry>();
const bulletCoreMats = new Map<string, THREE.MeshStandardMaterial>();
const bulletTrailMats = new Map<number, THREE.MeshBasicMaterial>();

function bulletGeo(partName: 'core' | 'trail', size: number): THREE.BufferGeometry {
  const key = `${partName}:${size}`;
  let geo = bulletGeos.get(key);
  if (!geo) {
    if (partName === 'core') {
      geo = new THREE.ConeGeometry(0.062 * size, 0.38 * size, 8);
      geo.rotateX(Math.PI / 2);
    } else {
      geo = new THREE.ConeGeometry(0.052 * size, 0.95 * size, 8);
      geo.rotateX(-Math.PI / 2);
    }
    bulletGeos.set(key, geo);
    registerSharedGeometry(geo);
  }
  return geo;
}

function bulletCoreMat(color: number, emissive: number): THREE.MeshStandardMaterial {
  const key = `${color}:${emissive}`;
  let mat = bulletCoreMats.get(key);
  if (!mat) {
    mat = new THREE.MeshStandardMaterial({ color, emissive, emissiveIntensity: 2.4, roughness: 0.3 });
    bulletCoreMats.set(key, mat);
  }
  return mat;
}

function bulletTrailMat(color: number): THREE.MeshBasicMaterial {
  let mat = bulletTrailMats.get(color);
  if (!mat) {
    mat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.45,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    bulletTrailMats.set(color, mat);
  }
  return mat;
}

/**
 * A bullet is a group of two meshes built from shared resources: remove it from
 * the scene when it dies, never dispose its geometry or materials.
 */
export function makeBulletMesh(color: number, trailColor: number, size: number): THREE.Group {
  const group = new THREE.Group();
  const core = new THREE.Mesh(bulletGeo('core', size), bulletCoreMat(color, color));
  group.add(core);
  const trail = new THREE.Mesh(bulletGeo('trail', size), bulletTrailMat(trailColor));
  trail.position.z = -0.42 * size;
  group.add(trail);
  return group;
}

/** Recolors one bullet by switching it to other shared materials (never edits them). */
export function recolorBulletMesh(group: THREE.Group, color: number, emissive: number, trailColor: number): void {
  const [core, trail] = group.children as THREE.Mesh[];
  if (core) core.material = bulletCoreMat(color, emissive);
  if (trail) trail.material = bulletTrailMat(trailColor);
}
