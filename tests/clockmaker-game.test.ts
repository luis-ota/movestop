import { describe, expect, test } from 'bun:test';
import * as THREE from 'three';
import { Game } from '../src/game/game';
import { BossAvatar } from '../src/game/voxel';

// Exercise the real Game prototype without constructing WebGL, DOM or a server.
function encounter() {
  const game: any = Object.create(Game.prototype);
  Object.defineProperty(game, 'reduceMotion', { value: false, configurable: true });
  const noop = () => {};
  const avatar = { group: new THREE.Group(), animate: noop, setCharge: noop, setVulnerable: noop, flash: noop, dispose: noop };
  const boss: any = {
    alive: true, x: 0, z: 5, targetX: 0, targetZ: 5, phase: 3, angle: 0,
    hp: 15, maxHp: 15, freeze: 0, recovery: 0, windup: 0.01, attack: 'freeze',
    attackMark: { position: new THREE.Vector3(0, 0, 0), visible: true },
    destination: { visible: true }, attackLane: { visible: true },
    opening: { position: new THREE.Vector3(), visible: false, material: { opacity: 0 } },
    avatar, collider: { active: true, kind: 'boss' }, marks: new THREE.Group(), turn: 0,
  };
  const player: any = {
    x: 0, z: 0, angle: 0, aimX: 0, aimZ: 5, parryRadius: 1.9, parryTime: 0.2,
    parryRecovery: 0.4, parryCd: 0, parryMax: 1.8, dashCd: 0, dashMax: 1.5, dashTime: 0,
    slashCd: 0, slashWindow: 0, slashCombo: 0, specialCd: 0, invuln: 0, fireCd: 0, ammo: 5,
    avatar: { slash: noop, iai: noop, pulseParry: noop },
  };
  Object.assign(game, {
    boss, player, state: 'playing', mode: 'game', focus: 100, shake: 0, timeScale: 1, realTime: 1,
    touchAim: { active: false, x: 0, z: 0 },
    difficulty: { parryWindow: 0.2, parryRecovery: 0.4 }, loadout: { difficulty: 'normal', skin: { id: 'skin-test', accent: 1 }, trail: { color: 1 } },
    colliders: [boss.collider], bullets: [], hazards: [], enemies: [], rocks: [], barrels: [],
    gameGroup: new THREE.Group(), fx: new Proxy({}, { get: () => noop }),
    events: { onSpecial: noop }, emitHud: noop, getMoveVector: () => ({ x: 0, z: 1 }),
    movePlayer: (p: any, dx: number, dz: number) => { p.x += dx; p.z += dz; },
    spawnBullet: noop, completeLevel: noop,
  });
  return { game, boss, player };
}

