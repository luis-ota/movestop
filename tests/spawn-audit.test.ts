import { describe, expect, it } from 'bun:test';
import { LEVELS, expandLevel } from '../src/game/levels';
import { arenaCollider, omitArenaCover, type ArenaColliderKind } from '../src/game/arena-colliders';
import type { Box } from '../src/game/movement';
import { NavGrid } from '../src/game/navigation';
import { CAMERA_FOREGROUND_DEPTH, CAMERA_FOREGROUND_HALF_WIDTH, MIN_PLAYER_SPAWN_DISTANCE, createSpawnRandom, selectSpawnCell, type SpawnCell } from '../src/game/spawn';

describe('campaign spawn distribution audit', () => {
  for (const authored of LEVELS.slice(0, 8)) {
    it(`checks level ${authored.id} from representative reachable player cells`, () => {
      const level = expandLevel(authored, 9);
      const rows = level.grid.length, cols = level.grid[0].length;
      const cells: SpawnCell[] = [], boxes: Box[] = [];
      let start!: SpawnCell;
      level.grid.forEach((row, r) => [...row].forEach((glyph, c) => {
        const cell = { row: r, col: c, x: c - (cols - 1) / 2, z: r - (rows - 1) / 2 };
        cells.push(cell);
        if (glyph === 'P') start = cell;
      }));
      // Runtime appends walls first, then crates, barrels and rocks.
      for (const [glyph, kind] of [['#', 'wall'], ['x', 'crate'], ['b', 'barrel'], ['R', 'rock']] as [string, ArenaColliderKind][]) {
        for (const cell of cells) {
          if (level.grid[cell.row][cell.col] !== glyph) continue;
          if (kind !== 'wall' && omitArenaCover(cell.x, cell.z, start.x, start.z)) continue;
          boxes.push(arenaCollider(kind, cell.x, cell.z));
        }
      }
      const nav = new NavGrid(cols, rows);
      nav.update(boxes, start.x, start.z);
      const reachable = cells.filter((c) => '.oP'.includes(level.grid[c.row][c.col]) && Number.isFinite(nav.distanceAt(nav.cellOf(c.x, c.z))));
      // Start plus spatially distributed cells in the initial connected component.
      const players = [start, reachable[Math.floor(reachable.length / 4)], reachable[Math.floor(reachable.length / 2)], reachable[Math.floor(reachable.length * 3 / 4)]];
      let count = 0, fallback = 0, maxDistance = 0;
      const plans = new Set<string>();
      for (const player of players) {
        nav.update(boxes, player.x, player.z);
        for (let seed = 1; seed <= 16; seed++) {
          const random = createSpawnRandom(seed), plan: string[] = [];
          for (const wave of level.waves) {
            const occupied: SpawnCell[] = [];
            for (const spawn of wave) {
              const cell = selectSpawnCell(spawn, random, { rows, cols, cells, player, colliders: boxes, occupied,
                isFloor: (c) => '.oP'.includes(level.grid[c.row][c.col]),
                isReachable: (c) => Number.isFinite(nav.distanceAt(nav.cellOf(c.x, c.z))) });
              expect(cell).not.toBeNull();
              if (!cell) throw new Error(`No safe spawn: level ${level.id}, player ${player.row},${player.col}, seed ${seed}`);
              const distance = nav.distanceAt(nav.cellOf(cell.x, cell.z));
              expect(Number.isFinite(distance)).toBe(true);
              expect(Math.hypot(cell.x - player.x, cell.z - player.z)).toBeGreaterThan(MIN_PLAYER_SPAWN_DISTANCE);
              expect(cell.z > player.z + CAMERA_FOREGROUND_DEPTH && Math.abs(cell.x - player.x) < CAMERA_FOREGROUND_HALF_WIDTH).toBe(false);
              expect(boxes.some((b) => cell.x > b.minX - 0.5 && cell.x < b.maxX + 0.5 && cell.z > b.minZ - 0.5 && cell.z < b.maxZ + 0.5)).toBe(false);
              if (!spawn.fixed) {
                expect(occupied.some((other) => Math.hypot(cell.x - other.x, cell.z - other.z) < 0.75)).toBe(false);
                const x = spawn.at[1] - (cols - 1) / 2, z = spawn.at[0] - (rows - 1) / 2;
                if (Math.hypot(cell.x - x, cell.z - z) > (spawn.jitter ?? 2.5) + 1e-9) fallback++;
              }
              maxDistance = Math.max(maxDistance, distance);
              count++;
              occupied.push(cell);
              plan.push(`${cell.row},${cell.col}`);
            }
          }
          if (player === start) plans.add(plan.join(';'));
        }
      }
      console.log(`level=${level.id} par=${level.par} twoStar=${level.par * 1.6} selections=${count} fallback=${fallback} maxNav=${maxDistance.toFixed(2)} startPlans=${plans.size}/16`);
      if (level.waves.flat().some((spawn) => !spawn.fixed)) expect(plans.size).toBeGreaterThan(1);
    // Each level samples 64 plans over an expanded grid; allow headroom on shared runners.
    }, 15_000);
  }
});

describe('initial arena collider rules', () => {
  it('preserves the bounds and strict foreground boundaries', () => {
    for (const [kind, half] of [['wall', 0.5], ['crate', 0.43], ['barrel', 0.37], ['rock', 0.44]] as [ArenaColliderKind, number][]) {
      expect(arenaCollider(kind, 0, 0)).toEqual({ minX: -half, maxX: half, minZ: -half, maxZ: half, active: true, kind });
    }
    expect(omitArenaCover(0, 3, 0, 0)).toBe(true);
    expect(omitArenaCover(0, 2, 0, 0)).toBe(false);
    expect(omitArenaCover(9, 3, 0, 0)).toBe(false);
    expect(omitArenaCover(-9, 3, 0, 0)).toBe(false);
  });
});
