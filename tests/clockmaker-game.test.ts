import { describe, expect, test } from 'bun:test';
import * as THREE from 'three';
import { Game } from '../src/game/game';
import { BossAvatar } from '../src/game/voxel';
import { CLOCKMAKER } from '../src/game/clockmaker';
import { DIFFICULTY_ORDER, bossHpFor } from '../src/game/difficulty';
import { LEVELS } from '../src/game/levels';

// BossAvatar creates a canvas texture; rendering is covered separately in a browser.
function withCanvasStub(run: () => void): void {
  const prior = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', { configurable: true, value: {
    createElement: () => ({ getContext: () => ({ createRadialGradient: () => ({ addColorStop() {} }), fillRect() {} }) }),
  } });
  try { run(); }
  finally {
    if (prior) Object.defineProperty(globalThis, 'document', prior);
    else Reflect.deleteProperty(globalThis, 'document');
  }
}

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
    boss.recovery = 0.05;
    game.updateBoss(0, 0.1);
    expect(aura.visible).toBe(false);
    expect(boss.opening.visible).toBe(false);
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

describe('Clockmaker sandbox encounter', () => {
  test.each(DIFFICULTY_ORDER)('%s plays all three clock and warning patterns from a real spawn', (difficulty) => withCanvasStub(() => {
    const { game, player } = encounter();
    Object.assign(game, { boss: null, colliders: [], sandbox: {}, level: {}, halfW: 20, halfH: 20 });
    game.loadout.difficulty = difficulty;
    delete game.spawnBullet;
    delete game.completeLevel;
    game.sandboxSpawnBoss();
    const boss = game.boss;
    const baseHp = LEVELS.find((level) => level.boss)!.boss!.hp;
    expect(boss.hp).toBe(bossHpFor(baseHp, difficulty));
    const dt = 1 / 120;
    const tick = (world: number) => {
      game.realTime += dt;
      game.updateHazards(dt, dt * world);
      game.updateBoss(dt * world, dt);
    };
    const until = (world: number, condition: () => boolean) => {
      for (let i = 0; i < 1200 && !condition(); i++) tick(world);
      expect(condition()).toBe(true);
    };
    const advance = (phase: number) => {
      for (let i = 0; i < boss.maxHp && boss.phase < phase; i++) game.damageBoss();
      expect(boss.phase).toBe(phase);
      expect(boss.opening.visible).toBe(false);
    };
    for (const phase of [1, 2, 3] as const) {
      const world = phase === 1 ? 1 : 0;
      if (phase !== 3) {
        const cooldown = boss.cooldown;
        for (let i = 0; i < 360; i++) tick(1 - world);
        expect(boss.cooldown).toBe(cooldown);
      }
      const seen = new Set<string>();
      for (let i = 0; i < phase; i++) {
        until(world, () => boss.windup > 0);
        const previous = [boss.x, boss.z];
        const mark = boss.destination.position.clone();
        const shots = game.bullets.length;
        expect(boss.destination.visible).toBe(true);
        expect(boss.opening.visible).toBe(false);
        const guardedHp = boss.hp;
        game.damageBoss();
        expect(boss.hp).toBe(guardedHp);
        expect(boss.attackMark.visible).toBe(boss.attack === 'freeze');
        expect(boss.attackLane.visible).toBe(boss.attack !== 'freeze');
        if (boss.attack !== 'freeze') {
          expect(boss.fanLanes.filter((lane: THREE.Mesh) => lane.parent!.visible)).toHaveLength(CLOCKMAKER.fanCount[phase - 1]);
        }
        const mines = game.hazards.filter((hazard: any) => hazard.bossOwner === boss);
        expect(mines).toHaveLength(boss.attack === 'mines' ? 3 : 0);
        expect(mines.every((mine: any) => mine.active && mine.mesh.parent === game.gameGroup && mine.ring.visible && mine.age < mine.duration)).toBe(true);
        const windup = boss.windup;
        tick(phase === 3 ? 1 : world);
        expect(boss.windup).toBeLessThan(windup);
        expect([boss.x, boss.z]).toEqual(previous);
        expect(game.bullets).toHaveLength(shots);
        until(world, () => boss.recovery > 0);
        expect([boss.x, boss.z]).toEqual([mark.x, mark.z]);
        expect(boss.avatar.group.position.toArray()).toEqual([mark.x, 0, mark.z]);
        expect(boss.opening.position.toArray()).toEqual(mark.toArray());
        expect(boss.destination.visible || boss.attackLane.visible || boss.attackMark.visible).toBe(false);
        expect(boss.opening.visible).toBe(true);
        expect(boss.avatar.vulnerabilityAura.visible).toBe(true);
        expect(boss.cooldown).toBe(CLOCKMAKER.attackCooldown[difficulty][phase - 1]);
        expect(game.bullets).toHaveLength(shots + (boss.attack === 'freeze' ? 0 : CLOCKMAKER.fanCount[phase - 1]));
        seen.add(boss.attack);
        // Leave the warning area; mines should still be live at release, then detonate on their clock.
        if (mines.length) {
          expect(mines.every((mine: any) => mine.active)).toBe(true);
          player.x += 4;
          until(world, () => mines.every((mine: any) => !mine.active));
          player.x -= 4;
        }
        if (i < phase - 1) {
          until(world, () => boss.recovery === 0);
          expect(boss.opening.visible).toBe(false);
          expect(boss.avatar.vulnerabilityAura.visible).toBe(false);
        }
      }
      expect(seen).toEqual(new Set(['fan', ...(phase >= 2 ? ['mines'] : []), ...(phase === 3 ? ['freeze'] : [])]));
      if (phase < 3) advance(phase + 1);
    }
    const openHp = boss.hp;
    for (let i = 0; i < openHp; i++) game.damageBoss();
    expect(boss.alive).toBe(false);
    expect(game.state).toBe('playing');
    game.sandboxClear();
    expect(game.boss).toBeNull();
    expect(game.bullets).toHaveLength(0);
    expect(game.hazards).toHaveLength(0);
  }));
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
