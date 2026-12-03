import { timingSafeEqual } from 'node:crypto';
import { DEFAULT_SKIN, findSkin } from '../../src/game/catalog';
import { LEADERBOARD_API, LEADERBOARD_PATH, NICKNAME_LIMIT } from '../../src/shared/leaderboard';
import { securedHeaders } from '../security';
import { GOOGLE_CALLBACK, digest, isToken, newToken, type GoogleOIDC } from './google';
import type { RankedMatch, RankingStore } from './store';
import { ResultQueue } from './result-queue';

const SESSION = '__Host-movestop-ranking';
const FLOW = '__Host-movestop-ranking-flow';
const START = `${LEADERBOARD_API}/auth/google/start`;
const PROFILE = `${LEADERBOARD_API}/profile`;
const SIGN_OUT = `${LEADERBOARD_API}/sign-out`;

function headers() {
  const out = securedHeaders({ 'Cache-Control': 'no-store' });
  out.set('Referrer-Policy', 'no-referrer');
  return out;
}

function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: headers() });
}

export const disabledLeaderboard = () => json({ enabled: false }, 404);

function cookie(req: Request, name: string): string | null {
  let found: string | null = null;
  for (const item of (req.headers.get('Cookie') ?? '').split(';')) {
    const [key, value, extra] = item.trim().split('=');
    if (key !== name) continue;
    if (found || extra !== undefined || !isToken(value ?? null)) return null;
    found = value;
  }
  return found;
}

function addCookie(out: Headers, name: string, value: string, age: number): void {
  out.append('Set-Cookie', `${name}=${value}; Path=/; Max-Age=${age}; Secure; HttpOnly; SameSite=Lax`);
}

function redirect(location: string, cookies?: (out: Headers) => void) {
  const out = headers();
  out.set('Location', location);
  cookies?.(out);
  return new Response(null, { status: 303, headers: out });
}

