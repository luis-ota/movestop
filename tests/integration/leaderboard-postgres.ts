import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { digest, newToken } from '../../server/leaderboard/google';
import { postgresRankingStore, type RankedMatch } from '../../server/leaderboard/store';

if (process.env.CI !== 'true' || process.env.LEADERBOARD_DISPOSABLE_CI !== '1') {
  throw new Error('Run only on the isolated leaderboard CI container network');
}

// No environment DSN override. This hostname is an alias only on the CI job's
// private Docker network, using only fixture credentials and an empty database.
const host = 'leaderboard-ci-db';
const database = 'movestop';
const owner = new Pool({ host, database, user: 'postgres', password: 'ci-owner-fixture', max: 1 });
const app = new Pool({ host, database, user: 'movestop_leaderboard_app', password: 'ci-runtime-fixture', max: 4 });
const store = postgresRankingStore((sql, params) => app.query(sql, params));
const issuer = 'https://accounts.google.com' as const;
const session = () => digest(newToken());

async function signIn(subject: string, previous: string | null = null) {
  const token = session();
  await store.createSession({ issuer, subject }, token, previous);
  assert.deepEqual(await store.profile(token), { nickname: null });
  return token;
}

async function databaseTime() {
  const { rows } = await owner.query('SELECT clock_timestamp() AS time');
  return (rows[0].time as Date).getTime();
}

async function startTime() {
  // Leave room for the eligibility guard in ordinary, non-boundary cases.
  await Bun.sleep(65);
  return databaseTime();
}

async function match(winner: string, loser: string, startedAt: number, winnerSkin = 'skin-oni'): Promise<RankedMatch> {
  // Use the same fixture clock for both endpoints. Keep auth cutoffs in SQL.
  const completedAt = await databaseTime();
  assert.ok(completedAt >= startedAt, 'A fixture match cannot complete before it starts');
  return {
    id: randomUUID(), startedAt, completedAt,
    winner: { session: winner, skin: winnerSkin }, loser: { session: loser, skin: 'skin-kitsune' },
  };
}

