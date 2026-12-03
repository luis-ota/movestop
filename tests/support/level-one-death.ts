import { createLevelOneExperiment, type LevelOneIntent } from '../../src/game/headless-level-one';

/** Author a no-fire approach once in the prototype; replay fixed intents in each consumer. */
export function levelOneDeathInputs(): readonly Readonly<LevelOneIntent>[] {
  const game = createLevelOneExperiment();
  const inputs: Readonly<LevelOneIntent>[] = [];
  for (let i = 0; i < 650; i++) {
    const { player, enemies } = game.snapshot();
    const dx = i < 130 ? 0 : enemies[0].x - player.x;
    const dz = i < 130 ? -1 : enemies[0].z - player.z;
    const scale = Math.max(1, Math.hypot(dx, dz));
    const input = Object.freeze({ moveX: dx / scale, moveZ: dz / scale, aimX: 0, aimZ: -1, fire: false });
    inputs.push(input);
    const outcome = game.tick(input);
    if (outcome) {
      if (outcome.kind !== 'death') throw new Error('Expected prototype death while authoring the failure trace');
      return Object.freeze(inputs);
    }
  }
  throw new Error('Prototype death trace exhausted its authoring budget');
}
