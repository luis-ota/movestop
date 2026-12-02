import { readFile } from 'node:fs/promises';
import type { ClientMessage, ServerMessage } from '../src/shared/duel';

type Side = 0 | 1;
type WireEvent = { kind: 'open' | 'error' } | { kind: 'message'; frame: ServerMessage }
  | { kind: 'close'; code: number; roomClosed: boolean };
type Socket = { send: (frame: ClientMessage) => void; close: () => void };
type Health = { status: number; ok?: boolean; draining?: boolean; uptime?: number;
  rooms?: number; players?: number; connections?: number };
type Stamp = { wall: number; mono: number };
type Peer = {
  socket?: Socket; id?: string; matched?: boolean; live?: Stamp & { tick: number };
  loggedLive?: number; close?: Stamp & { code: number; roomClosed: boolean };
};

const SETUP_MS = 12_000;
const DRAIN_MS = 25_000;
const EARLY_MS = 2_000;
const LATE_MS = 4_000;
const RECOVERY_MS = 60_000;
const MAX_SIGNAL_AGE_MS = 5_000;

type ProbeIO = {
  now: () => Stamp;
  sleep: (ms: number) => Promise<void>;
  connect: (side: Side, receive: (event: WireEvent) => void) => Socket;
  health: () => Promise<Health>;
  signal: () => Promise<number | undefined>;
  log: (event: Record<string, unknown>) => void;
};

/** One passive private duel. The external signal timestamp is mandatory; HTTP alone never passes. */
export async function probeDrain(io: ProbeIO, preDrainMs: number): Promise<void> {
  const peers: [Peer, Peer] = [{}, {}];
  const log = (event: string, fields = {}, at = io.now()) => io.log({ at: new Date(at.wall).toISOString(), event, ...fields });
  let room: string | undefined;
  let finding: string | undefined;
  let ready: Stamp | undefined;
  let signal: Stamp | undefined;

  function connect(side: Side): void {
    const peer = peers[side];
    peer.socket = io.connect(side, (event) => {
      const now = io.now();
      if (event.kind === 'open') {
        log('ws_open', { side }, now);
        peer.socket!.send(side === 0
          ? { t: 'join', create: true, name: 'Drain Probe A' }
          : { t: 'join', room: room!, name: 'Drain Probe B' });
      } else if (event.kind === 'close') {
        peer.close = { ...now, code: event.code, roomClosed: event.roomClosed };
        log('ws_close', { side, code: event.code, roomClosed: event.roomClosed,
          lastLiveAt: peer.live && new Date(peer.live.wall).toISOString(), lastLiveTick: peer.live?.tick }, now);
      } else if (event.kind === 'error') {
        finding ??= `WebSocket error on side ${side}`;
        log('ws_error', { side }, now);
      } else if (event.kind === 'message') {
        const frame = event.frame;
        if (frame.t === 'welcome') {
          if (peer.id || frame.side !== side || !frame.id || !/^[A-Z0-9]{6}$/.test(frame.room)
            || (side === 1 && (frame.id === peers[0].id || frame.room !== room))) {
            finding ??= 'Unexpected private welcome';
            return;
          }
          peer.id = frame.id;
          if (side === 0) room = frame.room;
          log('private_welcome', { side }, now);
        } else if (frame.t === 'matched') {
          if (!peer.id || frame.side !== side || frame.room !== room) finding ??= 'Unexpected private match';
          else peer.matched = true;
          log('matched', { side }, now);
        } else if (frame.t === 'snapshot' && frame.state === 'live' && peer.matched
          && peers.every((p) => p.id && frame.players.some(({ id, alive }) => id === p.id && alive))
          && frame.players.length === 2 && Number.isSafeInteger(frame.tick)
          && frame.tick > (peer.live?.tick ?? -1)) {
          peer.live = { ...now, tick: frame.tick };
          if (peer.loggedLive === undefined || now.mono - peer.loggedLive >= 1_000) {
            log('live_snapshot', { side, tick: frame.tick }, now);
            peer.loggedLive = now.mono;
          }
        } else if (frame.t === 'end') {
          log('end_frame', { side, hasWinner: frame.winner !== null, score: frame.score }, now);
          finding ??= 'Unexpected result in passive duel (including a possible disconnect forfeit)';
        } else if (frame.t === 'error') {
          log('protocol_error', { side, draining: frame.code === 'SERVER_DRAINING' }, now);
          finding ??= 'Server rejected a probe participant';
        }
      }
    });
  }

  try {
    if (await io.signal() !== undefined) throw new Error('Signal marker already exists; use a fresh path');
    const baseline = await io.health();
    log('public_health_baseline', baseline);
    if (baseline.status !== 200 || baseline.ok !== true || baseline.draining !== false
      || baseline.rooms !== 0 || baseline.players !== 0 || baseline.connections !== 0) {
      throw new Error('Public baseline must be healthy and quiet');
    }
    const setupStart = io.now().mono;
    let nextPing = setupStart + 10_000;
    let nextHealth = setupStart;
    connect(0);
    for (;;) {
      const observed = await io.signal();
      const now = io.now();
      if (observed !== undefined && !signal) {
        const age = now.wall - observed;
        const signalMono = now.mono - age;
        if (!ready || age < 0 || age > MAX_SIGNAL_AGE_MS || signalMono < ready.mono
          || signalMono >= ready.mono + preDrainMs) {
          throw new Error('Old SIGTERM marker was early, stale, future-dated, or outside the pre-drain budget');
        }
        signal = { wall: observed, mono: signalMono };
        log('verification_started', { oldSignalAt: new Date(observed).toISOString(), preDrainMs: Math.round(signalMono - ready.mono) }, now);
      }
      if (finding) throw new Error(finding);
      if (!signal && peers.some((peer) => peer.close)) throw new Error('A socket closed before old SIGTERM was observed');
      if (!ready) {
        if (now.mono - setupStart >= SETUP_MS) throw new Error('Two live private participants not established in time');
        if (room && !peers[1].socket) connect(1);
        if (peers.every((peer) => peer.live && now.mono - peer.live.mono < 2_000)) {
          ready = now;
          log('private_duel_ready', { preDrainBudgetMs: preDrainMs }, now);
        }
      } else if (!signal) {
        if (now.mono - ready.mono >= preDrainMs) throw new Error('No old SIGTERM within the pre-drain budget');
      }
      if (ready && peers.some((peer) => !peer.close && now.mono - peer.live!.mono >= 5_000)) {
        throw new Error('Private duel stopped advancing');
      }

      if (signal) {
        const minClose = signal.mono + DRAIN_MS - EARLY_MS;
        const maxClose = signal.mono + DRAIN_MS + LATE_MS;
        for (const { close, live } of peers) {
          if (close && (close.code !== 1000 || !close.roomClosed || close.mono < minClose
            || close.mono > maxClose || !live || close.mono - live.mono > 2_000)) {
            throw new Error('Missing near-deadline live frames or unexpected close timing/code');
          }
        }
        if (now.mono > maxClose && peers.some((peer) => !peer.close)) throw new Error('Both server close frames were not received by the deadline');
        if (now.mono - signal.mono >= RECOVERY_MS) throw new Error('Public readiness did not recover in the verification window');
      }

      if (now.mono >= nextPing) {
        for (const peer of peers) if (peer.matched && !peer.close) peer.socket!.send({ t: 'ping', ts: now.wall });
        nextPing = now.mono + 10_000;
      }
      if (now.mono >= nextHealth) {
        const health = await io.health();
        log('public_health', { requestedAt: new Date(now.wall).toISOString(), ...health });
        nextHealth = now.mono + (signal ? 1_000 : 2_000);
        // The sample must have started after the closes, not completed after them.
        if (signal && peers.every((peer) => peer.close && peer.close.mono <= now.mono)
          && io.now().mono - signal.mono < RECOVERY_MS && !finding
          && health.status === 200 && health.ok === true && health.draining === false) {
          log('probe_observations_complete', { acceptance: 'requires independent container evidence' });
          return;
        }
      }
      await io.sleep(250);
    }
  } finally {
    for (const peer of peers) peer.socket?.close();
  }
}

