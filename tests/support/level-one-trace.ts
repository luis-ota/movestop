import { createLevelOneExperiment, LEVEL_ONE_EXPERIMENT, type LevelOneIntent } from '../../src/game/headless-level-one';
import type { Point } from '../../src/game/movement';
import baselineInputs from '../fixtures/level-one-d6e87b4-inputs.json';

export const TRACE_DT = 1 / 60;
export const TRACE_CAP = 800;
export const TRACE_SPAWN_SEED = 0x17_01;
export const COMBAT_SEED = TRACE_SPAWN_SEED ^ 0xa168;

export interface TraceSample {
  tick: number;
  wave: number;
  kills: number;
  player: Point & { hp: number; ammo: number; fireCd: number };
  enemies: Array<Point & { hp: number; cooldown: number; windup: number; strafeDir: number; grace: number }>;
  playerShots: number;
  enemyShots: number;
  projectiles: Array<Point & { vx: number; vz: number; life: number; owner: string }>;
  worldSeconds: number;
  activeSeconds: number;
  outcome: string | null;
}

/** Captured verbatim using d6e87b4's canonicalLevelOneTrace before simulation changes. */
export function canonicalLevelOneTrace(): ReadonlyArray<Readonly<LevelOneIntent>> {
  return Object.freeze(baselineInputs.map(([moveX, moveZ, aimX, aimZ, fire]) => {
    if (typeof moveX !== 'number' || typeof moveZ !== 'number' || typeof aimX !== 'number' ||
        typeof aimZ !== 'number' || typeof fire !== 'boolean') throw new Error('Invalid historical input tuple');
    return Object.freeze({ moveX, moveZ, aimX, aimZ, fire });
  }));
}

export function replayPrototype(inputs: ReadonlyArray<Readonly<LevelOneIntent>>): TraceSample[] {
  return capturePrototype(inputs).samples;
}

export function capturePrototype(inputs: ReadonlyArray<Readonly<LevelOneIntent>>) {
  if (TRACE_DT !== 1 / LEVEL_ONE_EXPERIMENT.tickRate) throw new Error('Historical trace requires 60 Hz');
  const game = createLevelOneExperiment();
  let worldSeconds = 0;
  function sample(): TraceSample {
    const s = game.snapshot();
    const { x, z, hp, ammo, fireCd } = s.player;
    return { tick: s.tick, wave: s.wave, kills: s.kills, player: { x, z, hp, ammo, fireCd },
      enemies: s.enemies.filter(e => e.hp > 0).map(({ x, z, hp, cooldown, windup, strafeDir, grace }) =>
        ({ x, z, hp, cooldown, windup, strafeDir, grace })),
      playerShots: s.bullets.filter(b => b.player).length, enemyShots: s.bullets.filter(b => !b.player).length,
      projectiles: s.bullets.map(({ x, z, vx, vz, life, player }) => ({ x, z, vx, vz, life, owner: player ? 'player' : 'enemy' })),
      worldSeconds, activeSeconds: s.tick * TRACE_DT, outcome: s.outcome?.kind ?? null };
  }
  const samples = [sample()];
  for (const input of inputs) {
    const result = game.tick(input);
    worldSeconds += game.snapshot().scale * TRACE_DT;
    samples.push(sample());
    if (result) break;
  }
  return { samples, outcome: game.snapshot().outcome };
}

const differentPosition = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.z - b.z) > 0.02;
// Both lifetimes are remaining seconds on the same simulated clock. Allow
// one microsecond for floating-point noise, not a full simulation tick.
const PROJECTILE_LIFE_TOLERANCE = 1e-6;
const changed = {
  movement: (a: TraceSample, b: TraceSample) => differentPosition(a.player, b.player),
  wave: (a: TraceSample, b: TraceSample) => a.wave !== b.wave,
  firing: (a: TraceSample, b: TraceSample) => a.player.ammo !== b.player.ammo || a.playerShots !== b.playerShots,
  enemies: (a: TraceSample, b: TraceSample) => a.enemies.length !== b.enemies.length || a.enemies.some((e, i) =>
    e.hp !== b.enemies[i].hp || differentPosition(e, b.enemies[i])) || a.enemyShots !== b.enemyShots,
  outcome: (a: TraceSample, b: TraceSample) => a.kills !== b.kills || a.player.hp !== b.player.hp || a.outcome !== b.outcome,
  worldClock: (a: TraceSample, b: TraceSample) => Math.abs(a.worldSeconds - b.worldSeconds) > TRACE_DT,
};

export function compareLevelOneTraces(browser: readonly TraceSample[], prototype: readonly TraceSample[]) {
  const overlap = Math.min(browser.length, prototype.length);
  const firstByDomain: Partial<Record<keyof typeof changed, number>> = {};
  let firstProjectileDifference: number | null = null;
  for (let i = 0; i < overlap; i++) {
    if (browser[i].tick !== i || prototype[i].tick !== i) throw new Error('Trace samples must align by tick');
    for (const domain of Object.keys(changed) as Array<keyof typeof changed>) {
      if (firstByDomain[domain] === undefined && changed[domain](browser[i], prototype[i])) firstByDomain[domain] = i;
    }
    const a = browser[i].projectiles, b = prototype[i].projectiles;
    if (firstProjectileDifference === null && (a.length !== b.length || a.some((shot, j) =>
      shot.owner !== b[j].owner || differentPosition(shot, b[j]) || Math.hypot(shot.vx - b[j].vx, shot.vz - b[j].vz) > 0.02 ||
      Math.abs(shot.life - b[j].life) > PROJECTILE_LIFE_TOLERANCE))) {
      firstProjectileDifference = i;
    }
  }
  const first = Math.min(...Object.values(firstByDomain));
  const firstMaterial = Math.min(first, firstProjectileDifference ?? Infinity);
  const sameExtent = browser.length === prototype.length;
  const result = Number.isFinite(firstMaterial) ? 'material divergence observed in this trace'
    : !sameExtent || overlap === 0 ? 'comparison incomplete: no material divergence in overlapping samples'
    : 'no material divergence observed in this trace';
  return { result, sampleCounts: { browser: browser.length, prototype: prototype.length }, sameExtent,
    firstUnpairedTick: sameExtent ? null : overlap,
    overlap, firstByDomain, firstProjectileDifference, first: Number.isFinite(first) ? first : null,
    firstMaterialDifference: Number.isFinite(firstMaterial) ? firstMaterial : null,
    checkpoints: [...new Set([0, 60, 95, 175, 199, 200, 250, 313, 320, 321,
      ...Object.values(firstByDomain).flatMap(tick => [tick - 1, tick]),
      ...(firstProjectileDifference === null ? [] : [firstProjectileDifference - 1, firstProjectileDifference]), overlap - 1])]
      .filter(tick => tick >= 0 && tick < overlap).sort((a, b) => a - b)
      .map(tick => ({ tick, browser: browser[tick], prototype: prototype[tick] })),
    terminal: { browser: browser.at(-1), prototype: prototype.at(-1) } };
}
