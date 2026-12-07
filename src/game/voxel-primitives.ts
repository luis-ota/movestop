import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { getMaterialTextures, type MaterialTextures } from './textures';

export const box = new THREE.BoxGeometry(1, 1, 1);

/**
 * Shared sculpted geometries cached for the lifetime of the session so
 * avatars, pickups and projectiles avoid per-instance geometry allocations.
 */
export const geoCache = new Map<string, THREE.BufferGeometry>();
export const sharedGeos = new Set<THREE.BufferGeometry>([box]);

export function registerSharedGeometry(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  sharedGeos.add(geo);
  return geo;
}

export function isSharedGeometry(geo: THREE.BufferGeometry): boolean {
  return sharedGeos.has(geo);
}

export function cachedGeo(key: string, make: () => THREE.BufferGeometry): THREE.BufferGeometry {
  let g = geoCache.get(key);
  if (!g) {
    g = make();
    geoCache.set(key, g);
    sharedGeos.add(g);
  }
  return g;
}

export function capsuleGeo(r: number, len: number): THREE.BufferGeometry {
  return cachedGeo(`cap:${r}:${len}`, () => new THREE.CapsuleGeometry(r, len, 4, 8));
}

export function cylGeo(rt: number, rb: number, h: number, seg = 10): THREE.BufferGeometry {
  return cachedGeo(`cyl:${rt}:${rb}:${h}:${seg}`, () => new THREE.CylinderGeometry(rt, rb, h, seg));
}

export function coneGeo(r: number, h: number, seg = 10): THREE.BufferGeometry {
  return cachedGeo(`cone:${r}:${h}:${seg}`, () => new THREE.ConeGeometry(r, h, seg));
}

export function sphereGeo(r: number, w = 10, h = 8): THREE.BufferGeometry {
  return cachedGeo(`sph:${r}:${w}:${h}`, () => new THREE.SphereGeometry(r, w, h));
}

export function octGeo(r: number): THREE.BufferGeometry {
  return cachedGeo(`oct:${r}`, () => new THREE.OctahedronGeometry(r, 0));
}

export function torusGeo(r: number, tube: number, radial = 6, tubular = 16): THREE.BufferGeometry {
  return cachedGeo(`tor:${r}:${tube}:${radial}:${tubular}`, () => new THREE.TorusGeometry(r, tube, radial, tubular));
}

export function kasaLatheGeo(radius: number, height: number): THREE.BufferGeometry {
  return cachedGeo(`kasa:${radius}:${height}`, () => {
    const pts = [
      new THREE.Vector2(0.01, height),
      new THREE.Vector2(radius * 0.25, height * 0.86),
      new THREE.Vector2(radius * 0.62, height * 0.45),
      new THREE.Vector2(radius * 0.94, height * 0.12),
      new THREE.Vector2(radius, 0),
    ];
    return new THREE.LatheGeometry(pts, 16);
  });
}

/** Teardrop plume profile for Kitsune tails: fluffy mid-section tapering to a tip. */
export function foxTailLatheGeo(): THREE.BufferGeometry {
  return cachedGeo('kitsune:tail-plume', () => {
    const pts = [
      new THREE.Vector2(0.005, 0.0),
      new THREE.Vector2(0.032, 0.08),
      new THREE.Vector2(0.072, 0.2),
      new THREE.Vector2(0.064, 0.3),
      new THREE.Vector2(0.036, 0.4),
      new THREE.Vector2(0.004, 0.48),
    ];
    return new THREE.LatheGeometry(pts, 10);
  });
}

export function safeMatTextures(): MaterialTextures | null {
  return getMaterialTextures();
}

/**
 * Bakes static direct child meshes of `group` into one mesh per material.
 * Every separate mesh costs a draw call (CPU in the page and in the browser's
 * GPU process), and sculpted avatars can have 18-35 of them.
 *
 * `keep` lists meshes that an animation moves, scales or toggles. Materials are
 * kept as they are, so hit flashes, fades and charge glows reach every part.
 */
