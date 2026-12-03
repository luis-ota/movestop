import { randomUUID } from 'node:crypto';
import { LEADERBOARD_LIMIT, type RankedPlayer, type RankingProfile } from '../../src/shared/leaderboard';

export interface LoginAttempt {
  verifier: string;
  nonce: string;
}

export interface GoogleIdentity {
  issuer: 'https://accounts.google.com';
  subject: string;
}

export interface RankedMatch {
  id: string;
  startedAt: number;
  completedAt: number;
  winner: { session: string; skin: string };
  loser: { session: string; skin: string };
}

export interface RankingStore {
  top(): Promise<RankedPlayer[]>;
  profile(session: string): Promise<RankingProfile | null>;
  saveProfile(session: string, nickname: string | null): Promise<boolean>;
  startLogin(state: string, attempt: LoginAttempt): Promise<void>;
  consumeLogin(state: string): Promise<LoginAttempt | null>;
  createSession(identity: GoogleIdentity, session: string, previous: string | null): Promise<void>;
  revokeSession(session: string): Promise<void>;
  record(match: RankedMatch): Promise<boolean>;
  prune(): Promise<void>;
}

type Query = (sql: string, parameters?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;

// Conditional SQL guard, exercised with controlled timestamps in PG fixtures.
// This cannot prove the underlying 50 ms bound; bootstrap blocks activation.
// The extra millisecond covers the app's Date.now() precision.
const ELIGIBILITY_MARGIN_MS = 51;

export function postgresRankingStore(query: Query): RankingStore {
  return {
    async top() {
      const { rows } = await query(`
        WITH results AS (
          SELECT winner_id AS player, true AS won FROM leaderboard.matches
          UNION ALL SELECT loser_id, false FROM leaderboard.matches
        ), top AS (
          SELECT a.id, a.nickname, count(*) AS matches, count(*) FILTER (WHERE r.won) AS wins
          FROM results r JOIN leaderboard.accounts a ON a.id = r.player
          WHERE a.opted_in_at IS NOT NULL
          GROUP BY a.id ORDER BY wins DESC, matches ASC, a.id ASC LIMIT $1
        )
        SELECT t.nickname, t.wins, t.matches, last.skin
        FROM top t CROSS JOIN LATERAL (
          (SELECT winner_skin AS skin, completed_at, id FROM leaderboard.matches
           WHERE winner_id = t.id ORDER BY completed_at DESC, id DESC LIMIT 1)
          UNION ALL
          (SELECT loser_skin AS skin, completed_at, id FROM leaderboard.matches
           WHERE loser_id = t.id ORDER BY completed_at DESC, id DESC LIMIT 1)
          ORDER BY completed_at DESC, id DESC LIMIT 1
        ) last
        ORDER BY t.wins DESC, t.matches ASC, t.id ASC`, [LEADERBOARD_LIMIT]);
      return rows.map(row => ({ nickname: String(row.nickname), skin: String(row.skin),
        matches: Number(row.matches), wins: Number(row.wins) }));
    },
    async profile(session) {
      const { rows } = await query(`
        SELECT a.nickname FROM leaderboard.sessions s JOIN leaderboard.accounts a ON a.id = s.account_id
        WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > clock_timestamp()`, [session]);
      return rows[0] ? { nickname: rows[0].nickname as string | null } : null;
    },
    async saveProfile(session, nickname) {
      const { rows } = await query(`
        WITH valid AS (
          SELECT account_id FROM leaderboard.sessions
          WHERE token_hash = $1 AND revoked_at IS NULL AND expires_at > clock_timestamp() FOR SHARE
        )
        UPDATE leaderboard.accounts a SET nickname = $2,
          opted_in_at = CASE WHEN $2::text IS NULL THEN NULL
            ELSE coalesce(a.opted_in_at, clock_timestamp()) END,
          closed_consents = coalesce(
            (SELECT range_agg(c.period) FROM unnest(a.closed_consents) AS c(period)
             WHERE upper(c.period) > statement_timestamp() - interval '24 hours'), '{}'::tstzmultirange)
            + CASE WHEN $2::text IS NULL AND a.opted_in_at IS NOT NULL
                THEN tstzmultirange(tstzrange(a.opted_in_at, greatest(a.opted_in_at, clock_timestamp()), '()'))
                ELSE '{}'::tstzmultirange END
        FROM valid WHERE a.id = valid.account_id RETURNING a.id`, [session, nickname]);
      return rows.length === 1;
    },
    async startLogin(state, { verifier, nonce }) {
      await query(`INSERT INTO leaderboard.login_attempts (state_hash, verifier, nonce, expires_at)
        VALUES ($1, $2, $3, statement_timestamp() + interval '10 minutes')`, [state, verifier, nonce]);
    },
    async consumeLogin(state) {
      const { rows } = await query(`DELETE FROM leaderboard.login_attempts
        WHERE state_hash = $1 AND expires_at > statement_timestamp() RETURNING verifier, nonce`, [state]);
      return (rows[0] as unknown as LoginAttempt | undefined) ?? null;
    },
    async createSession({ issuer, subject }, session, previous) {
      // A conflict wait and fresh snapshot are needed for concurrent first logins.
      await query(`INSERT INTO leaderboard.accounts (id, issuer, subject) VALUES ($1, $2, $3)
        ON CONFLICT (issuer, subject) DO NOTHING`, [randomUUID(), issuer, subject]);
      await query(`WITH revoked AS (UPDATE leaderboard.sessions SET revoked_at = clock_timestamp()
          WHERE token_hash = $4 AND revoked_at IS NULL)
        INSERT INTO leaderboard.sessions (token_hash, account_id, expires_at)
        SELECT $3, id, statement_timestamp() + interval '7 days' FROM leaderboard.accounts
        WHERE issuer = $1 AND subject = $2`, [issuer, subject, session, previous]);
    },
    async revokeSession(session) {
      await query('UPDATE leaderboard.sessions SET revoked_at = clock_timestamp() WHERE token_hash = $1 AND revoked_at IS NULL', [session]);
    },
    async record(match) {
      const { id, winner, loser, startedAt, completedAt } = match;
      if (winner.session === loser.session || !Number.isSafeInteger(startedAt) ||
          !Number.isSafeInteger(completedAt) || startedAt > completedAt) return false;
      const earliestStart = new Date(startedAt - ELIGIBILITY_MARGIN_MS);
      const latestCompletion = new Date(completedAt + ELIGIBILITY_MARGIN_MS);
      if (!Number.isFinite(earliestStart.getTime()) || !Number.isFinite(latestCompletion.getTime())) return false;
      // Lock the same session/account rows changed by auth/profile actions, then
      // require coverage of the full uncertainty interval, including both ends.
      // Compare against native PG timestamps: truncating or rounding an auth
      // change could move it outside the uncertain interval and admit a result.
      const { rows } = await query(`
        WITH participants AS MATERIALIZED (
          SELECT s.token_hash, s.created_at, s.expires_at, s.revoked_at,
            a.id AS account_id, a.opted_in_at, a.closed_consents
          FROM leaderboard.sessions s JOIN leaderboard.accounts a ON s.account_id = a.id
          WHERE s.token_hash IN ($2, $3)
          ORDER BY s.token_hash FOR SHARE OF s, a
        ), eligible AS (
          SELECT token_hash, account_id FROM participants
          WHERE created_at < $4::timestamptz AND least(expires_at, revoked_at) > $8::timestamptz
            AND (opted_in_at < $4 OR closed_consents @> tstzrange($4, $8, '[]'))
        )
        INSERT INTO leaderboard.matches (id, winner_id, loser_id, winner_skin, loser_skin, completed_at)
        SELECT $1, w.account_id, l.account_id, $5, $6, $7
        FROM eligible w CROSS JOIN eligible l
        WHERE w.token_hash = $2 AND l.token_hash = $3 AND w.account_id <> l.account_id
        ON CONFLICT (id) DO NOTHING RETURNING id`,
      [id, winner.session, loser.session, earliestStart, winner.skin, loser.skin, new Date(completedAt), latestCompletion]);
      return rows.length === 1;
    },
    async prune() {
      await query(`WITH expired AS (
          SELECT token_hash FROM leaderboard.sessions
          WHERE least(expires_at, revoked_at) <= statement_timestamp() - interval '24 hours'
          ORDER BY least(expires_at, revoked_at) LIMIT 200
        ), removed AS (
          DELETE FROM leaderboard.sessions WHERE token_hash IN (SELECT token_hash FROM expired)
        )
        DELETE FROM leaderboard.login_attempts WHERE state_hash IN (
          SELECT state_hash FROM leaderboard.login_attempts WHERE expires_at <= statement_timestamp()
          ORDER BY expires_at LIMIT 400
        )`);
    },
  };
}
