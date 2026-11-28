import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test';
import {
  DuelClient,
  type DuelEndInfo,
  type DuelMatchInfo,
  type DuelStatus,
  type DuelWelcomeInfo,
} from '../src/multiplayer/duel-client';
import type { DuelEvent, DuelSnapshot } from '../src/shared/duel';

/*
 * Deterministic transport tests for DuelClient. Nothing here opens a socket or
 * listens on a port: WebSocket is replaced by an in-memory fake, and the timer
 * functions and performance.now() are driven by a manual clock.
 */

// ---------------------------------------------------------------------------
// Fake WebSocket
// ---------------------------------------------------------------------------

class FakeWebSocket {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;
  static instances: FakeWebSocket[] = [];

  readyState = FakeWebSocket.CONNECTING;
  sent: string[] = [];
  closeCalls: { code?: number; reason?: string }[] = [];
  onopen: ((event: unknown) => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  onclose: ((event: { code: number; reason: string }) => void) | null = null;

  constructor(readonly url: string) {
    FakeWebSocket.instances.push(this);
  }

  send(data: string): void {
    if (this.readyState !== FakeWebSocket.OPEN) throw new Error('socket is not open');
    this.sent.push(data);
  }

  close(code?: number, reason?: string): void {
    this.closeCalls.push({ code, reason });
    this.readyState = FakeWebSocket.CLOSED;
  }

  /** Simulates the browser firing `open`. */
  open(): void {
    this.readyState = FakeWebSocket.OPEN;
    this.onopen?.({});
  }

  /** Delivers a server message as JSON text. */
  receive(message: unknown): void {
    this.onmessage?.({ data: JSON.stringify(message) });
  }

  /** Delivers an arbitrary payload exactly as given (invalid JSON, binary, ...). */
  receiveRaw(data: unknown): void {
    this.onmessage?.({ data });
  }

  /** Simulates the server or network closing the socket. */
  remoteClose(code = 1006, reason = ''): void {
    this.readyState = FakeWebSocket.CLOSED;
    this.onclose?.({ code, reason });
  }

  /** Every frame sent so far, parsed back into objects. */
  messages(type?: string): Record<string, any>[] {
    const out: Record<string, any>[] = [];
    for (const raw of this.sent) {
      const msg = JSON.parse(raw) as Record<string, any>;
      if (type === undefined || msg.t === type) out.push(msg);
    }
    return out;
  }
}

// ---------------------------------------------------------------------------
// Manual clock: replaces setTimeout/setInterval and performance.now()
// ---------------------------------------------------------------------------

interface ScheduledTimer {
  at: number;
  every: number | null;
  fn: () => void;
}

class FakeClock {
  now = 0;
  private nextId = 1;
  private timers = new Map<number, ScheduledTimer>();

  setTimeout = (fn: () => void, ms = 0): number => this.schedule(fn, ms, null);
  setInterval = (fn: () => void, ms = 0): number => this.schedule(fn, ms, Math.max(0, ms));
  clearTimeout = (id: number): void => {
    this.timers.delete(id);
  };
  clearInterval = (id: number): void => {
    this.timers.delete(id);
  };

  pending(): number {
    return this.timers.size;
  }

  /** Runs every timer due up to `now + ms`, in order, then moves the clock there. */
  advance(ms: number): void {
    const target = this.now + ms;
    for (;;) {
      let nextId: number | null = null;
      let nextAt = Number.POSITIVE_INFINITY;
      for (const [id, timer] of this.timers) {
        if (timer.at <= target && timer.at < nextAt) {
          nextAt = timer.at;
          nextId = id;
        }
      }
      if (nextId === null) break;
      const timer = this.timers.get(nextId)!;
      this.now = nextAt;
      if (timer.every === null) this.timers.delete(nextId);
      else timer.at = nextAt + timer.every;
      timer.fn();
    }
    this.now = target;
  }

