import { createLevelOneExperiment, type LevelOneIntent } from '../../src/game/headless-level-one';

export const LEVEL_ONE_LOAD_LIMITS = Object.freeze({ attempts: 8, ticks: 800, rounds: 3 });
type Inputs = readonly Readonly<LevelOneIntent>[];

export function interleaveLevelOne(inputs: readonly Inputs[], observe?: (tick: number) => void) {
  if (!inputs.length || inputs.length > LEVEL_ONE_LOAD_LIMITS.attempts ||
      inputs.some(trace => !trace.length || trace.length > LEVEL_ONE_LOAD_LIMITS.ticks)) {
    throw new RangeError('Attempt count or input length exceeds offline workload bounds');
  }
  const attempts = inputs.map(trace => ({ trace, game: createLevelOneExperiment(), stopped: false, ticks: 0,
    digest: new Bun.CryptoHasher('sha256') }));
  const rounds: number[] = [];
  const cpu = process.cpuUsage();
  const start = performance.now();
  for (let tick = 0; tick < Math.max(...inputs.map(trace => trace.length)); tick++) {
    const begin = performance.now();
    for (const attempt of attempts) {
      if (attempt.stopped || tick >= attempt.trace.length) continue;
      attempt.stopped = attempt.game.tick(attempt.trace[tick]) !== null;
      attempt.ticks++;
    }
    rounds.push(performance.now() - begin);
    // Keep checkpoint work separate from the per-round simulation samples.
    for (const attempt of attempts) {
      if (attempt.ticks === tick + 1 && (tick + 1) % 30 === 0) {
        attempt.digest.update(JSON.stringify(attempt.game.snapshot()));
      }
    }
    observe?.(tick + 1);
    if (performance.now() - start > 8_000) throw new Error('Offline workload exceeded its wall-time guard');
    if (attempts.every(attempt => attempt.stopped || attempt.ticks === attempt.trace.length)) break;
  }
  return { cpuUs: process.cpuUsage(cpu), wallMs: performance.now() - start, rounds,
    results: attempts.map(({ game, ticks, digest }) => {
      const snapshot = game.snapshot();
      return { ticks, outcome: snapshot.outcome, digest: digest.update(JSON.stringify(snapshot)).digest('hex') };
    }) };
}
