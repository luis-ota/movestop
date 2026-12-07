import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { SkinDef } from './catalog';
import { getMaterialTextures, type MaterialTextures } from './textures';

const box = new THREE.BoxGeometry(1, 1, 1);

/**
 * Shared sculpted geometries cached for the lifetime of the session so
 * avatars, pickups and projectiles avoid per-instance geometry allocations.
 */
const geoCache = new Map<string, THREE.BufferGeometry>();
const sharedGeos = new Set<THREE.BufferGeometry>([box]);

function cachedGeo(key: string, make: () => THREE.BufferGeometry): THREE.BufferGeometry {
  let g = geoCache.get(key);
  if (!g) {
    g = make();
    geoCache.set(key, g);
    sharedGeos.add(g);
  }
  return g;
}

function capsuleGeo(r: number, len: number): THREE.BufferGeometry {
  return cachedGeo(`cap:${r}:${len}`, () => new THREE.CapsuleGeometry(r, len, 4, 8));
}

function cylGeo(rt: number, rb: number, h: number, seg = 10): THREE.BufferGeometry {
  return cachedGeo(`cyl:${rt}:${rb}:${h}:${seg}`, () => new THREE.CylinderGeometry(rt, rb, h, seg));
}

function coneGeo(r: number, h: number, seg = 10): THREE.BufferGeometry {
  return cachedGeo(`cone:${r}:${h}:${seg}`, () => new THREE.ConeGeometry(r, h, seg));
}

function sphereGeo(r: number, w = 10, h = 8): THREE.BufferGeometry {
  return cachedGeo(`sph:${r}:${w}:${h}`, () => new THREE.SphereGeometry(r, w, h));
}

function octGeo(r: number): THREE.BufferGeometry {
  return cachedGeo(`oct:${r}`, () => new THREE.OctahedronGeometry(r, 0));
}

function torusGeo(r: number, tube: number, radial = 6, tubular = 16): THREE.BufferGeometry {
  return cachedGeo(`tor:${r}:${tube}:${radial}:${tubular}`, () => new THREE.TorusGeometry(r, tube, radial, tubular));
}

