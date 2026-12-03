import type { LevelOneIntent } from '../../src/game/headless-level-one';
import type { TraceSample } from './level-one-trace';
import frozenInputs from '../fixtures/level-one-b29869c-no-fire.json';
import fullStickInputs from '../fixtures/level-one-full-stick-death.json';

export const DEATH_AUTHOR_CAP = 650;

/** Approach a live gunner without firing; strafe when close to stay in motion. */
export function deathApproachIntent(tick: number, player: TraceSample['player'], enemies: TraceSample['enemies']): LevelOneIntent {
  const target = enemies[0];
  let x = tick < 95 || !target ? 0 : target.x - player.x;
  let z = tick < 95 || !target ? -1 : target.z - player.z;
  if (tick >= 95 && Math.hypot(x, z) < 1) [x, z] = [z, -x];
  const length = Math.hypot(x, z) || 1;
  return { moveX: x / length, moveZ: z / length, aimX: 0, aimZ: -1, fire: false };
}

export interface BrowserDefeatObservation {
  tick: number;
  source: 'enemy-projectile' | 'other';
}

export function assertBrowserProjectileDeath(samples: readonly TraceSample[], defeats: readonly BrowserDefeatObservation[]): void {
  const last = samples.at(-1);
  if (last?.outcome !== 'death' || last.player.hp !== 0) {
    throw new Error('Expected an observed browser death with zero HP');
  }
  if (defeats.length !== 1 || defeats[0].tick !== last.tick || defeats[0].source !== 'enemy-projectile') {
    throw new Error('Expected the lethal browser damage transition to come from an enemy projectile at the terminal tick');
  }
}

/** Commands authored at b29869c, before applying the browser's stick dead zone. */
export function historicalNoFireInputs(): readonly Readonly<LevelOneIntent>[] {
  return freezeNoFire(frozenInputs);
}

/** Former death candidate; the real browser observed friendly fire and no defeat. */
export function historicalFullStickInputs(): readonly Readonly<LevelOneIntent>[] {
  return freezeNoFire(fullStickInputs);
}

function freezeNoFire(inputs: readonly number[][]): readonly Readonly<LevelOneIntent>[] {
  return Object.freeze(inputs.map(([moveX, moveZ]) => Object.freeze({ moveX, moveZ, aimX: 0, aimZ: -1, fire: false })));
}
