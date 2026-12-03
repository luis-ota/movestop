import { expect, test } from 'bun:test';
import { fileURLToPath } from 'node:url';
import { ATTEMPT_LIMITS } from './support/level-one-scheduler';

test('a disposable Level 1 clock trial enforces scripted boundaries and fails closed after a real stall', () => {
  const child = fileURLToPath(new URL('./support/level-one-clock-child.ts', import.meta.url));
  const run = Bun.spawnSync([process.execPath, '--no-env-file', child], {
    env: {}, stdin: 'ignore', stdout: 'pipe', stderr: 'pipe',
    timeout: 3_000, killSignal: 'SIGKILL', maxBuffer: 16 * 1024,
  });
  expect(run.exitCode, run.stderr.toString()).toBe(0);
  const report = JSON.parse(run.stdout.toString());
  expect(report.scripted).toEqual({ early: 'accepted', tied: 'late', ticks: 1 });
  expect(report.stall).toMatchObject({ aborted: ATTEMPT_LIMITS.slots, scores: Array(ATTEMPT_LIMITS.slots).fill(null),
    reused: ATTEMPT_LIMITS.slots, measurements: { callbacksBeforeIngress: 6, eventUs: expect.any(Number) } });
}, 5_000);
