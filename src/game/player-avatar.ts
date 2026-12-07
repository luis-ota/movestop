import * as THREE from 'three';
import type { SkinDef } from './catalog';
import type { MaterialTextures } from './textures';
import {
  capsuleGeo,
  coneGeo,
  contactShadow,
  cylGeo,
  foxTailLatheGeo,
  getBannerTexture,
  getCrestTexture,
  isSharedGeometry,
  kasaLatheGeo,
  octGeo,
  part,
  safeMatTextures,
  sphereGeo,
  torusGeo,
  voxel,
} from './voxel-primitives';

export class PlayerAvatar {
  readonly group = new THREE.Group();
  private disposed = false;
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
  private visor: THREE.Mesh;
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
      depthWrite: false,
      side: THREE.DoubleSide,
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
    const haoriBack = part(cylGeo(0.23, 0.26, 0.36, 10), this.haoriMat, 0, 0.02, -0.03);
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
    this.visor = part(cylGeo(0.148, 0.148, 0.042, 10), this.accentMat, 0, 0.025, 0.025);
    this.visor.scale.set(0.95, 1, 0.92);
    this.head.add(cranium, menpo, this.visor);

    // Headgear group shares the head pivot so dash/stance tilts stay aligned
    this.hat = new THREE.Group();
    this.hat.position.set(0, 0.87, 0);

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

