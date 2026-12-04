import { describe, expect, test } from 'bun:test';
import * as THREE from 'three';
import { Game } from '../src/game/game';
import { damageBoss, removeBoss, spawnBoss, updateBoss } from '../src/game/systems/clockmaker-boss';
import { disposeLevel } from '../src/game/systems/arena';
import { updateHazards } from '../src/game/systems/hazards';
import { BossAvatar } from '../src/game/voxel';
import { CLOCKMAKER, clockmakerAttack, clockmakerTempo, clockmakerWindup } from '../src/game/clockmaker';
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
    beamLanes: [], windupMax: 1, beams: [], pendingWave: null, flash: 0,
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
    events: { onSpecial: noop, onPlayerHit: noop, onDeflect: noop }, emitHud: noop, getMoveVector: () => ({ x: 0, z: 1 }),
    movePlayer: (p: any, dx: number, dz: number) => { p.x += dx; p.z += dz; },
    spawnBullet: noop, completeLevel: noop,
  });
  return { game, boss, player };
}

describe('Clockmaker production integration', () => {
  test('real boss update blocks freeze behind walls and consumes a facing parry only on a hit', () => {
    const blocked = encounter();
    blocked.game.colliders.push({ active: true, kind: 'wall', minX: -1, maxX: 1, minZ: 2, maxZ: 3 });
    updateBoss(blocked.game, 0, 0.02);
    expect(blocked.boss.freeze).toBe(0);
    expect(blocked.player.parryTime).toBe(0.2);

    const facing = encounter();
    facing.game.focus = 20;
    updateBoss(facing.game, 0, 0.02);
    expect(facing.boss.freeze).toBe(0);
    expect(facing.player.parryTime).toBe(0);
    expect(facing.player.parryRecovery).toBe(0.1);
    expect(facing.game.focus).toBe(26);

    const backwards = encounter();
    backwards.player.angle = Math.PI;
    updateBoss(backwards.game, 0, 0.02);
    expect(backwards.boss.freeze).toBe(0.65);
    expect(backwards.player.parryTime).toBe(0.2);

    const missed = encounter();
    missed.boss.attackMark.position.x = 4;
    updateBoss(missed.game, 0, 0.02);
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
    updateBoss(game, 0, 0.65);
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
    updateBoss(game, 0, 0.1);
    expect(aura.visible).toBe(true);
    const animated = (aura.material as THREE.MeshBasicMaterial).opacity;
    game.realTime = 2;
    updateBoss(game, 0, 0.1);
    expect((aura.material as THREE.MeshBasicMaterial).opacity).not.toBe(animated);
    Object.defineProperty(game, 'reduceMotion', { value: true, configurable: true });
    updateBoss(game, 0, 0.1);
    expect((aura.material as THREE.MeshBasicMaterial).opacity).toBe(0.8);
    game.realTime = 3;
    updateBoss(game, 0, 0.1);
    expect((aura.material as THREE.MeshBasicMaterial).opacity).toBe(0.8);
    expect(boss.opening.material.opacity).toBe(0.8);
    boss.recovery = 0.05;
    updateBoss(game, 0, 0.1);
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
      updateBoss(game, 0, 0.1);
      game.realTime = 3;
      updateBoss(game, 0, 0.1);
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
    damageBoss(game);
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
    damageBoss(game);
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
    withCanvasStub(() => game.sandboxSpawnBoss());
    expect(game.boss).not.toBe(boss);
    expect(owned.alive).toBe(false);
    expect(unrelated.alive).toBe(true);
  });
});