export function mergeStaticParts(group: THREE.Object3D, keep: readonly THREE.Object3D[] = []): void {
  const buckets = new Map<THREE.Material, THREE.Mesh[]>();
  for (const child of group.children) {
    const mesh = child as THREE.Mesh;
    if (!mesh.isMesh || !mesh.visible || keep.includes(mesh)) continue;
    const mat = mesh.material as THREE.Material;
    const list = buckets.get(mat) ?? [];
    list.push(mesh);
    buckets.set(mat, list);
  }
  for (const [mat, meshes] of buckets) {
    if (meshes.length < 2) continue;
    const parts = meshes.map((m) => {
      m.updateMatrix();
      const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
      g.applyMatrix4(m.matrix);
      return g;
    });
    const refKeys = Object.keys(parts[0].attributes);
    const compatible = parts.every((p) => {
      const keys = Object.keys(p.attributes);
      return keys.length === refKeys.length && refKeys.every((k) => p.attributes[k] !== undefined);
    });
    const geometry = compatible ? mergeGeometries(parts, false) : null;
    for (const p of parts) p.dispose();
    if (!geometry) continue;
    const baked = new THREE.Mesh(geometry, mat);
    baked.castShadow = meshes.some((m) => m.castShadow);
    baked.receiveShadow = meshes.some((m) => m.receiveShadow);
    for (const m of meshes) group.remove(m);
    group.add(baked);
  }
}

let contactTex: THREE.CanvasTexture | null = null;
const crestTextures = new Map<number, THREE.CanvasTexture>();
const bannerTextures = new Map<string, THREE.CanvasTexture>();

export function getCrestTexture(accent: number): THREE.CanvasTexture {
  const cached = crestTextures.get(accent);
  if (cached) return cached;
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d');
  if (ctx && typeof ctx.strokeRect === 'function') {
    const col = new THREE.Color(accent);
    const lum = 0.2126 * col.r + 0.7152 * col.g + 0.0722 * col.b;
    const ink = lum > 0.38 ? '#201b18' : '#fff2dd';
    ctx.strokeStyle = ink;
    ctx.lineWidth = 4;
    ctx.strokeRect(12, 12, 104, 104);
    ctx.fillStyle = ink;
    ctx.font = '700 82px "Noto Serif JP", "Shippori Mincho", serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('止', 64, 68);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  crestTextures.set(accent, tex);
  return tex;
}

/** Opaque clan banner texture with solid background, border, and 止 crest. */
export function getBannerTexture(bgHex: string, borderHex: string, inkHex: string): THREE.CanvasTexture {
  const key = `${bgHex}:${borderHex}:${inkHex}`;
  const cached = bannerTextures.get(key);
  if (cached) return cached;
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 256;
  const ctx = c.getContext('2d');
  if (ctx && typeof ctx.strokeRect === 'function') {
    ctx.fillStyle = bgHex;
    ctx.fillRect(0, 0, 128, 256);
    ctx.strokeStyle = borderHex;
    ctx.lineWidth = 6;
    ctx.strokeRect(10, 10, 108, 236);
    ctx.fillStyle = inkHex;
    ctx.font = '700 84px "Noto Serif JP", "Shippori Mincho", serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('止', 64, 132);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  bannerTextures.set(key, tex);
  return tex;
}

/** A soft pool of shade that grounds the figure even without shadow maps. */
export function contactShadow(size: number): THREE.Mesh {
  if (!contactTex) {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d')!;
    const g = ctx.createRadialGradient(64, 64, 4, 64, 64, 62);
    g.addColorStop(0, 'rgba(16,18,15,0.55)');
    g.addColorStop(0.5, 'rgba(16,18,15,0.3)');
    g.addColorStop(1, 'rgba(16,18,15,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    contactTex = new THREE.CanvasTexture(c);
    contactTex.colorSpace = THREE.SRGBColorSpace;
  }
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(size, size),
    new THREE.MeshBasicMaterial({ map: contactTex, transparent: true, depthWrite: false, toneMapped: false }),
  );
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = 0.014;
  mesh.renderOrder = 1;
  return mesh;
}

export function voxel(
  w: number,
  h: number,
  d: number,
  mat: THREE.Material,
  x = 0,
  y = 0,
  z = 0,
): THREE.Mesh {
  const m = new THREE.Mesh(box, mat);
  m.scale.set(w, h, d);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = false;
  return m;
}

export function part(
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
  x = 0,
  y = 0,
  z = 0,
  rx = 0,
  ry = 0,
  rz = 0,
  castShadow = true,
): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  if (rx || ry || rz) m.rotation.set(rx, ry, rz);
  m.castShadow = castShadow;
  m.receiveShadow = false;
  return m;
}

/** Subtle paper-like grid used on the table around the arena. */
export function makeGridTexture(line: string, bg: string): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, size, size);
  ctx.strokeStyle = line;
  ctx.lineWidth = 2;
  ctx.strokeRect(0, 0, size, size);
  ctx.globalAlpha = 0.5;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(size / 2, 0);
  ctx.lineTo(size / 2, size);
  ctx.moveTo(0, size / 2);
  ctx.lineTo(size, size / 2);
  ctx.stroke();
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(28, 28);
  tex.anisotropy = 4;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