function kasaLatheGeo(radius: number, height: number): THREE.BufferGeometry {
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

function safeMatTextures(): MaterialTextures | null {
  return getMaterialTextures();
}

/**
 * Bakes the voxel cubes of `group` that never move on their own into one mesh
 * per material. Every separate mesh costs a draw call (CPU in the page and in
 * the browser's GPU process), and an avatar was 14-22 of them.
 *
 * Only direct children built by `voxel()` are baked; `keep` lists the ones an
 * animation moves, scales or toggles. Materials are kept as they are, so hit
 * flashes, fades and charge glows that change a material still reach every cube.
 */
function mergeStaticParts(group: THREE.Object3D, keep: readonly THREE.Object3D[] = []): void {
  const buckets = new Map<THREE.Material, THREE.Mesh[]>();
  for (const child of group.children) {
    const mesh = child as THREE.Mesh;
    if (!mesh.isMesh || mesh.geometry !== box || !mesh.visible || keep.includes(mesh)) continue;
    const mat = mesh.material as THREE.Material;
    const list = buckets.get(mat) ?? [];
    list.push(mesh);
    buckets.set(mat, list);
  }
  for (const [mat, meshes] of buckets) {
    if (meshes.length < 2) continue;
    const parts = meshes.map((m) => {
      m.updateMatrix();
      return box.clone().applyMatrix4(m.matrix);
    });
    const geometry = mergeGeometries(parts, false);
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

/** A soft pool of shade that grounds the voxel figure even without shadow maps. */
const crestTextures = new Map<number, THREE.CanvasTexture>();

function getCrestTexture(accent: number): THREE.CanvasTexture {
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

function contactShadow(size: number): THREE.Mesh {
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

function voxel(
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

function part(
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

export class PlayerAvatar {
  readonly group = new THREE.Group();
  private bodyMat: THREE.MeshStandardMaterial;
  private accentMat: THREE.MeshStandardMaterial;
  private weaponMat: THREE.MeshStandardMaterial;
  private clothMat: THREE.MeshStandardMaterial;
  private haoriMat: THREE.MeshStandardMaterial;
  private bladeMat: THREE.MeshStandardMaterial;
  private goldMat: THREE.MeshStandardMaterial;
  private ivoryMat: THREE.MeshStandardMaterial;
  private spiritMat: THREE.MeshStandardMaterial;
  private crestMat: THREE.MeshBasicMaterial;
  private legL: THREE.Group;
  private legR: THREE.Group;
  private armL: THREE.Group;
  private armR: THREE.Group;
  private blade: THREE.Mesh;
  private torso: THREE.Group;
  private head: THREE.Group;
  private hat: THREE.Group;
  private katana: THREE.Group;
  private skinId = 'skin-ronin';
  private skinHeadGroups = new Map<string, THREE.Group>();
  private skinTorsoGroups = new Map<string, THREE.Group>();
  private skinWeaponGroups = new Map<string, THREE.Group>();
  private roninScarf!: THREE.Group;
  private kitsuneTails: THREE.Group[] = [];
  private oniCore!: THREE.Mesh;
  private yureiOrbs: THREE.Group[] = [];
  private daimyoBanner!: THREE.Group;
  private phase = 0;
  private idleTime = 0;
  private parryPulse = 0;
  private slashPulse = 0;
  private slashMax = 1;
  private slashCombo = 0;

  constructor(skin: SkinDef) {
    const tex = safeMatTextures();
    this.bodyMat = new THREE.MeshStandardMaterial({
      color: skin.body,
      map: tex?.lacquer ?? null,
      bumpMap: tex?.lacquerBump ?? null,
      bumpScale: 0.015,
      roughness: 0.56,
      metalness: 0.14,
    });
    this.accentMat = new THREE.MeshStandardMaterial({
      color: skin.accent,
      emissive: skin.accent,
      emissiveIntensity: 1.2,
      roughness: 0.4,
      metalness: 0.2,
    });
    this.weaponMat = new THREE.MeshStandardMaterial({
      color: skin.weapon,
      map: tex?.damascus ?? null,
      roughnessMap: tex?.damascusRoughness ?? null,
      roughness: 0.42,
      metalness: 0.55,
    });
    this.clothMat = new THREE.MeshStandardMaterial({
      color: 0x26262c,
      map: tex?.kimono ?? null,
      bumpMap: tex?.kimonoBump ?? null,
      bumpScale: 0.012,
      roughness: 0.88,
    });
    this.haoriMat = new THREE.MeshStandardMaterial({
      color: skin.accent,
      map: tex?.kimono ?? null,
      bumpMap: tex?.kimonoBump ?? null,
      bumpScale: 0.014,
      roughness: 0.82,
    });
    this.bladeMat = new THREE.MeshStandardMaterial({
      color: 0xeef4ee,
      map: tex?.damascus ?? null,
      emissive: skin.accent,
      emissiveIntensity: 0.55,
      roughness: 0.22,
      metalness: 0.82,
    });
    this.goldMat = new THREE.MeshStandardMaterial({
      color: 0xe3b844,
      emissive: 0x4a3408,
      emissiveIntensity: 0.25,
      roughness: 0.28,
      metalness: 0.85,
    });
    this.ivoryMat = new THREE.MeshStandardMaterial({
      color: 0xf4eee0,
      roughness: 0.45,
      metalness: 0.05,
    });
    this.spiritMat = new THREE.MeshStandardMaterial({
      color: 0xb8fff6,
      emissive: 0x2ee6d0,
      emissiveIntensity: 1.6,
      transparent: true,
      opacity: 0.72,
      roughness: 0.2,
    });

    // Articulated sculpted legs with shin guards (suneate)
    this.legL = new THREE.Group();
    this.legL.position.set(-0.13, 0.24, 0);
    this.legL.add(
      part(capsuleGeo(0.068, 0.16), this.clothMat, 0, -0.07, 0),
      part(cylGeo(0.074, 0.062, 0.16, 8), this.bodyMat, 0, -0.1, 0.015),
    );
    this.legR = new THREE.Group();
    this.legR.position.set(0.13, 0.24, 0);
    this.legR.add(
      part(capsuleGeo(0.068, 0.16), this.clothMat, 0, -0.07, 0),
      part(cylGeo(0.074, 0.062, 0.16, 8), this.bodyMat, 0, -0.1, 0.015),
    );

    // Sculpted left arm + bracer
    this.armL = new THREE.Group();
    this.armL.position.set(-0.28, 0.62, 0.02);
    this.armL.add(
      part(capsuleGeo(0.052, 0.2), this.clothMat, 0, -0.12, 0),
      part(cylGeo(0.058, 0.048, 0.15, 8), this.bodyMat, 0, -0.18, 0.01),
    );

    // Sculpted right arm + bracer + matchlock pistol (tanegashima)
    this.armR = new THREE.Group();
    this.armR.position.set(0.28, 0.62, 0.04);
    this.armR.add(
      part(capsuleGeo(0.052, 0.18), this.clothMat, 0, -0.1, 0.02),
      part(cylGeo(0.058, 0.048, 0.14, 8), this.bodyMat, 0, -0.14, 0.04),
    );
    const gunBarrel = part(cylGeo(0.026, 0.032, 0.44, 8), this.weaponMat, 0, -0.09, 0.25, Math.PI / 2);
    const gunStock = part(capsuleGeo(0.028, 0.1), this.clothMat, 0, -0.12, 0.05, 0.45);
    const gunTip = part(cylGeo(0.022, 0.026, 0.05, 8), this.accentMat, 0, -0.09, 0.48, Math.PI / 2, 0, 0, false);
    const gunTrim = part(torusGeo(0.032, 0.008, 6, 12), this.goldMat, 0, -0.09, 0.36);
    this.armR.add(gunBarrel, gunStock, gunTip, gunTrim);

    // Sculpted torso with obi sash, chest armor, and back crest
    this.torso = new THREE.Group();
    this.torso.position.set(0, 0.52, 0);
    const chestCore = part(cylGeo(0.22, 0.18, 0.42, 10), this.bodyMat, 0, 0, 0);
    chestCore.scale.set(1.06, 1, 0.72);
    const obiBand = part(cylGeo(0.21, 0.21, 0.08, 12), this.accentMat, 0, -0.16, 0);
    obiBand.scale.set(1.08, 1, 0.76);
    const lapelL = part(capsuleGeo(0.032, 0.3), this.clothMat, -0.07, 0.02, 0.13, 0, 0, -0.18);
    const lapelR = part(capsuleGeo(0.032, 0.3), this.clothMat, 0.07, 0.02, 0.13, 0, 0, 0.18);
    const haoriBack = part(cylGeo(0.23, 0.26, 0.36, 10, ), this.haoriMat, 0, 0.02, -0.03);
    haoriBack.scale.set(1.04, 1, 0.65);
    this.crestMat = new THREE.MeshBasicMaterial({
      map: getCrestTexture(skin.accent),
      transparent: true,
      side: THREE.DoubleSide,
      forceSinglePass: true,
      toneMapped: false,
    });
    const crest = new THREE.Mesh(new THREE.PlaneGeometry(0.21, 0.21), this.crestMat);
    crest.position.set(0, 0.04, -0.205);
    crest.rotation.y = Math.PI;
    this.torso.add(chestCore, obiBand, lapelL, lapelR, haoriBack, crest);

    // Sculpted head + menpo jaw guard + visor eyes
    this.head = new THREE.Group();
    this.head.position.set(0, 0.87, 0);
    const cranium = part(sphereGeo(0.155, 12, 10), this.bodyMat, 0, 0, 0);
    const menpo = part(cylGeo(0.142, 0.11, 0.11, 10), this.clothMat, 0, -0.055, 0.02);
    const visor = part(cylGeo(0.148, 0.148, 0.042, 10, ), this.accentMat, 0, 0.025, 0.025);
    visor.scale.set(0.95, 1, 0.92);
    this.head.add(cranium, menpo, visor);

    // Headgear group (bobs & tilts with head)
    this.hat = new THREE.Group();

    // Detailed curved katana resting at the hip
    this.katana = new THREE.Group();
    const sheath = part(cylGeo(0.026, 0.022, 0.78, 8), this.clothMat, 0, 0, 0, Math.PI / 2);
    const kojiri = part(coneGeo(0.024, 0.06, 8), this.goldMat, 0, 0, -0.41, -Math.PI / 2);
    const guard = part(cylGeo(0.062, 0.062, 0.02, 12), this.accentMat, 0, 0, 0.36, Math.PI / 2);
    const hilt = part(cylGeo(0.026, 0.024, 0.22, 8), this.weaponMat, 0, 0, 0.48, Math.PI / 2);
    const pommel = part(sphereGeo(0.028, 8, 6), this.goldMat, 0, 0, 0.59);
    // Tapered blade with glowing edge
    this.blade = part(coneGeo(0.022, 0.98, 4), this.bladeMat, 0, 0, 0.88, Math.PI / 2, Math.PI / 4, 0, false);
    this.blade.scale.set(0.55, 1, 1.35);
    this.blade.visible = false;
    this.katana.add(sheath, kojiri, guard, hilt, pommel, this.blade);
    this.katana.position.set(-0.33, 0.5, -0.06);
    this.katana.rotation.y = 0.55;
    this.katana.rotation.z = 0.08;

    this.buildSkinAccessories(tex);

    this.group.add(contactShadow(0.96));
    this.group.add(this.legL, this.legR, this.armL, this.armR, this.torso, this.head, this.hat, this.katana);
    this.setSkin(skin);
  }

  private registerSkinPart(skinId: string, head: THREE.Group, body: THREE.Group, weapon: THREE.Group): void {
    this.hat.add(head);
    this.torso.add(body);
    this.katana.add(weapon);
    this.skinHeadGroups.set(skinId, head);
    this.skinTorsoGroups.set(skinId, body);
    this.skinWeaponGroups.set(skinId, weapon);
  }

  private buildSkinAccessories(tex: MaterialTextures | null): void {
    const bambooMat = new THREE.MeshStandardMaterial({
      color: 0xcab072,
      map: tex?.bamboo ?? null,
      roughness: 0.84,
      side: THREE.DoubleSide,
    });

    // 1. SKIN-RONIN: Multi-tiered woven kasa hat, billowing scarf, shoulder drape, sageo cord
    {
      const head = new THREE.Group();
      const kasaBrim = part(kasaLatheGeo(0.42, 0.16), bambooMat, 0, 0.96, 0);
      const kasaInner = part(cylGeo(0.22, 0.28, 0.03, 14), this.clothMat, 0, 0.98, 0);
      const kasaCrown = part(coneGeo(0.14, 0.08, 12), this.weaponMat, 0, 1.13, 0);
      const kasaCord = part(torusGeo(0.16, 0.012, 6, 16), this.accentMat, 0, 1.02, 0, Math.PI / 2);
      head.add(kasaBrim, kasaInner, kasaCrown, kasaCord);

      const body = new THREE.Group();
      const shoulderL = part(coneGeo(0.14, 0.18, 8), this.haoriMat, -0.25, 0.14, 0, 0, 0, 0.55);
      const shoulderR = part(coneGeo(0.14, 0.18, 8), this.haoriMat, 0.25, 0.14, 0, 0, 0, -0.55);
      const collar = part(torusGeo(0.17, 0.032, 6, 14), this.accentMat, 0, 0.21, 0, Math.PI / 2);
      this.roninScarf = new THREE.Group();
      this.roninScarf.position.set(0.06, 0.19, -0.17);
      const scarf1 = part(capsuleGeo(0.035, 0.26), this.accentMat, 0, -0.12, -0.06, 0.45, 0, 0.12);
      const scarf2 = part(coneGeo(0.042, 0.22, 6), this.accentMat, 0.03, -0.32, -0.15, -2.5, 0, 0.15);
      this.roninScarf.add(scarf1, scarf2);
      body.add(shoulderL, shoulderR, collar, this.roninScarf);

      const weapon = new THREE.Group();
      const tassel = part(coneGeo(0.024, 0.14, 6), this.accentMat, 0, -0.08, 0.22, 0.4);
      weapon.add(tassel);
      this.registerSkinPart('skin-ronin', head, body, weapon);
    }

    // 2. SKIN-KITSUNE: Fox mask with pointed ears, 5 glowing spirit tails, shrine shoulder plates
    {
      const head = new THREE.Group();
      const mask = part(sphereGeo(0.162, 12, 10), this.ivoryMat, 0, 0.87, 0.02);
      mask.scale.set(0.95, 0.92, 0.95);
      const snout = part(coneGeo(0.075, 0.14, 6), this.ivoryMat, 0, 0.83, 0.16, Math.PI / 2);
      const earL = part(coneGeo(0.055, 0.2, 6), this.ivoryMat, -0.11, 1.07, 0, 0.15, 0, 0.25);
      const earR = part(coneGeo(0.055, 0.2, 6), this.ivoryMat, 0.11, 1.07, 0, 0.15, 0, -0.25);
      const earInL = part(coneGeo(0.03, 0.13, 6), this.accentMat, -0.11, 1.06, 0.025, 0.15, 0, 0.25);
      const earInR = part(coneGeo(0.03, 0.13, 6), this.accentMat, 0.11, 1.06, 0.025, 0.15, 0, -0.25);
      const markL = part(capsuleGeo(0.012, 0.07), this.accentMat, -0.08, 0.88, 0.155, 0, 0, 0.4);
      const markR = part(capsuleGeo(0.012, 0.07), this.accentMat, 0.08, 0.88, 0.155, 0, 0, -0.4);
      head.add(mask, snout, earL, earR, earInL, earInR, markL, markR);

      const body = new THREE.Group();
      const sodeL = part(cylGeo(0.11, 0.14, 0.16, 6), this.ivoryMat, -0.26, 0.12, 0, 0, 0, 0.45);
      const sodeR = part(cylGeo(0.11, 0.14, 0.16, 6), this.ivoryMat, 0.26, 0.12, 0, 0, 0, -0.45);
      const talisman = part(voxel(0.08, 0.18, 0.02, this.accentMat).geometry, this.accentMat, 0.18, -0.14, 0.14, 0, 0, -0.12);
      talisman.scale.set(0.08, 0.18, 0.02);
      body.add(sodeL, sodeR, talisman);

      this.kitsuneTails = [];
      for (let i = 0; i < 5; i++) {
        const tail = new THREE.Group();
        const spread = (i - 2) * 0.36;
        tail.position.set(0, -0.14, -0.18);
        tail.rotation.y = spread;
        tail.rotation.x = -0.55 - Math.abs(i - 2) * 0.08;
        const base = part(coneGeo(0.068, 0.42, 8), this.ivoryMat, 0, 0.2, -0.05);
        const tip = part(coneGeo(0.052, 0.16, 8), this.accentMat, 0, 0.36, -0.05, 0, 0, 0, false);
        tail.add(base, tip);
        body.add(tail);
        this.kitsuneTails.push(tail);
      }

      const weapon = new THREE.Group();
      const foxGuard = part(octGeo(0.065), this.accentMat, 0, 0, 0.36, 0, 0, 0, false);
      weapon.add(foxGuard);
      this.registerSkinPart('skin-kitsune', head, body, weapon);
    }

    // 3. SKIN-ONI: Horned oni mask/kabuto, tusks, spiked sode armor, glowing ember core
    {
      const head = new THREE.Group();
      const helm = part(cylGeo(0.17, 0.19, 0.14, 8), this.bodyMat, 0, 0.94, 0);
      const hornL = part(coneGeo(0.045, 0.28, 8), this.ivoryMat, -0.12, 1.09, 0.05, 0.25, 0, 0.42);
      const hornR = part(coneGeo(0.045, 0.28, 8), this.ivoryMat, 0.12, 1.09, 0.05, 0.25, 0, -0.42);
      const tuskL = part(coneGeo(0.02, 0.09, 6), this.ivoryMat, -0.075, 0.81, 0.16, -0.25, 0, 0.15);
      const tuskR = part(coneGeo(0.02, 0.09, 6), this.ivoryMat, 0.075, 0.81, 0.16, -0.25, 0, -0.15);
      const brow = part(torusGeo(0.16, 0.018, 6, 12), this.accentMat, 0, 0.91, 0.02, Math.PI / 2);
      head.add(helm, hornL, hornR, tuskL, tuskR, brow);

      const body = new THREE.Group();
      const sodeL = part(cylGeo(0.14, 0.16, 0.2, 6), this.bodyMat, -0.29, 0.14, 0, 0, 0, 0.35);
      const sodeR = part(cylGeo(0.14, 0.16, 0.2, 6), this.bodyMat, 0.29, 0.14, 0, 0, 0, -0.35);
      const spikeL = part(coneGeo(0.036, 0.15, 6), this.goldMat, -0.35, 0.25, 0, 0, 0, 0.6);
      const spikeR = part(coneGeo(0.036, 0.15, 6), this.goldMat, 0.35, 0.25, 0, 0, 0, -0.6);
      this.oniCore = part(octGeo(0.085), this.accentMat, 0, 0.04, 0.16, 0, 0, 0, false);
      const backRing = part(torusGeo(0.24, 0.024, 6, 16), this.weaponMat, 0, 0.06, -0.19);
      body.add(sodeL, sodeR, spikeL, spikeR, this.oniCore, backRing);

      const weapon = new THREE.Group();
      const jaggedGuard = part(octGeo(0.08), this.accentMat, 0, 0, 0.36);
      jaggedGuard.scale.set(1.2, 1.2, 0.35);
      weapon.add(jaggedGuard);
      this.registerSkinPart('skin-oni', head, body, weapon);
    }

    // 4. SKIN-YUREI: Ghost shroud, hitaikakushi headband, orbiting hitodama spirit orbs
    {
      const head = new THREE.Group();
      const band = part(torusGeo(0.162, 0.015, 6, 16), this.ivoryMat, 0, 0.92, 0, Math.PI / 2);
      const triangle = part(coneGeo(0.06, 0.09, 3), this.ivoryMat, 0, 0.96, 0.155, 0, Math.PI, 0);
      const veil = part(coneGeo(0.22, 0.28, 10), this.spiritMat, 0, 0.84, -0.06, 0.2, 0, 0, false);
      head.add(band, triangle, veil);

      const body = new THREE.Group();
      const shroudL = part(coneGeo(0.16, 0.44, 8), this.spiritMat, -0.22, -0.08, -0.04, 0.12, 0, 0.3, false);
      const shroudR = part(coneGeo(0.16, 0.44, 8), this.spiritMat, 0.22, -0.08, -0.04, 0.12, 0, -0.3, false);
      const spiritCollar = part(torusGeo(0.19, 0.025, 6, 16), this.spiritMat, 0, 0.2, 0, Math.PI / 2, 0, 0, false);
      body.add(shroudL, shroudR, spiritCollar);

      this.yureiOrbs = [];
      for (let i = 0; i < 3; i++) {
        const orb = new THREE.Group();
        const core = part(octGeo(0.055), this.accentMat, 0, 0, 0, 0, 0, 0, false);
        const halo = part(sphereGeo(0.085, 8, 6), this.spiritMat, 0, 0, 0, 0, 0, 0, false);
        const tail = part(coneGeo(0.038, 0.12, 6), this.spiritMat, 0, 0.08, 0, 0, 0, 0, false);
        orb.add(core, halo, tail);
        body.add(orb);
        this.yureiOrbs.push(orb);
      }

      const weapon = new THREE.Group();
      const spiritCharm = part(octGeo(0.045), this.spiritMat, 0, -0.08, 0.52, 0, 0, 0, false);
      weapon.add(spiritCharm);
      this.registerSkinPart('skin-yurei', head, body, weapon);
    }

    // 5. SKIN-DAIMYO: Kabuto helmet with golden kuwagata crest, o-yoroi plates, sashimono banner
    {
      const head = new THREE.Group();
      const kabutoBowl = part(sphereGeo(0.175, 12, 8), this.weaponMat, 0, 0.91, 0);
      kabutoBowl.scale.set(1.06, 0.82, 1.08);
      const shikoro = part(cylGeo(0.18, 0.26, 0.14, 10), this.bodyMat, 0, 0.84, -0.03);
      const crestBase = part(sphereGeo(0.04, 8, 6), this.goldMat, 0, 0.99, 0.15);
      const kuwagataL = part(coneGeo(0.032, 0.28, 6), this.goldMat, -0.1, 1.12, 0.13, 0.15, 0, 0.52);
      const kuwagataR = part(coneGeo(0.032, 0.28, 6), this.goldMat, 0.1, 1.12, 0.13, 0.15, 0, -0.52);
      head.add(kabutoBowl, shikoro, crestBase, kuwagataL, kuwagataR);

      const body = new THREE.Group();
      const sodeL = part(cylGeo(0.14, 0.17, 0.22, 6), this.goldMat, -0.28, 0.12, 0, 0, 0, 0.35);
      const sodeR = part(cylGeo(0.14, 0.17, 0.22, 6), this.goldMat, 0.28, 0.12, 0, 0, 0, -0.35);
      const breastPlate = part(cylGeo(0.19, 0.17, 0.18, 8), this.goldMat, 0, 0.08, 0.04);
      breastPlate.scale.set(1.05, 1, 0.72);
      this.daimyoBanner = new THREE.Group();
      this.daimyoBanner.position.set(-0.14, 0.12, -0.22);
      const pole = part(cylGeo(0.016, 0.018, 0.88, 6), this.goldMat, 0, 0.36, 0);
      const crossbar = part(cylGeo(0.012, 0.012, 0.3, 6), this.goldMat, 0.14, 0.76, 0, 0, 0, Math.PI / 2);
      const cloth = new THREE.Mesh(
        new THREE.PlaneGeometry(0.28, 0.56),
        new THREE.MeshStandardMaterial({
          map: getCrestTexture(0xc99918),
          color: 0x52247a,
          roughness: 0.75,
          side: THREE.DoubleSide,
        }),
      );
      cloth.position.set(0.14, 0.48, 0);
      cloth.castShadow = true;
      this.daimyoBanner.add(pole, crossbar, cloth);
      body.add(sodeL, sodeR, breastPlate, this.daimyoBanner);

      const weapon = new THREE.Group();
      const goldGuard = part(torusGeo(0.068, 0.014, 6, 12), this.goldMat, 0, 0, 0.36);
      weapon.add(goldGuard);
      this.registerSkinPart('skin-daimyo', head, body, weapon);
    }
  }

  setSkin(skin: SkinDef): void {
    this.skinId = skin.id;
    this.bodyMat.color.setHex(skin.body);
    this.accentMat.color.setHex(skin.accent);
    this.accentMat.emissive.setHex(skin.accent);
    this.weaponMat.color.setHex(skin.weapon);
    this.haoriMat.color.setHex(skin.accent);
    this.bladeMat.emissive.setHex(skin.accent);
    this.crestMat.map = getCrestTexture(skin.accent);
    this.crestMat.needsUpdate = true;

    for (const [id, g] of this.skinHeadGroups) g.visible = id === skin.id;
    for (const [id, g] of this.skinTorsoGroups) g.visible = id === skin.id;
    for (const [id, g] of this.skinWeaponGroups) g.visible = id === skin.id;
  }

  pulseParry(): void {
    this.parryPulse = 1;
  }

  slash(combo: number, dashing = false): void {
    this.slashPulse = dashing ? 1.3 : 1;
    this.slashMax = this.slashPulse;
    this.slashCombo = combo;
    this.blade.visible = true;
  }

  iai(): void {
    this.slashPulse = 1.65;
    this.slashMax = this.slashPulse;
    this.slashCombo = 2;
    this.blade.visible = true;
    this.parryPulse = 1;
  }

  /** A quiet, drawn-blade pose used by the roster renderer. */
  stance(): void {
    this.katana.position.set(-0.34, 0.61, 0.1);
    this.katana.rotation.set(0.1, -0.48, -0.62);
    this.blade.visible = true;
    this.parryPulse = 0;
    this.torso.rotation.y = 0.13;
    this.hat.rotation.z = 0.035;
  }

  animate(dt: number, moving: boolean, timeScale: number, dashing = false): void {
    this.idleTime += dt;
    if (moving) this.phase += dt * (dashing ? 18 : 10.5);
    const swing = moving ? Math.sin(this.phase) : 0;
    const eased = moving ? 1 : 0.22;
    this.legL.rotation.x = swing * 0.8 * eased + (dashing ? 0.35 : 0);
    this.legR.rotation.x = -swing * 0.8 * eased + (dashing ? 0.1 : 0);
    this.armL.rotation.x = -swing * 0.55 * eased + (dashing ? 0.4 : 0);
    const bob = moving ? Math.abs(Math.sin(this.phase)) * 0.035 : Math.sin(this.idleTime * 2.4) * 0.012;
    this.torso.position.y = 0.52 + bob;
    this.head.position.y = 0.87 + bob;
    this.hat.position.y = bob;
    this.torso.rotation.x = (moving ? 0.07 : 0.02) + (dashing ? 0.26 : 0);
    this.head.rotation.x = dashing ? -0.12 : 0;
    this.hat.rotation.x = dashing ? -0.18 : 0;
    this.parryPulse = Math.max(0, this.parryPulse - dt * 3.2);
    this.slashPulse = Math.max(0, this.slashPulse - dt * 4.6);

    // Subtle per-skin animated accents
    const t = this.idleTime;
    if (this.skinId === 'skin-ronin') {
      this.roninScarf.rotation.x = (moving ? 0.45 : 0.1) + Math.sin(t * 5.2) * 0.14;
      this.roninScarf.rotation.z = Math.cos(t * 3.7) * 0.08;
    } else if (this.skinId === 'skin-kitsune') {
      for (let i = 0; i < this.kitsuneTails.length; i++) {
        const tail = this.kitsuneTails[i];
        tail.rotation.z = Math.sin(t * 3.8 + i * 0.9) * 0.12;
        tail.rotation.x = -0.55 - Math.abs(i - 2) * 0.08 + Math.cos(t * 3.1 + i) * 0.06;
      }
    } else if (this.skinId === 'skin-oni') {
      const pulse = 1 + Math.sin(t * 4.5) * 0.12;
      this.oniCore.scale.setScalar(pulse);
    } else if (this.skinId === 'skin-yurei') {
      for (let i = 0; i < this.yureiOrbs.length; i++) {
        const a = t * 2.1 + (i * Math.PI * 2) / 3;
        this.yureiOrbs[i].position.set(
          Math.cos(a) * 0.36,
          0.14 + Math.sin(t * 3.2 + i * 1.4) * 0.08,
          Math.sin(a) * 0.28 - 0.06,
        );
      }
    } else if (this.skinId === 'skin-daimyo') {
      this.daimyoBanner.rotation.z = Math.sin(t * 3.4) * 0.05;
      this.daimyoBanner.rotation.x = (moving ? -0.14 : -0.03) + Math.cos(t * 4.1) * 0.04;
    }

    if (this.slashPulse > 0) {
      const progress = 1 - this.slashPulse / this.slashMax;
      const arc = Math.sin(Math.min(1, progress) * Math.PI);
      const heavy = this.slashCombo === 2 ? 1.25 : 1;
      const swingSlash = arc * heavy;
      this.katana.position.set(-0.33 + swingSlash * 0.52, 0.5 + swingSlash * 0.12, -0.06);
      this.katana.rotation.y = 0.55 - swingSlash * 2.15;
      this.katana.rotation.z = 0.08 - swingSlash * 1.18 + this.parryPulse * 0.9;
      this.katana.rotation.x = -swingSlash * 0.35;
      this.armR.rotation.x = -swingSlash * 1.9;
      this.torso.rotation.y = -swingSlash * 0.42;
      this.blade.visible = this.slashPulse > 0.015;
    } else {
      this.poseGuard(dt);
    }
    this.accentMat.emissiveIntensity = 0.9 + timeScale * 0.7 + this.parryPulse * 2.4 + this.slashPulse * 0.7;
  }

  /** 0..1: how far into the parry guard the body is right now (eased). */
  guardAmount(): number {
    return Math.sin(Math.min(1, this.parryPulse) * Math.PI * 0.5);
  }

  /**
   * Rest pose blended toward the parry guard: the blade drawn and held across
   * the chest, both arms up, a small lean back. Snaps in (the parry window is
   * short) and eases out. A deflect that aims its return can hook in here.
   */
  private poseGuard(dt: number): void {
    const g = this.guardAmount();
    const into = Math.min(1, dt * (g > 0 ? 26 : 12));
    const toward = (from: number, to: number) => from + (to - from) * into;
    const lerp = (a: number, b: number) => a + (b - a) * g;
    this.katana.position.set(
      toward(this.katana.position.x, lerp(-0.33, 0.02)),
      toward(this.katana.position.y, lerp(0.5, 0.74)),
      toward(this.katana.position.z, lerp(-0.06, 0.3)),
    );
    this.katana.rotation.y = toward(this.katana.rotation.y, lerp(0.55, Math.PI / 2));
    this.katana.rotation.z = toward(this.katana.rotation.z, lerp(0.08, 0));
    this.katana.rotation.x = toward(this.katana.rotation.x, 0);
    this.armR.rotation.x = toward(this.armR.rotation.x, -1.35 * g);
    // the walk swing already set the left arm this frame: lift it on top
    this.armL.rotation.x += -1.15 * g;
    this.torso.rotation.x += -0.12 * g;
    this.torso.rotation.y = toward(this.torso.rotation.y, 0);
    this.blade.visible = g > 0.3;
  }
}

export class EnemyAvatar {
  readonly group = new THREE.Group();
  private bodyMat: THREE.MeshStandardMaterial;
  private darkMat: THREE.MeshStandardMaterial;
  private eyeMat: THREE.MeshStandardMaterial;
  private eyeL: THREE.Mesh;
  private eyeR: THREE.Mesh;
  private ring: THREE.Mesh;
  private phase = 0;
  private flashValue = 0;
  /** stone does not breathe: no idle bob */
  private readonly still: boolean;
  /** the Ronin's katana: kept out of the baked body so it can snap into a guard */
  private guardBlade: THREE.Mesh | null = null;
  private guardPulse = 0;
  /** materials that fade with setOpacity, with their resting opacity */
  private fadeMats: { mat: THREE.Material; base: number }[] = [];
  private fadeMeshes: THREE.Mesh[] = [];
  private opacity = 1;

  constructor(accent: number, body: number, scale: number, type: string) {
    this.still = type === 'statue';
    this.phase = Math.random() * Math.PI * 2;
    const tex = safeMatTextures();
    this.bodyMat = new THREE.MeshStandardMaterial({
      color: body,
      map: this.still ? tex?.stone ?? null : tex?.lacquer ?? null,
      bumpMap: this.still ? tex?.stoneBump ?? null : tex?.lacquerBump ?? null,
      bumpScale: this.still ? 0.03 : 0.015,
      roughness: this.still ? 0.96 : 0.56,
      metalness: this.still ? 0 : 0.14,
    });
    this.darkMat = new THREE.MeshStandardMaterial({
      color: 0x261f24,
      map: tex?.kimono ?? null,
      roughness: 0.72,
    });
    this.eyeMat = new THREE.MeshStandardMaterial({
      color: 0xfff0d8,
      emissive: accent,
      emissiveIntensity: 1.35,
      roughness: 0.3,
    });

    const legL = part(capsuleGeo(0.072, 0.14), this.darkMat, -0.13, 0.14, 0);
    const legR = part(capsuleGeo(0.072, 0.14), this.darkMat, 0.13, 0.14, 0);
    const torso = part(cylGeo(0.24, 0.2, 0.44, 10), this.bodyMat, 0, 0.48, 0);
    torso.scale.set(1.06, 1, 0.74);
    const chestRim = part(cylGeo(0.25, 0.25, 0.08, 10), this.darkMat, 0, 0.32, 0);
    chestRim.scale.set(1.06, 1, 0.75);
    const pauldronL = part(coneGeo(0.13, 0.18, 6), this.darkMat, -0.27, 0.64, 0, 0, 0, 0.5);
    const pauldronR = part(coneGeo(0.13, 0.18, 6), this.darkMat, 0.27, 0.64, 0, 0, 0, -0.5);
    const head = part(sphereGeo(0.17, 10, 8), this.bodyMat, 0, 0.87, 0);
    const mask = part(cylGeo(0.155, 0.125, 0.14, 8), this.darkMat, 0, 0.82, 0.03);
    this.eyeL = voxel(0.055, 0.055, 0.03, this.eyeMat, -0.064, 0.88, 0.16);
    this.eyeR = voxel(0.055, 0.055, 0.03, this.eyeMat, 0.064, 0.88, 0.16);
    const knot = part(sphereGeo(0.055, 8, 6), this.bodyMat, 0, 1.04, -0.05);
    this.group.add(legL, legR, torso, chestRim, pauldronL, pauldronR, head, mask, this.eyeL, this.eyeR, knot);

    // Sculpted horns for standard horned archetypes
    if (type !== 'statue' && type !== 'ninja' && type !== 'ronin' && type !== 'warden') {
      const hornL = part(coneGeo(0.032, 0.19, 6), this.darkMat, -0.13, 1.04, 0.02, 0.15, 0, 0.38);
      const hornR = part(coneGeo(0.032, 0.19, 6), this.darkMat, 0.13, 1.04, 0.02, 0.15, 0, -0.38);
      this.group.add(hornL, hornR);
    }

    const gunMat = new THREE.MeshStandardMaterial({
      color: 0x3a3138,
      map: tex?.damascus ?? null,
      roughness: 0.38,
      metalness: 0.55,
    });
    const accentMat = new THREE.MeshStandardMaterial({
      color: accent,
      emissive: accent,
      emissiveIntensity: 0.95,
      roughness: 0.35,
    });

    if (type === 'gunner' || type === 'burster') {
      const visor = part(cylGeo(0.18, 0.19, 0.06, 8), this.darkMat, 0, 0.94, 0.02);
      const rifle = part(cylGeo(0.026, 0.034, 0.42, 8), gunMat, 0.29, 0.52, 0.28, Math.PI / 2);
      const muzzle = part(cylGeo(0.02, 0.026, 0.05, 8), accentMat, 0.29, 0.52, 0.5, Math.PI / 2, 0, 0, false);
      this.group.add(visor, rifle, muzzle);
      if (type === 'burster') {
        const rifleL = part(cylGeo(0.026, 0.034, 0.42, 8), gunMat, -0.29, 0.52, 0.28, Math.PI / 2);
        const muzzleL = part(cylGeo(0.02, 0.026, 0.05, 8), accentMat, -0.29, 0.52, 0.5, Math.PI / 2, 0, 0, false);
        this.group.add(rifleL, muzzleL);
      }
    }
    if (type === 'sniper') {
      const hood = part(coneGeo(0.22, 0.24, 8), this.darkMat, 0, 0.99, -0.02);
      const rifle = part(cylGeo(0.022, 0.028, 0.78, 8), gunMat, 0.29, 0.54, 0.38, Math.PI / 2);
      const scope = part(cylGeo(0.035, 0.035, 0.18, 8), accentMat, 0.29, 0.6, 0.34, Math.PI / 2);
      this.group.add(hood, rifle, scope);
    }
    if (type === 'hunter') {
      const bladeL = part(coneGeo(0.032, 0.5, 4), accentMat, -0.34, 0.48, 0.2, -1.25, 0, 0, false);
      const bladeR = part(coneGeo(0.032, 0.5, 4), accentMat, 0.34, 0.48, 0.2, -1.25, 0, 0, false);
      this.group.add(bladeL, bladeR);
    }
    if (type === 'shield') {
      const helm = part(cylGeo(0.18, 0.22, 0.14, 8), this.darkMat, 0, 0.95, 0);
      const plate = voxel(0.82, 0.9, 0.07, this.darkMat, 0, 0.55, 0.36);
      const boss = part(octGeo(0.12), accentMat, 0, 0.56, 0.41, 0, 0, 0, false);
      const rimTop = voxel(0.86, 0.06, 0.09, accentMat, 0, 0.98, 0.36);
      const rimBot = voxel(0.86, 0.06, 0.09, accentMat, 0, 0.12, 0.36);
      this.group.add(helm, plate, boss, rimTop, rimBot);
    }
    if (type === 'mortar') {
      const helmet = part(kasaLatheGeo(0.36, 0.14), this.darkMat, 0, 0.96, 0);
      const cannon = part(cylGeo(0.1, 0.12, 0.7, 10), gunMat, 0.24, 0.58, 0.4, 1.38);
      const tubeL = part(cylGeo(0.055, 0.055, 0.42, 8), accentMat, -0.2, 0.68, -0.2);
      const tubeR = part(cylGeo(0.055, 0.055, 0.42, 8), accentMat, 0.2, 0.68, -0.2);
      this.group.add(helmet, cannon, tubeL, tubeR);
    }
    if (type === 'warden') {
      const hat = part(kasaLatheGeo(0.42, 0.16), this.darkMat, 0, 1.0, 0);
      const sleeveL = part(coneGeo(0.14, 0.36, 8), this.bodyMat, -0.34, 0.46, 0);
      const sleeveR = part(coneGeo(0.14, 0.36, 8), this.bodyMat, 0.34, 0.46, 0);
      const staff = part(cylGeo(0.025, 0.025, 1.1, 8), gunMat, 0.4, 0.56, 0.18);
      const staffRing = part(torusGeo(0.09, 0.016, 6, 12), accentMat, 0.4, 1.12, 0.18);
      const talisman = voxel(0.12, 0.2, 0.025, accentMat, 0.44, 0.9, 0.2);
      talisman.rotation.z = -0.12;
      this.group.add(hat, sleeveL, sleeveR, staff, staffRing, talisman);
    }
    if (type === 'statue') {
      const bibMat = new THREE.MeshStandardMaterial({ color: 0xb8322a, map: tex?.kimono ?? null, roughness: 0.8 });
      const cap = part(kasaLatheGeo(0.24, 0.12), this.bodyMat, 0, 0.96, 0);
      const bib = part(cylGeo(0.22, 0.26, 0.18, 8), bibMat, 0, 0.6, 0.03);
      const hands = part(sphereGeo(0.1, 8, 6), this.bodyMat, 0, 0.48, 0.21);
      const plinth = part(cylGeo(0.32, 0.38, 0.12, 8), this.darkMat, 0, 0.06, 0);
      this.group.add(cap, bib, hands, plinth);
    }
    if (type === 'ninja') {
      const hood = part(sphereGeo(0.185, 10, 8), this.darkMat, 0, 0.9, -0.01);
      hood.scale.set(1.02, 0.9, 1.04);
      const scarf = part(capsuleGeo(0.032, 0.32), accentMat, 0, 0.93, -0.26, 1.25);
      const sheath = part(cylGeo(0.022, 0.02, 0.85, 8), gunMat, 0, 0.6, -0.2, 0, 0, 0.7);
      const blade = part(coneGeo(0.022, 0.44, 4), accentMat, 0.3, 0.5, 0.2, Math.PI / 2, 0, 0, false);
      this.group.add(hood, scarf, sheath, blade);
    }
    if (type === 'ronin') {
      const strawMat = new THREE.MeshStandardMaterial({ color: 0xc8a96a, map: tex?.bamboo ?? null, roughness: 0.86, side: THREE.DoubleSide });
      const kasa = part(kasaLatheGeo(0.46, 0.17), strawMat, 0, 1.0, 0);
      const coatL = part(coneGeo(0.14, 0.42, 8), this.bodyMat, -0.3, 0.4, 0);
      const coatR = part(coneGeo(0.14, 0.42, 8), this.bodyMat, 0.3, 0.4, 0);
      const sash = part(cylGeo(0.24, 0.25, 0.08, 10), accentMat, 0, 0.32, 0);
      const scabbard = part(cylGeo(0.024, 0.02, 0.7, 8), this.darkMat, -0.3, 0.34, 0.12, Math.PI / 2, 0.2);
      const blade = voxel(0.04, 0.05, 0.62, accentMat, 0.34, 0.48, 0.3);
      blade.rotation.x = -0.25;
      this.guardBlade = blade;
      const bow = part(torusGeo(0.48, 0.02, 6, 14), gunMat, 0.12, 0.6, -0.22, 0, 0, 0.35);
      bow.scale.set(0.55, 1.1, 1);
      const quiver = part(cylGeo(0.06, 0.05, 0.42, 8), this.darkMat, -0.16, 0.7, -0.24, 0, 0, -0.3);
      this.group.add(kasa, coatL, coatR, sash, scabbard, blade, bow, quiver);
    }

    // the body only bobs as a whole; the eyes scale with the charge
    const animated: THREE.Object3D[] = [this.eyeL, this.eyeR];
    if (this.guardBlade) animated.push(this.guardBlade);
    mergeStaticParts(this.group, animated);

    this.group.add(contactShadow(0.86));
    this.ring = new THREE.Mesh(
      new THREE.RingGeometry(0.5, 0.56, 24),
      new THREE.MeshBasicMaterial({
        color: accent,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        side: THREE.DoubleSide,
        forceSinglePass: true,
      }),
    );
    this.ring.rotation.x = -Math.PI / 2;
    this.ring.position.y = 0.015;
    this.group.add(this.ring);
    this.group.scale.setScalar(scale);

    if (type === 'ninja') {
      // cloaked bodies render transparent from the start so fading never recompiles shaders
      const seen = new Set<THREE.Material>();
      this.group.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (!mesh.isMesh || mesh === this.ring) return;
        if (mesh.castShadow) this.fadeMeshes.push(mesh);
        const mat = mesh.material as THREE.Material;
        if (seen.has(mat)) return;
        seen.add(mat);
        mat.transparent = true;
        this.fadeMats.push({ mat, base: mat.opacity });
      });
    }
  }

  /** 0..1. Only cloaked enemies (built with fade materials) react. */
  setOpacity(v: number): void {
    if (this.fadeMats.length === 0 || Math.abs(v - this.opacity) < 0.002) return;
    this.opacity = v;
    for (const { mat, base } of this.fadeMats) mat.opacity = base * v;
    const shadow = v > 0.5;
    for (const mesh of this.fadeMeshes) mesh.castShadow = shadow;
  }

  /** The Ronin parried a bullet or blocked a cut: snap the blade into a guard. */
  guard(): void {
    if (this.guardBlade) this.guardPulse = 1;
  }

  /** Blade at the hip blended toward a guard held across the chest. */
  private poseGuard(dt: number): void {
    const blade = this.guardBlade;
    if (!blade) return;
    this.guardPulse = Math.max(0, this.guardPulse - dt * 3.5);
    const g = Math.sin(Math.min(1, this.guardPulse) * Math.PI * 0.5);
    const lerp = (a: number, b: number) => a + (b - a) * g;
    blade.position.set(lerp(0.34, 0), lerp(0.48, 0.66), lerp(0.3, 0.46));
    blade.rotation.set(lerp(-0.25, 0), lerp(0, Math.PI / 2), 0);
  }

  setCharge(v: number): void {
    this.eyeMat.emissiveIntensity = 1 + v * 3;
    this.eyeMat.emissive.setRGB(1, 0.3 + v * 0.55, 0.18 + v * 0.6);
    this.eyeL.scale.y = 0.055 + v * 0.05;
    this.eyeR.scale.y = 0.055 + v * 0.05;
    const mat = this.ring.material as THREE.MeshBasicMaterial;
    mat.opacity = v * 0.5;
    this.ring.scale.setScalar(0.8 + v * 0.55);
  }

  flash(): void {
    this.flashValue = 1;
  }

  animate(dt: number, timeScale: number): void {
    this.phase += dt * (1.4 + timeScale * 2.5);
    this.group.position.y = this.still ? 0 : Math.sin(this.phase) * 0.012;
    this.poseGuard(dt);
    this.flashValue = Math.max(0, this.flashValue - dt * 5);
    this.bodyMat.emissive.setRGB(this.flashValue * 0.9, this.flashValue * 0.55, this.flashValue * 0.2);
    this.bodyMat.emissiveIntensity = this.flashValue * 1.8;
  }
}

export class BossAvatar {
  readonly group = new THREE.Group();
  private disposed = false;
  private vulnerabilityAura: THREE.Mesh;
  private armorMat: THREE.MeshStandardMaterial;
  private trimMat: THREE.MeshStandardMaterial;
  private faceMat: THREE.MeshStandardMaterial;
  private eyeMat: THREE.MeshStandardMaterial;
  private hands: THREE.Group;
  private hourHand: THREE.Mesh;
  private minuteHand: THREE.Mesh;
  private pendulum: THREE.Group;
  private gears: THREE.Group[] = [];
  private orbiters: THREE.Group[] = [];
  private phase = 0;
  private flashValue = 0;

  constructor(accent: number) {
    const tex = safeMatTextures();
    this.armorMat = new THREE.MeshStandardMaterial({
      color: 0x1c1a24,
      map: tex?.lacquer ?? null,
      bumpMap: tex?.lacquerBump ?? null,
      bumpScale: 0.02,
      roughness: 0.48,
      metalness: 0.42,
    });
    this.trimMat = new THREE.MeshStandardMaterial({
      color: 0xc9a227,
      emissive: 0x6b4e08,
      emissiveIntensity: 0.4,
      roughness: 0.34,
      metalness: 0.82,
    });
    this.faceMat = new THREE.MeshStandardMaterial({ color: 0xefe7d3, roughness: 0.45 });
    this.eyeMat = new THREE.MeshStandardMaterial({
      color: accent,
      emissive: accent,
      emissiveIntensity: 1.6,
      roughness: 0.28,
    });

    // Sculpted warlord legs + armored lamellar tassets (kusazuri)
    const legL = part(capsuleGeo(0.22, 0.32), this.armorMat, -0.38, 0.3, 0);
    const legR = part(capsuleGeo(0.22, 0.32), this.armorMat, 0.38, 0.3, 0);
    const skirt = part(cylGeo(0.68, 0.88, 0.42, 8), this.trimMat, 0, 0.72, 0);
    skirt.scale.set(1.1, 1, 0.75);

    // Ornate o-yoroi torso + chronometer chest ring
    const torso = part(cylGeo(0.76, 0.64, 1.12, 10), this.armorMat, 0, 1.4, 0);
    torso.scale.set(1.08, 1, 0.74);
    const chestRing = part(torusGeo(0.42, 0.055, 8, 20), this.trimMat, 0, 1.45, 0.52);
    const chestCore = part(octGeo(0.2), this.eyeMat, 0, 1.45, 0.52, 0, 0, 0, false);

    // Swinging chest pendulum
    this.pendulum = new THREE.Group();
    this.pendulum.position.set(0, 1.45, 0.56);
    const pendRod = part(cylGeo(0.02, 0.02, 0.46, 6), this.trimMat, 0, -0.23, 0);
    const pendBob = part(cylGeo(0.11, 0.11, 0.05, 10), this.trimMat, 0, -0.46, 0, Math.PI / 2);
    this.pendulum.add(pendRod, pendBob);

    // Heavy spiked sode pauldrons + articulated arms
    const shoulderL = part(cylGeo(0.32, 0.4, 0.36, 6), this.armorMat, -0.96, 1.88, 0, 0, 0, 0.35);
    const shoulderR = part(cylGeo(0.32, 0.4, 0.36, 6), this.armorMat, 0.96, 1.88, 0, 0, 0, -0.35);
    const spikeL = part(coneGeo(0.1, 0.34, 6), this.trimMat, -1.16, 2.12, 0, 0, 0, 0.55);
    const spikeR = part(coneGeo(0.1, 0.34, 6), this.trimMat, 1.16, 2.12, 0, 0, 0, -0.55);
    const armL = part(capsuleGeo(0.18, 0.68), this.armorMat, -1.04, 1.25, 0.05);
    const armR = part(capsuleGeo(0.18, 0.68), this.armorMat, 1.04, 1.25, 0.05);

    // Ornate horned kabuto + clock-face mask
    const neck = part(cylGeo(0.24, 0.28, 0.3, 8), this.armorMat, 0, 2.04, 0);
    const head = part(sphereGeo(0.56, 12, 10), this.armorMat, 0, 2.6, 0);
    const shikoro = part(cylGeo(0.56, 0.78, 0.36, 10), this.armorMat, 0, 2.46, -0.08);
    const crestBase = part(sphereGeo(0.12, 8, 6), this.trimMat, 0, 3.05, 0.44);
    const kuwagataL = part(coneGeo(0.08, 0.78, 6), this.trimMat, -0.32, 3.38, 0.36, 0.15, 0, 0.52);
    const kuwagataR = part(coneGeo(0.08, 0.78, 6), this.trimMat, 0.32, 3.38, 0.36, 0.15, 0, -0.52);
    const faceRim = part(torusGeo(0.46, 0.05, 8, 24), this.trimMat, 0, 2.62, 0.48);
    const face = part(cylGeo(0.44, 0.44, 0.06, 20), this.faceMat, 0, 2.62, 0.47, Math.PI / 2);
    const eye = part(octGeo(0.13), this.eyeMat, 0, 2.84, 0.54, 0, 0, 0, false);

    this.hands = new THREE.Group();
    this.hands.position.set(0, 2.62, 0.55);
    this.hourHand = voxel(0.055, 0.26, 0.025, this.armorMat, 0, 0.11, 0);
    this.minuteHand = voxel(0.04, 0.36, 0.03, this.eyeMat, 0, 0.16, 0.005);
    const pin = part(sphereGeo(0.055, 8, 6), this.trimMat, 0, 0, 0.01);
    this.hands.add(this.hourHand, this.minuteHand, pin);

    // Articulated rotating clockwork gears behind the shoulders
    for (const [gx, gy, gz, rad] of [[-0.65, 2.05, -0.56, 0.55], [0.65, 2.05, -0.56, 0.55], [0, 1.5, -0.64, 0.72]] as const) {
      const gear = new THREE.Group();
      gear.position.set(gx, gy, gz);
      const rim = part(torusGeo(rad, 0.055, 6, 18), this.trimMat, 0, 0, 0);
      const hub = part(cylGeo(rad * 0.28, rad * 0.28, 0.08, 8), this.armorMat, 0, 0, 0, Math.PI / 2);
      gear.add(rim, hub);
      for (let t = 0; t < 8; t++) {
        const a = (t / 8) * Math.PI * 2;
        const tooth = voxel(0.09, 0.14, 0.07, this.trimMat, Math.cos(a) * (rad + 0.06), Math.sin(a) * (rad + 0.06), 0);
        tooth.rotation.z = a - Math.PI / 2;
        gear.add(tooth);
      }
      this.group.add(gear);
      this.gears.push(gear);
    }

    // 4 orbiting clockwork astrolabe rings
    for (let i = 0; i < 4; i++) {
      const orb = new THREE.Group();
      const ring = part(torusGeo(0.18, 0.028, 6, 14), this.trimMat, 0, 0, 0);
      const glow = part(octGeo(0.1), this.eyeMat, 0, 0, 0, 0, 0, 0, false);
      orb.add(ring, glow);
      this.group.add(orb);
      this.orbiters.push(orb);
    }

    this.group.add(contactShadow(3.0));
    this.group.add(
      legL,
      legR,
      skirt,
      torso,
      chestRing,
      chestCore,
      this.pendulum,
      shoulderL,
      shoulderR,
      spikeL,
      spikeR,
      armL,
      armR,
      neck,
      head,
      shikoro,
      crestBase,
      kuwagataL,
      kuwagataR,
      faceRim,
      face,
      eye,
      this.hands,
    );
    mergeStaticParts(this.group, [eye]);
    this.vulnerabilityAura = new THREE.Mesh(
      new THREE.TorusGeometry(1.35, 0.045, 8, 48),
      new THREE.MeshBasicMaterial({ color: 0x7ff7ef, transparent: true, opacity: 0.8, depthWrite: false }),
    );
    this.vulnerabilityAura.position.y = 1.65;
    this.vulnerabilityAura.visible = false;
    this.group.add(this.vulnerabilityAura);
  }

  setVulnerable(open: boolean, opacity: number): void {
    this.vulnerabilityAura.visible = open;
    (this.vulnerabilityAura.material as THREE.MeshBasicMaterial).opacity = opacity;
    this.eyeMat.emissiveIntensity = open ? 0.2 : 1.2;
  }

  /** Shared geometries and contact texture are cached; all other mesh resources belong to this avatar. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.group.removeFromParent();
    const geometries = new Set<THREE.BufferGeometry>();
    const materials = new Set<THREE.Material>();
    this.group.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (!mesh.isMesh) return;
      if (!sharedGeos.has(mesh.geometry)) geometries.add(mesh.geometry);
      for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) materials.add(material);
    });
    for (const geometry of geometries) geometry.dispose();
    for (const material of materials) material.dispose();
  }

  setCharge(v: number): void {
    this.eyeMat.emissiveIntensity = 1.2 + v * 4;
  }

  flash(): void {
    this.flashValue = 1;
  }

  animate(dt: number, timeScale: number): void {
    this.phase += dt * (0.7 + timeScale * 2);
    const now = performance.now() * 0.001;
    this.hourHand.rotation.z = -now * 0.28;
    this.minuteHand.rotation.z = -now * 1.35;
    this.pendulum.rotation.z = Math.sin(this.phase * 1.8) * 0.35;
    for (let i = 0; i < this.gears.length; i++) {
      this.gears[i].rotation.z += dt * (i % 2 === 0 ? 0.7 : -0.9) * (0.4 + timeScale);
    }
    this.orbiters.forEach((orb, i) => {
      const a = this.phase * 0.7 + (i / this.orbiters.length) * Math.PI * 2;
      orb.position.set(Math.cos(a) * 1.55, 1.8 + Math.sin(a * 2 + i) * 0.25, Math.sin(a) * 1.2);
      orb.rotation.x += dt * 1.2;
      orb.rotation.y += dt * 0.8;
    });
    this.flashValue = Math.max(0, this.flashValue - dt * 4);
    this.armorMat.emissive.setRGB(this.flashValue * 0.7, this.flashValue * 0.12, this.flashValue * 0.08);
    this.group.position.y = Math.sin(this.phase * 0.8) * 0.03;
  }
}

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

function bulletGeo(part: 'core' | 'trail', size: number): THREE.BufferGeometry {
  const key = `${part}:${size}`;
  let geo = bulletGeos.get(key);
  if (!geo) {
    if (part === 'core') {
      geo = new THREE.ConeGeometry(0.062 * size, 0.38 * size, 8);
      geo.rotateX(Math.PI / 2);
    } else {
      geo = new THREE.ConeGeometry(0.052 * size, 0.95 * size, 8);
      geo.rotateX(-Math.PI / 2);
    }
    bulletGeos.set(key, geo);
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
