import { expect, test } from 'bun:test';
import { fileURLToPath } from 'node:url';
import { captureProcessReplayInputs, directReplayBaseline } from './support/level-one-process-replay';

test('two fresh Bun processes replay the same Level 1 ingress checkpoints and terminal results', () => {
  const inputs = captureProcessReplayInputs();
  const baseline = directReplayBaseline(inputs);
  expect(baseline.map(attempt => attempt.result)).toEqual([
    { id: 1, ticks: 661, verdict: 'clear', score: { ruleset: 'level-one-active-ticks-v1', elapsedMs: 11017, stars: 3 } },
    { id: 2, ticks: 390, verdict: 'death', score: null },
  ]);
  expect(baseline.map(({ checkpoints }) => checkpoints.map(({ tick }) => tick))).toEqual([
    [...Array.from({ length: 22 }, (_, i) => (i + 1) * 30), 661],
    Array.from({ length: 13 }, (_, i) => (i + 1) * 30),
  ]);
  const payload = Buffer.from(JSON.stringify(inputs));
  expect(payload.length).toBeLessThan(256 * 1024);
  const child = fileURLToPath(new URL('./support/level-one-process-child.ts', import.meta.url));
  function replayInFreshProcess() {
    const run = Bun.spawnSync([process.execPath, '--no-env-file', child], {
      env: {}, stdin: payload, stdout: 'pipe', stderr: 'pipe',
      timeout: 3_000, killSignal: 'SIGKILL', maxBuffer: 64 * 1024,
    });
    expect(run.exitCode, run.stderr.toString()).toBe(0);
    return JSON.parse(run.stdout.toString()) as typeof baseline;
  }
  const first = replayInFreshProcess();
  const second = replayInFreshProcess();
  expect(second).toEqual(first);
  expect(first).toEqual(baseline);
}, 8_000);
