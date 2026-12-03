import assert from 'node:assert/strict';
import { LEVEL_ONE_SCORE_RULES } from '../../src/game/ranked-level-one-score';
import { createLevelOneIngress } from './level-one-ingress';
import { ATTEMPT_LIMITS } from './level-one-scheduler';

const neutral = { moveX: 0, moveZ: 0, aimX: 0, aimZ: -1, fire: false };
const firstDeadlineUs = Math.ceil(1_000_000 / LEVEL_ONE_SCORE_RULES.tickRate);

function scriptedBoundary() {
  const host = createLevelOneIngress();
  const connection = host.connect();
  const id = connection.admit().id!;
  host.advanceBy(firstDeadlineUs - 1);
  const early = connection.offer(id, 1, neutral);
  host.advanceBy(1);
  const tied = connection.offer(id, 1, neutral);
  assert.deepEqual(early, { status: 'accepted', settled: [] });
  assert.deepEqual(tied, { status: 'late', settled: [] });
  assert.deepEqual(host.inspect(id), { ticks: 1, queued: 0 });
  return { early: early.status, tied: tied.status, ticks: 1 };
}

async function elapsedClockStall() {
  const host = createLevelOneIngress();
  // Set up at logical time zero so admission/queue preparation is not measured.
  const slots = Array.from({ length: ATTEMPT_LIMITS.slots }, () => {
    const connection = host.connect();
    const id = connection.admit().id!;
    assert.notEqual(id, null);
    for (let tick = 1; tick <= ATTEMPT_LIMITS.queuedTicks; tick++) {
      assert.equal(connection.offer(id, tick, neutral).status, 'accepted');
    }
    return { id, connection };
  });
  assert.equal(host.connect().admit().status, 'full');

  const callbackCount = 6;
  const workPerCallback = 2_000;
  const stallMs = 65;
  let callbacks = 0;
  let checksum = 0;
  const start = process.hrtime.bigint();
  const elapsedUs = () => Number((process.hrtime.bigint() - start) / 1_000n);
  let eventUs = 0;
  let callbacksBeforeIngress = 0;
  const late = await new Promise<ReturnType<(typeof slots)[number]['connection']['offer']>>(resolve => {
    setTimeout(() => {
      eventUs = elapsedUs();
      callbacksBeforeIngress = callbacks;
      host.advanceBy(eventUs);
      resolve(slots[0].connection.offer(slots[0].id, 1, neutral));
    }, 0);
    for (let i = 0; i < callbackCount; i++) {
      queueMicrotask(() => {
        for (let j = 0; j < workPerCallback; j++) checksum = (checksum + ((j + i) & 7)) | 0;
        if (i === 2) Bun.sleepSync(stallMs); // Deliberately blocks this disposable loop across the lag budget.
        callbacks++;
      });
    }
  });

  // Assert on lifecycle and score, not on observed wall latency or CPU load.
  assert.equal(callbacksBeforeIngress, callbackCount);
  assert.deepEqual(late, { status: 'inactive', settled: slots.map(({ id }) => ({ id, ticks: 0, verdict: 'clock-lag', score: null })) });
  assert.ok(slots.every(({ id }) => host.inspect(id) === null));
  assert.deepEqual(host.flush(), []);
  const reusedSlots = slots.map(() => host.connect().admit().status);
  assert.ok(reusedSlots.every(status => status === 'admitted'));
  assert.equal(host.connect().admit().status, 'full');
  return { aborted: late.settled.length, scores: late.settled.map(result => result.score), reused: reusedSlots.length,
    measurements: { eventUs, callbacksBeforeIngress, workPerCallback, stallMs, checksum } };
}

console.log(JSON.stringify({ scripted: scriptedBoundary(), stall: await elapsedClockStall() }));
