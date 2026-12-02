import { readFile } from 'node:fs/promises';
import type { ClientMessage, ServerMessage } from '../src/shared/duel';

type Side = 0 | 1;
type WireEvent = { kind: 'open' | 'error' } | { kind: 'message'; frame: ServerMessage }
  | { kind: 'close'; code: number; roomClosed: boolean };
type Socket = { send: (frame: ClientMessage) => void; close: () => void | Promise<void> };
type Health = { status: number; ok?: boolean; draining?: boolean; uptime?: number;
  rooms?: number; players?: number; connections?: number };
type Stamp = { wall: number; mono: number };
type Live = Stamp & { tick: number; source: number };
type Peer = {
  socket?: Socket; id?: string; matched?: boolean; countdown?: boolean;
  priorLive?: Live; live?: Live; cancelGap?: () => void;
  loggedLive?: number; close?: Stamp & { code: number; roomClosed: boolean };
};

const SETUP_MS = 12_000;
const DRAIN_MS = 25_000;
const EARLY_MS = 2_000;
const LATE_MS = 4_000;
const RECOVERY_MS = 60_000;
const MAX_SIGNAL_AGE_MS = 5_000;
const MAX_CLOCK_SKEW_MS = 1_000;
const MAX_SOURCE_AGE_MS = 2_000; // One second of clock skew plus one second of delivery lag.
const MAX_FRAME_GAP_MS = 3_000;
const CLEANUP_MS = 2_000;

type ProbeIO = {
  now: () => Stamp;
  sleep: (ms: number) => Promise<void>;
  schedule: (ms: number, callback: () => void) => () => void;
  connect: (side: Side, receive: (event: WireEvent) => void) => Socket;
  health: (abort: AbortSignal) => Promise<Health>;
  signal: (abort: AbortSignal) => Promise<number | undefined>;
  log: (event: Record<string, unknown>) => void;
};

