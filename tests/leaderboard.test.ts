import { describe, expect, it, mock } from 'bun:test';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { DuelRoom } from '../server/duel-room';
import { configureLeaderboard } from '../server/leaderboard/bootstrap';
import { rankedDuelHandler } from '../server/leaderboard/duel-results';
import { GOOGLE_CALLBACK, digest, googleOIDC, newToken, verifyGoogleIdentity } from '../server/leaderboard/google';
import { createLeaderboardService, disabledLeaderboard, parseNickname } from '../server/leaderboard/service';
import { postgresRankingStore, type LoginAttempt, type RankedMatch, type RankingStore } from '../server/leaderboard/store';
import { LEADERBOARD_API } from '../src/shared/leaderboard';
import { ACTIONS, DUEL_ROUNDS_TO_WIN } from '../src/shared/duel';
import { act, enterLive, fakeSocket, makePlayer, messagesOf, place, stepRoom, stopTimer } from './support/duel-harness';

const origin = 'https://game.example';
const sessionCookie = '__Host-movestop-ranking';
const flowCookie = '__Host-movestop-ranking-flow';
const clientId = 'dummy.apps.googleusercontent.com';

function fixture() {
  const flows = new Map<string, LoginAttempt>();
  const sessions = new Map<string, { nickname: string | null }>();
  const createSession = mock(async (_, replacement: string, previous: string | null) => {
    if (previous) sessions.delete(previous);
    sessions.set(replacement, { nickname: null });
  });
  const record = mock(async (_: RankedMatch) => true);
  const store: RankingStore = {
    async top() { return [{ nickname: 'Ronin', skin: 'skin-ronin', wins: 1, matches: 2 }]; },
    async profile(session) { return sessions.get(session) ?? null; },
    async saveProfile(session, nickname) {
      if (!sessions.has(session)) return false;
      sessions.set(session, { nickname });
      return true;
    },
    async startLogin(state, attempt) { flows.set(state, attempt); },
    async consumeLogin(state) {
      const attempt = flows.get(state);
      flows.delete(state);
      return attempt ?? null;
    },
    createSession, record,
    async revokeSession(session) { sessions.delete(session); },
    async prune() {},
  };
  const identity = mock(async (_code: string, _attempt: LoginAttempt) =>
    ({ issuer: 'https://accounts.google.com' as const, subject: 'dummy-subject' }));
  const warn = mock(() => {});
  const service = createLeaderboardService(origin, store, {
    ...googleOIDC({ origin, clientId, clientSecret: 'not-a-real-secret' }), identity,
  }, warn);
  return { flows, sessions, createSession, record, store, identity, service, warn };
}

