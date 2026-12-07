import * as THREE from 'three';
import {
  capsuleGeo,
  coneGeo,
  contactShadow,
  cylGeo,
  isSharedGeometry,
  kasaLatheGeo,
  mergeStaticParts,
  octGeo,
  part,
  safeMatTextures,
  sphereGeo,
  torusGeo,
  voxel,
} from './voxel-primitives';

export class EnemyAvatar {
  readonly group = new THREE.Group();
  private bodyMat: THREE.MeshStandardMaterial;
  private darkMat: THREE.MeshStandardMaterial;
  private pandaDarkMat: THREE.MeshStandardMaterial | null = null;
  private eyeMat: THREE.MeshStandardMaterial;
  private eyeL!: THREE.Mesh;
  private eyeR!: THREE.Mesh;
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
    const isPanda = type === 'gunner' || type === 'shield';
    const tex = safeMatTextures();
    this.bodyMat = new THREE.MeshStandardMaterial({
      color: isPanda ? 0xf2efe9 : body,
      map: isPanda ? tex?.kimono ?? null : this.still ? tex?.stone ?? null : tex?.lacquer ?? null,
      bumpMap: isPanda || this.still ? (this.still ? tex?.stoneBump ?? null : null) : tex?.lacquerBump ?? null,
      bumpScale: this.still ? 0.03 : 0.015,
      roughness: isPanda ? 0.78 : this.still ? 0.96 : 0.56,
      metalness: isPanda ? 0.04 : this.still ? 0 : 0.14,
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

    if (isPanda) {
      this.buildPandaBody(type, tex, gunMat, accentMat);
    } else {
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

      if (type === 'burster') {
        const visor = part(cylGeo(0.18, 0.19, 0.06, 8), this.darkMat, 0, 0.94, 0.02);
        const rifle = part(cylGeo(0.026, 0.034, 0.42, 8), gunMat, 0.29, 0.52, 0.28, Math.PI / 2);
        const muzzle = part(cylGeo(0.02, 0.026, 0.05, 8), accentMat, 0.29, 0.52, 0.5, Math.PI / 2, 0, 0, false);
        const rifleL = part(cylGeo(0.026, 0.034, 0.42, 8), gunMat, -0.29, 0.52, 0.28, Math.PI / 2);
        const muzzleL = part(cylGeo(0.02, 0.026, 0.05, 8), accentMat, -0.29, 0.52, 0.5, Math.PI / 2, 0, 0, false);
        this.group.add(visor, rifle, muzzle, rifleL, muzzleL);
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

  /**
   * Builds a stylized warrior panda bear for the gunner (early-wave) and
   * shield (heavy vanguard) archetypes, keeping their weapons 100% readable.
   */
  private buildPandaBody(
    type: string,
    tex: ReturnType<typeof safeMatTextures>,
    gunMat: THREE.MeshStandardMaterial,
    accentMat: THREE.MeshStandardMaterial,
  ): void {
    const blackMat = new THREE.MeshStandardMaterial({
      color: 0x1a1a1f,
      map: tex?.kimono ?? null,
      roughness: 0.72,
      metalness: 0.06,
    });
    this.pandaDarkMat = blackMat;

    const lacquerRedMat = new THREE.MeshStandardMaterial({
      color: 0xb82925,
      map: tex?.lacquer ?? null,
      bumpMap: tex?.lacquerBump ?? null,
      bumpScale: 0.015,
      roughness: 0.42,
      metalness: 0.22,
    });
    const goldMat = new THREE.MeshStandardMaterial({
      color: 0xd4a832,
      roughness: 0.32,
      metalness: 0.78,
    });

    // Chunky black legs and broad paws
    const legL = part(capsuleGeo(0.086, 0.13), blackMat, -0.135, 0.14, 0);
    const legR = part(capsuleGeo(0.086, 0.13), blackMat, 0.135, 0.14, 0);
    const pawL = part(sphereGeo(0.082, 8, 6), blackMat, -0.135, 0.055, 0.035);
    pawL.scale.set(1.02, 0.62, 1.28);
    const pawR = part(sphereGeo(0.082, 8, 6), blackMat, 0.135, 0.055, 0.035);
    pawR.scale.set(1.02, 0.62, 1.28);

    // Off-white belly/mid-torso, black shoulder/chest band, and small round tail
    const torso = part(cylGeo(0.245, 0.22, 0.44, 10), this.bodyMat, 0, 0.47, 0);
    torso.scale.set(1.08, 1, 0.8);
    const chestBand = part(cylGeo(0.252, 0.26, 0.16, 10), blackMat, 0, 0.61, 0);
    chestBand.scale.set(1.09, 1, 0.82);
    const tail = part(sphereGeo(0.062, 8, 6), blackMat, 0, 0.3, -0.2);

    // Chunky black arms and forepaws
    const armL = part(capsuleGeo(0.066, 0.18), blackMat, -0.275, 0.46, 0.06, -0.35, 0, 0.18);
    const armR = part(capsuleGeo(0.066, 0.18), blackMat, 0.275, 0.46, 0.06, -0.35, 0, -0.18);
    const handL = part(sphereGeo(0.062, 8, 6), blackMat, -0.29, 0.38, 0.15);
    const handR = part(sphereGeo(0.062, 8, 6), blackMat, 0.29, 0.38, 0.15);

    // Red lacquer obi sash with gold clasp
    const obi = part(cylGeo(0.25, 0.255, 0.08, 10), lacquerRedMat, 0, 0.34, 0);
    obi.scale.set(1.09, 1, 0.82);
    const obiBuckle = voxel(0.075, 0.06, 0.04, goldMat, 0, 0.34, 0.21);

    // Off-white head, round black ears, slanted oval eye patches, fierce eyes, white muzzle + black nose
    const head = part(sphereGeo(0.188, 12, 10), this.bodyMat, 0, 0.88, 0);
    head.scale.set(1.08, 0.96, 1.0);
    const earL = part(sphereGeo(0.07, 10, 8), blackMat, -0.148, 1.025, 0, 0, 0, 0.32);
    earL.scale.set(1.05, 1.0, 0.62);
    const earR = part(sphereGeo(0.07, 10, 8), blackMat, 0.148, 1.025, 0, 0, 0, -0.32);
    earR.scale.set(1.05, 1.0, 0.62);
    const patchL = part(sphereGeo(0.064, 10, 8), blackMat, -0.074, 0.895, 0.152, 0, -0.22, 0.28);
    patchL.scale.set(0.86, 1.18, 0.34);
    const patchR = part(sphereGeo(0.064, 10, 8), blackMat, 0.074, 0.895, 0.152, 0, 0.22, -0.28);
    patchR.scale.set(0.86, 1.18, 0.34);

    this.eyeL = voxel(0.052, 0.055, 0.03, this.eyeMat, -0.072, 0.898, 0.178);
    this.eyeL.rotation.z = 0.2;
    this.eyeR = voxel(0.052, 0.055, 0.03, this.eyeMat, 0.072, 0.898, 0.178);
    this.eyeR.rotation.z = -0.2;

    const muzzle = part(sphereGeo(0.074, 10, 8), this.bodyMat, 0, 0.805, 0.158);
    muzzle.scale.set(1.2, 0.8, 0.92);
    const nose = part(sphereGeo(0.028, 8, 6), blackMat, 0, 0.836, 0.222);
    nose.scale.set(1.32, 0.85, 0.8);

    this.group.add(
      legL,
      legR,
      pawL,
      pawR,
      torso,
      chestBand,
      tail,
      armL,
      armR,
      handL,
      handR,
      obi,
      obiBuckle,
      head,
      earL,
      earR,
      patchL,
      patchR,
      this.eyeL,
      this.eyeR,
      muzzle,
      nose,
    );

    if (type === 'gunner') {
      // Battle headband (hachimaki), crimson sode plates, and standard rifle
      const headband = part(torusGeo(0.184, 0.022, 6, 16), lacquerRedMat, 0, 0.96, 0.01, Math.PI / 2 - 0.08);
      const knot = part(sphereGeo(0.032, 6, 6), lacquerRedMat, 0, 0.96, -0.18);
      const tailL = part(capsuleGeo(0.016, 0.12), lacquerRedMat, -0.05, 0.91, -0.24, 0.85, 0, 0.35);
      const tailR = part(capsuleGeo(0.016, 0.12), lacquerRedMat, 0.05, 0.91, -0.24, 0.85, 0, -0.35);
      const sodeL = part(cylGeo(0.085, 0.115, 0.14, 6), lacquerRedMat, -0.285, 0.64, 0, 0, 0, 0.45);
      const sodeR = part(cylGeo(0.085, 0.115, 0.14, 6), lacquerRedMat, 0.285, 0.64, 0, 0, 0, -0.45);
      const rifle = part(cylGeo(0.026, 0.034, 0.42, 8), gunMat, 0.29, 0.52, 0.28, Math.PI / 2);
      const muzzle = part(cylGeo(0.02, 0.026, 0.05, 8), accentMat, 0.29, 0.52, 0.5, Math.PI / 2, 0, 0, false);
      this.group.add(headband, knot, tailL, tailR, sodeL, sodeR, rifle, muzzle);
    } else if (type === 'shield') {
      // Bamboo-rimmed war kasa with gold crest, heavy gold-trimmed sode, and front shield
      const bambooMat = new THREE.MeshStandardMaterial({
        color: 0xc8a96a,
        map: tex?.bamboo ?? null,
        roughness: 0.84,
        side: THREE.DoubleSide,
      });
      const hat = part(kasaLatheGeo(0.32, 0.13), bambooMat, 0, 1.05, 0);
      const hatRim = part(torusGeo(0.315, 0.016, 6, 18), lacquerRedMat, 0, 1.05, 0, Math.PI / 2);
      const crest = part(octGeo(0.052), goldMat, 0, 1.08, 0.24);
      const sodeL = part(cylGeo(0.105, 0.145, 0.18, 6), lacquerRedMat, -0.305, 0.65, 0, 0, 0, 0.42);
      const sodeR = part(cylGeo(0.105, 0.145, 0.18, 6), lacquerRedMat, 0.305, 0.65, 0, 0, 0, -0.42);
      const sodeTrimL = part(torusGeo(0.125, 0.016, 6, 6), goldMat, -0.32, 0.59, 0, Math.PI / 2, 0, 0.42);
      const sodeTrimR = part(torusGeo(0.125, 0.016, 6, 6), goldMat, 0.32, 0.59, 0, Math.PI / 2, 0, -0.42);
      const plate = voxel(0.82, 0.9, 0.07, blackMat, 0, 0.55, 0.36);
      const boss = part(octGeo(0.12), accentMat, 0, 0.56, 0.41, 0, 0, 0, false);
      const rimTop = voxel(0.86, 0.06, 0.09, accentMat, 0, 0.98, 0.36);
      const rimBot = voxel(0.86, 0.06, 0.09, accentMat, 0, 0.12, 0.36);
      this.group.add(hat, hatRim, crest, sodeL, sodeR, sodeTrimL, sodeTrimR, plate, boss, rimTop, rimBot);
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
    if (this.pandaDarkMat) {
      this.pandaDarkMat.emissive.setRGB(this.flashValue * 0.9, this.flashValue * 0.55, this.flashValue * 0.2);
      this.pandaDarkMat.emissiveIntensity = this.flashValue * 1.4;
    }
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
      if (!isSharedGeometry(mesh.geometry)) geometries.add(mesh.geometry);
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
