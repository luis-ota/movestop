// Shared entity types, tuning constants and small helpers of the campaign scene.
// Split out of game.ts so the systems in ./systems can use them without importing the Game class.
import * as THREE from 'three';
import { ENEMY_DEFS, LevelDef, EnemyType, type Clock } from './levels';
import type { ClockmakerAttack, ClockmakerPhase } from './clockmaker';
import { rushLength, type RoninAttack, type RoninPhase, type RoninTuning } from './ronin';
import type { SkinDef, ThemeDef, TrailDef } from './catalog';
import { BossAvatar, EnemyAvatar, PlayerAvatar } from './voxel';
import type { Difficulty } from './difficulty';

export interface Loadout {
  skin: SkinDef;
  theme: ThemeDef;
  trail: TrailDef;
  upgrades: string[];
  difficulty: Difficulty;
}

export interface RadarBlip {
  x: number;
  z: number;
  kind: 'enemy' | 'boss' | 'coin';
}

export interface HudState {
  ammo: number;
  radar: RadarBlip[];
  playerX: number;
  playerZ: number;
  playerAngle: number;
  enemies: number;
  wave: number;
  waves: number;
  fragments: number;
  fragmentsTotal: number;
  time: number;
  timeScale: number;
  hp: number;
  maxHp: number;
  dash: number;
  parry: number;
  fireCooldown: number;
  slashCooldown: number;
  unarmed: boolean;
  focus: number;
  bossHp: number;
  bossMax: number;
  bossName: string;
}

export interface GameResult {
  level: number;
  time: number;
  fragments: number;
  fragmentsTotal: number;
  kills: number;
  deaths: number;
}

export interface LevelInfo {
  level: LevelDef;
  ammo: number;
  maxHp: number;
  character: SkinDef;
  waves: number;
}

export interface GameEvents {
  onHud: (hud: HudState) => void;
  onLevelReady: (info: LevelInfo) => void;
  onWave: (wave: number, waves: number, boss: boolean) => void;
  onWin: (result: GameResult) => void;
  onDeath: (result: GameResult) => void;
  onPlayerHit: () => void;
  onSpecial: () => void;
  /** a bullet was deflected with a well-timed parry (#15) */
  onDeflect: () => void;
}

export type GameState = 'idle' | 'briefing' | 'playing' | 'paused' | 'dying' | 'dead' | 'won';

export interface Collider {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  active: boolean;
  kind: 'wall' | 'crate' | 'barrel' | 'boss' | 'rock';
  barrel?: Barrel;
  rock?: DestructibleRock;
}

export interface PlayerState {
  x: number;
  z: number;
  vx: number;
  vz: number;
  spawnX: number;
  spawnZ: number;
  aimX: number;
  aimZ: number;
  angle: number;
  hp: number;
  maxHp: number;
  ammo: number;
  fireCd: number;
  dashCd: number;
  dashMax: number;
  dashTime: number;
  dashX: number;
  dashZ: number;
  parryCd: number;
  parryTime: number;
  /** world seconds since the guard went up (bullets deflect only early in it) */
  parryAge: number;
  parryMax: number;
  parryRecovery: number;
  slashCd: number;
  slashCombo: number;
  slashWindow: number;
  slashTime: number;
  specialCd: number;
  /** real seconds the world keeps running after an action (timeflow.ts) */
  actionPulse: number;
  parryRadius: number;
  invuln: number;
  moving: boolean;
  stepAcc: number;
  avatar: PlayerAvatar;
}

