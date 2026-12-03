import { Pool } from 'pg';
import { googleOIDC } from './google';
import { createLeaderboardService } from './service';
import { postgresRankingStore } from './store';

// Do not flip this constant as a rollout step. Replace the interlock with an
// eligibility design that proves clock/order bounds for the whole match,
// including retries. A startup probe, periodic sample or operator flag cannot
// rule out a step or an unknown offset between observations.
const MATCH_INTERVAL_PROOF_AVAILABLE = false;

export function configureLeaderboard(env: NodeJS.ProcessEnv, warn = console.warn) {
  if (env.LEADERBOARD_ENABLED !== '1') return null;
  if (!MATCH_INTERVAL_PROOF_AVAILABLE) {
    warn('[leaderboard] Activation blocked: match interval eligibility cannot be proven.');
    return null;
  }
  try {
    const origin = new URL(env.LEADERBOARD_PUBLIC_ORIGIN ?? '');
    const database = new URL(env.LEADERBOARD_DATABASE_URL ?? '');
    const clientId = env.LEADERBOARD_GOOGLE_CLIENT_ID;
    const clientSecret = env.LEADERBOARD_GOOGLE_CLIENT_SECRET;
    if (origin.protocol !== 'https:' || origin.origin !== env.LEADERBOARD_PUBLIC_ORIGIN ||
        !['postgres:', 'postgresql:'].includes(database.protocol) || database.pathname !== '/movestop' ||
        database.username !== 'movestop_leaderboard_app' || !database.password || !database.hostname ||
        database.hash || [...database.searchParams.keys()].some(key => key !== 'sslmode') ||
        !clientId?.endsWith('.apps.googleusercontent.com') || !clientSecret) throw new Error('Invalid configuration');

    // No connection or migration on boot. The pool stays isolated from gameplay/payments.
    const pool = new Pool({ connectionString: database.href, max: 3, idleTimeoutMillis: 10_000,
      connectionTimeoutMillis: 1_500, statement_timeout: 1_500, query_timeout: 2_000,
      application_name: 'movestop_leaderboard' });
    pool.on('error', () => { /* pg discards idle broken clients; never log connection errors. */ });
    return createLeaderboardService(origin.origin, postgresRankingStore((sql, args) => pool.query(sql, args)),
      googleOIDC({ origin: origin.origin, clientId, clientSecret }));
  } catch {
    warn('[leaderboard] Invalid configuration; feature is disabled.');
    return null;
  }
}