try {
  assert.equal((await owner.query("SELECT to_regnamespace('leaderboard') AS existing")).rows[0].existing, null);
  await owner.query(`REVOKE CREATE ON SCHEMA public FROM PUBLIC;
    CREATE ROLE movestop_migrator NOLOGIN;
    CREATE ROLE movestop_leaderboard_app LOGIN PASSWORD 'ci-runtime-fixture';
    GRANT CREATE ON DATABASE movestop TO movestop_migrator;
    REVOKE CONNECT ON DATABASE movestop FROM PUBLIC;
    GRANT CONNECT ON DATABASE movestop TO movestop_leaderboard_app`);
  await owner.query('SET ROLE movestop_migrator');
  for (const version of ['001_leaderboard.sql', '002_result_retry_eligibility.sql']) {
    await owner.query(await Bun.file(new URL(`../../server/leaderboard/migrations/${version}`, import.meta.url)).text());
  }
  await owner.query('RESET ROLE');
  await assert.rejects(app.query('CREATE TABLE leaderboard.not_allowed (id uuid)'), { code: '42501' });
  await assert.rejects(app.query('DELETE FROM leaderboard.matches'), { code: '42501' });
  await assert.rejects(app.query("UPDATE leaderboard.accounts SET subject = 'not-allowed'"), { code: '42501' });

  const expiredState = session(), state = session();
  const attempt = { verifier: newToken(), nonce: newToken() };
  await store.startLogin(state, attempt);
  const consumed = await Promise.all([store.consumeLogin(state), store.consumeLogin(state)]);
  assert.equal(consumed.filter(x => x === null).length, 1);
  assert.deepEqual(consumed.find(Boolean), attempt);
  await store.startLogin(expiredState, attempt);
  await owner.query("UPDATE leaderboard.login_attempts SET expires_at = clock_timestamp() - interval '1 second' WHERE state_hash = $1", [expiredState]);
  assert.equal(await store.consumeLogin(expiredState), null);

  const alpha = await signIn('dummy-alpha');
  const betaOld = await signIn('dummy-beta');
  const beta = await signIn('dummy-beta', betaOld);
  assert.equal(await store.profile(betaOld), null);
  assert.equal(await store.saveProfile(alpha, 'Alpha'), true);
  const early = await startTime();
  assert.equal(await store.record(await match(alpha, beta, early)), false); // signed in but not opted in
  await Bun.sleep(3);
  assert.equal(await store.saveProfile(beta, 'Beta'), true);
  assert.equal(await store.record(await match(alpha, beta, early)), false); // opted in too late
  const started = await startTime();
  assert.equal(await store.record(await match(alpha, betaOld, started)), false); // replaced session
  const alphaOtherSession = session();
  await store.createSession({ issuer, subject: 'dummy-alpha' }, alphaOtherSession, null);
  assert.deepEqual(await store.profile(alphaOtherSession), { nickname: 'Alpha' });
  assert.equal(await store.record(await match(alpha, alphaOtherSession, await startTime())), false); // same account, different sessions

  const first = await match(alpha, beta, started);
  assert.deepEqual((await Promise.all([store.record(first), store.record(first)])).sort(), [false, true]);
  const rematch = await match(alpha, beta, await startTime(), 'skin-ronin');
  assert.ok(rematch.startedAt > first.completedAt, 'The rematch starts after the first match completes');
  assert.equal(await store.record(rematch), true);
  assert.deepEqual(await store.top(), [
    { nickname: 'Alpha', wins: 2, matches: 2, skin: 'skin-ronin' },
    { nickname: 'Beta', wins: 0, matches: 2, skin: 'skin-kitsune' },
  ]);

  // A committed result survives losing the writer process/connection. A fresh
  // runtime connection replaying the same payload cannot count it a second time.
  const reopened = new Pool({ host, database, user: 'movestop_leaderboard_app', password: 'ci-runtime-fixture', max: 1 });
  try {
    const fresh = postgresRankingStore((sql, params) => reopened.query(sql, params));
    assert.equal(await fresh.record(first), false);
    assert.equal((await fresh.top())[0].matches, 2);
  } finally {
    await reopened.end();
  }

  const beforeRemoving = await startTime();
  const completedBeforeOptOut = await match(alpha, beta, beforeRemoving);
  await Bun.sleep(65);
  assert.equal(await store.saveProfile(beta, null), true);
  assert.deepEqual(await store.profile(beta), { nickname: null });
  assert.equal((await store.top()).length, 1);
  assert.equal(await store.record(completedBeforeOptOut), true); // delayed write; valid throughout match
  assert.equal((await store.top()).length, 1); // delayed write may not republish the opted-out player
  await Bun.sleep(3);
  assert.equal(await store.saveProfile(beta, 'Beta again'), true);
  assert.equal(await store.record(await match(alpha, beta, beforeRemoving)), false); // opt-out occurred mid-match
  assert.equal((await store.top())[1].nickname, 'Beta again');
  const beforeEditing = await startTime();
  assert.equal(await store.saveProfile(beta, 'Beta renamed'), true);
  assert.equal(await store.record(await match(alpha, beta, beforeEditing)), true); // nickname edits preserve consent

  const completedBeforeSignOut = await match(alpha, beta, await startTime());
  await Bun.sleep(65);
  await store.revokeSession(beta);
  assert.equal(await store.profile(beta), null);
  assert.equal(await store.record(completedBeforeSignOut), true);
  assert.equal(await store.record(await match(alpha, beta, await startTime())), false);
  await owner.query("UPDATE leaderboard.sessions SET expires_at = clock_timestamp() - interval '1 second' WHERE token_hash = $1", [alpha]);
  assert.equal(await store.profile(alpha), null);
  assert.equal(await store.saveProfile(alpha, 'Rejected'), false);
  assert.equal(await store.record(await match(alpha, alphaOtherSession, await startTime())), false);

  // Build a tied field larger than the public limit. Compare ordering to a
  // fixture-only owner query (UUID must never appear in the public response).
  for (let index = 0; index < 12; index++) {
    const player = await signIn(`dummy-tied-${index}`);
    assert.equal(await store.saveProfile(player, `Tied ${index}`), true);
    assert.equal(await store.record(await match(player, alphaOtherSession, await startTime())), true);
  }
  const tied = (await owner.query("SELECT nickname FROM leaderboard.accounts WHERE nickname LIKE 'Tied %' ORDER BY id")).rows;
  const board = await store.top();
  assert.equal(board.length, 10);
  assert.equal(board[0].nickname, 'Alpha');
  assert.deepEqual(board.slice(1).map(row => row.nickname), tied.slice(0, 9).map(row => row.nickname));
  assert.deepEqual(Object.keys(board[0]).sort(), ['matches', 'nickname', 'skin', 'wins']);
  await store.prune();
  assert.equal((await owner.query('SELECT 1 FROM leaderboard.login_attempts WHERE state_hash=$1', [expiredState])).rowCount, 0);
  assert.equal((await owner.query('SELECT 1 FROM leaderboard.sessions WHERE token_hash=$1', [alpha])).rowCount, 1);
  await owner.query("UPDATE leaderboard.sessions SET expires_at = clock_timestamp() - interval '25 hours' WHERE token_hash = $1", [alpha]);
  await store.prune();
  assert.equal((await owner.query('SELECT 1 FROM leaderboard.sessions WHERE token_hash=$1', [alpha])).rowCount, 0);

  // Write the fixture cutoffs as native PG timestamps, not JavaScript Dates:
  // converting the cutoff through JS would hide the sub-millisecond bug.
  const boundary = await signIn('dummy-boundary');
  const opponent = await signIn('dummy-boundary-opponent');
  await store.saveProfile(boundary, 'Boundary');
  await store.saveProfile(opponent, 'Boundary opponent');
  const window = await match(boundary, opponent, await startTime());
  const completion = new Date(window.completedAt);
  const cutoffs = [
    { offset: '-1 microsecond', ranked: false },
    { offset: '0 microseconds', ranked: false },
    { offset: '1 microsecond', ranked: false }, // same millisecond as the recorded completion
    { offset: '50999 microseconds', ranked: false }, // just inside the conservative cutoff
    { offset: '51000 microseconds', ranked: false }, // exact cutoff: no inferred order
    { offset: '51001 microseconds', ranked: true },
  ];
  for (const { offset, ranked } of cutoffs) {
    await owner.query(`UPDATE leaderboard.accounts SET nickname = NULL, opted_in_at = NULL,
      closed_consents = tstzmultirange(tstzrange($2::timestamptz - interval '1 hour',
        $2::timestamptz + $3::interval, '()')) WHERE subject = $1`, ['dummy-boundary', completion, offset]);
    assert.equal(await store.record({ ...window, id: randomUUID() }), ranked, `Opt-out: ${offset}`);
  }
  await owner.query(`UPDATE leaderboard.accounts SET nickname = 'Boundary', opted_in_at = $1::timestamptz - interval '1 hour',
    closed_consents = '{}' WHERE subject = 'dummy-boundary'`, [completion]);
  for (const { offset, ranked } of cutoffs) {
    await owner.query('UPDATE leaderboard.sessions SET revoked_at = $2::timestamptz + $3::interval WHERE token_hash = $1',
      [boundary, completion, offset]);
    assert.equal(await store.record({ ...window, id: randomUUID() }), ranked, `Sign-out: ${offset}`);
  }
  await owner.query('UPDATE leaderboard.sessions SET revoked_at = NULL WHERE token_hash = $1', [boundary]);
  const start = new Date(window.startedAt);
  for (const [offset, ranked] of [['-51001 microseconds', true], ['-51000 microseconds', false], ['-50999 microseconds', false]] as const) {
    await owner.query('UPDATE leaderboard.accounts SET opted_in_at = $1::timestamptz + $2::interval WHERE subject = $3',
      [start, offset, 'dummy-boundary']);
    assert.equal(await store.record({ ...window, id: randomUUID() }), ranked, `Opt-in: ${offset}`);
  }

  await owner.query(`UPDATE leaderboard.accounts SET opted_in_at = $1::timestamptz - interval '1 hour'
    WHERE subject = 'dummy-boundary'`, [start]);
  // Creation must strictly precede start - 51 ms. Expiry must be strictly
  // later than completion + 51 ms. The owner sets only fixture timestamps;
  // each verdict comes from the restricted runtime role's real write query.
  for (const [offset, ranked] of [['-1 microsecond', true], ['0 microseconds', false], ['1 microsecond', false]] as const) {
    await owner.query(`UPDATE leaderboard.sessions SET created_at = $2::timestamptz - interval '51 milliseconds' + $3::interval
      WHERE token_hash = $1`, [boundary, start, offset]);
    assert.equal(await store.record({ ...window, id: randomUUID() }), ranked, `Session creation relative to start cutoff: ${offset}`);
  }
  await owner.query(`UPDATE leaderboard.sessions SET created_at = $2::timestamptz - interval '1 hour'
    WHERE token_hash = $1`, [boundary, start]);
  for (const [offset, ranked] of [['-1 microsecond', false], ['0 microseconds', false], ['1 microsecond', true]] as const) {
    await owner.query(`UPDATE leaderboard.sessions SET expires_at = $2::timestamptz + interval '51 milliseconds' + $3::interval
      WHERE token_hash = $1`, [boundary, completion, offset]);
    assert.equal(await store.record({ ...window, id: randomUUID() }), ranked, `Session expiry relative to completion cutoff: ${offset}`);
  }
  console.log('Leaderboard PostgreSQL integration passed');
} finally {
  await Promise.all([app.end(), owner.end()]);
}