describe('Clockmaker sandbox encounter', () => {
  test.each(DIFFICULTY_ORDER)('%s plays all three clock and warning patterns from a real spawn', (difficulty) => withCanvasStub(() => {
    const { game, player } = encounter();
    Object.assign(game, { boss: null, colliders: [], sandbox: { invulnerable: true }, level: {}, halfW: 20, halfH: 20 });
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
      updateHazards(game, dt, dt * world);
      updateBoss(game, dt * world, dt);
    };
    const until = (world: number, condition: () => boolean) => {
      for (let i = 0; i < 1200 && !condition(); i++) tick(world);
      expect(condition()).toBe(true);
    };
    const advance = (phase: number) => {
      for (let i = 0; i < boss.maxHp && boss.phase < phase; i++) damageBoss(game);
      expect(boss.phase).toBe(phase);
      expect(boss.opening.visible).toBe(false);
    };
    const patterns = { 1: ['beam'], 2: ['beam', 'rain', 'hours'], 3: ['hours', 'beam', 'rain', 'freeze'] } as const;
    for (const phase of [1, 2, 3] as const) {
      const world = phase === 1 ? 1 : 0;
      if (phase !== 3 && boss.windup === 0 && boss.cooldown > 0.2) {
        // off his own clock he still advances (at minPace of real time): he never stalls
        const cooldown = boss.cooldown;
        for (let i = 0; i < 12; i++) tick(1 - world);
        expect(boss.cooldown).toBeLessThan(cooldown);
        expect(boss.cooldown).toBeGreaterThan(cooldown - 12 * dt * 0.5);
      }
      const seen = new Set<string>();
      for (let i = 0; i < patterns[phase].length; i++) {
        until(world, () => boss.windup > 0);
        const previous = [boss.x, boss.z];
        const mark = boss.destination.position.clone();
        expect(boss.destination.visible).toBe(true);
        expect(boss.opening.visible).toBe(false);
        const guardedHp = boss.hp;
        damageBoss(game);
        expect(boss.hp).toBe(guardedHp);
        const lasers = boss.attack === 'beam' || boss.attack === 'hours';
        expect(boss.attackMark.visible).toBe(boss.attack === 'freeze');
        expect(boss.attackLane.visible).toBe(lasers);
        const lanes = boss.beamLanes.filter((lane: THREE.Mesh) => lane.parent!.visible).length;
        expect(lanes).toBe(boss.attack === 'beam' ? CLOCKMAKER.beamCount[phase - 1] : boss.attack === 'hours' ? 24 : 0);
        const rain = game.hazards.filter((hazard: any) => hazard.bossOwner === boss && hazard.active && hazard.kind === 'skyarrow');
        expect(rain).toHaveLength(boss.attack === 'rain' ? CLOCKMAKER.rainCount[phase - 1] : 0);
        expect(game.bullets).toHaveLength(0); // no projectiles: lasers hit at once
        const windup = boss.windup;
        tick(phase === 3 ? 1 : world);
        expect(boss.windup).toBeLessThan(windup);
        expect([boss.x, boss.z]).toEqual(previous);
        until(world, () => boss.recovery > 0);
        expect([boss.x, boss.z]).toEqual([mark.x, mark.z]);
        expect(boss.avatar.group.position.toArray()).toEqual([mark.x, 0, mark.z]);
        expect(boss.opening.position.toArray()).toEqual(mark.toArray());
        expect(boss.destination.visible || boss.attackMark.visible).toBe(false);
        expect(boss.opening.visible).toBe(true);
        expect(boss.avatar.vulnerabilityAura.visible).toBe(true);
        // faster as he loses health
        expect(boss.cooldown).toBeCloseTo(CLOCKMAKER.attackCooldown[difficulty][phase - 1] / clockmakerTempo(boss.hp, boss.maxHp));
        if (lasers) expect(boss.flash).toBeGreaterThan(0);
        expect(game.bullets).toHaveLength(0);
        seen.add(boss.attack);
        // the half-hour wave fires on his clock, then every laser goes dark
        if (boss.attack === 'hours') {
          until(world, () => boss.pendingWave === null);
          until(world, () => !boss.attackLane.visible);
        }
        if (boss.attack === 'rain') until(world, () => rain.every((arrow: any) => !arrow.active));
        if (i < patterns[phase].length - 1) {
          until(world, () => boss.recovery === 0);
          expect(boss.opening.visible).toBe(false);
          expect(boss.avatar.vulnerabilityAura.visible).toBe(false);
        }
      }
      expect(seen).toEqual(new Set(patterns[phase]));
      if (phase < 3) advance(phase + 1);
    }
    const openHp = boss.hp;
    for (let i = 0; i < openHp; i++) damageBoss(game);
    expect(boss.alive).toBe(false);
    expect(game.state).toBe('playing');
    game.sandboxClear();
    expect(game.boss).toBeNull();
    expect(game.bullets).toHaveLength(0);
    expect(game.hazards).toHaveLength(0);
  }));
});

