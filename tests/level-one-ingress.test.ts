import { expect, test } from 'bun:test';
import { createLevelOneExperiment } from '../src/game/headless-level-one';
import { LEVEL_ONE_SCORE_RULES } from '../src/game/ranked-level-one-score';
import { deathApproachIntent } from './support/level-one-death';
import { createLevelOneIngress } from './support/level-one-ingress';
import { ATTEMPT_LIMITS } from './support/level-one-scheduler';

const neutral = { moveX: 0, moveZ: 0, aimX: 0, aimZ: -1, fire: false };
const deadline = (tick: number) => Math.ceil(tick * 1_000_000 / LEVEL_ONE_SCORE_RULES.tickRate);

test('ingress one microsecond before a deadline queues input; a tied tick is already late', () => {
  const host = createLevelOneIngress();
  const connection = host.connect();
  const id = connection.admit().id!;
  host.advanceBy(deadline(1) - 1);
  expect(connection.offer(id, 1, { ...neutral, clientTimeUs: deadline(9000), elapsedMs: 1, stars: 3 }))
    .toEqual({ status: 'accepted', settled: [] });
  expect(host.inspect(id)).toEqual({ ticks: 0, queued: 1 });
  host.advanceBy(1);
  expect(connection.offer(id, 1, neutral)).toEqual({ status: 'late', settled: [] });
  expect(host.inspect(id)).toEqual({ ticks: 1, queued: 0 });
  expect(connection.offer(id, 2, neutral).status).toBe('accepted');
  expect(host.flush()).toEqual([]);
  expect(host.inspect(id)).toEqual({ ticks: 1, queued: 1 });
});

test('opaque connection ownership isolates attempts and stale IDs after disconnect', () => {
  const host = createLevelOneIngress();
  const first = host.connect(), second = host.connect();
  const a = first.admit().id!, b = second.admit().id!;
  expect(first.admit()).toEqual({ status: 'already-active', id: a, settled: [] });
  expect(second.offer(a, 1, neutral).status).toBe('wrong-owner');
  expect(first.offer(b, 1, neutral).status).toBe('wrong-owner');
  expect(host.inspect(a)?.queued).toBe(0);
  expect(first.disconnect()).toEqual({ settled: [], disconnected: { id: a, ticks: 0, verdict: 'disconnect', score: null } });
  expect(first.disconnect()).toEqual({ settled: [], disconnected: null });
  expect(first.offer(b, 1, neutral).status).toBe('closed');
  expect(first.admit().status).toBe('closed');
  expect(second.offer(a, 1, neutral).status).toBe('inactive');
  expect(host.connect().admit().id).toBeGreaterThan(b);
});

test('stalled ingress aborts before handling the event and releases bounded slots and queues', () => {
  const host = createLevelOneIngress();
  const slots = Array.from({ length: ATTEMPT_LIMITS.slots }, () => {
    const connection = host.connect();
    return { connection, id: connection.admit().id! };
  });
  const waiting = host.connect();
  expect(waiting.admit().status).toBe('full');
  const { connection, id } = slots[0];
  expect(connection.offer(id, 1, { ...neutral, aimX: NaN }).status).toBe('invalid');
  for (const tick of [4, 2, 1, 3]) expect(connection.offer(id, tick, neutral).status).toBe('accepted');
  expect(connection.offer(id, 1, { ...neutral, fire: true }).status).toBe('duplicate');
  expect(connection.offer(id, 5, neutral).status).toBe('ahead');
  expect(host.inspect(id)?.queued).toBe(ATTEMPT_LIMITS.queuedTicks);
  expect(() => host.advanceBy(-1)).toThrow(RangeError);
  host.advanceBy(deadline(3));
  const settled = slots.map(({ id }) => ({ id, ticks: 0, verdict: 'clock-lag' as const, score: null }));
  expect(connection.disconnect()).toEqual({ settled, disconnected: null });
  expect(host.flush()).toEqual([]);
  expect(waiting.admit()).toEqual({ status: 'admitted', id: 5, settled: [] });
  expect(waiting.offer(id, 1, neutral).status).toBe('inactive');
});

test('a missing-input abort already due at ingress cannot be rescued by a tied input', () => {
  const host = createLevelOneIngress();
  const connection = host.connect();
  const id = connection.admit().id!;
  host.advanceBy(deadline(2));
  expect(host.flush()).toEqual([]);
  host.advanceBy(deadline(3) - deadline(2));
  expect(connection.offer(id, 3, neutral)).toEqual({ status: 'inactive',
    settled: [{ id, ticks: 2, verdict: 'missing-input', score: null }] });
  expect(connection.admit()).toEqual({ status: 'admitted', id: 2, settled: [] });
});

test('a real simulator defeat at the exact deadline takes precedence over disconnect', () => {
  const host = createLevelOneIngress();
  const connection = host.connect();
  const id = connection.admit().id!;
  const solo = createLevelOneExperiment();
  for (let i = 0; i < 390; i++) {
    const { player, enemies } = solo.snapshot();
    const input = deathApproachIntent(i, player, enemies.filter(enemy => enemy.hp > 0));
    expect(connection.offer(id, i + 1, input)).toEqual({ status: 'accepted', settled: [] });
    host.advanceBy(deadline(i + 1) - deadline(i));
    solo.tick(input);
  }
  expect(solo.snapshot().outcome).toEqual({ kind: 'death', ticks: 390 });
  expect(connection.disconnect()).toEqual({ settled: [{ id, ticks: 390, verdict: 'death', score: null }], disconnected: null });
  expect(host.inspect(id)).toBeNull();
  expect(host.flush()).toEqual([]);
});