export interface Enemy {
  type: EnemyType;
  x: number;
  z: number;
  angle: number;
  hp: number;
  alive: boolean;
  avatar: EnemyAvatar;
  fireTimer: number;
  windup: number;
  windupMax: number;
  windupClock: Clock;
  attackKind: 'shot' | 'bash' | 'lunge' | 'mortar' | 'wards' | 'grab' | 'strike';
  /** cooldown after a grab/strike, on the enemy's body clock */
  attackCd: number;
  /** 0..1; below 1 only for cloaked enemies */
  visibility: number;
  trailTimer: number;
  /** midboss state; null for every other enemy */
  ronin: RoninState | null;
  /** bullet sidestep (Impossible only): time left, pause before the next, direction */
  dodgeTime: number;
  dodgeCd: number;
  dodgeX: number;
  dodgeZ: number;
  aimAngle: number;
  bashRecovery: number;
  burstLeft: number;
  burstTimer: number;
  charge: number;
  strafeDir: number;
  grace: number;
  lungeTime: number;
  lungeCd: number;
  lungeX: number;
  lungeZ: number;
  laser: THREE.Line | null;
  laserMat: THREE.LineBasicMaterial | null;
  def: (typeof ENEMY_DEFS)[EnemyType];
}

/** Ground markings of the ronin: a permanent aura and one shape per attack. */
export interface RoninMarks {
  group: THREE.Group;
  aura: THREE.Mesh;
  auraMat: THREE.MeshBasicMaterial;
  heavy: THREE.Group;
  quick: THREE.Group;
  lanes: THREE.Group[];
  attackMat: THREE.MeshBasicMaterial;
}

export interface RoninState {
  tuning: RoninTuning;
  phase: RoninPhase;
  /**
   * stalk: walking in, choosing attacks · windup: an attack charging (world time)
   * recover: after the heavy cut, the only state where hits land
   * dash: thrown back by a hit · volley: firing arrows after the dash
   * run: travelling a dash or a quick cut along its lane (world time, #13)
   */
  mode: 'stalk' | 'windup' | 'recover' | 'dash' | 'volley' | 'run';
  attack: RoninAttack | null;
  last: RoninAttack | null;
  timer: number;
  timerMax: number;
  cooldown: number;
  /** direction locked when an attack starts */
  aim: number;
  dashX: number;
  dashZ: number;
  volleyLeft: number;
  /** combo attacks still to come after the current one (Impossible) */
  queue: RoninAttack[];
  /** world seconds until the combo can start again */
  comboCd: number;
  /** length of the current rush, set when it starts */
  rushLength: number;
  /** world seconds before the sword is ready again (short: #13) */
  meleeCd: number;
  /** world seconds before the next dash */
  rushCd: number;
  /** the run in progress: metres left, its speed, lane width and blade reach */
  run: { left: number; speed: number; width: number; reach: number; hit: boolean; ghost: number; then: 'combo' | 'quickcut' };
  marks: RoninMarks;
}

export interface Bullet {
  mesh: THREE.Group;
  x: number;
  z: number;
  vx: number;
  vz: number;
  owner: 'player' | 'enemy' | 'parried';
  fromBoss: boolean;
  bossOwner: Boss | null;
  bossClock: Clock | null;
  fromEnemy: Enemy | null;
  parryable: boolean;
  life: number;
  /** world seconds since fired or parried back (enemies need time to read it) */
  age: number;
  alive: boolean;
}

export interface Coin {
  mesh: THREE.Mesh;
  x: number;
  z: number;
  taken: boolean;
  phase: number;
}

export interface AmmoPickup {
  mesh: THREE.Mesh;
  x: number;
  z: number;
  taken: boolean;
  phase: number;
}

export interface Barrel {
  x: number;
  z: number;
  mesh: THREE.Group;
  alive: boolean;
  fuse: number;
  collider: Collider;
}

export interface DestructibleRock {
  x: number;
  z: number;
  mesh: THREE.Mesh;
  hp: number;
  maxHp: number;
  collider: Collider;
}

export interface GroundHazard {
  /** skyarrow: the ronin's phase-2 rain, an arrow falling on a marked spot */
  kind: 'mortar' | 'ward' | 'skyarrow';
  x: number;
  z: number;
  radius: number;
  age: number;
  duration: number;
  clock: Clock;
  armed: boolean;
  active: boolean;
  owner: Enemy | null;
  bossOwner: Boss | null;
  mesh: THREE.Group;
  disc: THREE.Mesh;
  ring: THREE.Mesh;
  /** the falling arrow above a skyarrow mark (shared geometry and material) */
  drop: THREE.Mesh | null;
}