// Run the same frame body as the campaign loop. Keep projectile movement, collision,
// damage and boss timers unstubbed; only supply inputs and stand-ins for presentation.
function frameEncounter() {
  const { game, player } = encounter();
  Object.assign(game, {
    boss: null, colliders: [], sandbox: { invulnerable: true }, level: {}, halfW: 20, halfH: 20,
    touchAim: { active: true, x: 0, z: -1 }, getMoveVector: () => ({ x: 1, z: 0 }),
    updateCamera: () => {}, coins: [], ammoPickups: [], levelTime: 0, hudTimer: 0, slowmo: 0,
  });
  Object.assign(player, { vx: 0, vz: 0, stepAcc: 0, parryTime: 0, avatar: { group: new THREE.Group(), animate: () => {} } });
  delete game.movePlayer;
  delete game.spawnBullet;
  game.sandboxSpawnBoss();
  const boss = game.boss;
  const dt = 1 / 32;
  const frame = () => { game.realTime += dt; game.updateGame(dt); };
  const shot = (x: number, z: number) => {
    // Start just outside the hit radius. Real projectile motion must carry it in.
    game.spawnBullet(x - 1.25, z, Math.PI / 2, 17.5, 'player', 0xffffff, 0xffffff, 1, false, null);
    return game.bullets.at(-1);
  };
  const cues = (open: boolean) => {
    expect(boss.opening.visible).toBe(open);
    expect(boss.avatar.vulnerabilityAura.visible).toBe(open);
  };
  const windup = () => {
    boss.cooldown = dt / 2;
    frame();
    expect(boss.windup).toBeGreaterThan(0);
  };
  const releaseNextFrame = () => { boss.windup = dt / 2; };
  return { game, boss, dt, frame, shot, cues, windup, releaseNextFrame };
}

