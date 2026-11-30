import type { Spawn } from './levels';
import type { Box } from './movement';

/** Radius, in metres, of the area a randomized spawn is drawn from around its authored cell. */
export const DEFAULT_SPAWN_JITTER = 2.5;
/** Same restrictions as the former safeSpawn: distance from the player and the camera's foreground. */
export const MIN_PLAYER_SPAWN_DISTANCE = 3.6;
export const CAMERA_FOREGROUND_DEPTH = 2.4;
export const CAMERA_FOREGROUND_HALF_WIDTH = 10;
/** Keeps a spawn this far from every solid, as the former safeSpawn did. */
const COLLIDER_MARGIN = 0.5;
/** Enemies of one wave do not start on top of each other. */
const MIN_SPAWN_SEPARATION = 0.75;
/** A randomized spawn with an empty area picks among this many farthest safe cells. */
const FALLBACK_POOL_SIZE = 12;
/** Grid glyphs a body may stand on: floor, fragments and the player's start. */
export const FLOOR_GLYPHS = '.oP';

export interface SpawnPoint {
  x: number;
  z: number;
}

export interface SpawnCell extends SpawnPoint {
  row: number;
  col: number;
}

export interface SpawnRandom {
  readonly seed: number;
  next(): number;
  int(maxExclusive: number): number;
}

export interface SpawnContext {
  rows: number;
  cols: number;
  cells: readonly SpawnCell[];
  player: SpawnPoint | null;
  colliders: readonly Box[];
  /** positions of enemies already alive in this wave; fixed spawns ignore them */
  occupied?: readonly SpawnPoint[];
  isFloor(cell: SpawnCell): boolean;
  isReachable(cell: SpawnCell): boolean;
}

/** Normalize a reproducible attempt seed to an unsigned 32-bit integer. */
export function normalizeSpawnSeed(seed: number): number {
  if (!Number.isFinite(seed)) throw new RangeError('Spawn seed must be finite.');
  return Math.trunc(seed) >>> 0;
}

/** A fresh seed for a new attempt. Only this draw uses Math.random; spawns use the seeded RNG. */
export function drawSpawnSeed(): number {
  return Math.floor(Math.random() * 4294967296) >>> 0;
}

/** Mulberry32: small, deterministic, and independent of the combat RNG. */
export function createSpawnRandom(seed: number): SpawnRandom {
  let state = normalizeSpawnSeed(seed);
  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
  return {
    seed: state,
    next,
    int(maxExclusive: number): number {
      if (!Number.isInteger(maxExclusive) || maxExclusive <= 0) {
        throw new RangeError('Spawn random bound must be a positive integer.');
      }
      return Math.floor(next() * maxExclusive);
    },
  };
}

/**
 * Picks one safe cell for a wave spawn. Fixed spawns use their authored cell
 * when it is safe and never consume the RNG. Randomized spawns draw from the
 * safe cells within their jitter radius; with none, they fall back to the
 * farthest safe cells (the former safeSpawn behaviour), chosen by the seed.
 * Returns null only when no cell at all is safe.
 */
export function selectSpawnCell(spawn: Spawn, random: SpawnRandom, context: SpawnContext): SpawnCell | null {
  const wants: SpawnCell = {
    row: spawn.at[0],
    col: spawn.at[1],
    x: spawn.at[1] - (context.cols - 1) / 2,
    z: spawn.at[0] - (context.rows - 1) / 2,
  };
  const player = context.player;
  // fixed encounters ignore the other enemies: they appear where they were drawn
  const occupied = spawn.fixed ? [] : (context.occupied ?? []);

  const safe = (cell: SpawnCell): boolean => {
    if (cell.row <= 0 || cell.col <= 0 || cell.row >= context.rows - 1 || cell.col >= context.cols - 1) {
      return false;
    }
    if (!context.isFloor(cell)) return false;
    if (player) {
      if (Math.hypot(cell.x - player.x, cell.z - player.z) <= MIN_PLAYER_SPAWN_DISTANCE) return false;
      // keep the camera's foreground (south of the player) open
      if (cell.z > player.z + CAMERA_FOREGROUND_DEPTH && Math.abs(cell.x - player.x) < CAMERA_FOREGROUND_HALF_WIDTH) {
        return false;
      }
    }
    if (!context.isReachable(cell)) return false;
    for (const solid of context.colliders) {
      if (!solid.active) continue;
      if (
        cell.x > solid.minX - COLLIDER_MARGIN &&
        cell.x < solid.maxX + COLLIDER_MARGIN &&
        cell.z > solid.minZ - COLLIDER_MARGIN &&
        cell.z < solid.maxZ + COLLIDER_MARGIN
      ) {
        return false;
      }
    }
    return !occupied.some((other) => Math.hypot(cell.x - other.x, cell.z - other.z) < MIN_SPAWN_SEPARATION);
  };

  const farthestFirst = (list: readonly SpawnCell[]): SpawnCell[] =>
    [...list].sort((a, b) => {
      if (!player) return 0;
      return Math.hypot(b.x - player.x, b.z - player.z) - Math.hypot(a.x - player.x, a.z - player.z);
    });

  if (spawn.fixed && safe(wants)) return wants;

  const candidates = context.cells.filter(safe);
  if (candidates.length === 0) return null;

  if (spawn.fixed) return farthestFirst(candidates)[0] ?? null;

  const configured = spawn.jitter ?? DEFAULT_SPAWN_JITTER;
  const jitter = Number.isFinite(configured) ? Math.max(0, configured) : DEFAULT_SPAWN_JITTER;
  const area = candidates.filter((cell) => Math.hypot(cell.x - wants.x, cell.z - wants.z) <= jitter + 1e-9);
  if (area.length > 0) return area[random.int(area.length)] ?? null;

  const pool = farthestFirst(candidates).slice(0, FALLBACK_POOL_SIZE);
  return pool[random.int(pool.length)] ?? null;
}
