import { expect, it } from 'bun:test';
import { ResultQueue } from '../server/leaderboard/result-queue';
import type { RankedMatch } from '../server/leaderboard/store';

function match(id: string): RankedMatch {
  return { id, startedAt: 1, completedAt: 2, winner: { session: 'one', skin: 'skin-oni' },
    loser: { session: 'two', skin: 'skin-kitsune' } };
}

function fixture(write: (value: RankedMatch) => Promise<boolean>) {
  let now = 0;
  let job: { fn: () => void; when: number } | null = null;
  const events: string[] = [];
  const schedule = ((fn: () => void, ms: number) => {
    expect(job).toBeNull();
    job = { fn, when: now + ms };
    return 1;
  }) as unknown as typeof setTimeout;
  const queue = new ResultQueue(write, event => events.push(event), () => now, schedule);
  return { queue, events, next: () => job?.when, async advance(at: number) {
    now = at;
    if (job && now >= job.when) {
      const { fn } = job;
      job = null;
      fn();
    }
    for (let i = 0; i < 10; i++) await Promise.resolve();
  } };
}

it('buffers a full wave without blocking results or running more than two writes', async () => {
  const active: Array<() => void> = [];
  const written = new Set<string>();
  const { queue, advance, events } = fixture(value => new Promise(resolve => {
    expect(written.has(value.id)).toBe(false);
    written.add(value.id);
    active.push(() => resolve(true));
    expect(active.length).toBeLessThanOrEqual(2);
  }));
  for (let i = 0; i < 200; i++) queue.enqueue(match(`wave-${i}`));
  queue.enqueue(match('wave-0'));
  expect(written.size).toBe(0);
  for (let i = 0; i < 100; i++) {
    await advance(i);
    expect(active).toHaveLength(2);
    active.splice(0).forEach(done => done());
    await advance(i);
  }
  expect(written.size).toBe(200);
  expect(await queue.flush(1)).toBe(0);
  expect(events).toEqual([]);
});

it('backs off automatically, recovers and retries an ambiguous commit with the same ID and payload', async () => {
  const value = match('ambiguous');
  const committed = new Set<string>();
  const calls: RankedMatch[] = [];
  const { queue, advance, next, events } = fixture(async pending => {
    calls.push(pending);
    if (calls.length === 1) throw new Error('database unreachable');
    if (calls.length === 2) {
      committed.add(pending.id);
      throw new Error('connection lost after commit');
    }
    if (committed.has(pending.id)) return false;
    committed.add(pending.id);
    return true;
  });
  queue.enqueue(value);
  await advance(0);
  expect(next()).toBe(250);
  await advance(249);
  expect(calls).toHaveLength(1);
  await advance(250);
  expect(next()).toBe(750);
  await advance(750);
  expect(calls).toEqual([value, value, value]);
  expect(committed.size).toBe(1);
  expect(events).toEqual(['retry', 'retry']);
  expect(await queue.flush(1)).toBe(0);
});

it('reports bounded overflow and expiry; never claims pending memory survives restart', async () => {
  const old = fixture(async () => { throw new Error('still offline'); });
  for (let i = 0; i < 2_049; i++) old.queue.enqueue(match(String(i)));
  await old.advance(0);
  expect(old.events[0]).toBe('capacity');
  expect(await old.queue.flush(1)).toBe(2_048);
  const fresh = fixture(async () => { throw new Error('a fresh process must not replay volatile work'); });
  expect(fresh.next()).toBeUndefined();
  expect(await fresh.queue.flush(1)).toBe(0);
  await old.advance(3_600_000);
  expect(old.events.filter(event => event === 'expired')).toHaveLength(2_048);
  expect(await old.queue.flush(1)).toBe(0);
});
