import { clearEnemySight } from '../../src/game/enemy-steering';
import type { LevelOneIntent, LevelOneOutcome } from '../../src/game/headless-level-one';
import type { Box } from '../../src/game/movement';
import type { NavGrid } from '../../src/game/navigation';
import { projectLevelOneScore } from '../../src/game/ranked-level-one-score';
import type { TraceSample } from './level-one-trace';

export const COMPLETION_TRACE_CAP = 1800;
export const EMPTY_FIRE_TRACE = Object.freeze(Array.from({ length: 150 }, () =>
  Object.freeze({ moveX: 0, moveZ: 0, aimX: 0, aimZ: -1, fire: true })));
type Cover = Box & { kind: string };

/** Fixture-only controller; reads geometry and emits ordinary movement/aim/fire. */
export function completionIntent(state: TraceSample, boxes: readonly Cover[], nav: NavGrid): LevelOneIntent {
  const player = state.player;
  const idle = { moveX: 0, moveZ: 0, aimX: 0, aimZ: -1, fire: false };
  if (state.outcome || !state.enemies.length) return idle;
  const targets = state.enemies.map(enemy => ({ enemy, range: Math.hypot(enemy.x - player.x, enemy.z - player.z),
    see: clearEnemySight(boxes, player.x, player.z, enemy.x, enemy.z) }));
  targets.sort((a, b) => Number(b.see) - Number(a.see) || a.range - b.range);
  const { enemy, range, see } = targets[0];
  if (range < 0.001) return idle;
  const aimX = (enemy.x - player.x) / range, aimZ = (enemy.z - player.z) / range;
  // Navigate from the player toward the target, not with Game's enemy field.
  nav.update(boxes, enemy.x, enemy.z);
  const route = see ? null : nav.direction(boxes, player.x, player.z, 0.3, enemy.x, enemy.z);
  // Close to a reliable range so stationary aim remains useful with spread
  // and enemy movement. Keep world time advancing with a lateral strafe.
  const close = see && range <= 3.4;
  const moveX = close ? aimZ : route?.x ?? aimX;
  const moveZ = close ? -aimX : route?.z ?? aimZ;
  return { moveX, moveZ, aimX, aimZ, fire: close && player.ammo > 0 };
}

export function completionReport(browser: readonly TraceSample[], browserStars: number | null,
  prototype: readonly TraceSample[], prototypeOutcome: LevelOneOutcome | null) {
  function progress(samples: readonly TraceSample[]) {
    const end = samples.at(-1)!;
    return { verdict: end.outcome, lastTick: end.tick, terminalTick: end.outcome ? end.tick : null,
      firstKillTick: samples.find(sample => sample.kills > 0)?.tick ?? null,
      firstWaveTransitionTick: samples.find(sample => sample.wave > 1)?.tick ?? null,
      finalWave: end.wave, kills: end.kills, activeSeconds: end.activeSeconds, worldSeconds: end.worldSeconds };
  }
  const a = progress(browser), b = progress(prototype);
  // Use observed verdicts and their own tick indices, not world time or stars.
  const browserProjection = projectLevelOneScore({ kind: a.verdict ?? '', ticks: a.lastTick });
  const prototypeProjection = projectLevelOneScore({ kind: b.verdict ?? '', ticks: b.lastTick });
  return {
    verdictAgreement: a.verdict === null || b.verdict === null ? 'not comparable: missing terminal verdict'
      : a.verdict === b.verdict ? 'same terminal verdict' : 'different terminal verdicts',
    terminalTickDelta: a.terminalTick === null || b.terminalTick === null ? null : a.terminalTick - b.terminalTick,
    scoring: 'not comparable: browser world time and prototype active ticks use different scoring clocks',
    rankedProjection: {
      browser: browserProjection, prototype: prototypeProjection,
      agreement: !browserProjection || !prototypeProjection ? 'not comparable: missing projected clear score'
        : browserProjection.elapsedMs === prototypeProjection.elapsedMs && browserProjection.stars === prototypeProjection.stars
          ? 'same projected score' : 'different projected scores',
    },
    browser: { ...a, starsFromWorldTime: a.verdict === 'clear' ? browserStars : null },
    prototype: { ...b, elapsedMsFromTicks: prototypeOutcome?.kind === 'clear' ? prototypeOutcome.elapsedMs : null,
      starsFromTicks: prototypeOutcome?.kind === 'clear' ? prototypeOutcome.stars : null },
  };
}
