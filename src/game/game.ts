import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import {
  ENEMY_DEFS,
  LEVELS,
  LevelDef,
  EnemyType,
  totalWaves,
  expandLevel,
  type Clock,
  type CloakTuning,
  type StalkTuning,
  type StrikeTuning,
  type Spawn,
} from './levels';
import { buildSandboxLevel } from './sandbox';
import { arenaCollider, omitArenaCover } from './arena-colliders';
import {
  FLOOR_GLYPHS,
  createSpawnRandom,
  drawSpawnSeed,
  selectSpawnCell,
  type SpawnRandom,
} from './spawn';
import { frameSlot } from './pacing';
import { NavGrid } from './navigation';
import { dodgeDirection } from './dodge';
import { ACTION_KICK, STOPPED_BELOW, targetTimeScale } from './timeflow';
import { CLOCKMAKER, beamAngles, beamHits, clockDt, clockmakerAttack, clockmakerClock, clockmakerElapsed, clockmakerPhase, clockmakerPosition, clockmakerTempo, clockmakerWindup, evaluateClockmakerFreeze, forBossAttacks, hourWaves, parryClockmakerFreeze, projectileDt, rainSpots, type ClockmakerAttack, type ClockmakerPhase } from './clockmaker';
import { reducedMotionEnabled } from './settings';
import { ignoreKeyDown } from './keyboard-context';
import {
  byPhase,
  COMBO_FOLLOWUP,
  chooseRoninAttack,
  roninHealthAfterHits,
  rushLength,
  skyArrowTargets,
  type RoninAttack,
  type RoninPhase,
  type RoninTuning,
} from './ronin';
import type { SkinDef, ThemeDef, TrailDef } from './catalog';
import {
  BossAvatar,
  EnemyAvatar,
  PlayerAvatar,
  makeAmmoMesh,
  makeBulletMesh,
  makeCoinMesh,
  recolorBulletMesh,
} from './voxel';
import { FX } from './fx';
import { audio } from './audio';
import { buildLandscape, type Landscape } from './landscape';
import { getBiome, type BiomeId } from './biomes';
import { getTextures } from './textures';
import { airFor } from './atmosphere';
import { findSkin } from './catalog';
import {
  bossHpFor,
  carriedFocus,
  enemyHpFor,
  getDifficulty,
  type Difficulty,
  type DifficultyDef,
} from './difficulty';
import { computePlayerStats, type PlayerStats } from './player-stats';
import {
  analogMoveVector,
  BULLET_PARRY_HALF_ARC,
  BULLET_PARRY_REACH,
  canParryBullet,
  capSpeed,
  inCone,
  keyMoveVector,
  liveCount,
  moveCircle,
  nextCombo,
  resolveCircle,
  segAABB,
} from './movement';
import {
  DUEL_GRID,
  DUEL_RULES,
  duelColliders,
  spawnPoint,
  type DuelEvent,
  type DuelSnapshot,
} from '../shared/duel';

import {
  clamp,
  PLAYER_RADIUS,
  damp,
  PLAY_FPS,
  SAVING_FPS,
  STILL_STATES,
  SETTLE_FRAMES,
  NO_THREATS,
  CAMERA_RIG,
  SKY_ARROW_HEIGHT,
  SKY_ARROW_GEO,
  SKY_ARROW_MAT,
  ENEMY_TURN_RATE,
  LOS_BREAK_DELAY,
  ENEMY_FIRE_JITTER,
  angleLerp,
  segPointT,
  hexCss,
  lighten,
  type Loadout,
  type RadarBlip,
  type HudState,
  type GameResult,
  type LevelInfo,
  type GameEvents,
  type GameState,
  type Collider,
  type PlayerState,
  type Enemy,
  type RoninMarks,
  type RoninState,
  type Bullet,
  type Coin,
  type AmmoPickup,
  type Barrel,
  type DestructibleRock,
  type GroundHazard,
  type Boss,
  type SandboxOptions,
} from './game-types';
import {
  CAM_POV_MAX,
  CAM_POV_MIN,
  clampCamPov,
  updateCamera,
  updateDuelCamera,
  updateMenuCamera,
} from './systems/camera';
import { clearDuelBullets, syncDuelBullets, updateDuel } from './systems/duel-scene';
import { applyTheme, buildArena, buildMenu, disposeGroup, disposeLevel, findPlayerSpawn } from './systems/arena';
import { deflect, hitPlayer, movePlayer, parryNearby, tryDash, tryParry, tryShoot, trySlash, trySpecial } from './systems/player-actions';
import { checkWaveProgress, completeLevel, spawnEnemy, spawnWave } from './systems/waves';
import { hasLOS, removeEnemyExtras, separateEnemies, updateEnemies } from './systems/enemies';
import { clearHazards, updateHazards } from './systems/hazards';
import { clearBullets, spawnBullet, updateBullets } from './systems/bullets';
import { isClockmakerFrozen, removeBoss, spawnBoss, updateBoss } from './systems/clockmaker-boss';
import { checkFragmentPickup, updateAmmoPickups, updateBarrels, updateCoins } from './systems/pickups';
import { emitDeath, emitHud, emitWin } from './systems/hud';
export type { Loadout, RadarBlip, HudState, GameResult, LevelInfo, GameEvents, SandboxOptions } from './game-types';

export class Game {
  private canvas: HTMLCanvasElement;
  events: GameEvents;
  loadout: Loadout;
  difficulty: DifficultyDef;

  private renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera: THREE.PerspectiveCamera;
  private composer: EffectComposer;
  private bloom: UnrealBloomPass;
  private lastFrame = performance.now();
  private raf = 0;
  private resizeHandler: () => void;

  hemi: THREE.HemisphereLight;
  dir: THREE.DirectionalLight;
  ambient: THREE.AmbientLight;
  lowQuality = false;
  currentBiomeId: BiomeId = 'sakura';

  menuGroup = new THREE.Group();
  gameGroup = new THREE.Group();
  menuDirty = true;
  menuAngle = 0;
  private readonly reducedMotionMedia = window.matchMedia('(prefers-reduced-motion: reduce)');
  get reduceMotion(): boolean {
    return reducedMotionEnabled(document.documentElement.classList.contains('accessibility-reduced-motion'), this.reducedMotionMedia.matches);
  }

  state: GameState = 'idle';
  mode: 'menu' | 'game' | 'duel' = 'menu';
  private pausedFrom: GameState = 'playing';
  /** route finding on the arena grid; null outside the campaign arena */
  nav: NavGrid | null = null;
  /** non-null while the dev sandbox arena is loaded */
  sandbox: SandboxOptions | null = null;