    // 1. SKIN-RONIN: Wide woven kasa hat with dark inner rim, billowing scarf, shoulder drape
    {
      const head = new THREE.Group();
      const kasaBrim = part(kasaLatheGeo(0.46, 0.16), bambooMat, 0, 0.09, 0);
      const kasaRim = part(torusGeo(0.455, 0.012, 6, 20), this.clothMat, 0, 0.09, 0, Math.PI / 2);
      const kasaInner = part(cylGeo(0.22, 0.28, 0.03, 14), this.clothMat, 0, 0.11, 0);
      const kasaCrown = part(coneGeo(0.14, 0.08, 12), this.weaponMat, 0, 0.26, 0);
      const kasaCord = part(torusGeo(0.16, 0.012, 6, 16), this.accentMat, 0, 0.15, 0, Math.PI / 2);
      head.add(kasaBrim, kasaRim, kasaInner, kasaCrown, kasaCord);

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

    // 2. SKIN-KITSUNE: Fox mask with glowing slit eyes, 5 teardrop plume tails, shrine shoulder plates
    {
      const head = new THREE.Group();
      const mask = part(sphereGeo(0.168, 12, 10), this.ivoryMat, 0, 0, 0.02);
      mask.scale.set(1.0, 0.96, 1.02);
      const snout = part(coneGeo(0.075, 0.14, 6), this.ivoryMat, 0, -0.04, 0.16, Math.PI / 2);
      const eyeL = part(capsuleGeo(0.01, 0.034), this.accentMat, -0.062, 0.024, 0.168, 0, -0.25, 1.25, false);
      const eyeR = part(capsuleGeo(0.01, 0.034), this.accentMat, 0.062, 0.024, 0.168, 0, 0.25, -1.25, false);
      const earL = part(coneGeo(0.055, 0.2, 6), this.ivoryMat, -0.11, 0.2, 0, 0.15, 0, 0.25);
      const earR = part(coneGeo(0.055, 0.2, 6), this.ivoryMat, 0.11, 0.2, 0, 0.15, 0, -0.25);
      const earInL = part(coneGeo(0.03, 0.13, 6), this.accentMat, -0.11, 0.19, 0.025, 0.15, 0, 0.25);
      const earInR = part(coneGeo(0.03, 0.13, 6), this.accentMat, 0.11, 0.19, 0.025, 0.15, 0, -0.25);
      const markL = part(capsuleGeo(0.012, 0.07), this.accentMat, -0.08, 0.01, 0.155, 0, 0, 0.4);
      const markR = part(capsuleGeo(0.012, 0.07), this.accentMat, 0.08, 0.01, 0.155, 0, 0, -0.4);
      head.add(mask, snout, eyeL, eyeR, earL, earR, earInL, earInR, markL, markR);

      const body = new THREE.Group();
      const sodeL = part(cylGeo(0.11, 0.14, 0.16, 6), this.ivoryMat, -0.26, 0.12, 0, 0, 0, 0.45);
      const sodeR = part(cylGeo(0.11, 0.14, 0.16, 6), this.ivoryMat, 0.26, 0.12, 0, 0, 0, -0.45);
      const talisman = voxel(0.08, 0.18, 0.02, this.accentMat, 0.18, -0.14, 0.14);
      talisman.rotation.z = -0.12;
      body.add(sodeL, sodeR, talisman);

      this.kitsuneTails = [];
      for (let i = 0; i < 5; i++) {
        const tail = new THREE.Group();
        const spread = (i - 2) * 0.36;
        tail.position.set(0, -0.14, -0.18);
        tail.rotation.y = spread;
        tail.rotation.x = -0.55 - Math.abs(i - 2) * 0.08;
        const base = part(foxTailLatheGeo(), this.ivoryMat, 0, 0, -0.05);
        const tip = part(coneGeo(0.042, 0.14, 8), this.accentMat, 0, 0.43, -0.05, 0, 0, 0, false);
        tail.add(base, tip);
        body.add(tail);
        this.kitsuneTails.push(tail);
      }

      const weapon = new THREE.Group();
      const foxGuard = part(octGeo(0.065), this.accentMat, 0, 0, 0.36, 0, 0, 0, false);
      weapon.add(foxGuard);
      this.registerSkinPart('skin-kitsune', head, body, weapon);
    }

    // 3. SKIN-ONI: Horned oni mask/kabuto, curved two-segment horns, tusks, spiked sode, larger ember core
    {
      const head = new THREE.Group();
      const helm = part(cylGeo(0.17, 0.19, 0.14, 8), this.bodyMat, 0, 0.07, 0);
      const hornBaseL = part(cylGeo(0.032, 0.048, 0.14, 8), this.ivoryMat, -0.12, 0.16, 0.05, 0.18, 0, 0.55);
      const hornTipL = part(coneGeo(0.032, 0.18, 8), this.ivoryMat, -0.18, 0.27, 0.08, 0.38, 0, 0.15);
      const hornBaseR = part(cylGeo(0.032, 0.048, 0.14, 8), this.ivoryMat, 0.12, 0.16, 0.05, 0.18, 0, -0.55);
      const hornTipR = part(coneGeo(0.032, 0.18, 8), this.ivoryMat, 0.18, 0.27, 0.08, 0.38, 0, -0.15);
      const tuskL = part(coneGeo(0.02, 0.09, 6), this.ivoryMat, -0.075, -0.06, 0.16, -0.25, 0, 0.15);
      const tuskR = part(coneGeo(0.02, 0.09, 6), this.ivoryMat, 0.075, -0.06, 0.16, -0.25, 0, -0.15);
      const brow = part(torusGeo(0.192, 0.018, 6, 12), this.accentMat, 0, 0.04, 0.02, Math.PI / 2);
      head.add(helm, hornBaseL, hornTipL, hornBaseR, hornTipR, tuskL, tuskR, brow);

      const body = new THREE.Group();
      const sodeL = part(cylGeo(0.14, 0.16, 0.2, 6), this.bodyMat, -0.29, 0.14, 0, 0, 0, 0.35);
      const sodeR = part(cylGeo(0.14, 0.16, 0.2, 6), this.bodyMat, 0.29, 0.14, 0, 0, 0, -0.35);
      const spikeL = part(coneGeo(0.036, 0.15, 6), this.goldMat, -0.35, 0.25, 0, 0, 0, 0.6);
      const spikeR = part(coneGeo(0.036, 0.15, 6), this.goldMat, 0.35, 0.25, 0, 0, 0, -0.6);
      this.oniCore = part(octGeo(0.115), this.accentMat, 0, 0.04, 0.17, 0, 0, 0, false);
      const backRing = part(torusGeo(0.24, 0.024, 6, 16), this.weaponMat, 0, 0.06, -0.235);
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
      const band = part(torusGeo(0.162, 0.015, 6, 16), this.ivoryMat, 0, 0.05, 0, Math.PI / 2);
      const triangle = part(coneGeo(0.06, 0.09, 3), this.ivoryMat, 0, 0.09, 0.155, 0, Math.PI, 0);
      const veil = part(coneGeo(0.22, 0.28, 10), this.spiritMat, 0, -0.03, -0.06, 0.2, 0, 0, false);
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
      const kabutoBowl = part(sphereGeo(0.175, 12, 8), this.weaponMat, 0, 0.04, 0);
      kabutoBowl.scale.set(1.06, 0.82, 1.08);
      const shikoro = part(cylGeo(0.18, 0.26, 0.14, 10), this.bodyMat, 0, -0.03, -0.03);
      const crestBase = part(sphereGeo(0.04, 8, 6), this.goldMat, 0, 0.12, 0.15);
      const kuwagataL = part(coneGeo(0.032, 0.28, 6), this.goldMat, -0.1, 0.25, 0.13, 0.15, 0, 0.52);
      const kuwagataR = part(coneGeo(0.032, 0.28, 6), this.goldMat, 0.1, 0.25, 0.13, 0.15, 0, -0.52);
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
          map: getBannerTexture('#4a1d6e', '#e3b844', '#e3b844'),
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
    this.visor.visible = skin.id !== 'skin-kitsune';

    for (const [id, g] of this.skinHeadGroups) g.visible = id === skin.id;
    for (const [id, g] of this.skinTorsoGroups) g.visible = id === skin.id;
    for (const [id, g] of this.skinWeaponGroups) g.visible = id === skin.id;
  }

  /** Shared geometries and cached textures stay alive; per-instance resources are disposed. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.group.removeFromParent();
    const geometries = new Set<THREE.BufferGeometry>();
    const materials = new Set<THREE.Material>();
    this.group.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (!mesh.isMesh) return;
      if (mesh.geometry && !isSharedGeometry(mesh.geometry)) geometries.add(mesh.geometry);
      for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
        if (material) materials.add(material);
      }
    });
    for (const geometry of geometries) geometry.dispose();
    for (const material of materials) material.dispose();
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
    this.hat.position.y = 0.87 + bob;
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
