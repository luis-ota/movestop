import { createLevelOneExperiment, LEVEL_ONE_EXPERIMENT, type LevelOneIntent } from '../../src/game/headless-level-one';
import { analogMoveVector, type Point } from '../../src/game/movement';

export const TRACE_DT = 1 / LEVEL_ONE_EXPERIMENT.tickRate;
export const TRACE_CAP = 800;
export const COMBAT_SEED = LEVEL_ONE_EXPERIMENT.seed ^ 0xa168;

export interface TraceSample {
  tick: number;
  wave: number;
  kills: number;
  player: Point & { hp: number; ammo: number };
  enemies: Array<Point & { hp: number; cooldown: number; windup: number }>;
  playerShots: number;
  enemyShots: number;
  worldSeconds: number;
  activeSeconds: number;
  outcome: string | null;
}

/** Author the trace once against the prototype; never regenerate inputs from browser state. */
export function canonicalLevelOneTrace(): ReadonlyArray<Readonly<LevelOneIntent>> {
  const game = createLevelOneExperiment();
  const inputs: Readonly<LevelOneIntent>[] = [];
  for (let tick = 0; tick < TRACE_CAP; tick++) {
    const state = game.snapshot();
    const target = state.enemies.find(enemy => enemy.hp > 0);
    const x = target ? target.x - state.player.x : 0;
    const z = target ? target.z - state.player.z : 0;
    const range = Math.hypot(x, z);
    const [moveX, moveZ] = !target ? [0, 0] : tick < 95 ? [0, -1] : state.kills < 3 ? [x, z]
      : state.player.z <= 3 ? [0, 1] : state.player.x >= -3 ? [-1, 0] : [x, z];
    const move = analogMoveVector(moveX, moveZ);
    const input = Object.freeze({ moveX: move.x, moveZ: move.z,
      aimX: range > 0.001 ? x / range : 0, aimZ: range > 0.001 ? z / range : -1,
      fire: tick >= 95 && range > 0.8 && range < 2.5 });
    inputs.push(input);
    if (game.tick(input)) break;
  }
  return Object.freeze(inputs);
}

export function replayPrototype(inputs: ReadonlyArray<Readonly<LevelOneIntent>>): TraceSample[] {
  const game = createLevelOneExperiment();
  let worldSeconds = 0;
  function sample(): TraceSample {
    const s = game.snapshot();
    const { x, z, hp, ammo } = s.player;
    return { tick: s.tick, wave: s.wave, kills: s.kills, player: { x, z, hp, ammo },
      enemies: s.enemies.filter(e => e.hp > 0).map(({ x, z, hp, cooldown, windup }) => ({ x, z, hp, cooldown, windup })),
      playerShots: s.bullets.filter(b => b.player).length, enemyShots: s.bullets.filter(b => !b.player).length,
      worldSeconds, activeSeconds: s.tick * TRACE_DT, outcome: s.outcome?.kind ?? null };
  }
  const samples = [sample()];
  for (const input of inputs) {
    const result = game.tick(input);
    worldSeconds += game.snapshot().scale * TRACE_DT;
    samples.push(sample());
    if (result) break;
  }
  return samples;
}

const differentPosition = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.z - b.z) > 0.02;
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
  for (let i = 0; i < overlap; i++) {
    if (browser[i].tick !== i || prototype[i].tick !== i) throw new Error('Trace samples must align by tick');
    for (const domain of Object.keys(changed) as Array<keyof typeof changed>) {
      if (firstByDomain[domain] === undefined && changed[domain](browser[i], prototype[i])) firstByDomain[domain] = i;
    }
  }
  const first = Math.min(...Object.values(firstByDomain));
  return { overlap, firstByDomain, first: Number.isFinite(first) ? first : null,
    checkpoints: [...new Set([0, 60, 95, 175, 250, 313, ...Object.values(firstByDomain), overlap - 1])]
      .filter(tick => tick >= 0 && tick < overlap).sort((a, b) => a - b)
      .map(tick => ({ tick, browser: browser[tick], prototype: prototype[tick] })),
    terminal: { browser: browser.at(-1), prototype: prototype.at(-1) } };
}