export interface Boss {
  x: number;
  z: number;
  hp: number;
  maxHp: number;
  phase: ClockmakerPhase;
  angle: number;
  cooldown: number;
  windup: number;
  alive: boolean;
  avatar: BossAvatar;
  collider: Collider;
  addsSpawned: number;
  centerX: number;
  centerZ: number;
  turn: number;
  attack: ClockmakerAttack;
  targetX: number;
  targetZ: number;
  aim: number;
  recovery: number;
  freeze: number;
  marks: THREE.Group;
  destination: THREE.Mesh;
  opening: THREE.Mesh;
  attackMark: THREE.Mesh;
  attackLane: THREE.Group;
  /** laser lanes on the ground: the first wave, then the half-hour wave of 'hours' */
  beamLanes: THREE.Mesh[];
  /** charge time of the current telegraph (the aura fills over it) */
  windupMax: number;
  /** lasers locked at the telegraph: the wave fired on release */
  beams: number[];
  /** the half-hour wave of 'hours', still to fire on his clock */
  pendingWave: { angles: number[]; delay: number } | null;
  /** real seconds the fired lasers stay lit */
  flash: number;
}

export const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
export const damp = (v: number, target: number, lambda: number, dt: number) =>
  v + (target - v) * (1 - Math.exp(-lambda * dt));

export interface SandboxOptions {
  invulnerable: boolean;
  infiniteAmmo: boolean;
}

/** Frame rate caps. The menu only drifts its camera; power saving halves play. */
export const PLAY_FPS = 60;
export const SAVING_FPS = 30;
/** Campaign states whose scene is frozen behind a screen. */
export const STILL_STATES: ReadonlySet<GameState> = new Set<GameState>(['paused', 'briefing', 'dead', 'won', 'idle']);
/** Frames drawn after the scene goes still, so the camera finishes settling. */
export const SETTLE_FRAMES = 60;

/** Shared empty list: no allocation per frame when dodging is off. */
export const NO_THREATS: readonly never[] = [];

/**
 * Campaign camera (#11): high and steep (~50 degrees down) so the whole arena
 * reads around the player, including what is behind them. It used to sit low
 * (7.15 m up, 9.9 m back, looking 4.2 m ahead: ~20 degrees), spending a third
 * of the screen on the horizon. `fit` in updateCamera still pulls it back on
 * narrow screens.
 */
export const CAMERA_RIG = { height: 10.2, back: 9.2, lookY: 0.8, lookAhead: 2.4 };

/** Height a sky arrow starts falling from, and its shared mesh parts. */
export const SKY_ARROW_HEIGHT = 5;
export const SKY_ARROW_GEO = new THREE.BoxGeometry(0.1, 1.3, 0.1);
export const SKY_ARROW_MAT = new THREE.MeshBasicMaterial({ color: 0xffe7a8 });

/** How fast enemies turn to face the player, in world time. */
export const ENEMY_TURN_RATE = 9;
/** Extra delay added to a shot that was cancelled by breaking line of sight. */
export const LOS_BREAK_DELAY = 0.5;
/** Random extra seconds added to every enemy attack cooldown. */
export const ENEMY_FIRE_JITTER = 0.7;

export function angleLerp(a: number, b: number, t: number): number {
  let d = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

export function segPointT(x0: number, z0: number, dx: number, dz: number, px: number, pz: number): number {
  const len2 = dx * dx + dz * dz;
  if (len2 < 1e-9) return 0;
  return clamp(((px - x0) * dx + (pz - z0) * dz) / len2, 0, 1);
}

export function hexCss(hex: number): string {
  return `#${hex.toString(16).padStart(6, '0')}`;
}

export function lighten(hex: number, amount: number): number {
  const c = new THREE.Color(hex);
  c.offsetHSL(0, 0, amount);
  return c.getHex();
}

/** Collision radius of the player avatar. */
export const PLAYER_RADIUS = 0.3;