/** One passive private duel. The external signal timestamp is mandatory; HTTP alone never passes. */
export async function probeDrain(io: ProbeIO, preDrainMs: number, abort?: AbortSignal): Promise<void> {
  const peers: [Peer, Peer] = [{}, {}];
  const log = (event: string, fields = {}, at = io.now()) => io.log({ at: new Date(at.wall).toISOString(), event, ...fields });
  let room: string | undefined;
  let ready: Stamp | undefined;
  let signal: Stamp | undefined;
  const lifetime = new AbortController();
  const interrupted = new Promise<never>((_resolve, reject) => {
    lifetime.signal.addEventListener('abort', () => reject(lifetime.signal.reason), { once: true });
  });
  const fail = (message: string) => lifetime.abort(new Error(message));
  const onAbort = () => fail('Stopped by operator or outer timeout');
  abort?.addEventListener('abort', onAbort, { once: true });
  if (abort?.aborted) onAbort();

function connect(side: Side): void {
    const peer = peers[side];
    peer.socket = io.connect(side, (event) => {
      if (lifetime.signal.aborted || peer.close) return;
      const now = io.now();
      if (event.kind === 'open') {
        log('ws_open', { side }, now);
        peer.socket!.send(side === 0
          ? { t: 'join', create: true, name: 'Drain Probe A' }
          : { t: 'join', room: room!, name: 'Drain Probe B' });
      } else if (event.kind === 'close') {
        peer.cancelGap?.();
        peer.close = { ...now, code: event.code, roomClosed: event.roomClosed };
        log('ws_close', { side, code: event.code, roomClosed: event.roomClosed,
          lastLiveAt: peer.live && new Date(peer.live.wall).toISOString(), lastLiveTick: peer.live?.tick,
          lastSourceAt: peer.live && new Date(peer.live.source).toISOString(),
          priorSourceAt: peer.priorLive && new Date(peer.priorLive.source).toISOString() }, now);
        if (signal && !freshAtClose(peer, signal)) fail('Missing fresh post-SIGTERM frames at close');
      } else if (event.kind === 'error') {
        log('ws_error', { side }, now);
        fail(`WebSocket error on side ${side}`);
      } else if (event.kind === 'message') {
        const frame = event.frame;
        if (frame.t === 'welcome') {
          if (peer.id || frame.side !== side || typeof frame.id !== 'string' || !frame.id
            || typeof frame.room !== 'string' || !/^[A-Z0-9]{6}$/.test(frame.room)
            || (side === 1 && (frame.id === peers[0].id || frame.room !== room))) {
            fail('Unexpected private welcome');
            return;
          }
          peer.id = frame.id;
          if (side === 0) room = frame.room;
          log('private_welcome', { side }, now);
        } else if (frame.t === 'matched') {
          if (!peer.id || peer.matched || frame.side !== side || frame.room !== room) {
            fail('Unexpected private match');
            return;
          }
          peer.matched = true;
          log('matched', { side }, now);
        } else if (frame.t === 'snapshot' && frame.state === 'countdown' && peer.matched && !peer.live) {
          peer.countdown = true;
        } else if (frame.t === 'snapshot' && frame.state === 'live' && peers.every((p) => p.id)) {
          if (!peer.countdown || !Array.isArray(frame.players) || frame.players.length !== 2
            || !peers.every((p, slot) => frame.players.some((player) => player?.id === p.id
              && player.side === slot && player.alive === true))) {
            fail('Live snapshot did not identify both private participants after countdown');
            return;
          }
          if (!Number.isSafeInteger(frame.tick) || frame.tick < 0
            || !Number.isSafeInteger(frame.serverTime) || frame.serverTime <= 0
            || frame.serverTime < now.wall - MAX_SOURCE_AGE_MS || frame.serverTime > now.wall + MAX_CLOCK_SKEW_MS) {
            fail('Invalid or stale server timestamp/tick in live snapshot');
            return;
          }
          if (peer.live && frame.tick <= peer.live.tick) return; // Duplicates do not extend the watchdog.
          if (peer.live && (frame.serverTime <= peer.live.source || frame.serverTime - peer.live.source >= MAX_FRAME_GAP_MS
            || now.mono - peer.live.mono >= MAX_FRAME_GAP_MS)) {
            fail('Private duel stopped advancing (source or receipt gap)');
            return;
          }
          peer.priorLive = peer.live;
          peer.live = { ...now, tick: frame.tick, source: frame.serverTime };
          peer.cancelGap?.();
          peer.cancelGap = io.schedule(MAX_FRAME_GAP_MS, () => fail(`Private duel stopped advancing on side ${side}`));
          if (peer.loggedLive === undefined || now.mono - peer.loggedLive >= 1_000) {
            log('live_snapshot', { side, tick: frame.tick, sourceAt: new Date(frame.serverTime).toISOString() }, now);
            peer.loggedLive = now.mono;
          }
        } else if (frame.t === 'end') {
          log('end_frame', { side }, now);
          fail('Unexpected result in passive duel (including a possible disconnect forfeit)');
        } else if (frame.t === 'error') {
          log('protocol_error', { side, draining: frame.code === 'SERVER_DRAINING' }, now);
          fail('Server rejected a probe participant');
        }
      }
    });
  }

  function freshAtClose({ close, live, priorLive }: Peer, anchor: Stamp): boolean {
    // serverTime and the pinned SIGTERM log share the old host's UTC clock.
    return !!(close && live && priorLive && priorLive.source > anchor.wall
      && close.mono - live.mono <= MAX_SOURCE_AGE_MS && close.wall - live.source <= MAX_SOURCE_AGE_MS
      && live.source - close.wall <= MAX_CLOCK_SKEW_MS);
  }

  async function observe(): Promise<void> {
    lifetime.signal.throwIfAborted();
    const initialMarker = await io.signal(lifetime.signal);
    lifetime.signal.throwIfAborted();
    if (initialMarker !== undefined) throw new Error('Signal marker already exists; use a fresh path');
    const baseline = await io.health(lifetime.signal);
    lifetime.signal.throwIfAborted();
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
      const observed = await io.signal(lifetime.signal);
      lifetime.signal.throwIfAborted();
      const now = io.now();
      if (observed !== undefined && !signal) {
        const age = now.wall - observed;
        const signalMono = now.mono - age;
        if (!ready || age < -MAX_CLOCK_SKEW_MS || age > MAX_SIGNAL_AGE_MS + MAX_CLOCK_SKEW_MS || signalMono < ready.mono
          || signalMono >= ready.mono + preDrainMs) {
          throw new Error('Old SIGTERM marker was early, stale, future-dated, or outside the pre-drain budget');
        }
        signal = { wall: observed, mono: signalMono };
        log('verification_started', { oldSignalAt: new Date(observed).toISOString(), preDrainMs: Math.round(signalMono - ready.mono) }, now);
      }
      if (!signal && peers.some((peer) => peer.close)) throw new Error('A socket closed before old SIGTERM was observed');
      if (!ready) {
        if (now.mono - setupStart >= SETUP_MS) throw new Error('Two live private participants not established in time');
        if (room && !peers[1].socket) connect(1);
        if (peers.every((peer) => peer.priorLive && peer.live && now.mono - peer.live.mono < MAX_SOURCE_AGE_MS
          && now.wall - peer.live.source <= MAX_SOURCE_AGE_MS)) {
          ready = now;
          log('private_duel_ready', { preDrainBudgetMs: preDrainMs, evidence: peers.map(({ live, priorLive }) => ({
            priorTick: priorLive!.tick, latestTick: live!.tick,
            priorSourceAt: new Date(priorLive!.source).toISOString(), latestSourceAt: new Date(live!.source).toISOString(),
          })) }, now);
        }
      } else if (!signal) {
        if (now.mono - ready.mono >= preDrainMs) throw new Error('No old SIGTERM within the pre-drain budget');
      }
      if (signal) {
        const minClose = signal.mono + DRAIN_MS - EARLY_MS;
        const maxClose = signal.mono + DRAIN_MS + LATE_MS;
        for (const peer of peers) {
          const { close } = peer;
          if (close && (close.code !== 1000 || !close.roomClosed || close.mono < minClose
            || close.mono > maxClose || !freshAtClose(peer, signal))) {
            throw new Error('Missing fresh post-SIGTERM frames or unexpected close timing/code');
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
        const health = await io.health(lifetime.signal);
        lifetime.signal.throwIfAborted();
        log('public_health', { requestedAt: new Date(now.wall).toISOString(), ...health });
        nextHealth = now.mono + (signal ? 1_000 : 2_000);
        // The sample must have started after the closes, not completed after them.
        if (signal && peers.every((peer) => peer.close && peer.close.mono <= now.mono)
          && io.now().mono - signal.mono < RECOVERY_MS
          && health.status === 200 && health.ok === true && health.draining === false) {
          log('probe_observations_complete', { acceptance: 'requires independent container evidence' });
          return;
        }
      }
      await io.sleep(250);
    }
  }

  try {
    await Promise.race([observe(), interrupted]);
  } finally {
    abort?.removeEventListener('abort', onAbort);
    lifetime.abort();
    for (const peer of peers) peer.cancelGap?.();
    await Promise.allSettled(peers.map(async (peer) => peer.socket?.close()));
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
  const abort = new AbortController();
  const onInterrupt = () => { process.exitCode = 130; abort.abort(); };
  const onTerminate = () => { process.exitCode = 143; abort.abort(); };
  const io: ProbeIO = {
    now: () => ({ wall: Date.now(), mono: performance.now() }),
    sleep: Bun.sleep,
    schedule: (ms, callback) => {
      const timer = setTimeout(callback, ms);
      return () => clearTimeout(timer);
    },
    health: async (stop) => {
      try {
        const response = await fetch(healthURL, { cache: 'no-store', redirect: 'error',
          signal: AbortSignal.any([stop, AbortSignal.timeout(1_500)]) });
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
    signal: async (stop) => {
      try {
        const text = (await readFile(marker, { encoding: 'utf8', signal: stop })).trim();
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
        close: () => {
          stopped = true;
          if (ws.readyState === WebSocket.CLOSED) return;
          return new Promise<void>((resolve) => {
            const guard = setTimeout(() => {
              console.error('Drain probe incomplete: local socket cleanup timed out; forcing local process exit');
              process.exit(process.exitCode || 1);
            }, CLEANUP_MS);
            ws.addEventListener('close', () => { clearTimeout(guard); resolve(); }, { once: true });
            ws.close();
          });
        },
      };
    },
    log: (event) => console.log(JSON.stringify(event)),
  };
  process.on('SIGINT', onInterrupt);
  process.on('SIGTERM', onTerminate);
  try {
    await probeDrain(io, wait * 1_000, abort.signal);
  } finally {
    process.off('SIGINT', onInterrupt);
    process.off('SIGTERM', onTerminate);
  }
}

if (import.meta.main) {
  try {
    await main(Bun.argv.slice(2));
  } catch (error) {
    console.error(`Drain probe incomplete: ${error instanceof Error ? error.message : 'unknown error'}`);
    process.exitCode ||= 1;
  }
}