  private schedule(fn: () => void, ms: number, every: number | null): number {
    const id = this.nextId++;
    this.timers.set(id, { at: this.now + Math.max(0, ms), every, fn });
    return id;
  }
}

// ---------------------------------------------------------------------------
// Test environment
// ---------------------------------------------------------------------------

const realWebSocket = globalThis.WebSocket;
const realSetTimeout = globalThis.setTimeout;
const realClearTimeout = globalThis.clearTimeout;
const realSetInterval = globalThis.setInterval;
const realClearInterval = globalThis.clearInterval;

let clock: FakeClock;

beforeEach(() => {
  clock = new FakeClock();
  FakeWebSocket.instances = [];
  (globalThis as any).WebSocket = FakeWebSocket;
  (globalThis as any).setTimeout = clock.setTimeout;
  (globalThis as any).clearTimeout = clock.clearTimeout;
  (globalThis as any).setInterval = clock.setInterval;
  (globalThis as any).clearInterval = clock.clearInterval;
  spyOn(performance, 'now').mockImplementation(() => clock.now);
});

afterEach(() => {
  mock.restore();
  (globalThis as any).WebSocket = realWebSocket;
  (globalThis as any).setTimeout = realSetTimeout;
  (globalThis as any).clearTimeout = realClearTimeout;
  (globalThis as any).setInterval = realSetInterval;
  (globalThis as any).clearInterval = realClearInterval;
});

/** Lets queued microtasks (action coalescing, firing) run. */
async function flush(): Promise<void> {
  for (let i = 0; i < 3; i += 1) await Promise.resolve();
}

interface Log {
  statuses: [DuelStatus, string | undefined][];
  welcomes: DuelWelcomeInfo[];
  queues: string[];
  matched: DuelMatchInfo[];
  snapshots: DuelSnapshot[];
  events: DuelEvent[];
  ends: DuelEndInfo[];
  errors: [string, string][];
  pongs: number[];
}

function makeClient(options: ConstructorParameters<typeof DuelClient>[2] = {}) {
  const log: Log = {
    statuses: [],
    welcomes: [],
    queues: [],
    matched: [],
    snapshots: [],
    events: [],
    ends: [],
    errors: [],
    pongs: [],
  };
  const client = new DuelClient(
    'ws://duel.test/ws',
    {
      onStatus: (status, detail) => log.statuses.push([status, detail]),
      onWelcome: (info) => log.welcomes.push(info),
      onQueue: (room) => log.queues.push(room),
      onMatched: (info) => log.matched.push(info),
      onSnapshot: (snap) => log.snapshots.push(snap),
      onEvent: (evt) => log.events.push(evt),
      onEnd: (info) => log.ends.push(info),
      onError: (code, message) => log.errors.push([code, message]),
      onPong: (rtt) => log.pongs.push(rtt),
    },
    options,
  );
  return { client, log };
}

function lastSocket(): FakeWebSocket {
  const ws = FakeWebSocket.instances[FakeWebSocket.instances.length - 1];
  if (!ws) throw new Error('no socket was opened');
  return ws;
}

/** connect() + socket open, leaving the join frame queued on the socket. */
function openSession(client: DuelClient, name = 'Akira'): FakeWebSocket {
  client.connect(name);
  const ws = lastSocket();
  ws.open();
  return ws;
}

/** Full handshake: open, join, then the server's welcome. */
function joinedSession(
  client: DuelClient,
  welcome: Partial<DuelWelcomeInfo & { name: string }> = {},
): FakeWebSocket {
  const ws = openSession(client);
  ws.receive({ t: 'welcome', id: 'me', room: 'ABC123', side: 0, name: 'Akira', ...welcome });
  return ws;
}

function player(id: string, side: 0 | 1, extra: Record<string, unknown> = {}) {
  return {
    id,
    side,
    name: id,
    skin: 'skin-ronin',
    x: 0,
    z: 0,
    angle: 0,
    hp: 1,
    ammo: 6,
    focus: 0,
    alive: true,
    invuln: 0,
    dash: 0,
    parry: 0,
    firing: false,
    ...extra,
  };
}

function snapshotMessage(extra: Record<string, unknown> = {}) {
  return {
    t: 'snapshot',
    tick: 1,
    serverTime: 1000,
    round: 1,
    score: [0, 0],
    state: 'live',
    stateTimer: 0,
    timeScale: 1,
    lastWinner: null,
    matchWinner: null,
    players: [player('me', 0), player('foe', 1)],
    bullets: [],
    ...extra,
  };
}

// ---------------------------------------------------------------------------
// Join intents
// ---------------------------------------------------------------------------

describe('DuelClient — join intents', () => {
  it('does not open a socket until connect, quickMatch or joinRoom is called', () => {
    const { client } = makeClient();

    expect(client.status).toBe('idle');
    expect(FakeWebSocket.instances).toHaveLength(0);
  });

  it('connect opens the socket and sends a join without room or create once it is open', () => {
    const { client, log } = makeClient();

    client.connect('  Ak!ra  ', 'skin-ronin');
    const ws = lastSocket();

    expect(ws.url).toBe('ws://duel.test/ws');
    expect(client.status).toBe('connecting');
    expect(ws.sent).toHaveLength(0);

    ws.open();

    expect(client.status).toBe('connected');
    expect(ws.messages('join')).toEqual([{ t: 'join', name: 'Akra', skin: 'skin-ronin' }]);
    expect(log.statuses.map(([status]) => status)).toEqual(['connecting', 'connected']);
  });

  it('falls back to the default skin when the requested skin is malformed', () => {
    const { client } = makeClient();

    const ws = openSession(client);
    client.leave();
    client.connect('X', 'skin-<script>');
    lastSocket().open();

    expect(ws.messages('join')).toHaveLength(1);
    expect(lastSocket().messages('join')[0]).toEqual({ t: 'join', name: 'X', skin: 'skin-ronin' });
  });

  it('quickMatch sends a join without a room code', () => {
    const { client } = makeClient();
    client.connect('Bia');
    const ws = lastSocket();

    client.quickMatch();
    ws.open();

    expect(ws.messages('join')).toEqual([{ t: 'join', name: 'Bia', skin: 'skin-ronin' }]);
  });

  it('createRoom sends join with create: true and no room', () => {
    const { client } = makeClient();
    client.connect('Bia');
    const ws = lastSocket();

    client.createRoom();
    ws.open();

    expect(ws.messages('join')[0]).toEqual({ t: 'join', name: 'Bia', skin: 'skin-ronin', create: true });
  });

  it('joinRoom trims the code, caps it at 64 characters and sends it as room', () => {
    const { client } = makeClient();
    client.connect('Bia');
    const ws = lastSocket();

    client.joinRoom('   ABC123   ');
    ws.open();
    expect(ws.messages('join')[0].room).toBe('ABC123');

    const long = makeClient();
    long.client.connect('Bia');
    const longSocket = lastSocket();
    long.client.joinRoom('x'.repeat(100));
    longSocket.open();
    expect(longSocket.messages('join')[0].room).toHaveLength(64);
  });

  it('joinRoom rejects a blank code locally without opening a socket', () => {
    const { client, log } = makeClient();

    client.joinRoom('   ');

    expect(FakeWebSocket.instances).toHaveLength(0);
    expect(log.errors).toEqual([['invalid_room', 'Informe um código de sala válido.']]);
    expect(client.status).toBe('idle');
  });

  it('sends only one join per session, even when the intent is repeated', () => {
    const { client } = makeClient();
    client.connect('Bia');
    const ws = lastSocket();

    client.connect('Bia');
    client.quickMatch();
    client.joinRoom('ABC123');
    ws.open();
    client.quickMatch();
    client.createRoom();

    expect(ws.messages('join')).toHaveLength(1);
    expect(FakeWebSocket.instances).toHaveLength(1);
  });

  it('a welcome records identity and starts the input and ping loops right away', () => {
    const { client, log } = makeClient();

    const ws = joinedSession(client, { id: 'me', room: 'ABC123', side: 1 });

    expect(log.welcomes).toEqual([{ id: 'me', room: 'ABC123', side: 1 }]);
    expect(client.localId).toBe('me');
    expect(client.room).toBe('ABC123');
    expect(client.side).toBe(1);
    expect(client.status).toBe('connected');
    expect(ws.messages('input')).toEqual([
      { t: 'input', seq: 1, move: [0, 0], aim: [0, 1] },
    ]);
    expect(ws.messages('ping')).toHaveLength(1);
  });

  it('a queue message moves to queued and reports the room', () => {
    const { client, log } = makeClient();
    joinedSession(client);

    lastSocket().receive({ t: 'queue', room: 'ABC123', players: 1 });

    expect(client.status).toBe('queued');
    expect(log.queues).toEqual(['ABC123']);
    expect(client.room).toBe('ABC123');
  });

  it('a matched message counts as proof of join even without a welcome', () => {
    const { client, log } = makeClient();
    const ws = openSession(client);

    ws.receive({ t: 'matched', room: 'ABC123', side: 1, opponent: 'Bia', tick: 33 });

    expect(client.status).toBe('matched');
    expect(client.side).toBe(1);
    expect(log.matched).toEqual([{ room: 'ABC123', side: 1, opponent: 'Bia' }]);
    expect(ws.messages('input')).toHaveLength(1);
  });

  it('a join requested before the socket opens is sent as soon as it opens', () => {
    const { client } = makeClient();

    client.quickMatch();
    const ws = lastSocket();
    expect(ws.messages('join')).toHaveLength(0);

    ws.open();

    expect(ws.messages('join')).toEqual([{ t: 'join', name: 'Ronin', skin: 'skin-ronin' }]);
  });
});

// ---------------------------------------------------------------------------
// Snapshot and message validation
// ---------------------------------------------------------------------------

describe('DuelClient — snapshot and message validation', () => {
  it('accepts a well-formed snapshot and exposes it as latest', () => {
    const { client, log } = makeClient();
    const ws = joinedSession(client);

    ws.receive(snapshotMessage({ serverTime: 1500, score: [1, 2] }));

    expect(log.snapshots).toHaveLength(1);
    expect(client.latest?.serverTime).toBe(1500);
    expect(client.latest?.score).toEqual([1, 2]);
    expect(client.latest?.players.map((p) => p.id)).toEqual(['me', 'foe']);
  });

  it('drops malformed snapshots without touching latest', () => {
    const malformed: Array<[string, Record<string, unknown>]> = [
      ['unknown round state', { state: 'paused' }],
      ['non-finite tick', { tick: null }],
      ['score that is not a pair', { score: [0] }],
      ['lastWinner that is not a string or null', { lastWinner: 5 }],
      ['matchWinner that is not a string or null', { matchWinner: {} }],
      ['more players than the room allows', { players: Array.from({ length: 9 }, (_, i) => player(`p${i}`, 0)) }],
      ['too many bullets', { bullets: Array.from({ length: 513 }, (_, i) => ({ id: i, owner: 'me', x: 0, z: 0, angle: 0, speed: 1, life: 1 })) }],
      ['players that is not an array', { players: 'me' }],
      ['player with an impossible side', { players: [player('me', 2 as 0)] }],
      ['player with a non-boolean firing flag', { players: [player('me', 0, { firing: 'yes' })] }],
      ['bullet with a string id', { bullets: [{ id: 'a', owner: 'me', x: 0, z: 0, angle: 0, speed: 1, life: 1 }] }],
    ];

    for (const [label, overrides] of malformed) {
      const { client, log } = makeClient();
      const ws = joinedSession(client);
      ws.receive(snapshotMessage(overrides));
      expect(log.snapshots, label).toHaveLength(0);
      expect(client.latest, label).toBeNull();
    }
  });

  it('replaces an unsafe skin string with the default skin', () => {
    const { client } = makeClient();
    const ws = joinedSession(client);

    ws.receive(snapshotMessage({ players: [player('me', 0, { skin: 'evil<script>' })] }));
    expect(client.latest?.players[0].skin).toBe('skin-ronin');

    ws.receive(snapshotMessage({ serverTime: 1001, players: [player('me', 0, { skin: 'skin-kage-2' })] }));
    expect(client.latest?.players[0].skin).toBe('skin-kage-2');
  });

  it('ignores snapshots older than the latest accepted one, but accepts equal times', () => {
    const { client, log } = makeClient();
    const ws = joinedSession(client);

    ws.receive(snapshotMessage({ serverTime: 2000, score: [1, 0] }));
    ws.receive(snapshotMessage({ serverTime: 1500, score: [9, 9] }));
    expect(client.latest?.score).toEqual([1, 0]);

    ws.receive(snapshotMessage({ serverTime: 2000, score: [2, 0] }));
    expect(client.latest?.score).toEqual([2, 0]);
    expect(log.snapshots).toHaveLength(2);
  });

  it('ignores invalid JSON, non-text frames, non-object JSON and unknown types', () => {
    const { client, log } = makeClient();
    const ws = joinedSession(client);
    const before = log.snapshots.length;

    expect(() => {
      ws.receiveRaw('{not json');
      ws.receiveRaw(new Uint8Array([1, 2, 3]));
      ws.receiveRaw(JSON.stringify([1, 2]));
      ws.receiveRaw(JSON.stringify({ t: 42 }));
      ws.receive({ t: 'mystery', payload: 1 });
    }).not.toThrow();

    expect(log.snapshots.length).toBe(before);
    expect(log.events).toHaveLength(0);
    expect(client.status).toBe('connected');
  });

  it('forwards only valid event messages', () => {
    const { client, log } = makeClient();
    const ws = joinedSession(client);

    ws.receive({ t: 'event', kind: 'hit', who: 'foe', x: 1, z: 2, angle: 0.5, target: 'me' });
    ws.receive({ t: 'event', kind: 'explode', who: 'foe' });
    ws.receive({ t: 'event', kind: 'shot', who: 42 });

    expect(log.events).toEqual([{ t: 'event', kind: 'hit', who: 'foe', x: 1, z: 2, angle: 0.5, target: 'me' }]);
  });

  it('ignores an end message whose winner, score or reason is invalid', () => {
    const { client, log } = makeClient();
    const ws = joinedSession(client);

    ws.receive({ t: 'end', winner: 42, score: [1, 0], reason: 'x' });
    ws.receive({ t: 'end', winner: 'me', score: [null, 0], reason: 'x' });
    ws.receive({ t: 'end', winner: 'me', score: [1, 0] });

    expect(log.ends).toHaveLength(0);
  });

  it('a callback that throws does not stop later messages from being handled', () => {
    const errors = spyOn(console, 'error').mockImplementation(() => {});
    const { client, log } = makeClient({});
    (client as unknown as { callbacks: Record<string, unknown> }).callbacks.onSnapshot = () => {
      throw new Error('ui exploded');
    };
    const ws = joinedSession(client);

    ws.receive(snapshotMessage());
    ws.receive({ t: 'event', kind: 'shot', who: 'me' });

    expect(errors).toHaveBeenCalled();
    expect(client.latest).not.toBeNull();
    expect(log.events).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// Input, action coalescing and firing
// ---------------------------------------------------------------------------

describe('DuelClient — input and aim', () => {
  it('sends input packets at inputHz with increasing seq numbers', () => {
    const { client } = makeClient({ inputHz: 10 });
    const ws = joinedSession(client);

    clock.advance(300);

    expect(ws.messages('input').map((m) => m.seq)).toEqual([1, 2, 3, 4]);
  });

  it('normalizes and clamps move, and normalizes aim', () => {
    const { client } = makeClient({ inputHz: 10 });
    const ws = joinedSession(client);

    // Each axis is clamped to [-1, 1] first, then the vector is scaled to length 1.
    client.setMove(1, 1);
    clock.advance(100);
    expect(ws.messages('input').at(-1)!.move[0]).toBeCloseTo(Math.SQRT1_2, 9);
    expect(ws.messages('input').at(-1)!.move[1]).toBeCloseTo(Math.SQRT1_2, 9);

    client.setMove(5, 0);
    clock.advance(100);
    expect(ws.messages('input').at(-1)!.move).toEqual([1, 0]);

    client.setMove(Number.NaN, 0.5);
    client.setAim(0, 0);
    client.setAim(0, -2);
    clock.advance(100);
    const last = ws.messages('input').at(-1)!;
    expect(last.move).toEqual([1, 0]);
    expect(last.aim).toEqual([0, -1]);
  });

  it('sends nothing before the welcome', () => {
    const { client } = makeClient({ inputHz: 10 });
    const ws = openSession(client);

    clock.advance(500);
    client.setMove(1, 0);

    expect(ws.messages('input')).toHaveLength(0);
  });
});

describe('DuelClient — action coalescing and firing', () => {
  it('actions issued in the same turn are merged into one packet with an OR mask', async () => {
    const { client } = makeClient();
    const ws = joinedSession(client);

    client.action('dash');
    client.action('slash');
    await flush();

    expect(ws.messages('action')).toEqual([{ t: 'action', id: 1, a: 4 | 8 }]);
  });

  it('spaces action packets by actionIntervalMs and flushes the held mask later', async () => {
    const { client } = makeClient();
    const ws = joinedSession(client);

    client.action('dash');
    await flush();
    expect(ws.messages('action')).toHaveLength(1);

    clock.advance(10);
    client.action('parry');
    await flush();
    expect(ws.messages('action')).toHaveLength(1);

    // 64 ms minimum between packets: the second one leaves at t = 64.
    clock.advance(53);
    expect(ws.messages('action')).toHaveLength(1);
    clock.advance(1);
    expect(ws.messages('action')).toEqual([
      { t: 'action', id: 1, a: 4 },
      { t: 'action', id: 2, a: 2 },
    ]);
  });

  it('ignores unknown action names and drops actions issued before the welcome', async () => {
    const { client } = makeClient();
    const early = openSession(client);
    client.action('dash');
    await flush();
    expect(early.messages('action')).toHaveLength(0);

    early.receive({ t: 'welcome', id: 'me', room: 'ABC123', side: 0, name: 'Akira' });
    client.action('bogus' as never);
    await flush();
    expect(early.messages('action')).toHaveLength(0);
  });

  it('setFiring sends a shoot right away and repeats it every fireIntervalMs until released', async () => {
    const { client } = makeClient({ fireIntervalMs: 200 });
    const ws = joinedSession(client);

    client.setFiring(true);
    await flush();
    expect(ws.messages('action').map((m) => m.a)).toEqual([1]);

    clock.advance(200);
    await flush();
    expect(ws.messages('action').map((m) => m.a)).toEqual([1, 1]);

    client.setFiring(false);
    clock.advance(1000);
    await flush();
    expect(ws.messages('action')).toHaveLength(2);
    expect(clock.pending()).toBeGreaterThan(0); // input and ping loops are still running
  });

  it('setFiring before the welcome does not send anything', async () => {
    const { client } = makeClient({ fireIntervalMs: 200 });
    const ws = openSession(client);

    client.setFiring(true);
    clock.advance(1000);
    await flush();

    expect(ws.messages('action')).toHaveLength(0);
  });

  it('an end message stops firing immediately', async () => {
    const { client, log } = makeClient({ fireIntervalMs: 200 });
    const ws = joinedSession(client);
    client.setFiring(true);
    await flush();

    ws.receive({ t: 'end', winner: 'me', score: [3, 1], reason: 'round' });
    clock.advance(1000);
    await flush();

    expect(log.ends).toHaveLength(1);
    expect(ws.messages('action')).toHaveLength(1);
  });

  it('an error message stops firing and reports the error', async () => {
    const { client, log } = makeClient({ fireIntervalMs: 200 });
    const ws = joinedSession(client);
    client.setFiring(true);
    await flush();

    ws.receive({ t: 'error', code: 'ROOM_FULL', message: 'Sala cheia' });
    clock.advance(1000);
    await flush();

    expect(client.status).toBe('error');
    expect(log.errors).toEqual([['ROOM_FULL', 'Sala cheia']]);
    expect(ws.messages('action')).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// Ping and RTT
// ---------------------------------------------------------------------------

describe('DuelClient — interpolation', () => {
  it('returns nothing before the first snapshot and a copy of the only snapshot', () => {
    const { client } = makeClient();
    expect(client.getInterpolatedPlayers(0)).toEqual([]);
    expect(client.getInterpolatedBullets(0)).toEqual([]);

    const ws = joinedSession(client);
    ws.receive(snapshotMessage({ players: [player('me', 0, { x: 3 })] }));

    const players = client.getInterpolatedPlayers(0);
    expect(players).toHaveLength(1);
    expect(players[0].x).toBe(3);
    players[0].x = 99; // mutating the copy must not touch the buffered snapshot
    expect(client.latest?.players[0].x).toBe(3);
  });

  it('blends between the two snapshots that surround interpolationDelayMs in server time', () => {
    const { client } = makeClient({ interpolationDelayMs: 50 });
    const ws = joinedSession(client);

    ws.receive(snapshotMessage({ serverTime: 1000, players: [player('me', 0, { x: 0 })] }));
    clock.advance(100);
    ws.receive(snapshotMessage({ serverTime: 1100, players: [player('me', 0, { x: 8 })] }));

    // target server time = 1100 + (125 - 100) - 50 = 1075 -> alpha 0.75 between x 0 and 8.
    const players = client.getInterpolatedPlayers(125);
    expect(players[0].x).toBeCloseTo(6, 9);
  });

  it('never extrapolates past the newest snapshot', () => {
    const { client } = makeClient({ interpolationDelayMs: 50 });
    const ws = joinedSession(client);

    ws.receive(snapshotMessage({ serverTime: 1000, players: [player('me', 0, { x: 0 })] }));
    clock.advance(100);
    ws.receive(snapshotMessage({ serverTime: 1100, players: [player('me', 0, { x: 8 })] }));

    expect(client.getInterpolatedPlayers(100_000)[0].x).toBe(8);
  });
});

describe('DuelClient — ping and RTT', () => {
  it('measures RTT from the echoed timestamp of a pong', () => {
    const { client, log } = makeClient();
    const ws = joinedSession(client);
    clock.advance(45);

    ws.receive({ t: 'pong', ts: 0 });

    expect(client.rtt).toBe(45);
    expect(log.pongs).toEqual([45]);
  });

  it('ignores pongs with a timestamp in the future or older than 60 seconds', () => {
    const { client, log } = makeClient();
    const ws = joinedSession(client);
    clock.advance(45);

    ws.receive({ t: 'pong', ts: 100 });
    ws.receive({ t: 'pong', ts: -70_000 });
    ws.receive({ t: 'pong', ts: 'soon' });

    expect(client.rtt).toBe(0);
    expect(log.pongs).toHaveLength(0);
  });

  it('pings every pingIntervalMs while the session is joined', () => {
    const { client } = makeClient({ pingIntervalMs: 2000 });
    const ws = joinedSession(client);

    clock.advance(4000);

    // One ping when the session starts, then one every 2 s.
    expect(ws.messages('ping')).toHaveLength(3);
  });

  it('sendPing is a no-op when there is no open socket', () => {
    const { client } = makeClient();

    expect(() => client.sendPing()).not.toThrow();
    expect(FakeWebSocket.instances).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// Disconnect, leave and reconnect semantics
// ---------------------------------------------------------------------------

describe('DuelClient — disconnect and reconnect', () => {
  it('a server close moves to closed with the close reason and stops every timer', () => {
    const { client, log } = makeClient();
    const ws = joinedSession(client);
    ws.receive(snapshotMessage());
    const sentBefore = ws.sent.length;

    ws.remoteClose(1001, 'servidor reiniciando');

    expect(client.status).toBe('closed');
    expect(log.statuses.at(-1)).toEqual(['closed', 'servidor reiniciando']);
    expect(clock.pending()).toBe(0);

    clock.advance(60_000);
    expect(ws.sent.length).toBe(sentBefore);
  });

  it('a close without a reason reports the numeric code', () => {
    const { client, log } = makeClient();
    const ws = joinedSession(client);

    ws.remoteClose(1006, '');

    expect(log.statuses.at(-1)).toEqual(['closed', 'fechado (1006)']);
  });

  it('there is no automatic reconnect: a server close never opens a new socket', () => {
    const { client } = makeClient();
    const ws = joinedSession(client);

    ws.remoteClose(1006, '');
    clock.advance(60_000);

    expect(FakeWebSocket.instances).toHaveLength(1);
    expect(client.status).toBe('closed');
  });

  it('the last snapshot stays readable after a close, for the final screen', () => {
    const { client } = makeClient();
    const ws = joinedSession(client);
    ws.receive(snapshotMessage({ score: [2, 1] }));

    ws.remoteClose(1006, '');

    expect(client.latest?.score).toEqual([2, 1]);
    expect(client.localId).toBe('me');
  });

  it('leave sends a leave frame, closes with code 1000 and reports left', () => {
    const { client, log } = makeClient();
    const ws = joinedSession(client);

    client.leave();

    expect(ws.messages('leave')).toHaveLength(1);
    expect(ws.closeCalls).toEqual([{ code: 1000, reason: 'leave' }]);
    expect(client.status).toBe('closed');
    expect(log.statuses.at(-1)).toEqual(['closed', 'left']);
    expect(clock.pending()).toBe(0);
  });

  it('disconnect closes without a leave frame and reports disconnected', () => {
    const { client, log } = makeClient();
    const ws = joinedSession(client);

    client.disconnect();

    expect(ws.messages('leave')).toHaveLength(0);
    expect(ws.closeCalls).toEqual([{ code: 1000, reason: 'disconnect' }]);
    expect(log.statuses.at(-1)).toEqual(['closed', 'disconnected']);
  });

  it('connect after a close starts a fresh session with reset state', () => {
    const { client } = makeClient();
    const first = joinedSession(client);
    first.receive(snapshotMessage({ score: [2, 0] }));
    clock.advance(45);
    first.receive({ t: 'pong', ts: 0 });
    first.remoteClose(1006, '');

    client.connect('Bia');

    expect(FakeWebSocket.instances).toHaveLength(2);
    const second = lastSocket();
    expect(client.latest).toBeNull();
    expect(client.localId).toBeNull();
    expect(client.rtt).toBe(0);
    expect(client.status).toBe('connecting');

    second.open();
    expect(second.messages('join')).toEqual([{ t: 'join', name: 'Bia', skin: 'skin-ronin' }]);
  });

  it('frames from a replaced socket are ignored', () => {
    const { client, log } = makeClient();
    const old = joinedSession(client);
    old.remoteClose(1006, '');

    client.connect('Bia');
    const current = lastSocket();

    old.receive({ t: 'welcome', id: 'ghost', room: 'OLD000', side: 1, name: 'Ghost' });
    old.receive(snapshotMessage());

    expect(log.welcomes).toHaveLength(1);
    expect(client.localId).toBeNull();
    expect(client.latest).toBeNull();
    expect(current.sent).toHaveLength(0);
  });

  it('calling connect while a socket is open does not create a second one', () => {
    const { client } = makeClient();
    joinedSession(client);

    client.connect('Bia');
    client.quickMatch();

    expect(FakeWebSocket.instances).toHaveLength(1);
  });
});

describe('DuelClient — bounded matchmaking retry', () => {
  it('keeps one deadline across repeated admission and drain notices', () => {
    spyOn(Math, 'random').mockReturnValue(0);
    const { client } = makeClient();
    const first = joinedSession(client);
    first.receive({ t: 'queue', room: 'OLD123', players: 1 });
    // Normal matchmaking before the first drain has no retry deadline.
    clock.advance(90_000);
    expect(client.status).toBe('queued');
    first.receive({ t: 'error', code: 'SERVER_DRAINING', message: 'Restarting' });
    clock.advance(250);
    const second = lastSocket();
    second.open();
    second.receive({ t: 'welcome', id: 'two', room: 'NEW123', side: 0 });
    second.receive({ t: 'queue', room: 'NEW123', players: 1 });
    clock.advance(30_000);
    second.receive({ t: 'error', code: 'SERVER_DRAINING', message: 'Restarting' });
    clock.advance(500);
    const third = lastSocket();
    third.open();
    third.receive({ t: 'welcome', id: 'three', room: 'NEW456', side: 0 });
    third.receive({ t: 'queue', room: 'NEW456', players: 1 });
    clock.advance(29_249);
    expect(client.status).toBe('queued');
    clock.advance(1);
    expect(client.status).toBe('closed');
    expect(third.readyState).toBe(FakeWebSocket.CLOSED);
    expect(FakeWebSocket.instances).toHaveLength(3);
    clock.advance(60_000);
    expect(FakeWebSocket.instances).toHaveLength(3);
    client.connect('New attempt');
    const independent = lastSocket();
    independent.open();
    expect(independent.messages('join')).toHaveLength(1);
    independent.receive({ t: 'welcome', id: 'four', room: 'NEW789', side: 0 });
    independent.receive({ t: 'queue', room: 'NEW789', players: 1 });
    clock.advance(60_000);
    expect(client.status).toBe('queued');
    client.leave();
  });

  it('clears the deadline on cancellation or an actual match', () => {
    spyOn(Math, 'random').mockReturnValue(0);
    const { client } = makeClient();
    client.connect('Akira');
    lastSocket().remoteClose();
    clock.advance(250);
    let ws = lastSocket();
    ws.open();
    ws.receive({ t: 'welcome', id: 'a', room: 'ABC123', side: 0 });
    client.leave();
    clock.advance(60_000);
    expect(client.status).toBe('closed');

    client.connect('Akira');
    lastSocket().remoteClose();
    clock.advance(250);
    ws = lastSocket();
    ws.open();
    ws.receive({ t: 'welcome', id: 'b', room: 'DEF456', side: 0 });
    ws.receive({ t: 'matched', room: 'DEF456', side: 0, opponent: 'Bia' });
    clock.advance(60_000);
    expect(client.status).toBe('matched');
    expect(ws.readyState).toBe(FakeWebSocket.OPEN);
    client.leave();
  });

  it('does not replay a join when the deadline expires before an acknowledgement', () => {
    spyOn(Math, 'random').mockReturnValue(0);
    const { client, log } = makeClient();
    client.connect('Akira');
    lastSocket().remoteClose();
    clock.advance(250);
    const ws = lastSocket();
    ws.open();
    expect(ws.messages('join')).toHaveLength(1);
    clock.advance(59_750);
    ws.receive({ t: 'matched', room: 'ABC123', side: 0, opponent: 'Bia' });
    clock.advance(60_000);
    expect(client.status).toBe('closed');
    expect(log.matched).toHaveLength(0);
    expect(FakeWebSocket.instances).toHaveLength(2);
  });

  it('bounds an initial handshake that never opens or closes', () => {
    const { client } = makeClient();
    client.connect('Akira');
    const stalled = lastSocket();
    clock.advance(8000);
    expect(stalled.readyState).toBe(FakeWebSocket.CLOSED);
    expect(client.status).toBe('reconnecting');
    clock.advance(60_000);
    expect(client.status).toBe('closed');
    expect(clock.pending()).toBe(0);
  });

  it('retries rejected handshakes with backoff, one join per socket, and no replayed actions', async () => {
    spyOn(Math, 'random').mockReturnValue(0);
    const { client } = makeClient();
    client.connect('Akira');
    const first = lastSocket();
    first.remoteClose();
    expect(client.status).toBe('reconnecting');
    client.quickMatch();
    clock.advance(249);
    expect(FakeWebSocket.instances).toHaveLength(1);
    clock.advance(1);
    const second = lastSocket();
    second.onerror?.({});
    second.remoteClose();
    clock.advance(499);
    expect(FakeWebSocket.instances).toHaveLength(2);
    clock.advance(1);
    const third = lastSocket();
    client.action('shoot');
    third.open();
    third.receive({ t: 'welcome', id: 'new', room: 'NEW123', side: 0 });
    await flush();
    expect(third.messages('join')).toHaveLength(1);
    expect(third.messages('action')).toHaveLength(0);
    client.leave();
  });

  it('requeues a waiting quick match after an explicit drain notice and ignores stale frames', () => {
    spyOn(Math, 'random').mockReturnValue(0);
    const { client } = makeClient();
    const old = joinedSession(client);
    old.receive({ t: 'queue', room: 'OLD123', players: 1 });
    old.receive({ t: 'error', code: 'SERVER_DRAINING', message: 'Restarting' });
    expect(client.status).toBe('reconnecting');
    expect(old.closeCalls).toHaveLength(1);
    old.remoteClose();
    clock.advance(250);
    const replacement = lastSocket();
    old.receive({ t: 'matched', room: 'OLD123', side: 0, opponent: 'Ghost' });
    replacement.open();
    expect(replacement.messages('join')).toHaveLength(1);
    expect(client.status).toBe('reconnecting');
    replacement.receive({ t: 'welcome', id: 'new', room: 'NEW123', side: 0 });
    replacement.receive({ t: 'queue', room: 'NEW123', players: 1 });
    expect(client.room).toBe('NEW123');
    expect(client.status).toBe('queued');
    client.leave();
  });

  it('cancels a retry and closes an in-flight handshake at the deadline', () => {
    const { client } = makeClient();
    client.connect('Akira');
    lastSocket().remoteClose();
    client.leave();
    clock.advance(60_000);
    expect(FakeWebSocket.instances).toHaveLength(1);
    expect(client.status).toBe('closed');

    client.connect('Akira');
    lastSocket().remoteClose();
    clock.advance(10_000);
    const pending = lastSocket();
    expect(pending.readyState).toBe(FakeWebSocket.CONNECTING);
    clock.advance(50_000);
    expect(client.status).toBe('closed');
    expect(pending.readyState).toBe(FakeWebSocket.CLOSED);
    expect(clock.pending()).toBe(0);
  });

  it('never retries an ambiguous post-join disconnect or an active match', () => {
    const { client } = makeClient();
    const first = openSession(client);
    first.remoteClose();
    clock.advance(60_000);
    expect(FakeWebSocket.instances).toHaveLength(1);
    client.connect('Akira');
    const active = lastSocket();
    active.open();
    active.receive({ t: 'matched', room: 'ABC123', side: 0, opponent: 'Bia' });
    active.receive({ t: 'error', code: 'SERVER_DRAINING', message: 'Restarting' });
    active.remoteClose();
    clock.advance(60_000);
    expect(FakeWebSocket.instances).toHaveLength(2);
    expect(client.status).toBe('closed');
  });

  it('does not retry private room requests or ordinary join errors', () => {
    const { client } = makeClient();
    client.connect('Akira');
    client.joinRoom('ABC123');
    const ws = lastSocket();
    ws.open();
    ws.receive({ t: 'error', code: 'SERVER_DRAINING', message: 'Restarting' });
    ws.remoteClose();
    clock.advance(60_000);
    expect(FakeWebSocket.instances).toHaveLength(1);
    client.connect('Akira');
    const next = lastSocket();
    next.open();
    next.receive({ t: 'error', code: 'SERVER_FULL', message: 'Full' });
    next.remoteClose();
    clock.advance(60_000);
    expect(FakeWebSocket.instances).toHaveLength(2);
  });
});
