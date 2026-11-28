import { describe, expect, it } from 'bun:test';
import { LEVELS, expandLevel, type LevelDef } from '../src/game/levels';
import type { Box } from '../src/game/movement';
import { NavGrid } from '../src/game/navigation';
import {
  CAMERA_FOREGROUND_DEPTH,
  CAMERA_FOREGROUND_HALF_WIDTH,
  MIN_PLAYER_SPAWN_DISTANCE,
  createSpawnRandom,
  selectSpawnCell,
  type SpawnCell,
  type SpawnContext,
} from '../src/game/spawn';

/** Same world the game builds for a level, at its starting position. */
function world(level: LevelDef) {
  const rows = level.grid.length;
  const cols = level.grid[0].length;
  const halfW = (cols - 1) / 2;
  const halfH = (rows - 1) / 2;
  const boxes: Box[] = [];
  const cells: SpawnCell[] = [];
  level.grid.forEach((row, r) =>
    [...row].forEach((ch, c) => {
      const x = c - halfW;
      const z = r - halfH;
      cells.push({ row: r, col: c, x, z });
      if ('#xbR'.includes(ch)) boxes.push({ minX: x - 0.5, maxX: x + 0.5, minZ: z - 0.5, maxZ: z + 0.5, active: true });
    }),
  );
  const pr = level.grid.findIndex((row) => row.includes('P'));
  const player = { x: level.grid[pr].indexOf('P') - halfW, z: pr - halfH };
  const nav = new NavGrid(cols, rows);
  nav.update(boxes, player.x, player.z);
  const context: SpawnContext = {
    rows,
    cols,
    cells,
    player,
    colliders: boxes,
    isFloor: (cell) => '.oP'.includes(level.grid[cell.row][cell.col]),
    isReachable: (cell) => Number.isFinite(nav.distanceAt(nav.cellOf(cell.x, cell.z))),
  };
  return { boxes, player, nav, context };
}

/** Plans every wave of an attempt the way the game does: one RNG, alive enemies as occupied. */
function planAttempt(level: LevelDef, seed: number): SpawnCell[][] {
  const w = world(level);
  const random = createSpawnRandom(seed);
  return level.waves.map((wave) => {
    const occupied: SpawnCell[] = [];
    return wave.map((spawn) => {
      const cell = selectSpawnCell(spawn, random, { ...w.context, occupied });
      if (!cell) throw new Error(`no safe cell for ${spawn.type} at [${spawn.at}] (seed ${seed})`);
      occupied.push(cell);
      return cell;
    });
  });
}

const SEEDS = 20;

describe('nascimento aleatório das ondas', () => {
  it('para N sementes, todo spawn sorteado está em chão livre, longe do jogador e alcançável', () => {
    for (const authored of LEVELS) {
      const level = expandLevel(authored, 9);
      const w = world(level);
      for (let seed = 1; seed <= SEEDS; seed++) {
        const plan = planAttempt(level, seed);
        level.waves.forEach((wave, wi) =>
          wave.forEach((spawn, si) => {
            const cell = plan[wi][si];
            const where = `fase ${authored.id}, ${spawn.type} em [${spawn.at}], semente ${seed}`;
            const { player, boxes, nav } = w;
            expect({ where, glyph: level.grid[cell.row][cell.col] }).toEqual({
              where,
              glyph: expect.stringMatching(/^[.oP]$/),
            });
            expect({ where, reachable: Number.isFinite(nav.distanceAt(nav.cellOf(cell.x, cell.z))) }).toEqual({
              where,
              reachable: true,
            });
            const far = Math.hypot(cell.x - player.x, cell.z - player.z) > MIN_PLAYER_SPAWN_DISTANCE;
            expect({ where, far }).toEqual({ where, far: true });
            const behindCamera =
              cell.z > player.z + CAMERA_FOREGROUND_DEPTH && Math.abs(cell.x - player.x) < CAMERA_FOREGROUND_HALF_WIDTH;
            expect({ where, behindCamera }).toEqual({ where, behindCamera: false });
            const onSolid = boxes.some(
              (b) => cell.x > b.minX - 0.5 && cell.x < b.maxX + 0.5 && cell.z > b.minZ - 0.5 && cell.z < b.maxZ + 0.5,
            );
            expect({ where, onSolid }).toEqual({ where, onSolid: false });
          }),
        );
      }
    }
  });

  it('com a mesma semente, as posições são as mesmas (determinístico)', () => {
    for (const authored of LEVELS) {
      const level = expandLevel(authored, 9);
      for (const seed of [1, 7, 42, 0xdeadbeef]) {
        expect(planAttempt(level, seed)).toEqual(planAttempt(level, seed));
      }
    }
  });

  it('duas tentativas seguidas da mesma fase com sementes diferentes têm posições diferentes', () => {
    for (const authored of LEVELS) {
      const level = expandLevel(authored, 9);
      const hasRandom = level.waves.flat().some((spawn) => !spawn.fixed);
      if (!hasRandom) continue;
      const attempts = [1, 2, 3, 4, 5].map((seed) => JSON.stringify(planAttempt(level, seed)));
      expect(new Set(attempts).size).toBeGreaterThan(1);
    }
  });

  it('encontros fixos (tutorial e Ronin) ficam na célula desenhada quando ela é segura, em qualquer semente', () => {
    for (const id of [1, 7]) {
      const level = expandLevel(LEVELS.find((l) => l.id === id)!, 9);
      const { player } = world(level);
      for (let seed = 1; seed <= SEEDS; seed++) {
        const plan = planAttempt(level, seed);
        level.waves.forEach((wave, wi) =>
          wave.forEach((spawn, si) => {
            if (!spawn.fixed) return;
            const authoredX = spawn.at[1] - (level.grid[0].length - 1) / 2;
            const authoredZ = spawn.at[0] - (level.grid.length - 1) / 2;
            // a drawn cell too close to the start is relocated by the same rule as before (see spawn.ts)
            const tooClose = Math.hypot(authoredX - player.x, authoredZ - player.z) <= MIN_PLAYER_SPAWN_DISTANCE;
            if (tooClose) return;
            expect({ fase: id, row: plan[wi][si].row, col: plan[wi][si].col }).toEqual({
              fase: id,
              row: spawn.at[0],
              col: spawn.at[1],
            });
          }),
        );
      }
    }
  });

  it('o sorteio de uma semente é reproduzível e fica dentro dos limites', () => {
    const a = createSpawnRandom(123);
    const b = createSpawnRandom(123);
    for (let i = 0; i < 50; i++) expect(a.int(9)).toBe(b.int(9));
    for (let i = 0; i < 50; i++) {
      const n = a.int(5);
      expect(n >= 0 && n < 5).toBe(true);
    }
    expect(() => a.int(0)).toThrow(RangeError);
    expect(() => createSpawnRandom(Number.NaN)).toThrow(RangeError);
  });
});