  level: LevelDef | null = null;
  levelIndex = 0;
  player: PlayerState | null = null;
  playerStats: PlayerStats | null = null;
  enemies: Enemy[] = [];
  bullets: Bullet[] = [];
  coins: Coin[] = [];
  ammoPickups: AmmoPickup[] = [];
  barrels: Barrel[] = [];
  rocks: DestructibleRock[] = [];
  hazards: GroundHazard[] = [];
  colliders: Collider[] = [];
  boss: Boss | null = null;
  fx: FX;

  /** seed of the current attempt, and the RNG its randomized spawns are drawn from (spawn.ts) */
  private spawnSeed = 0;
  spawnRandom: SpawnRandom = createSpawnRandom(0);
  waveIndex = -1;
  nextWaveTimer = -1;
  completionPending = false;
  levelTime = 0;
  kills = 0;
  deaths = 0;
  fragments = 0;
  fragmentsTotal = 0;
  timeScale = 0.04;
  /** real seconds the world holds still after a deflection */
  hitStop = 0;
  focus = 0;
  /** special charge carried from the last won level into the next one */
  focusCarry = 0;
  slowmo = 0;
  dashGhostTimer = 0;
  shake = 0;
  stateTimer = 0;
  private hudTimer = 0;
  private audioTimer = 0;
  lastEnemySfx = 0;
  realTime = 0;
  private qualityChecked = false;
  private sampleTime = 0;
  private sampleFrames = 0;

