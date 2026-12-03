import type { LevelOneIntent } from '../../src/game/headless-level-one';
import type { TraceSample } from './level-one-trace';
import frozenInputs from '../fixtures/level-one-b29869c-no-fire.json';
import deathCandidate from '../fixtures/level-one-full-stick-death.json';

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

/** Full-stick prototype candidate; Chromium must independently observe lethal damage. */
export function levelOneDeathInputs(): readonly Readonly<LevelOneIntent>[] {
  return freezeNoFire(deathCandidate);
}

function freezeNoFire(inputs: readonly number[][]): readonly Readonly<LevelOneIntent>[] {
  return Object.freeze(inputs.map(([moveX, moveZ]) => Object.freeze({ moveX, moveZ, aimX: 0, aimZ: -1, fire: false })));
}