describe('Clockmaker campaign frame order', () => {
  test('release moves the avatar to the marked origin after guarded projectile collision, then the laser fires from there', () => withCanvasStub(() => {
    const { game, boss, dt, frame, shot, cues, windup, releaseNextFrame } = frameEncounter();
    windup();
    const mark = boss.destination.position.clone();
    expect(boss.attack).toBe('beam');
    expect(boss.destination.visible).toBe(true);
    expect(boss.attackLane.visible).toBe(true);
    expect(boss.attackLane.position.toArray()).toEqual([mark.x, 0.06, mark.z]);
    const rayAngles = boss.beamLanes.filter((lane: THREE.Mesh) => lane.parent!.visible)
      .map((lane: THREE.Mesh) => lane.parent!.rotation.y);
    expect(rayAngles).toHaveLength(CLOCKMAKER.beamCount[0]);
    cues(false);

    const oldPosition = shot(boss.x, boss.z);
    const destination = shot(mark.x, mark.z);
    const hp = boss.hp;
    const player = game.player;
    player.invuln = 0;
    releaseNextFrame();
    frame();
    // Collision checked the still-guarded old position, not the soon-to-open destination.
    expect(oldPosition.alive).toBe(false);
    expect(destination.alive).toBe(true);
    expect(destination.x).toBeCloseTo(mark.x - 1.25 + 17.5 * dt);
    expect(boss.hp).toBe(hp);
    expect(boss.avatar.group.position.toArray()).toEqual([mark.x, 0, mark.z]);
    expect(boss.opening.position.toArray()).toEqual(mark.toArray());
    expect(boss.destination.visible).toBe(false);
    cues(true);
    // a laser, not a projectile: it lit up at once and hit the player it was aimed at
    expect(game.bullets.filter((bullet: any) => bullet.bossOwner === boss)).toHaveLength(0);
    expect(boss.flash).toBeGreaterThan(0);
    expect(player.invuln).toBeGreaterThan(0);
    for (let i = 0; i < 12; i++) frame();
    expect(boss.attackLane.visible).toBe(false);
  }));

  test('a hit on the final vulnerable frame counts, but the ring and aura are gone by the next hit', () => withCanvasStub(() => {
    const { boss, dt, frame, shot, cues, windup, releaseNextFrame } = frameEncounter();
    windup();
    releaseNextFrame();
    frame();
    // Stage the final fraction of the real opening without waiting through its full duration.
    boss.recovery = dt / 2;
    const hp = boss.hp;
    const final = shot(boss.x, boss.z);
    frame();
    expect(final.alive).toBe(false);
    expect(boss.hp).toBe(hp - 1);
    expect(boss.recovery).toBe(0);
    cues(false);

    const late = shot(boss.x, boss.z);
    frame();
    expect(late.alive).toBe(false);
    expect(boss.hp).toBe(hp - 1);
    cues(false);
  }));

  test('a threshold-crossing projectile closes the opening before the next hit and starts the new telegraph at its own mark', () => withCanvasStub(() => {
    const { game, boss, dt, frame, shot, cues, windup, releaseNextFrame } = frameEncounter();
    windup();
    releaseNextFrame();
    frame();
    const landing = boss.destination.position.clone();
    const threshold = Math.floor(boss.maxHp * 2 / 3);
    for (let hp = boss.hp; hp > threshold + 1; hp--) shot(landing.x, landing.z);
    frame();
    expect(boss.hp).toBe(threshold + 1);
    expect(boss.phase).toBe(1);
    expect(boss.recovery).toBeGreaterThan(dt);
    cues(true);

    const first = shot(landing.x, landing.z);
    const second = shot(landing.x, landing.z);
    // Leave time on both clocks, with a tiny cooldown so phase II begins a windup
    // in the same frame, after the first projectile interrupted the opening.
    game.timeScale = 0.5;
    boss.cooldown = dt / 8;
    frame();
    expect(first.alive).toBe(false);
    expect(second.alive).toBe(false);
    expect(boss.hp).toBe(threshold);
    expect(boss.phase).toBe(2);
    expect(boss.recovery).toBe(0);
    cues(false);
    expect(boss.avatar.group.position.toArray()).toEqual([landing.x, 0, landing.z]);
    expect(boss.opening.position.toArray()).toEqual(landing.toArray());
    expect(boss.windup).toBeCloseTo(clockmakerWindup(2, clockmakerTempo(boss.hp, boss.maxHp)));
    expect(boss.attack).toBe(clockmakerAttack(2, boss.turn));
    expect(boss.attack).toBe('rain');
    expect(boss.destination.visible).toBe(true);
    const nextMark = boss.destination.position;
    expect(nextMark.equals(landing)).toBe(false);
    // the rain marks the ground around the player at once
    const rain = game.hazards.filter((hazard: any) => hazard.bossOwner === boss && hazard.kind === 'skyarrow');
    expect(rain).toHaveLength(CLOCKMAKER.rainCount[1]);
    expect(boss.attackLane.visible).toBe(false);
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
      spawnBoss(game, { boss: { at: [0, 0], hp: 15 } }, 0, 5);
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
        damageBoss(game);
      } else disposeLevel(game);
      expect(boss.avatar.group.parent).toBeNull();
      expect(boss.marks.parent).toBeNull();
      for (const resource of owned) expect(counts.get(resource)).toBe(1);
      for (const resource of shared) expect(counts.get(resource)).toBe(0);
      // Repeated cleanup, including a later reset after death, must not redispose resources.
      if (path === 'death') removeBoss(game);
      boss.avatar.dispose();
      for (const resource of owned) expect(counts.get(resource)).toBe(1);
      for (const resource of shared) expect(counts.get(resource)).toBe(0);
      if (path === 'replacement') removeBoss(game);
      peer.dispose();
      for (const resource of shared) expect(counts.get(resource)).toBe(0);
    } finally {
      if (priorDocument === undefined) delete (globalThis as any).document;
      else (globalThis as any).document = priorDocument;
    }
  });
});
