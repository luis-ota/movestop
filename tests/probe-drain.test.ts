import { describe, expect, test } from 'bun:test';
import { probeDrain } from '../scripts/probe-drain';
import type { ClientMessage, DuelPlayerSnapshot } from '../src/shared/duel';

type IO = Parameters<typeof probeDrain>[0];
type Receive = Parameters<IO['connect']>[1];
const wallStart = Date.parse('2026-12-02T12:00:00.000Z');
const quiet = { status: 200, ok: true, draining: false, rooms: 0, players: 0, connections: 0, uptime: 8_000 };

function fixture({ signalAt = 360_000, markerDelay = 500, closeAt = signalAt + 25_000,
  noSecondClose = false, noRecovery = false, unexpectedEnd = false, baseline = quiet,
  noSecondMatch = false, pauseAfter = Infinity, dirtyClose = false, wrongRoom = false,
  wrongMatchedRoom = false, duplicateIdentity = false, wrongPlayer = false, oneLive = false,
  buffered = false, blockHealthAt = Infinity, sourceSkew = 0, guestDeliveryLag = false,
  guestSourceGap = false } = {}) {
  let mono = 0;
  const events: Record<string, unknown>[] = [];
  const sent: [number, ClientMessage][] = [];
  const cleaned: number[] = [];
  const peers: { side: 0 | 1; receive: Receive; opened: boolean; closed: boolean; joined: boolean }[] = [];
  const players = ['alpha', 'beta'].map((id, side) => ({ id, side, alive: true }) as DuelPlayerSnapshot);
  const timers = new Map<() => void, number>();
  let started: number | undefined;
  let blocked!: () => void;
  const healthBlocked = new Promise<void>((resolve) => { blocked = resolve; });
  let healthAborted = false;

  function snapshot(peer: typeof peers[number], state: 'countdown' | 'live', source: number) {
    peer.receive({ kind: 'message', frame: { t: 'snapshot', tick: mono, serverTime: wallStart + source + sourceSkew, state,
      round: 1, score: [0, 0], stateTimer: 0, timeScale: 1, lastWinner: null, matchWinner: null,
      players: wrongPlayer && state === 'live' && peer.side === 1 ? [players[0], { ...players[1], id: 'outsider' }] : players,
      bullets: [] } });
  }

  function advance(ms: number) {
    mono += ms;
    for (const [callback, deadline] of timers) {
      if (mono >= deadline) { timers.delete(callback); callback(); }
    }
    for (const peer of peers) {
      const { side, receive } = peer;
      if (!peer.opened) { peer.opened = true; receive({ kind: 'open' }); }
      if (started === undefined || peer.closed || mono < started + 1_750) continue;
      if (mono >= closeAt && !(side === 1 && noSecondClose)) {
        peer.closed = true;
        if (unexpectedEnd) receive({ kind: 'message', frame: { t: 'end', winner: 'alpha', score: [0, 0], reason: 'private-forfeit' } });
        receive({ kind: 'close', code: dirtyClose ? 1006 : 1000, roomClosed: !dirtyClose });
      } else if (mono < pauseAfter && (!oneLive || side === 0 || mono === started + 1_750)) {
        const source = buffered && side === 1 && mono >= signalAt
          ? Math.min(signalAt - 1, signalAt - 225 + Math.floor((mono - signalAt) / 20)) : mono;
        const sinceSignal = Math.max(0, mono - signalAt);
        let lag = 0;
        if (side === 1 && guestDeliveryLag) lag = Math.min(900, Math.floor(sinceSignal / 5));
        if (side === 1 && guestSourceGap) lag = sinceSignal < 5_000 ? Math.min(1_900, Math.floor(sinceSignal / 2)) : -1_000;
        snapshot(peer, 'live', source - lag);
      }
    }
  }
  const io: IO = {
    now: () => ({ wall: wallStart + mono, mono }),
    signal: async () => mono >= signalAt + markerDelay ? wallStart + signalAt + sourceSkew : undefined,
    health: async (abort) => {
      if (mono >= blockHealthAt) {
        blocked();
        await new Promise<void>((resolve) => abort.addEventListener('abort', () => { healthAborted = true; resolve(); }, { once: true }));
      }
      return mono === 0 ? baseline
        : mono < signalAt ? { ...quiet, rooms: 1, players: 2, connections: 2 }
          : (mono < closeAt + 2_000 || noRecovery) ? { status: 502 }
            : { ...quiet, uptime: 40 };
    },
    schedule: (ms, callback) => {
      timers.set(callback, mono + ms);
      return () => { timers.delete(callback); };
    },
    connect: (side, receive) => {
      const peer = { side, receive, opened: false, closed: false, joined: false };
      peers.push(peer);
      return {
        send: (frame) => {
          sent.push([side, frame]);
          if (frame.t !== 'join' || peer.joined) return;
          const valid = side === 0 ? frame.create === true && frame.room === undefined
            : peers[0].joined && frame.create === undefined && frame.room === 'SECRET';
          if (!valid) { receive({ kind: 'message', frame: { t: 'error', code: 'BAD_JOIN', message: 'Fake rejected join' } }); return; }
          peer.joined = true;
          receive({ kind: 'message', frame: { t: 'welcome', room: side === 1 && wrongRoom ? 'WRONG1' : 'SECRET',
            side, id: players[side === 1 && duplicateIdentity ? 0 : side].id, name: 'Probe' } });
          if (side === 0 || noSecondMatch) return;
          started = mono;
          for (const p of peers) {
            p.receive({ kind: 'message', frame: { t: 'matched', room: p.side === 1 && wrongMatchedRoom ? 'WRONG1' : 'SECRET',
              side: p.side, opponent: 'Probe', tick: 0 } });
            snapshot(p, 'countdown', mono);
          }
        },
        close: () => { peer.closed = true; cleaned.push(side); },
      };
    },
    sleep: async (ms) => advance(ms),
    log: (event) => events.push(event),
  };
  return { io, events, sent, cleaned, peers, timers, advance, healthBlocked, healthAborted: () => healthAborted };
}