async function main(args: string[]): Promise<void> {
  const [approval, rawOrigin, marker, waitSeconds = '900'] = args;
  const wait = Number(waitSeconds);
  if (approval !== '--approved-window' || args.length < 3 || args.length > 4 || !marker
    || !Number.isSafeInteger(wait) || wait < 10 || wait > 1_200) {
    throw new Error('Usage: bun scripts/probe-drain.ts --approved-window <https-origin> <fresh-local-sigterm-file> [pre-drain-seconds: 10–1200]');
  }
  const origin = new URL(rawOrigin);
  if (origin.protocol !== 'https:' || origin.href !== `${origin.origin}/`) throw new Error('Use an HTTPS origin without a path, credentials, query or fragment');
  const wsURL = new URL('/ws', origin);
  wsURL.protocol = 'wss:';
  const healthURL = new URL('/healthz', origin);
  await probeDrain({
    now: () => ({ wall: Date.now(), mono: performance.now() }),
    sleep: Bun.sleep,
    health: async () => {
      try {
        const response = await fetch(healthURL, { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(1_500) });
        const result: Health = { status: response.status };
        if (response.headers.get('content-type')?.includes('application/json')) {
          const { ok, draining, uptime, rooms, players, connections } = await response.json();
          if (typeof ok === 'boolean') result.ok = ok;
          if (typeof draining === 'boolean') result.draining = draining;
          for (const [key, value] of Object.entries({ uptime, rooms, players, connections })) {
            if (typeof value === 'number' && Number.isFinite(value)) Object.assign(result, { [key]: value });
          }
        } else void response.body?.cancel().catch(() => {});
        return result;
      } catch {
        return { status: 0 };
      }
    },
    signal: async () => {
      try {
        const text = (await readFile(marker, 'utf8')).trim();
        const at = Date.parse(text);
        if (!Number.isFinite(at) || new Date(at).toISOString() !== text) throw new Error('Signal marker must contain exactly one UTC ISO timestamp with milliseconds');
        return at;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
        throw error;
      }
    },
    connect: (_side, receive) => {
      const ws = new WebSocket(wsURL, { headers: { Origin: origin.origin } });
      let stopped = false;
      ws.addEventListener('open', () => { if (!stopped) receive({ kind: 'open' }); });
      ws.addEventListener('error', () => { if (!stopped) receive({ kind: 'error' }); });
      ws.addEventListener('close', ({ code, reason }) => {
        if (!stopped) receive({ kind: 'close', code, roomClosed: reason === 'room closed' });
      });
      ws.addEventListener('message', ({ data }) => {
        if (stopped) return;
        try {
          if (typeof data !== 'string') throw new Error('Non-text frame');
          receive({ kind: 'message', frame: JSON.parse(data) });
        } catch {
          receive({ kind: 'error' });
        }
      });
      return {
        send: (frame) => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(frame)); },
        close: () => { stopped = true; ws.close(); },
      };
    },
    log: (event) => console.log(JSON.stringify(event)),
  }, wait * 1_000);
}

if (import.meta.main) {
  try {
    await main(Bun.argv.slice(2));
  } catch (error) {
    console.error(`Drain probe incomplete: ${error instanceof Error ? error.message : 'unknown error'}`);
    process.exitCode = 1;
  }
}