  private keys = new Set<string>();
  private touchMove = { x: 0, z: 0 };
  private touchAim = { x: 0, z: -1, active: false };
  private touchFire = false;
  private pointer = new THREE.Vector2(0, 0);
  private pointerAimActive = false;
  private raycaster = new THREE.Raycaster();
  private aimPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.55);
  private aimPoint = new THREE.Vector3();
  private screenNdc = new THREE.Vector2();
  private camTarget = new THREE.Vector3();
  camLook = new THREE.Vector3();
  camSnap = true;
  camPov = CAM_POV_MIN;
  camPovTarget = CAM_POV_MIN;
  shakeOffset = new THREE.Vector3();

  floorCellList: { x: number; z: number; row: number; col: number }[] = [];
  halfW = 0;
  halfH = 0;
  landscape: Landscape | null = null;
  menuLandscape: Landscape | null = null;

  duelActive = false;
  duelLocalId = '';
  private duelSide: 0 | 1 = 0;
  duelRemote: { x: number; z: number; angle: number; avatar: PlayerAvatar; visible: boolean } | null = null;
  private duelRemoteSkin = '';
  duelSnapshot: DuelSnapshot | null = null;
  duelInput = { move: { x: 0, z: 0 }, aim: { x: 0, z: -1 }, firing: false };
  duelBullets = new Map<number, {
    mesh: THREE.Group;
    x: number;
    z: number;
    vx: number;
    vz: number;
    angle: number;
    speed: number;
    life: number;
    owner: string;
    targetX: number;
    targetZ: number;
    targetLife: number;
  }>();

  constructor(canvas: HTMLCanvasElement, events: GameEvents, loadout: Loadout) {
    this.canvas = canvas;
    this.events = events;
    this.loadout = loadout;
    this.difficulty = getDifficulty(loadout.difficulty);

    const coarse = window.matchMedia('(pointer: coarse)').matches;
    this.lowQuality = coarse || window.innerWidth < 760 || (navigator.hardwareConcurrency ?? 8) <= 4;

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: !this.lowQuality,
      alpha: false,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.lowQuality ? 1 : 1.75));
    // `false`: only the drawing buffer. Letting three.js write a pixel width/height
    // into the canvas style pinned it to the size the window had at load, so a
    // window that grew afterwards (a browser maximizing on open) showed the game
    // squeezed into the top-left corner. CSS (#stage, 100%) sizes it on screen.
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.renderer.shadowMap.enabled = !this.lowQuality;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    this.renderer.toneMappingExposure = 1.1;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.1, 900);
    this.camera.position.set(0, 9.4, 11.2);

    this.hemi = new THREE.HemisphereLight(0xfffdf6, 0xc9c2af, 1.15);
    this.scene.add(this.hemi);
    this.dir = new THREE.DirectionalLight(0xfff4e4, 2.05);
    this.dir.position.set(-11, 17, -8);
    this.dir.castShadow = !this.lowQuality;
    this.dir.shadow.mapSize.set(2048, 2048);
    this.dir.shadow.camera.left = -17;
    this.dir.shadow.camera.right = 17;
    this.dir.shadow.camera.top = 17;
    this.dir.shadow.camera.bottom = -17;
    this.dir.shadow.camera.near = 1;
    this.dir.shadow.camera.far = 45;
    this.dir.shadow.bias = -0.0006;
    this.dir.shadow.normalBias = 0.02;
    this.scene.add(this.dir);
    this.scene.add(this.dir.target);

    this.ambient = new THREE.AmbientLight(0xfff4e2, 0.32);
    this.scene.add(this.ambient);

    this.scene.add(this.menuGroup);
    this.scene.add(this.gameGroup);

    this.fx = new FX(this.scene);

    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(
      new THREE.Vector2(window.innerWidth, window.innerHeight),
      this.lowQuality ? 0 : 0.22,
      0.55,
      0.82,
    );
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());

    applyTheme(this, this.loadout.theme);
    buildMenu(this);

    this.resizeHandler = () => this.onResize();
    window.addEventListener('resize', this.resizeHandler);
    window.visualViewport?.addEventListener('resize', this.resizeHandler);
    this.onResize();
    this.bindInput();
    this.loop();
  }

  getState(): GameState {
    return this.state;
  }

  getLevelIndex(): number {
    return this.levelIndex;
  }

  /** Seed of the current attempt: the same seed replays the same randomized spawns. */
  getSpawnSeed(): number {
    return this.spawnSeed;
  }

  isPaused(): boolean {
    return this.state === 'paused';
  }

  setTouchMove(x: number, z: number): void {
    this.touchMove.x = Math.max(-1, Math.min(1, x));
    this.touchMove.z = Math.max(-1, Math.min(1, z));
  }

  setTouchAim(x: number, z: number, fire = false): void {
    const len = Math.hypot(x, z);
    if (len > 0.001) {
      this.touchAim.x = x / len;
      this.touchAim.z = z / len;
      this.touchAim.active = true;
      const p = this.player;
      if (p) {
        p.aimX = p.x + this.touchAim.x * 7;
        p.aimZ = p.z + this.touchAim.z * 7;
        p.angle = Math.atan2(this.touchAim.x, this.touchAim.z);
        if (fire) this.tryShoot();
      }
    } else {
      this.touchAim.active = false;
    }
    this.touchFire = fire;
  }

  setTouchFire(on: boolean): void {
    this.touchFire = on;
  }

  inputShoot(): void {
    this.tryShoot();
  }

  private updateHeldFire(): void {
    if (this.touchFire) this.tryShoot();
  }

  setPointerAimActive(active: boolean): void {
    this.pointerAimActive = active;
  }

  setPointerPosition(clientX: number, clientY: number): void {
    const r = this.canvas.getBoundingClientRect();
    this.pointer.x = ((clientX - r.left) / r.width) * 2 - 1;
    this.pointer.y = -((clientY - r.top) / r.height) * 2 + 1;
    if (this.pointerAimActive && this.player) this.updatePointerAim(this.player);
  }

  private resolveAimPoint(ndc: THREE.Vector2): boolean {
    this.raycaster.setFromCamera(ndc, this.camera);
    const ray = this.raycaster.ray;
    const hit = ray.intersectPlane(this.aimPlane, this.aimPoint);
    if (hit) {
      if (!ray.origin || !ray.direction) return true;
      const dx = hit.x - ray.origin.x;
      const dy = hit.y - ray.origin.y;
      const dz = hit.z - ray.origin.z;
      if (dx * dx + dy * dy + dz * dz <= 3600) return true;
    }
    // At low POV angles, rays near or above the horizon miss the ground plane or hit far away;
    // project forward along the ray's horizontal direction instead of flipping backward.
    if (!ray.origin || !ray.direction) return false;
    const hLen = Math.hypot(ray.direction.x, ray.direction.z);
    if (hLen <= 1e-4) return false;
    const forwardDist = 40;
    this.aimPoint.set(
      ray.origin.x + (ray.direction.x / hLen) * forwardDist,
      0.55,
      ray.origin.z + (ray.direction.z / hLen) * forwardDist,
    );
    return true;
  }

  private updatePointerAim(p: PlayerState): void {
    if (this.resolveAimPoint(this.pointer)) {
      p.aimX = clamp(this.aimPoint.x, -this.halfW - 6, this.halfW + 6);
      p.aimZ = clamp(this.aimPoint.z, -this.halfH - 6, this.halfH + 6);
    }
  }

  inputSlash(): void {
    trySlash(this);
  }

  inputParry(): void {
    tryParry(this);
  }

  inputDash(): void {
    tryDash(this);
  }

  inputSpecial(): void {
    trySpecial(this);
  }

  setLoadout(loadout: Loadout): void {
    this.wake(); // a new skin or theme must show even on a still screen
    const themeChanged = loadout.theme.id !== this.loadout.theme.id;
    const skinChanged = loadout.skin.id !== this.loadout.skin.id;
    this.loadout = loadout;
    this.difficulty = getDifficulty(loadout.difficulty);
    if (this.level) {
      this.playerStats = computePlayerStats({
        skin: loadout.skin,
        upgrades: loadout.upgrades,
        difficulty: loadout.difficulty,
        levelAmmo: this.level.ammo,
      });
    }
    if (themeChanged) {
      applyTheme(this, loadout.theme, this.currentBiomeId);
      if (this.mode === 'menu') this.menuDirty = true;
    }
    if (skinChanged && this.player) this.player.avatar.setSkin(loadout.skin);
    if (skinChanged && this.mode === 'menu') this.menuDirty = true;
    if (this.menuDirty && this.mode === 'menu') buildMenu(this);
  }

  showMenu(): void {
    this.sandbox = null;
    this.touchFire = false;
    disposeLevel(this);
    this.mode = 'menu';
    this.currentBiomeId = 'sakura';
    applyTheme(this, this.loadout.theme, this.currentBiomeId);
    this.mode = 'menu';
    this.state = 'idle';
    this.gameGroup.visible = false;
    this.menuGroup.visible = true;
    this.menuDirty = true;
    this.fx.clear();
    if (this.menuDirty) buildMenu(this);
    this.camSnap = true;
    audio.setIntensity(0.2);
  }

  /** `seed` replays an attempt; omitted, the attempt draws a new one. */
  startLevel(index: number, autoStart = false, seed?: number): void {
    const authored = LEVELS[Math.max(0, Math.min(LEVELS.length - 1, index))];
    this.sandbox = null;
    this.loadLevel(expandLevel(authored, 9), index, autoStart, seed);
  }

  // ---------------------------------------------------------------- sandbox

  /** Dev arena: no waves, no progress, no rewards; enemies are spawned by hand. */
  startSandbox(seed?: number): void {
    this.sandbox ??= { invulnerable: false, infiniteAmmo: true };
    this.loadLevel(buildSandboxLevel(), this.levelIndex, true, seed);
  }

  isSandbox(): boolean {
    return this.sandbox !== null;
  }

  getSandboxOptions(): SandboxOptions | null {
    return this.sandbox ? { ...this.sandbox } : null;
  }

  setSandboxOption(key: keyof SandboxOptions, value: boolean): void {
    if (!this.sandbox) return;
    this.sandbox[key] = value;
    if (key === 'infiniteAmmo' && value && this.player) this.player.ammo = Math.max(this.player.ammo, 1);
    this.emitHud();
  }

  /** Spawns at the cursor (desktop aim point) or, failing that, at a safe random cell. */
  sandboxSpawn(type: EnemyType, at: 'cursor' | 'random' = 'cursor'): void {
    const p = this.player;
    if (!this.sandbox || !p || !this.level || this.state !== 'playing') return;
    const radius = ENEMY_DEFS[type].radius;
    let pos: { x: number; z: number };
    if (at === 'cursor') {
      pos = {
        x: clamp(p.aimX, -this.halfW + 1, this.halfW - 1),
        z: clamp(p.aimZ, -this.halfH + 1, this.halfH - 1),
      };
      resolveCircle(pos, radius, this.colliders);
    } else {
      const free = this.floorCellList.filter(
        (c) =>
          Math.hypot(c.x - p.x, c.z - p.z) > 4 &&
          Math.abs(c.x) < this.halfW - 1 &&
          Math.abs(c.z) < this.halfH - 1 &&
          !this.colliders.some((k) => k.active && c.x > k.minX - 0.6 && c.x < k.maxX + 0.6 && c.z > k.minZ - 0.6 && c.z < k.maxZ + 0.6),
      );
      const cell = free[Math.floor(Math.random() * free.length)];
      if (!cell) return;
      pos = { x: cell.x, z: cell.z };
    }
    spawnEnemy(this, type, pos.x, pos.z);
    this.emitHud();
  }

  /** The final boss (O Relojoeiro), in front of the player; replaces one already there. */
  sandboxSpawnBoss(): void {
    const p = this.player;
    if (!this.sandbox || !p || !this.level || this.state !== 'playing') return;
    removeBoss(this);
    const hp = LEVELS.find((l) => l.boss)?.boss?.hp ?? 14;
    const x = clamp(p.x, -this.halfW + 3, this.halfW - 3);
    const z = clamp(p.z - 7, -this.halfH + 3, this.halfH - 3);
    spawnBoss(this, { ...this.level, boss: { at: [0, 0], hp } }, x, z);
    this.fx.shock(x, z, 0xff3b2e, 3.2);
    audio.spawn();
    this.emitHud();
  }

  /** Removes every enemy, bullet and hazard without rewards. */
  sandboxClear(): void {
    if (!this.sandbox) return;
    removeBoss(this);
    for (const e of this.enemies) {
      if (!e.alive) continue;
      e.alive = false;
      e.avatar.group.visible = false;
      removeEnemyExtras(this, e);
    }
    clearBullets(this);
    clearHazards(this);
    this.emitHud();
  }

  sandboxFillFocus(): void {
    if (!this.sandbox) return;
    this.focus = 100;
    this.emitHud();
  }

  /** Live numbers for the sandbox panel. */
  sandboxStats(): { timeScale: number; enemies: number } {
    return { timeScale: this.timeScale, enemies: this.enemies.filter((e) => e.alive).length };
  }

  private loadLevel(level: LevelDef, index: number, autoStart: boolean, seed = drawSpawnSeed()): void {
    // one seed per attempt: a retry (restartLevel) draws a new one
    const random = createSpawnRandom(seed);
    this.spawnSeed = random.seed;
    this.spawnRandom = random;
    // reloading keeps the state ('briefing' -> 'briefing' on a difficulty change)
    this.wake();
    this.currentBiomeId = getBiome(level.id).id;
    applyTheme(this, this.loadout.theme, this.currentBiomeId);
    if (!this.lowQuality) {
      this.qualityChecked = false;
      this.sampleTime = 0;
      this.sampleFrames = 0;
    }
    audio.init();
    disposeLevel(this);
    this.mode = 'game';
    this.levelIndex = index;
    this.level = level;
    this.menuGroup.visible = false;
    this.gameGroup.visible = true;
    this.state = 'briefing';
    this.waveIndex = -1;
    this.nextWaveTimer = -1;
    this.completionPending = false;
    this.levelTime = 0;
    this.kills = 0;
    this.deaths = 0;
    this.fragments = 0;
    this.fragmentsTotal = 0;
    this.timeScale = 0.04;
    // the special carries over from the last won level (a share per difficulty); never in the sandbox
    this.focus = this.sandbox ? 0 : this.focusCarry;
    this.slowmo = 0;
    this.dashGhostTimer = 0;
    this.shake = 0;
    this.boss = null;
    buildArena(this, level);

    const skin = this.loadout.skin;
    const stats = computePlayerStats({
      skin,
      upgrades: this.loadout.upgrades,
      difficulty: this.loadout.difficulty,
      levelAmmo: level.ammo,
    });
    this.playerStats = stats;
    const maxHp = stats.maxHp;
    const ammo = stats.startingAmmo;
    const parryRadius = stats.parryRadius;
    const dashMax = stats.dashCooldown;
    const parryMax = stats.parryCooldown;

    const spawn = findPlayerSpawn(this, level);
    const avatar = new PlayerAvatar(skin);
    avatar.group.position.set(spawn.x, 0, spawn.z);
    avatar.group.scale.setScalar(1.72);
    this.gameGroup.add(avatar.group);
    this.player = {
      x: spawn.x,
      z: spawn.z,
      vx: 0,
      vz: 0,
      spawnX: spawn.x,
      spawnZ: spawn.z,
      aimX: spawn.x,
      aimZ: spawn.z - 2,
      angle: 0,
      hp: maxHp,
      maxHp,
      ammo,
      fireCd: 0,
      dashCd: 0,
      dashMax,
      dashTime: 0,
      dashX: 0,
      dashZ: -1,
      parryCd: 0,
      parryTime: 0,
      parryAge: 0,
      parryMax,
      parryRecovery: 0,
      slashCd: 0,
      slashCombo: 0,
      slashWindow: 0,
      slashTime: 0,
      specialCd: 0,
      actionPulse: 0,
      parryRadius,
      invuln: 0,
      moving: false,
      stepAcc: 0,
      avatar,
    };

    this.camSnap = true;
    this.emitHud();
    if (autoStart) {
      this.beginPlay();
    } else {
      this.events.onLevelReady({
        level,
        ammo,
        maxHp,
        character: skin,
        waves: totalWaves(level),
      });
      audio.setIntensity(0.3);
    }
  }

  startDuel(side: 0 | 1, skin: SkinDef): void {
    disposeLevel(this);
    this.duelActive = true;
    this.duelSide = side;
    this.duelLocalId = '';
    this.duelRemote = null;
    this.duelRemoteSkin = '';
    this.duelSnapshot = null;
    this.duelInput = { move: { x: 0, z: 0 }, aim: { x: 0, z: -1 }, firing: false };
    this.mode = 'duel';
    this.state = 'playing';
    this.menuGroup.visible = false;
    this.gameGroup.visible = true;
    this.halfW = (DUEL_GRID[0].length - 1) / 2;
    this.halfH = (DUEL_GRID.length - 1) / 2;
    this.currentBiomeId = 'autumn';
    applyTheme(this, this.loadout.theme, 'autumn');
    this.colliders = duelColliders().map((c) => ({ ...c, active: true, kind: 'wall' as const }));
    this.landscape = buildLandscape({
      grid: DUEL_GRID,
      halfW: this.halfW,
      halfH: this.halfH,
      biome: getBiome(3),
      theme: this.loadout.theme,
      seed: 8801,
    });
    this.gameGroup.add(this.landscape.group);

    const localSpawn = spawnPoint(side);
    const remoteSide = side === 0 ? 1 : 0;
    const remoteSpawn = spawnPoint(remoteSide);
    const localAvatar = new PlayerAvatar(skin);
    localAvatar.group.position.set(localSpawn.x, 0, localSpawn.z);
    localAvatar.group.scale.setScalar(1.72);
    localAvatar.group.rotation.y = side === 0 ? Math.PI / 2 : -Math.PI / 2;
    this.gameGroup.add(localAvatar.group);

    const remoteSkin = findSkin(side === 0 ? 'skin-oni' : 'skin-kitsune') ?? skin;
    const remoteAvatar = new PlayerAvatar(remoteSkin);
    remoteAvatar.group.position.set(remoteSpawn.x, 0, remoteSpawn.z);
    remoteAvatar.group.scale.setScalar(1.72);
    remoteAvatar.group.rotation.y = remoteSide === 0 ? Math.PI / 2 : -Math.PI / 2;
    this.gameGroup.add(remoteAvatar.group);

    this.player = {
      x: localSpawn.x,
      z: localSpawn.z,
      vx: 0,
      vz: 0,
      spawnX: localSpawn.x,
      spawnZ: localSpawn.z,
      aimX: localSpawn.x + (side === 0 ? 4 : -4),
      aimZ: localSpawn.z,
      angle: side === 0 ? Math.PI / 2 : -Math.PI / 2,
      hp: 1,
      maxHp: 1,
      ammo: DUEL_RULES.spawnAmmo,
      fireCd: 0,
      dashCd: 0,
      dashMax: DUEL_RULES.dashCooldown,
      dashTime: 0,
      dashX: 0,
      dashZ: -1,
      parryCd: 0,
      parryTime: 0,
      parryAge: 0,
      parryMax: DUEL_RULES.parryCooldown,
      parryRecovery: 0,
      parryRadius: DUEL_RULES.parryRadius,
      invuln: 0,
      moving: false,
      stepAcc: 0,
      slashCd: 0,
      slashCombo: 0,
      slashWindow: 0,
      slashTime: 0,
      specialCd: 0,
      actionPulse: 0,
      avatar: localAvatar,
    };
    this.duelRemote = {
      x: remoteSpawn.x,
      z: remoteSpawn.z,
      angle: remoteSide === 0 ? Math.PI / 2 : -Math.PI / 2,
      avatar: remoteAvatar,
      visible: true,
    };
    this.camSnap = true;
    this.fx.clear();
    clearDuelBullets(this);
    this.duelSnapshot = null;
  }

  setDuelMove(x: number, z: number): void {
    const len = Math.hypot(x, z);
    this.duelInput.move.x = len > 1 ? x / len : x;
    this.duelInput.move.z = len > 1 ? z / len : z;
  }

  setDuelAim(x: number, z: number): void {
    const len = Math.hypot(x, z);
    if (len > 0.001) {
      this.duelInput.aim.x = x / len;
      this.duelInput.aim.z = z / len;
    }
  }

  setDuelFiring(on: boolean): void {
    this.duelInput.firing = on;
  }

  duelLocalAction(kind: 'shoot' | 'parry' | 'dash' | 'slash' | 'special'): void {
    const p = this.player;
    if (!p || !this.duelActive) return;
    if (kind === 'slash') {
      p.avatar.slash(0, false);
      p.slashCd = DUEL_RULES.slashCooldown;
    } else if (kind === 'parry') {
      p.avatar.pulseParry();
      p.parryCd = DUEL_RULES.parryCooldown;
    } else if (kind === 'dash') {
      const len = Math.hypot(this.duelInput.move.x, this.duelInput.move.z);
      const dx = len > 0.1 ? this.duelInput.move.x / len : this.duelInput.aim.x;
      const dz = len > 0.1 ? this.duelInput.move.z / len : this.duelInput.aim.z;
      p.dashTime = DUEL_RULES.dashTime;
      p.dashX = dx;
      p.dashZ = dz;
      p.dashCd = DUEL_RULES.dashCooldown;
      this.fx.afterimage(p.x, p.z, p.angle, this.loadout.skin.accent);
    } else if (kind === 'special') {
      p.avatar.iai();
    } else if (kind === 'shoot') {
      this.fx.sparks(p.x + Math.sin(p.angle) * 0.55, 0.6, p.z + Math.cos(p.angle) * 0.55, this.loadout.trail.color, 3, 2.2);
    }
  }

  screenAim(clientX: number, clientY: number): { x: number; z: number } {
    const p = this.player;
    if (!p) return { x: 0, z: -1 };
    const rect = this.canvas.getBoundingClientRect();
    const nx = ((clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
    const ny = -((clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1;
    if (this.resolveAimPoint(this.screenNdc.set(nx, ny))) {
      const dx = this.aimPoint.x - p.x;
      const dz = this.aimPoint.z - p.z;
      const len = Math.hypot(dx, dz);
      if (len > 0.01) return { x: dx / len, z: dz / len };
    }
    return { x: 0, z: -1 };
  }

  applyDuelSnapshot(snap: DuelSnapshot, localId: string): void {
    if (!this.duelActive) return;
    this.duelLocalId = localId;
    this.duelSnapshot = snap;
    const p = this.player;
    if (!p) return;
    const local = snap.players.find((x) => x.id === localId);
    const remote = snap.players.find((x) => x.id !== localId);
    if (!local || !this.duelRemote) return;
    p.hp = local.hp;
    p.maxHp = 1;
    p.ammo = local.ammo;
    p.avatar.group.visible = local.alive;
    const err = Math.hypot(local.x - p.x, local.z - p.z);
    if (err > 2.0 || snap.state !== 'live') {
      p.x = local.x;
      p.z = local.z;
      p.vx = 0;
      p.vz = 0;
    } else {
      p.x += (local.x - p.x) * 0.16;
      p.z += (local.z - p.z) * 0.16;
    }
    if (remote) {
      if (remote.skin && remote.skin !== this.duelRemoteSkin) {
        const remoteSkin = findSkin(remote.skin);
        if (remoteSkin) this.duelRemote.avatar.setSkin(remoteSkin);
        this.duelRemoteSkin = remote.skin;
      }
      this.duelRemote.avatar.group.visible = remote.alive;
      this.duelRemote.visible = remote.alive;
    }
    syncDuelBullets(this, snap);
    updateDuelCamera(this, 0.016);
  }

  duelEvent(event: DuelEvent): void {
    if (!this.duelActive) return;
    const local = event.who === this.duelLocalId;
    if (event.kind === 'shot') {
      audio.shoot();
      if (event.x !== undefined && event.z !== undefined) this.fx.sparks(event.x, 0.55, event.z, local ? 0x7ff7ef : 0xff3b2e, 3, 2.6);
    } else if (event.kind === 'parry') {
      audio.parry();
      if (event.x !== undefined && event.z !== undefined) this.fx.ring(event.x, event.z, 0x2ee6d0, 1.7, 0.4);
    } else if (event.kind === 'slash') {
      audio.slash(true);
      if (event.x !== undefined && event.z !== undefined) {
        this.fx.slash(event.x, event.z, event.angle ?? 0, local ? this.loadout.skin.accent : 0xff6a4d, 2.1, false);
      }
      if (!local && this.duelRemote) this.duelRemote.avatar.slash(0, false);
    } else if (event.kind === 'special') {
      audio.special();
      this.events.onSpecial();
      this.shake = Math.max(this.shake, 0.55);
      if (event.x !== undefined && event.z !== undefined) {
        const a = event.angle ?? 0;
        this.fx.specialLine(event.x - Math.sin(a) * 3, event.z - Math.cos(a) * 3, event.x, event.z, local ? this.loadout.skin.accent : 0xff6a4d);
        this.fx.shock(event.x, event.z, 0xfff1cf, 3.2);
      }
      if (!local && this.duelRemote) this.duelRemote.avatar.iai();
    } else if (event.kind === 'dash') {
      audio.dash();
      if (event.x !== undefined && event.z !== undefined) {
        this.fx.afterimage(event.x, event.z, event.angle ?? 0, local ? this.loadout.skin.accent : 0xff6a4d);
      }
    } else if (event.kind === 'hit') {
      audio.hit();
      this.shake = Math.max(this.shake, 0.5);
      if (event.x !== undefined && event.z !== undefined) this.fx.shock(event.x, event.z, 0xff3b2e, 2.6);
      if (event.target === this.duelLocalId) this.events.onPlayerHit();
    } else if (event.kind === 'round') {
      this.fx.confetti(this.player?.x ?? 0, this.player?.z ?? 0);
    } else if (event.kind === 'spawn') {
      if (this.player) this.fx.ring(this.player.x, this.player.z, this.loadout.skin.accent, 1.5, 0.5);
    }
  }

  beginPlay(): void {
    if (this.state !== 'briefing') return;
    this.state = 'playing';
    audio.init();
    audio.startMusic();
    spawnWave(this, 0);
    this.emitHud();
  }

  pause(): void {
    if (this.state !== 'playing' && this.state !== 'briefing') return;
    this.pausedFrom = this.state;
    this.state = 'paused';
    // a stick/key held while the menu opened would otherwise keep "pressing" after resume
    this.releaseInputs();
  }

  resume(): void {
    if (this.state !== 'paused') return;
    this.state = this.pausedFrom;
  }

  restartLevel(): void {
    if (!this.level) return;
    if (this.sandbox) this.startSandbox();
    else this.startLevel(this.levelIndex, true);
  }

  revive(): void {
    if (!this.player || !this.level) return;
    if (this.state !== 'dead' && this.state !== 'dying') return;
    const p = this.player;
    p.x = p.spawnX;
    p.z = p.spawnZ;
    p.vx = 0;
    p.vz = 0;
    p.hp = p.maxHp;
    p.invuln = 2.4;
    p.fireCd = 0;
    p.dashCd = 0;
    p.parryCd = 0;
    p.parryTime = 0;
    p.parryRecovery = 0;
    p.slashCd = 0;
    p.slashWindow = 0;
    p.slashCombo = 0;
    p.specialCd = 0;
    p.actionPulse = 0;
    p.dashTime = 0;
    this.slowmo = 0;
    this.touchFire = false;
    p.ammo = Math.max(p.ammo, this.level.ammo);
    p.avatar.group.visible = true;
    p.avatar.group.rotation.x = 0;
    p.avatar.group.position.set(p.x, 0, p.z);
    clearBullets(this);
    clearHazards(this);
    this.deathSent = false;
    this.state = 'playing';
    this.camSnap = true;
    this.fx.ring(p.x, p.z, 0x2ee6d0, 2.2, 0.7);
    this.shake = 0.25;
    audio.parry();
    this.emitHud();
  }

  private degradeQuality(): void {
    this.wake();
    this.lowQuality = true;
    this.bloom.enabled = false;
    this.renderer.shadowMap.enabled = false;
    this.dir.castShadow = false;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1));
    this.scene.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const m of mats) if (m) m.needsUpdate = true;
    });
  }

  private onResize(): void {
    const viewport = window.visualViewport;
    const w = Math.max(1, Math.round(viewport?.width ?? window.innerWidth));
    const h = Math.max(1, Math.round(viewport?.height ?? window.innerHeight));
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, this.lowQuality ? 1 : 1.75));
    this.renderer.setSize(w, h, false);
    this.composer.setSize(w, h);
    document.documentElement.style.setProperty('--viewport-height', `${h}px`);
    // resizing clears the canvas: a still screen must draw again
    this.wake();
  }

  isActiveGameplay(): boolean {
    return this.mode === 'duel' || (this.mode === 'game' && this.state === 'playing');
  }

  setCamPovTarget(value: number): void {
    const clamped = clampCamPov(value);
    if (clamped === this.camPovTarget) return;
    this.camPovTarget = clamped;
    this.wake();
  }

  adjustCamPov(delta: number): void {
    this.setCamPovTarget(this.camPovTarget + delta);
  }

  toggleCamPov(): void {
    const mid = (CAM_POV_MIN + CAM_POV_MAX) * 0.5;
    this.setCamPovTarget(this.camPovTarget >= mid ? CAM_POV_MIN : CAM_POV_MAX);
  }

  private bindInput(): void {
    const isPlaying = () => this.mode === 'duel' || this.state === 'playing';
    window.addEventListener('keydown', (e) => {
      // typing in a text field (online room code, etc.) must never reach the game
      if (ignoreKeyDown(e)) return;
      if (isPlaying()) {
        if (e.code === 'Equal' || e.code === 'NumpadAdd' || e.code === 'PageUp') {
          if (e.code === 'PageUp') e.preventDefault();
          this.adjustCamPov(0.2);
          return;
        }
        if (e.code === 'Minus' || e.code === 'NumpadSubtract' || e.code === 'PageDown') {
          if (e.code === 'PageDown') e.preventDefault();
          this.adjustCamPov(-0.2);
          return;
        }
        if (e.code === 'KeyV' && !e.repeat) {
          this.toggleCamPov();
          return;
        }
      }
      if (this.state !== 'playing') return;
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
      this.keys.add(e.code);
      // Holding a key makes the OS auto-repeat keydown; every action is one press, one try.
      if (e.repeat) return;
      if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') tryDash(this);
      if (e.code === 'KeyE' || e.code === 'KeyQ') tryParry(this);
      if (e.code === 'KeyF') trySlash(this);
      if (e.code === 'KeyR') trySpecial(this);
      if (e.code === 'Space') this.tryShoot();
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.releaseInputs());

    window.addEventListener('pointermove', (e) => {
      // a finger on the joystick/buttons is not the cursor; it used to spin the character toward the thumb
      if (e.pointerType === 'touch') return;
      this.setPointerPosition(e.clientX, e.clientY);
      // No CSS custom properties here: writing them on #ui made every mouse move
      // restyle the whole HUD (~2 ms each). The crosshair positions itself in ui.ts.
    });

    window.addEventListener('wheel', (e) => {
      if (!isPlaying() || e.deltaY === 0) return;
      const target = e.target;
      if (
        target !== this.canvas &&
        target instanceof Element &&
        target.closest('.modal, .online-panel, .shop-screen, [data-screen="settings"], [data-screen="leaderboard"], [data-screen="levels"], [data-screen="roster"], [data-scrollable]')
      ) {
        return;
      }
      e.preventDefault();
      const step = Math.sign(-e.deltaY) * Math.min(0.2, Math.max(0.06, Math.abs(e.deltaY) * 0.0012));
      this.adjustCamPov(step);
    }, { passive: false });
  }

  getMoveVector(): { x: number; z: number } {
    const touch = analogMoveVector(this.touchMove.x, this.touchMove.z);
    if (touch.x !== 0 || touch.z !== 0) return touch;
    return keyMoveVector(
      this.keys.has('KeyW') || this.keys.has('ArrowUp'),
      this.keys.has('KeyS') || this.keys.has('ArrowDown'),
      this.keys.has('KeyA') || this.keys.has('ArrowLeft'),
      this.keys.has('KeyD') || this.keys.has('ArrowRight'),
    );
  }

  /** Heading of the cursor/aim pad right now, so actions fire exactly where the player points. */
  aimAngle(p: PlayerState): number {
    if (this.touchAim.active) return Math.atan2(this.touchAim.x, this.touchAim.z);
    const dx = p.aimX - p.x;
    const dz = p.aimZ - p.z;
    return Math.hypot(dx, dz) > 0.05 ? Math.atan2(dx, dz) : p.angle;
  }

  /** Snaps the facing to the aim before an attack; the smoothed angle lags ~50-100ms behind. */
  faceAim(p: PlayerState): void {
    p.angle = this.aimAngle(p);
  }

  /** Releases every held input; used on pause, blur and level changes. */
  releaseInputs(): void {
    this.keys.clear();
    this.touchMove.x = 0;
    this.touchMove.z = 0;
    this.touchFire = false;
    this.touchAim.active = false;
    this.pointerAimActive = false;
  }

  /** While frozen, shooting and parrying remain available; movement actions do not. */

  /** One guard action can deflect exactly one common projectile. */

  /** The blade, not the whole guard: short reach, narrow cone, clear line (#15). */

  /** A well-timed deflection: rare, so it is loud, and it sends the shot home. */

  /** Called before an enemy bullet applies damage, so a late-frame parry is not skipped. */

  playerSpawnCell = { row: 6, col: 8 };

  private updateGame(dt: number): void {
    const p = this.player;
    if (!p) return;
    const move = this.getMoveVector();
    p.moving = move.x !== 0 || move.z !== 0;

    // aim from pointer, or from the mobile aim pad
    if (this.touchAim.active) {
      p.aimX = p.x + this.touchAim.x * 7;
      p.aimZ = p.z + this.touchAim.z * 7;
      const touchAngle = Math.atan2(this.touchAim.x, this.touchAim.z);
      p.angle = angleLerp(p.angle, touchAngle, Math.min(1, dt * 30));
    } else if (document.body.classList.contains('touch') && !this.pointerAimActive) {
      // no aim pad used yet: face where you run (there is no cursor on touch screens)
      if (p.moving) {
        p.aimX = p.x + move.x * 7;
        p.aimZ = p.z + move.z * 7;
      }
      const aimAngle = Math.atan2(p.aimX - p.x, p.aimZ - p.z);
      p.angle = angleLerp(p.angle, aimAngle, Math.min(1, dt * 22));
    } else {
      this.updatePointerAim(p);
      const aimAngle = Math.atan2(p.aimX - p.x, p.aimZ - p.z);
      p.angle = angleLerp(p.angle, aimAngle, Math.min(1, dt * 22));
    }

    // The world genuinely stops when the player stops; committed hazards below are the exception.
    // actions count as moving a little: they keep the world running for their own cooldown (#7)
    const baseTarget = targetTimeScale({
      moving: p.moving,
      dashing: p.dashTime > 0,
      actionPulse: p.actionPulse,
      guarding: p.parryTime > 0,
      slowmo: this.slowmo,
    });
    this.timeScale = damp(this.timeScale, baseTarget, 9, dt);
    if (this.timeScale < STOPPED_BELOW) this.timeScale = 0;
    // a deflection holds the world for a beat (hit-stop)
    this.hitStop = Math.max(0, this.hitStop - dt);
    const simDt = this.hitStop > 0 ? 0 : dt * this.timeScale;
    this.levelTime += simDt;
    audio.setIntensity(this.timeScale);

    // cooldowns (real time)
    p.fireCd = Math.max(0, p.fireCd - dt);
    p.dashCd = Math.max(0, p.dashCd - dt);
    p.parryCd = Math.max(0, p.parryCd - dt);
    p.parryRecovery = Math.max(0, p.parryRecovery - dt);
    p.slashCd = Math.max(0, p.slashCd - dt);
    p.slashWindow = Math.max(0, p.slashWindow - dt);
    p.specialCd = Math.max(0, p.specialCd - dt);
    p.actionPulse = Math.max(0, p.actionPulse - dt);
    p.invuln = Math.max(0, p.invuln - dt);
    this.slowmo = Math.max(0, this.slowmo - dt);
    this.updateHeldFire();

    // movement
    const speed = 4.75;
    if (isClockmakerFrozen(this)) {
      p.vx = 0;
      p.vz = 0;
      p.dashTime = 0;
    } else if (p.dashTime > 0) {
      p.dashTime -= dt;
      p.vx = p.dashX * 13.5;
      p.vz = p.dashZ * 13.5;
      if (p.dashTime <= 0) {
        // dash over: do not keep skating at dash speed while the damping catches up
        const v = capSpeed(p.vx, p.vz, speed * 1.25);
        p.vx = v.x;
        p.vz = v.z;
      }
    } else {
      const recoveryMove = p.parryRecovery > 0 ? 0.75 : 1;
      p.vx = damp(p.vx, move.x * speed * recoveryMove, 14, dt);
      p.vz = damp(p.vz, move.z * speed * recoveryMove, 14, dt);
    }
    this.movePlayer(p, p.vx * dt, p.vz * dt);
    p.avatar.group.position.set(p.x, 0, p.z);
    p.avatar.group.rotation.y = p.angle;
    p.avatar.animate(dt, p.moving, this.timeScale, p.dashTime > 0);

    if (p.dashTime > 0) {
      this.dashGhostTimer -= dt;
      if (this.dashGhostTimer <= 0) {
        this.dashGhostTimer = 0.045;
        this.fx.afterimage(p.x, p.z, p.angle, this.loadout.skin.accent);
      }
    }

    if (p.moving) {
      p.stepAcc += dt;
      const interval = 0.3;
      if (p.stepAcc > interval) {
        p.stepAcc = 0;
        audio.step();
        this.fx.dust(p.x, p.z, 0xbfae8c, 3);
      }
    }

    // the guard window runs on the world clock (#15): a bullet frozen next to a
    // still player cannot be deflected, it has to arrive while the guard is up.
    // The guard keeps time running (timeflow.ts), so the window always ends.
    p.parryTime = Math.max(0, p.parryTime - simDt);
    p.parryAge += simDt;

    updateEnemies(this, simDt, dt);
    parryNearby(this);
    updateHazards(this, dt, simDt);
    updateBullets(this, simDt, dt);
    updateBarrels(this, simDt);
    updateCoins(this, dt);
    updateAmmoPickups(this, dt);
    updateBoss(this, simDt, dt);
    this.landscape?.update(simDt, this.timeScale);
    separateEnemies(this);

    if (p.invuln <= 0) {
      for (const e of this.enemies) {
        if (!e.alive) continue;
        // lunging enemies always hurt on contact; the rest only on difficulties with contact damage
        const lunge = e.def.lunge;
        const contactRange = lunge ? lunge.contactRange : e.def.radius + PLAYER_RADIUS;
        if (!this.difficulty.contactDamage && !lunge) continue;
        if (Math.hypot(e.x - p.x, e.z - p.z) < contactRange && hasLOS(this, e.x, e.z, p.x, p.z)) {
          hitPlayer(this);
          break;
        }
      }
    }

    checkWaveProgress(this, dt);
    checkFragmentPickup(this);
    this.updateCamera(dt);

    this.hudTimer += dt;
    if (this.hudTimer > 0.08) {
      this.hudTimer = 0;
      this.emitHud();
    }
  }

  static readonly PLAYER_RADIUS = PLAYER_RADIUS;

  /** Resolves the player against solids without moving it (spawn, revive, snapshots). */

  /** Moves the player in sub-steps so dashes, lunges and Iai never tunnel through walls. */

  // ------------------------------------------------------------------ ronin

  /** Points `count` lanes in a fan around `aim` (spread 0 = all on the same line). */

  /** Pause before his next attack: longer on Easy/Difficult, back to back only on Impossible. */

  /** A parry facing him blocks a sword hit (no damage, a little focus). */

  /** One frame of a run: move, cut whoever is on the stretch just covered, finish with the blade. */

  /** The player's body touches the segment (x0,z0)→(x1,z1) of the given width. */

  /** Chains the next combo attack, aimed at where the player is now; the heavy cut ends it. */

  /** Phase 2: marks where the sky arrows land; they fall in world time like everything he does. */

  /** Remove only attacks still owned by this boss; reflected shots belong to the player. */

  /** Things an enemy owns outside its avatar: the sniper laser, the ronin's ground marks. */

  /** Lays laser lanes on the ground from `origin`, long enough to cross the whole arena. */

  private loop = (): void => {
    this.raf = requestAnimationFrame(this.loop);
    const now = performance.now();
    if (!this.frameDue(now)) return;
    const dt = Math.min((now - this.lastFrame) / 1000, 0.05);
    this.lastFrame = now;
    this.realTime += dt;
    if (!this.qualityChecked && this.mode === 'game' && this.state === 'playing') {
      this.sampleTime += dt;
      this.sampleFrames++;
      if (this.sampleTime > 2.4) {
        this.qualityChecked = true;
        const avg = this.sampleTime / Math.max(1, this.sampleFrames);
        if (!this.lowQuality && avg > 0.029) this.degradeQuality();
      }
    }

    if (this.mode === 'menu') {
      updateMenuCamera(this, dt);
      this.menuLandscape?.update(dt * 0.55);
      this.fx.update(dt);
    } else if (this.mode === 'duel') {
      updateDuel(this, dt);
    } else {
      if (this.state === 'playing') {
        this.updateGame(dt);
        this.fx.update(dt);
      } else if (this.state === 'dying') {
        this.stateTimer -= dt;
        this.updateCamera(dt);
        if (this.stateTimer <= 0) {
          this.state = 'dead';
          // the sandbox never shows the death screen; you just get back up
          if (this.sandbox) this.revive();
          else emitDeath(this);
        }
        this.fx.update(dt);
      } else if (this.state === 'won') {
        this.stateTimer -= dt;
        this.updateCamera(dt);
        if (this.stateTimer <= 0 && this.state === 'won') {
          emitWin(this);
          this.state = 'won';
        }
        this.fx.update(dt);
      } else {
        this.updateCamera(dt);
        if (this.state !== 'paused') this.fx.update(dt);
      }
    }

    if (!this.shouldRender()) return;
    if (this.lowQuality) {
      this.renderer.render(this.scene, this.camera);
    } else {
      this.composer.render();
    }
  };

  /** Power saving: play at SAVING_FPS instead of PLAY_FPS. */
  private economy = false;
  /** When the next frame may run, for the frame-rate cap. */
  private nextFrameAt = 0;

  setEconomy(on: boolean): void {
    this.economy = on === true;
    this.nextFrameAt = 0;
  }

  /**
   * Frame-rate cap (rules in pacing.ts). Most of a frame's cost is fixed
   * (compositing and presenting the canvas), so a 120/144 Hz display drawing
   * every refresh cost 2-2.4x a 60 Hz one for no gameplay gain.
   */
  private frameDue(now: number): boolean {
    const fps = this.mode === 'menu' || this.economy ? SAVING_FPS : PLAY_FPS;
    const slot = frameSlot(now, this.nextFrameAt, fps);
    this.nextFrameAt = slot.next;
    return slot.due;
  }

  /** Frames still to draw after the scene went still (camera settling, last effects). */
  private settleFrames = SETTLE_FRAMES;
  private lastRenderedState: GameState | null = null;
  private lastRenderedMode: 'menu' | 'game' | 'duel' | null = null;

  /** Forces the next frames to draw, e.g. after a resize cleared the canvas. */
  wake(): void {
    this.settleFrames = SETTLE_FRAMES;
  }

  /**
   * Campaign screens that sit over a frozen scene (pause, briefing, death, win)
   * stop redrawing once nothing moves: no effects alive, no shake, and about a
   * second for the camera to settle. Playing, dying, the duel and the menu
   * always draw. Any state or mode change draws again.
   */
  private shouldRender(): boolean {
    if (this.state !== this.lastRenderedState || this.mode !== this.lastRenderedMode) {
      this.lastRenderedState = this.state;
      this.lastRenderedMode = this.mode;
      this.wake();
    }
    const still =
      this.mode === 'game' &&
      STILL_STATES.has(this.state) &&
      this.shake <= 0 &&
      // a paused scene keeps its effects frozen in place, so they do not count as motion
      (this.state === 'paused' || this.fx.isIdle());
    if (!still) {
      this.wake();
      return true;
    }
    if (this.settleFrames <= 0) return false;
    this.settleFrames--;
    return true;
  }

  /** Optional event trace (Ronin attack starts and fan sizes, enemy dodges) for dev tools and E2E checks; null in play. */
  trace: ((event: string) => void) | null = null;

  winSent = false;
  deathSent = false;

  // ------------------------------------------------------------------ seams
  // Shared services the systems call through the instance (g.emitHud(), ...)
  // rather than importing them, so unit tests can swap them on a bare Game.

  emitHud(): void {
    emitHud(this);
  }

  spawnBullet(...args: Parameters<typeof spawnBullet> extends [Game, ...infer R] ? R : never): void {
    spawnBullet(this, ...args);
  }

  movePlayer(p: PlayerState, dx: number, dz: number): void {
    movePlayer(this, p, dx, dz);
  }

  completeLevel(): void {
    completeLevel(this);
  }

  updateCamera(dt: number): void {
    updateCamera(this, dt);
  }

  tryShoot(): void {
    tryShoot(this);
  }

  dispose(): void {
    cancelAnimationFrame(this.raf);
    window.removeEventListener('resize', this.resizeHandler);
    window.visualViewport?.removeEventListener('resize', this.resizeHandler);
    disposeLevel(this);
    this.menuLandscape?.dispose();
    this.menuLandscape = null;
    disposeGroup(this, this.menuGroup);
    this.renderer.dispose();
  }
}
