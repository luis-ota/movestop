import { createLevelOneScheduler, type ObserveLevelOneTick } from './level-one-scheduler';

/** Offline ingress harness. No timers, transport, credentials or real sessions. */
export function createLevelOneIngress(observeTick?: ObserveLevelOneTick) {
  const scheduler = createLevelOneScheduler(observeTick);
  const owners = new Map<number, symbol>();
  let nowUs = 0;

  function settle() {
    const settled = scheduler.pump(nowUs);
    for (const result of settled) owners.delete(result.id);
    return settled;
  }

  return {
    /** Test clock only. Delaying dispatch can model a stalled loop. */
    advanceBy(us: number) {
      if (!Number.isSafeInteger(us) || us < 0 || !Number.isSafeInteger(nowUs + us)) {
        throw new RangeError('Invalid synthetic clock advance');
      }
      nowUs += us;
    },
    flush: settle,
    inspect: scheduler.inspect, // The test driver—not a connection—can inspect all slots.
    connect() {
      const identity = Symbol(); // Bound to these methods, never supplied by an intent.
      let closed = false;
      const ownedAttempt = () => [...owners].find(([, owner]) => owner === identity)?.[0];
      // `settled` is a harness observation of all due results, not a reply to
      // a client. No results or closed connection identities are retained.
      return {
        admit() {
          const settled = settle();
          const existing = ownedAttempt();
          if (closed) return { status: 'closed', id: null, settled } as const;
          if (existing !== undefined) return { status: 'already-active', id: existing, settled } as const;
          const id = scheduler.admit();
          if (id === null) return { status: 'full', id: null, settled } as const;
          owners.set(id, identity);
          return { status: 'admitted', id, settled } as const;
        },
        offer(id: number, tick: number, intent: unknown) {
          // At a tie, settle the due tick first. Terminal outcomes and lag
          // aborts also take precedence over this ingress event.
          const settled = settle();
          const owner = owners.get(id);
          const status = closed ? 'closed' : owner === undefined ? 'inactive'
            : owner !== identity ? 'wrong-owner' : scheduler.offer(id, tick, intent);
          return { status, settled };
        },
        disconnect() {
          const settled = settle();
          const id = ownedAttempt();
          closed = true;
          if (id === undefined) return { settled, disconnected: null };
          owners.delete(id);
          return { settled, disconnected: scheduler.disconnect(id) };
        },
      };
    },
  };
}