export function parseNickname(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const nickname = input.trim().normalize('NFC');
  if (Array.from(nickname).length > NICKNAME_LIMIT ||
      !/^[\p{L}\p{N}](?:[\p{L}\p{N}\p{M} ._'-]*)$/u.test(nickname)) return null;
  return nickname;
}

export interface LeaderboardService {
  handle(req: Request, ip?: string): Promise<Response>;
  socketSession(req: Request): string | undefined;
  record(match: RankedMatch): void;
  flushResults(timeoutMs: number): Promise<number>;
}

export function createLeaderboardService(origin: string, store: RankingStore, google: GoogleOIDC,
  warn: (message: string) => void = console.warn): LeaderboardService {
  let inFlight = 0;
  let pruneAt = 0;
  let logAt = 0;
  let loginWindow = 0;
  let starts = 0;
  const ipStarts = new Map<string, number>();
  const resultLogAt = new Map<string, number>();
  const results = new ResultQueue(match => store.record(match), event => {
    const now = Date.now();
    if ((resultLogAt.get(event) ?? 0) > now) return;
    resultLogAt.set(event, now + 60_000);
    const message = event === 'retry' ? 'Ranking write failed; retry scheduled.' :
      event === 'capacity' ? 'Result queue is full; new ranking results may be lost.' : 'Pending ranking results have expired.';
    warn(`[leaderboard] ${message}`);
  });

  function reportFailure() {
    const now = Date.now();
    if (now < logAt) return;
    logAt = now + 60_000;
    warn('[leaderboard] An operation failed; guest gameplay is unaffected.');
  }

  async function handle(req: Request, url: URL, ip: string) {
    const path = url.pathname;
    if (path === LEADERBOARD_API && req.method === 'GET') {
      return json({ players: await store.top() });
    }
    if (path === GOOGLE_CALLBACK && req.method === 'GET') {
      const fail = () => redirect(`${LEADERBOARD_PATH}?login=failed`, out => addCookie(out, FLOW, '', 0));
      const browserState = cookie(req, FLOW);
      const [state, ...extraStates] = url.searchParams.getAll('state');
      if (!browserState || extraStates.length || !isToken(state ?? null) ||
          !timingSafeEqual(Buffer.from(state), Buffer.from(browserState))) {
        return redirect(`${LEADERBOARD_PATH}?login=failed`);
      }
      try {
        const attempt = await store.consumeLogin(digest(state));
        const [code, ...extraCodes] = url.searchParams.getAll('code');
        if (!attempt || !code || code.length > 2048 || extraCodes.length || url.searchParams.has('error')) return fail();
        const identity = await google.identity(code, attempt);
        const current = newToken();
        const previous = cookie(req, SESSION);
        await store.createSession(identity, digest(current), previous && digest(previous));
        return redirect(LEADERBOARD_PATH, out => {
          addCookie(out, FLOW, '', 0);
          addCookie(out, SESSION, current, 7 * 86_400);
        });
      } catch {
        reportFailure();
        return fail();
      }
    }

    const rawSession = cookie(req, SESSION);
    const session = rawSession && digest(rawSession);
    if (path === PROFILE && req.method === 'GET') {
      return json({ profile: session ? await store.profile(session) : null });
    }
    if (req.method !== 'POST' || ![START, PROFILE, SIGN_OUT].includes(path)) return json({ error: 'Not found' }, 404);
    if (req.headers.get('Origin') !== origin) return json({ error: 'Forbidden' }, 403);

    if (path === START) {
      const now = Date.now();
      if (now >= loginWindow) {
        loginWindow = now + 60_000;
        starts = 0;
        ipStarts.clear();
      }
      const fromIp = ipStarts.get(ip) ?? 0;
      if (starts >= 90 || fromIp >= 8) return json({ error: 'Too many sign-in attempts' }, 429);
      ipStarts.set(ip, fromIp + 1);
      starts++;
      const state = newToken();
      const attempt = { verifier: newToken(), nonce: newToken() };
      await store.startLogin(digest(state), attempt);
      if (now >= pruneAt) {
        pruneAt = now + 60_000;
        void Promise.resolve().then(() => store.prune()).catch(reportFailure);
      }
      const out = headers();
      addCookie(out, FLOW, state, 600);
      return Response.json({ authorize: google.authorize(state, attempt) }, { headers: out });
    }

    // No CORS and no form-compatible mutations. Exact Origin is still required.
    if (req.headers.get('X-Movestop-Ranking') !== '1') return json({ error: 'Forbidden' }, 403);
    if (!session) return json({ error: 'Sign in first' }, 401);
    if (path === SIGN_OUT) {
      await store.revokeSession(session);
      const out = headers();
      addCookie(out, SESSION, '', 0);
      return new Response(null, { status: 204, headers: out });
    }

    if (req.headers.get('Content-Type')?.split(';')[0] !== 'application/json') {
      return json({ error: 'JSON required' }, 415);
    }
    const body = await req.text();
    if (body.length > 512) return json({ error: 'Request too large' }, 413);
    let input: Record<string, unknown> | null;
    try { input = JSON.parse(body); } catch { input = null; }
    const nickname = input?.action === 'publish' ? parseNickname(input.nickname) : null;
    if (input?.action !== 'remove' && nickname === null) return json({ error: 'Invalid nickname' }, 400);
    return (await store.saveProfile(session, nickname)) ? json({ profile: { nickname } }) : json({ error: 'Sign in first' }, 401);
  }

  return {
    async handle(req, ip = 'unknown') {
      // Status is cheap and independent of the DB, including during downtime.
      const url = new URL(req.url);
      if (url.pathname === `${LEADERBOARD_API}/status` && req.method === 'GET') return json({ enabled: true });
      if (inFlight >= 12) return json({ error: 'Leaderboard unavailable' }, 503);
      inFlight++;
      try {
        return await handle(req, url, ip);
      } catch {
        reportFailure();
        return json({ error: 'Leaderboard unavailable' }, 503);
      } finally {
        inFlight--;
      }
    },
    socketSession(req) {
      // The game may allow additional origins. They must never carry ranking authority.
      if (req.headers.get('Origin') !== origin) return undefined;
      const token = cookie(req, SESSION);
      return token ? digest(token) : undefined;
    },
    record(match) {
      if (match.winner.session === match.loser.session) return;
      results.enqueue({
        ...match,
        winner: { ...match.winner, skin: findSkin(match.winner.skin || DEFAULT_SKIN).id },
        loser: { ...match.loser, skin: findSkin(match.loser.skin || DEFAULT_SKIN).id },
      });
    },
    flushResults: timeoutMs => results.flush(timeoutMs),
  };
}