describe('controlled drain probe (no network)', () => {
  test('keeps exactly two private participants across a six-minute wait and a separate verification interval', async () => {
    const { io, events, sent, cleaned } = fixture();
    await probeDrain(io, 900_000);
    expect(sent.filter(([, frame]) => frame.t === 'join')).toEqual([
      [0, { t: 'join', create: true, name: 'Drain Probe A' }],
      [1, { t: 'join', room: 'SECRET', name: 'Drain Probe B' }],
    ]);
    expect(sent.every(([, frame]) => frame.t === 'ping' || frame.t === 'join')).toBe(true);
    expect(sent.filter(([, frame]) => frame.t === 'ping').length).toBeGreaterThan(50);
    expect(cleaned).toEqual([0, 1]);
    expect(events.find((e) => e.event === 'verification_started')).toMatchObject({
      oldSignalAt: '2026-12-02T12:06:00.000Z', preDrainMs: 357_500,
    });
    expect(events.filter((e) => e.event === 'ws_close')).toHaveLength(2);
    expect(events.filter((e) => e.event === 'ws_close').every(({ priorSourceAt, lastSourceAt }) =>
      priorSourceAt === '2026-12-02T12:06:24.500Z' && lastSourceAt === '2026-12-02T12:06:24.750Z')).toBe(true);
    expect(events.some((e) => e.event === 'public_health' && e.status === 502)).toBe(true);
    expect(events.at(-1)).toMatchObject({ event: 'probe_observations_complete', acceptance: 'requires independent container evidence' });
    expect(JSON.stringify(events)).not.toMatch(/SECRET|alpha|beta/);
  });

  test.each([
    ['pre-SIGTERM close even with later HTTP 200', { closeAt: 180_000 }, /closed before old SIGTERM/],
    ['no signal', { signalAt: Infinity }, /No old SIGTERM/],
    ['missing second match', { noSecondMatch: true }, /Two live private participants/],
    ['stale marker', { signalAt: 20_000, markerDelay: 6_250 }, /marker was early, stale/],
    ['marker before live duel', { signalAt: 250 }, /marker was early, stale/],
    ['proxy cutover closes early', { signalAt: 20_000, closeAt: 23_000 }, /unexpected close timing/],
    ['abnormal socket close', { signalAt: 20_000, dirtyClose: true }, /unexpected close timing/],
    ['only one close', { signalAt: 20_000, noSecondClose: true }, /Both server close frames/],
    ['frozen sockets', { signalAt: 20_000, pauseAfter: 30_000 }, /stopped advancing/],
    ['three-second server timestamp gap despite timely receipt', { signalAt: 20_000, guestSourceGap: true }, /source or receipt gap/],
    ['pre-signal buffered snapshots on one socket with advancing ticks', { signalAt: 20_000, buffered: true }, /stale server timestamp/],
    ['fresh receipt but stale source time at close', { signalAt: 20_000, sourceSkew: -1_000, guestDeliveryLag: true }, /Missing fresh post-SIGTERM frames/],
    ['future source timestamps', { sourceSkew: 1_001 }, /stale server timestamp/],
    ['wrong private welcome room', { wrongRoom: true }, /Unexpected private welcome/],
    ['wrong private matched room', { wrongMatchedRoom: true }, /Unexpected private match/],
    ['duplicate welcome identity', { duplicateIdentity: true }, /Unexpected private welcome/],
    ['wrong live snapshot participant', { wrongPlayer: true }, /did not identify both private participants/],
    ['only one live frame on the guest', { oneLive: true }, /stopped advancing on side 1/],
    ['fabricated result or forfeit', { signalAt: 20_000, unexpectedEnd: true }, /Unexpected result/],
    ['no readiness recovery', { signalAt: 20_000, noRecovery: true }, /readiness did not recover/],
  ] as const)('does not count %s as complete', async (_label, config, reason) => {
    const { io, events, cleaned } = fixture(config);
    await expect(probeDrain(io, 500_000)).rejects.toThrow(reason);
    expect(cleaned).toEqual([0, 1]);
    expect(events.some((e) => e.event === 'probe_observations_complete')).toBe(false);
    if ('unexpectedEnd' in config) {
      expect(events.filter((e) => e.event === 'end_frame')).toEqual([{ event: 'end_frame', side: 0, at: expect.any(String) }]);
      expect(JSON.stringify(events)).not.toMatch(/private-forfeit|alpha|score/);
    }
    if ('oneLive' in config) expect(events.some((e) => e.event === 'private_duel_ready')).toBe(false);
  });

  test.each([-1_000, 1_000])('accepts fresh source evidence with %i ms host clock skew', async (sourceSkew) => {
    const { io, events } = fixture({ signalAt: 20_000, sourceSkew });
    await probeDrain(io, 900_000);
    expect(events.at(-1)?.event).toBe('probe_observations_complete');
  });

  test('stalled socket triggers its watchdog while health remains pending', async () => {
    const f = fixture({ signalAt: 20_000, pauseAfter: 24_000, blockHealthAt: 24_000 });
    const result = probeDrain(f.io, 900_000);
    await f.healthBlocked;
    for (let i = 0; i < 16; i++) f.advance(250);
    await expect(result).rejects.toThrow(/stopped advancing/);
    expect(f.healthAborted()).toBe(true);
    expect(f.cleaned).toEqual([0, 1]);
    expect(f.timers.size).toBe(0);
  });

  test('operator cancellation aborts the in-flight health check and cleans up both sockets', async () => {
    const f = fixture({ blockHealthAt: 10_000 });
    const stop = new AbortController();
    const result = probeDrain(f.io, 900_000, stop.signal);
    await f.healthBlocked;
    stop.abort();
    await expect(result).rejects.toThrow(/Stopped by operator/);
    expect(f.healthAborted()).toBe(true);
    expect(f.cleaned).toEqual([0, 1]);
    expect(f.timers.size).toBe(0);
    expect(f.events.some((e) => e.event === 'probe_observations_complete')).toBe(false);
  });

  test('does not join anything if public traffic is already present', async () => {
    const { io, peers } = fixture({ baseline: { ...quiet, connections: 1 } });
    await expect(probeDrain(io, 900_000)).rejects.toThrow('healthy and quiet');
    expect(peers).toHaveLength(0);
  });
});
