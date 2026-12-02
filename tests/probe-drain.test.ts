import { describe, expect, test } from 'bun:test';
import { probeDrain } from '../scripts/probe-drain';
import type { ClientMessage, DuelPlayerSnapshot } from '../src/shared/duel';

type IO = Parameters<typeof probeDrain>[0];
type Receive = Parameters<IO['connect']>[1];
const wallStart = Date.parse('2026-12-02T12:00:00.000Z');
const quiet = { status: 200, ok: true, draining: false, rooms: 0, players: 0, connections: 0, uptime: 8_000 };

function fixture({ signalAt = 360_000, markerDelay = 500, closeAt = signalAt + 25_000,
  noSecondClose = false, noRecovery = false, unexpectedEnd = false, baseline = quiet,
  noSecondMatch = false, pauseAfter = Infinity, dirtyClose = false } = {}) {
  let mono = 0;
  const events: Record<string, unknown>[] = [];
  const sent: [number, ClientMessage][] = [];
  const cleaned: number[] = [];
  const peers: { side: 0 | 1; receive: Receive; opened: boolean; closed: boolean }[] = [];
  const players = ['alpha', 'beta'].map((id) => ({ id, alive: true }) as DuelPlayerSnapshot);
  const io: IO = {
    now: () => ({ wall: wallStart + mono, mono }),
    signal: async () => mono >= signalAt + markerDelay ? wallStart + signalAt : undefined,
    health: async () => mono === 0 ? baseline
      : mono < signalAt ? { ...quiet, rooms: 1, players: 2, connections: 2 }
        : (mono < closeAt + 2_000 || noRecovery) ? { status: 502 }
          : { ...quiet, uptime: 40 },
    connect: (side, receive) => {
      peers.push({ side, receive, opened: false, closed: false });
      return {
        send: (frame) => sent.push([side, frame]),
        close: () => { cleaned.push(side); },
      };
    },
    sleep: async (ms) => {
      mono += ms;
      for (const peer of peers) {
        const { side, receive } = peer;
        if (!peer.opened) {
          peer.opened = true;
          receive({ kind: 'open' });
          receive({ kind: 'message', frame: { t: 'welcome', room: 'SECRET', side, id: players[side].id, name: 'Probe' } });
        }
        if (peers.length !== 2 || peer.closed || (side === 1 && noSecondMatch)) continue;
        if (mono === 500) receive({ kind: 'message', frame: { t: 'matched', room: 'SECRET', side, opponent: 'Probe', tick: 0 } });
        if (mono >= closeAt && !(side === 1 && noSecondClose)) {
          peer.closed = true;
          if (unexpectedEnd) receive({ kind: 'message', frame: { t: 'end', winner: 'alpha', score: [0, 0], reason: 'forfeit' } });
          receive({ kind: 'close', code: dirtyClose ? 1006 : 1000, roomClosed: !dirtyClose });
        } else if (mono < pauseAfter) {
          receive({ kind: 'message', frame: { t: 'snapshot', tick: mono, serverTime: mono, state: 'live',
            round: 1, score: [0, 0], stateTimer: 0, timeScale: 1, lastWinner: null, matchWinner: null, players, bullets: [] } });
        }
      }
    },
    log: (event) => events.push(event),
  };
  return { io, events, sent, cleaned, peers };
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
      oldSignalAt: '2026-12-02T12:06:00.000Z', preDrainMs: 359_250,
    });
    expect(events.filter((e) => e.event === 'ws_close')).toHaveLength(2);
    expect(events.some((e) => e.event === 'public_health' && e.status === 502)).toBe(true);
    expect(events.at(-1)).toMatchObject({ event: 'probe_observations_complete', acceptance: 'requires independent container evidence' });
    expect(JSON.stringify(events)).not.toContain('SECRET');
  });

  test.each([
    ['pre-SIGTERM close even with later HTTP 200', { closeAt: 180_000 }, /closed before old SIGTERM/],
    ['no signal', { signalAt: Infinity }, /No old SIGTERM/],
    ['missing second match', { noSecondMatch: true }, /Two live private participants/],
    ['stale marker', { signalAt: 20_000, markerDelay: 6_000 }, /marker was early, stale/],
    ['marker before live duel', { signalAt: 250 }, /marker was early, stale/],
    ['proxy cutover closes early', { signalAt: 20_000, closeAt: 23_000 }, /unexpected close timing/],
    ['abnormal socket close', { signalAt: 20_000, dirtyClose: true }, /unexpected close timing/],
    ['only one close', { signalAt: 20_000, noSecondClose: true }, /Both server close frames/],
    ['frozen sockets', { signalAt: 20_000, pauseAfter: 30_000 }, /stopped advancing/],
    ['fabricated result or forfeit', { signalAt: 20_000, unexpectedEnd: true }, /Unexpected result/],
    ['no readiness recovery', { signalAt: 20_000, noRecovery: true }, /readiness did not recover/],
  ] as const)('does not count %s as complete', async (_label, config, reason) => {
    const { io, events, cleaned } = fixture(config);
    await expect(probeDrain(io, 500_000)).rejects.toThrow(reason);
    expect(cleaned).toEqual([0, 1]);
    expect(events.some((e) => e.event === 'probe_observations_complete')).toBe(false);
    if ('unexpectedEnd' in config) expect(events.filter((e) => e.event === 'end_frame')).toHaveLength(2);
  });

  test('does not join anything if public traffic is already present', async () => {
    const { io, peers } = fixture({ baseline: { ...quiet, connections: 1 } });
    await expect(probeDrain(io, 900_000)).rejects.toThrow('healthy and quiet');
    expect(peers).toHaveLength(0);
  });
});
