import { createLevelOneExperiment, type LevelOneIntent, type LevelOneOutcome } from '../../src/game/headless-level-one';
import { LEVEL_ONE_SCORE_RULES, projectLevelOneScore } from '../../src/game/ranked-level-one-score';

export const ATTEMPT_LIMITS = Object.freeze({ slots: 4, queuedTicks: 4, catchUpTicks: 2, missingTicks: 2 });
const NEUTRAL: Readonly<LevelOneIntent> = Object.freeze({ moveX: 0, moveZ: 0, aimX: 0, aimZ: 0, fire: false });
type Attempt = {
  game: ReturnType<typeof createLevelOneExperiment>;
  startedAtUs: number;
  ticks: number;
  missing: number;
  queue: Map<number, Readonly<LevelOneIntent>>;
};
type AbortReason = 'disconnect' | 'clock-lag' | 'missing-input';
type Result = { id: number; ticks: number; verdict: LevelOneOutcome['kind'] | AbortReason;
  score: ReturnType<typeof projectLevelOneScore> };
export type ObserveLevelOneTick = (id: number, snapshot: ReturnType<Attempt['game']['snapshot']>) => void;

function normalizedIntent(raw: unknown): Readonly<LevelOneIntent> | null {
  if (!raw || typeof raw !== 'object') return null;
  const { moveX, moveZ, aimX, aimZ, fire } = raw as Partial<LevelOneIntent>;
  const axis = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= 1;
  if (!axis(moveX) || !axis(moveZ) || !axis(aimX) || !axis(aimZ) || typeof fire !== 'boolean' ||
      Math.hypot(moveX, moveZ) > 1 + 1e-12 || Math.hypot(aimX, aimZ) > 1 + 1e-12) return null;
  // Copy exactly the intent fields; no timestamps, rules, verdicts or score claims.
  return { moveX, moveZ, aimX, aimZ, fire };
}

/** Test-only scheduler; its caller owns the monotonic clock and connection lifecycle. */
export function createLevelOneScheduler(observeTick?: ObserveLevelOneTick) {
  const active = new Map<number, Attempt>();
  let nextId = 1;
  let nowUs = 0;

  function finish(id: number, a: Attempt, verdict: Result['verdict'], outcome: LevelOneOutcome | null = null): Result {
    active.delete(id); // Releases simulator and queue. Results are returned once, not retained.
    return { id, ticks: a.ticks, verdict, score: projectLevelOneScore(outcome) };
  }

  return {
    admit(): number | null {
      if (active.size >= ATTEMPT_LIMITS.slots || !Number.isSafeInteger(nextId)) return null;
      const id = nextId++;
      active.set(id, { game: createLevelOneExperiment(), startedAtUs: nowUs, ticks: 0, missing: 0, queue: new Map() });
      return id;
    },
    inspect(id: number) {
      const a = active.get(id);
      return a ? { ticks: a.ticks, queued: a.queue.size } : null;
    },
    offer(id: number, tick: number, raw: unknown) {
      const a = active.get(id);
      if (!a) return 'inactive';
      if (!Number.isSafeInteger(tick) || tick < 1) return 'invalid';
      if (tick <= a.ticks) return 'late';
      if (tick > Math.min(a.ticks + ATTEMPT_LIMITS.queuedTicks, LEVEL_ONE_SCORE_RULES.maxTicks)) return 'ahead';
      if (a.queue.has(tick)) return 'duplicate'; // First accepted input wins, even if a later one differs.
      const input = normalizedIntent(raw);
      if (!input) return 'invalid';
      a.queue.set(tick, input);
      return 'accepted';
    },
    disconnect(id: number): Result | null {
      const a = active.get(id);
      return a ? finish(id, a, 'disconnect') : null;
    },
    pump(serverTimeUs: number): Result[] {
      // Monotonic integer microseconds are synthetic in this experiment. Reject
      // backwards/unsafe observations before touching any attempt state.
      if (!Number.isSafeInteger(serverTimeUs) || serverTimeUs < nowUs) throw new RangeError('Invalid server clock');
      nowUs = serverTimeUs;
      const results: Result[] = [];
      for (const [id, a] of active) {
        const due = Number(BigInt(nowUs - a.startedAtUs) * BigInt(LEVEL_ONE_SCORE_RULES.tickRate) / 1_000_000n) - a.ticks;
        if (due > ATTEMPT_LIMITS.catchUpTicks) {
          results.push(finish(id, a, 'clock-lag'));
          continue;
        }
        for (let i = 0; i < due; i++) {
          const tick = a.ticks + 1;
          const input = a.queue.get(tick);
          a.queue.delete(tick);
          a.missing = input ? 0 : a.missing + 1;
          if (a.missing > ATTEMPT_LIMITS.missingTicks) {
            results.push(finish(id, a, 'missing-input'));
            break;
          }
          a.ticks = tick;
          const outcome = a.game.tick(input ?? NEUTRAL);
          observeTick?.(id, a.game.snapshot());
          if (outcome) {
            results.push(finish(id, a, outcome.kind, outcome));
            break;
          }
        }
      }
      return results;
    },
  };
}
