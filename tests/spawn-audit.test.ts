import { describe, expect, it } from 'bun:test';
import { LEVELS, expandLevel } from '../src/game/levels';
import type { Box } from '../src/game/movement';
import { NavGrid } from '../src/game/navigation';
import { CAMERA_FOREGROUND_DEPTH, CAMERA_FOREGROUND_HALF_WIDTH, MIN_PLAYER_SPAWN_DISTANCE, createSpawnRandom, selectSpawnCell, type SpawnCell } from '../src/game/spawn';

describe('campaign spawn distribution audit', () => {
  it('checks seeded waves from representative reachable player cells', () => {
    for (const authored of LEVELS.slice(0, 8)) {
      const level = expandLevel(authored, 9);
      const rows = level.grid.length, cols = level.grid[0].length;
      const cells: SpawnCell[] = [], boxes: Box[] = [];
      let start!: SpawnCell;
      level.grid.forEach((row, r) => [...row].forEach((glyph, c) => {
        const cell = { row: r, col: c, x: c - (cols - 1) / 2, z: r - (rows - 1) / 2 };
        if ('.oP'.includes(glyph)) cells.push(cell);
        if (glyph === 'P') start = cell;
        if ('#xbR'.includes(glyph)) boxes.push({ minX: cell.x - 0.5, maxX: cell.x + 0.5, minZ: cell.z - 0.5, maxZ: cell.z + 0.5, active: true });
      }));
      const nav = new NavGrid(cols, rows);
      nav.update(boxes, start.x, start.z);
      const reachable = cells.filter((c) => Number.isFinite(nav.distanceAt(nav.cellOf(c.x, c.z))));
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
    }
  });
});