function post(path: string, headers: Record<string, string> = {}, body?: unknown) {
  return new Request(`${origin}${LEADERBOARD_API}${path}`, {
    method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

describe('leaderboard HTTP and sessions (no network)', () => {
  it('defaults off, even if credentials or a legacy truthy flag are present', async () => {
    expect(configureLeaderboard({})).toBeNull();
    expect(configureLeaderboard({ LEADERBOARD_ENABLED: 'true', LEADERBOARD_GOOGLE_CLIENT_SECRET: 'dummy' })).toBeNull();
    expect(disabledLeaderboard().status).toBe(404);
  });

  it('refuses runtime activation with no whole-match proof, even with complete configuration', () => {
    const warn = mock(() => {});
    expect(configureLeaderboard({
      LEADERBOARD_ENABLED: '1',
      LEADERBOARD_PUBLIC_ORIGIN: origin,
      LEADERBOARD_DATABASE_URL: 'postgres://movestop_leaderboard_app:dummy@db.example.invalid/movestop',
      LEADERBOARD_GOOGLE_CLIENT_ID: clientId,
      LEADERBOARD_GOOGLE_CLIENT_SECRET: 'dummy',
    }, warn)).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith('[leaderboard] Activation blocked: match interval eligibility cannot be proven.');
  });

  it('serves the public board and anonymous status without Google identity fields', async () => {
    const { service } = fixture();
    const top = await service.handle(new Request(`${origin}${LEADERBOARD_API}`));
    expect(top.headers.get('Cache-Control')).toBe('no-store');
    expect(await top.json()).toEqual({ players: [{ nickname: 'Ronin', skin: 'skin-ronin', wins: 1, matches: 2 }] });
    expect(await (await service.handle(new Request(`${origin}${LEADERBOARD_API}/profile`))).json()).toEqual({ profile: null });
  });

  it('binds authorization to one browser and one attempt, and rotates the session', async () => {
    const { service, flows, sessions, createSession, identity } = fixture();
    const old = newToken();
    sessions.set(digest(old), { nickname: 'Before' });
    const start = await service.handle(post('/auth/google/start'));
    const auth = new URL((await start.json()).authorize);
    const state = auth.searchParams.get('state')!;
    const flow = flows.get(digest(state))!;
    expect(auth.origin).toBe('https://accounts.google.com');
    expect(auth.searchParams.get('scope')).toBe('openid');
    expect(auth.searchParams.get('response_type')).toBe('code');
    expect(auth.searchParams.get('redirect_uri')).toBe(origin + GOOGLE_CALLBACK);
    expect(auth.searchParams.get('nonce')).toBe(flow.nonce);
    expect(auth.searchParams.get('code_challenge')).toBe(digest(flow.verifier));
    expect(auth.searchParams.get('code_challenge_method')).toBe('S256');
    expect(start.headers.get('Set-Cookie')).toBe(`${flowCookie}=${state}; Path=/; Max-Age=600; Secure; HttpOnly; SameSite=Lax`);

    const url = `${origin}${GOOGLE_CALLBACK}?code=test&state=${state}&return=https://other.example`;
    const bad = await service.handle(new Request(url, { headers: { Cookie: `${flowCookie}=${newToken()}` } }));
    expect(bad.headers.get('Location')).toBe('/leaderboard?login=failed');
    expect(identity).not.toHaveBeenCalled();
    const req = () => new Request(url, { headers: { Cookie: `${flowCookie}=${state}; ${sessionCookie}=${old}` } });
    const response = await service.handle(req());
    expect(response.headers.get('Location')).toBe('/leaderboard');
    expect(response.headers.get('Referrer-Policy')).toBe('no-referrer');
    const cookies = response.headers.getSetCookie();
    expect(cookies).toHaveLength(2);
    expect(cookies[0]).toContain('Max-Age=0');
    const session = cookies[1].split(';')[0].split('=')[1];
    expect(session).not.toBe(old);
    expect(sessions.has(digest(old))).toBe(false);
    expect(createSession).toHaveBeenCalledWith({ issuer: 'https://accounts.google.com', subject: 'dummy-subject' }, digest(session), digest(old));
    expect((await service.handle(req())).headers.get('Location')).toBe('/leaderboard?login=failed');
    expect(identity).toHaveBeenCalledTimes(1);
  });

  it('requires same-origin changes, explicit opt-in, and revokes the server session on sign-out', async () => {
    const { service, sessions } = fixture();
    const token = newToken();
    const Cookie = `${sessionCookie}=${token}`;
    const formHeaders = { Cookie, 'X-Movestop-Ranking': '1' };
    const publish = { action: 'publish', nickname: '  Rōnin-1  ' };
    sessions.set(digest(token), { nickname: null });
    expect((await service.handle(post('/auth/google/start', { Origin: 'https://other.example' }))).status).toBe(403);
    expect((await service.handle(post('/profile', { ...formHeaders, Origin: 'https://other.example' }, publish))).status).toBe(403);
    expect((await service.handle(post('/profile', { Cookie }, publish))).status).toBe(403);
    expect((await service.handle(post('/profile', formHeaders, { nickname: 'Ronin' }))).status).toBe(400);
    expect((await service.handle(post('/profile', formHeaders, { ...publish, nickname: '<img src=x>' }))).status).toBe(400);
    expect(parseNickname('Ronin\u202E')).toBeNull();
    expect(await (await service.handle(post('/profile', formHeaders, publish))).json()).toEqual({ profile: { nickname: 'Rōnin-1' } });
    expect(await (await service.handle(post('/profile', formHeaders, { action: 'remove' }))).json()).toEqual({ profile: { nickname: null } });
    expect(service.socketSession(new Request(`${origin}/ws`, { headers: { Cookie, Origin: origin } }))).toBe(digest(token));
    expect(service.socketSession(new Request(`${origin}/ws`, { headers: { Cookie, Origin: 'https://other.example' } }))).toBeUndefined();
    const out = await service.handle(post('/sign-out', formHeaders));
    expect(out.status).toBe(204);
    expect(out.headers.get('Set-Cookie')).toContain('Max-Age=0');
    expect((await service.handle(post('/profile', formHeaders, publish))).status).toBe(401);
  });
});

describe('Google token verification (local dummy keys)', () => {
  it('requires signed, fresh Google ID tokens bound to the configured audience and nonce', async () => {
    const alice = await generateKeyPair('RS256');
    const bob = await generateKeyPair('RS256');
    const key = createLocalJWKSet({ keys: [await exportJWK(alice.publicKey)] });
    const nonce = newToken();
    const claims = { iss: 'accounts.google.com', aud: clientId, sub: 'opaque-sub', nonce,
      email: 'never-return@example.invalid', picture: 'https://never-return.example.invalid/' };
    const sign = (overrides = {}, signingKey = alice.privateKey) => new SignJWT({
      ...claims, exp: Math.floor(Date.now() / 1000) + 20, ...overrides,
    }).setIssuedAt().setProtectedHeader({ alg: 'RS256' }).sign(signingKey);
    expect(await verifyGoogleIdentity(await sign(), clientId, nonce, key)).toEqual({
      issuer: 'https://accounts.google.com', subject: 'opaque-sub',
    });
    for (const overrides of [{ iss: 'https://other.example' }, { aud: 'different' }, { azp: 'different' },
      { exp: 1 }, { exp: undefined }, { sub: undefined }, { nonce: newToken() }]) {
      await expect(verifyGoogleIdentity(await sign(overrides), clientId, nonce, key)).rejects.toThrow();
    }
    await expect(verifyGoogleIdentity(await sign({}, bob.privateKey), clientId, nonce, key)).rejects.toThrow();
  });
});

describe('authoritative match completion (mock persistence)', () => {
  it('widens both eligibility bounds without changing the stored completion time', async () => {
    const query = mock(async (_sql: string, _args?: unknown[]) => ({ rows: [{ id: 'result' }] }));
    const store = postgresRankingStore(query);
    const startedAt = 1_700_000_000_123, completedAt = startedAt + 10_000;
    const match: RankedMatch = { id: 'result', startedAt, completedAt,
      winner: { session: 'one', skin: 'skin-oni' }, loser: { session: 'two', skin: 'skin-kitsune' } };
    expect(await store.record(match)).toBe(true);
    expect(query.mock.calls[0][1]).toEqual(['result', 'one', 'two', new Date(startedAt - 51),
      'skin-oni', 'skin-kitsune', new Date(completedAt), new Date(completedAt + 51)]);
    for (const invalid of [NaN, Infinity, startedAt - 1, completedAt + 0.25, Number.MAX_SAFE_INTEGER]) {
      expect(await store.record({ ...match, completedAt: invalid })).toBe(false);
    }
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('only enqueues completed public matches between two different session digests', async () => {
    const { service, record, warn } = fixture();
    function play(privateRoom: boolean, mode: 'finished' | 'guest' | 'same-session' | 'forfeit' | 'aborted') {
      const first = fakeSocket(), second = fakeSocket();
      const room = new DuelRoom({ code: 'REUSED', onEmpty() {}, onClosed() {}, onCompleted: rankedDuelHandler(service, privateRoom) });
      stopTimer(room);
      const winner = makePlayer(first, 0, 'p0', 'Private name');
      const loser = makePlayer(second, 1, 'p1', 'Other name');
      winner.rankingSession = 'first-digest';
      loser.rankingSession = mode === 'guest' ? undefined : mode === 'same-session' ? 'first-digest' : 'second-digest';
      winner.skin = 'not-a-catalog-id';
      loser.skin = 'skin-oni';
      room.join(winner);
      room.join(loser);
      if (mode === 'forfeit') room.leave(loser.id);
      else if (mode === 'aborted') room.close();
      else for (let round = 1; round <= DUEL_ROUNDS_TO_WIN; round++) {
        enterLive(room);
        place(winner, -1.5, -3, [1, 0]);
        place(loser, 0, -3, [0, 1]);
        act(room, winner, round, ACTIONS.slash);
        while (room.state === 'roundEnd') stepRoom(room, 1);
      }
      expect(messagesOf(first, 'end')).toHaveLength(mode === 'aborted' ? 0 : 1);
      for (let tick = 0; tick < 130; tick++) stepRoom(room, 1);
      room.close();
    }
    play(true, 'finished');
    play(false, 'guest');
    play(false, 'same-session');
    play(false, 'forfeit');
    play(false, 'aborted');
    await Bun.sleep(0);
    expect(record).not.toHaveBeenCalled();
    play(false, 'finished');
    expect(record).not.toHaveBeenCalled(); // result delivery never waits for persistence
    expect(await service.flushResults(1_000)).toBe(0);
    expect(record).toHaveBeenCalledTimes(1);
    expect(record.mock.calls[0][0].winner).toEqual({ session: 'first-digest', skin: 'skin-ronin' });
    expect(record.mock.calls[0][0].loser).toEqual({ session: 'second-digest', skin: 'skin-oni' });
    expect(warn).not.toHaveBeenCalled();
  });
});