describe('Clockmaker production integration', () => {
  test('real boss update blocks freeze behind walls and consumes a facing parry only on a hit', () => {
    const blocked = encounter();
    blocked.game.colliders.push({ active: true, kind: 'wall', minX: -1, maxX: 1, minZ: 2, maxZ: 3 });
    blocked.game.updateBoss(0, 0.02);
    expect(blocked.boss.freeze).toBe(0);
    expect(blocked.player.parryTime).toBe(0.2);

    const facing = encounter();
    facing.game.focus = 20;
    facing.game.updateBoss(0, 0.02);
    expect(facing.boss.freeze).toBe(0);
    expect(facing.player.parryTime).toBe(0);
    expect(facing.player.parryRecovery).toBe(0.1);
    expect(facing.game.focus).toBe(26);

    const backwards = encounter();
    backwards.player.angle = Math.PI;
    backwards.game.updateBoss(0, 0.02);
    expect(backwards.boss.freeze).toBe(0.65);
    expect(backwards.player.parryTime).toBe(0.2);

    const missed = encounter();
    missed.boss.attackMark.position.x = 4;
    missed.game.updateBoss(0, 0.02);
    expect(missed.boss.freeze).toBe(0);
    expect(missed.player.parryTime).toBe(0.2);
  });

  test.each(['inputDash', 'inputSlash', 'inputSpecial'])('%s blocks before spending resources and works after expiry', (action) => {
    const { game, boss, player } = encounter();
    boss.freeze = 0.65;
    boss.recovery = 3;
    const before = { x: player.x, z: player.z, dashCd: player.dashCd, slashCd: player.slashCd, specialCd: player.specialCd, invuln: player.invuln, focus: game.focus };
    game[action]();
    expect({ x: player.x, z: player.z, dashCd: player.dashCd, slashCd: player.slashCd, specialCd: player.specialCd, invuln: player.invuln, focus: game.focus }).toEqual(before);
    game.updateBoss(0, 0.65);
    expect(boss.freeze).toBe(0);
    game[action]();
    if (action === 'inputDash') expect(player.dashCd).toBeGreaterThan(0);
    if (action === 'inputSlash') expect(player.z).toBeGreaterThan(0);
    if (action === 'inputSpecial') expect(game.focus).toBe(0);
  });

  test('shooting and parrying remain available during freeze', () => {
    const { game, boss, player } = encounter();
    boss.freeze = 0.65;
    player.parryTime = 0;
    player.parryRecovery = 0;
    game.tryShoot();
    game.inputParry();
    expect(player.ammo).toBe(4);
    expect(player.parryTime).toBe(0.2);
  });

  test('boss update controls the real avatar aura and honours reduced motion', () => {
    const { game, boss } = encounter();
    const aura = new THREE.Mesh(new THREE.TorusGeometry(), new THREE.MeshBasicMaterial());
    const eyeMat = new THREE.MeshStandardMaterial();
    const avatar: any = boss.avatar;
    avatar.vulnerabilityAura = aura;
    avatar.eyeMat = eyeMat;
    avatar.setVulnerable = BossAvatar.prototype.setVulnerable;
    boss.recovery = 2;
    game.updateBoss(0, 0.1);
    expect(aura.visible).toBe(true);
    const animated = (aura.material as THREE.MeshBasicMaterial).opacity;
    game.realTime = 2;
    game.updateBoss(0, 0.1);
    expect((aura.material as THREE.MeshBasicMaterial).opacity).not.toBe(animated);
    Object.defineProperty(game, 'reduceMotion', { value: true, configurable: true });
    game.updateBoss(0, 0.1);
    expect((aura.material as THREE.MeshBasicMaterial).opacity).toBe(0.8);
    game.realTime = 3;
    game.updateBoss(0, 0.1);
    expect((aura.material as THREE.MeshBasicMaterial).opacity).toBe(0.8);
    expect(boss.opening.material.opacity).toBe(0.8);
    boss.recovery = 0;
    boss.windup = 2;
    game.updateBoss(0, 0.1);
    expect(aura.visible).toBe(false);
  });

  test('local reduced motion keeps both boss opening visuals steady with system motion enabled', () => {
    const { game, boss } = encounter();
    delete game.reduceMotion;
    game.reducedMotionMedia = { matches: false };
    const previous = globalThis.document;
    Object.defineProperty(globalThis, 'document', { configurable: true, value: { documentElement: { classList: { contains: (name: string) => name === 'accessibility-reduced-motion' } } } });
    try {
      const opacity: number[] = [];
      boss.avatar.setVulnerable = (_visible: boolean, value: number) => opacity.push(value);
      boss.recovery = 2;
      game.updateBoss(0, 0.1);
      game.realTime = 3;
      game.updateBoss(0, 0.1);
      expect(opacity).toEqual([0.8, 0.8]);
      expect(boss.opening.material.opacity).toBe(0.8);
    } finally {
      if (previous === undefined) Reflect.deleteProperty(globalThis, 'document');
      else Object.defineProperty(globalThis, 'document', { configurable: true, value: previous });
    }
  });

  test('real damage transition and death remove only owned attacks', () => {
    const { game, boss } = encounter();
    boss.phase = 1;
    boss.hp = 11;
    boss.recovery = 2;
    game.damageBoss();
    expect(boss.phase).toBe(2);
    expect(boss.recovery).toBe(0);
    const owned = { alive: true, bossOwner: boss, mesh: new THREE.Group() };
    const other = { alive: true, bossOwner: null, mesh: new THREE.Group() };
    const disc = new THREE.Mesh(new THREE.CircleGeometry(), new THREE.MeshBasicMaterial());
    const ring = new THREE.Mesh(new THREE.RingGeometry(), new THREE.MeshBasicMaterial());
    const mine = { active: true, bossOwner: boss, mesh: new THREE.Group(), disc, ring };
    const unrelated = { active: true, bossOwner: null };
    game.bullets = [owned, other];
    game.hazards = [mine, unrelated];
    boss.hp = 1;
    boss.recovery = 1;
    game.damageBoss();
    expect(boss.alive).toBe(false);
    expect(owned.alive).toBe(false);
    expect(other.alive).toBe(true);
    expect(mine.active).toBe(false);
    expect(game.hazards).toEqual([unrelated]);
  });

  test('sandbox replacement calls the real boss cleanup without removing unrelated shots', () => {
    const { game, boss } = encounter();
    const owned = { alive: true, bossOwner: boss, mesh: new THREE.Group() };
    const unrelated = { alive: true, bossOwner: null, mesh: new THREE.Group() };
    game.bullets = [owned, unrelated];
    game.sandbox = {};
    game.level = {};
    game.halfW = game.halfH = 20;
    let spawned = false;
    game.spawnBoss = () => { spawned = true; };
    game.sandboxSpawnBoss();
    expect(spawned).toBe(true);
    expect(owned.alive).toBe(false);
    expect(unrelated.alive).toBe(true);
  });
});

describe('Clockmaker GPU resource lifecycle', () => {
  test.each(['replacement', 'death', 'reset'])('%s disposes owned avatar and telegraph resources once, preserving shared assets', (path) => {
    const priorDocument = (globalThis as any).document;
    (globalThis as any).document = {
      createElement: () => ({ getContext: () => ({ createRadialGradient: () => ({ addColorStop() {} }), fillRect() {} }) }),
    };
    try {
      const { game } = encounter();
      game.boss = null;
      game.colliders = [];
      game.sandbox = {};
      game.level = {};
      game.halfW = game.halfH = 20;
      game.duelBullets = new Map();
      game.releaseInputs = () => {};
      game.spawnBoss({ boss: { at: [0, 0], hp: 15 } }, 0, 5);
      const boss = game.boss;
      const peer = new BossAvatar(0xff0000);
      const peerGeometry = new Set<THREE.BufferGeometry>();
      peer.group.traverse((object) => { if ((object as THREE.Mesh).isMesh) peerGeometry.add((object as THREE.Mesh).geometry); });
      const counts = new Map<THREE.BufferGeometry | THREE.Material | THREE.Texture, number>();
      const watch = (resource: THREE.BufferGeometry | THREE.Material | THREE.Texture) => {
        if (counts.has(resource)) return;
        counts.set(resource, 0);
        resource.addEventListener('dispose', () => counts.set(resource, counts.get(resource)! + 1));
      };
      const owned = new Set<THREE.BufferGeometry | THREE.Material>();
      const shared = new Set<THREE.BufferGeometry | THREE.Texture>();
      boss.avatar.group.traverse((object: THREE.Object3D) => {
        const mesh = object as THREE.Mesh;
        if (!mesh.isMesh) return;
        if (peerGeometry.has(mesh.geometry)) shared.add(mesh.geometry);
        else owned.add(mesh.geometry);
        for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
          owned.add(material);
          const texture = (material as THREE.MeshBasicMaterial).map;
          if (texture) shared.add(texture);
        }
      });
      boss.marks.traverse((object: THREE.Object3D) => {
        const mesh = object as THREE.Mesh;
        if (!mesh.isMesh) return;
        owned.add(mesh.geometry);
        for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) owned.add(material);
      });
      expect(shared.size).toBeGreaterThanOrEqual(2);
      expect(owned.size).toBeGreaterThan(10);
      for (const resource of [...owned, ...shared]) watch(resource);
      expect(boss.avatar.group.parent).toBe(game.gameGroup);
      expect(boss.marks.parent).toBe(game.gameGroup);
      if (path === 'replacement') game.sandboxSpawnBoss();
      else if (path === 'death') {
        boss.hp = 1;
        boss.recovery = 1;
        game.damageBoss();
      } else game.disposeLevel();
      expect(boss.avatar.group.parent).toBeNull();
      expect(boss.marks.parent).toBeNull();
      for (const resource of owned) expect(counts.get(resource)).toBe(1);
      for (const resource of shared) expect(counts.get(resource)).toBe(0);
      // Repeated cleanup, including a later reset after death, must not redispose resources.
      if (path === 'death') game.removeBoss();
      boss.avatar.dispose();
      for (const resource of owned) expect(counts.get(resource)).toBe(1);
      for (const resource of shared) expect(counts.get(resource)).toBe(0);
      if (path === 'replacement') game.removeBoss();
      peer.dispose();
      for (const resource of shared) expect(counts.get(resource)).toBe(0);
    } finally {
      if (priorDocument === undefined) delete (globalThis as any).document;
      else (globalThis as any).document = priorDocument;
    }
  });
});
