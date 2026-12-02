# Duel leaderboard

The home page links to `/leaderboard` when the server enables the feature. Anyone can read the top ten. Campaign, quick match, and code-based rooms do not need a login. To rank, sign in with Google, choose a public nickname and explicitly opt in. Sign-out only revokes the current browser session; **Remove me from the leaderboard** hides the profile and deletes its public nickname. Opting in again restores previous ranked results under the new nickname.

## What counts

- Only normal server-authoritative first-to-three match completions in public quick-match rooms count. A private room, leave, disconnect, abandoned match, or shutdown without a normal completion never counts. There is no result write API for clients.
- Both WebSocket connections must carry sessions from the configured MOVESTOP origin. Both players must be distinct accounts with sessions and uninterrupted opt-ins predating match start, still valid when the result is committed. Sign in and opt in before queuing. Switching accounts or signing out can invalidate an in-progress result.
- Each real match has a server-generated UUID, fresh for every match start, including a rematch. Duplicate writes cannot increase counters. A failed, timed-out or overloaded ranking write may be lost without retry: it never delays or changes the duel result. No backfill is planned.
- Order is wins descending, then fewer matches (higher win rate when tied on wins), then stable internal account UUID ascending. Only opted-in players with at least one eligible result are listed. Win rate is rounded to a whole percent for display, not used as a rounded tie-break. The board exposes only nickname, last eligible match's catalog skin, wins, and matches. The visual skin has no entitlement or unlock effect.
- Distinct verified accounts do not prove distinct people or fair play. Players can intentionally lose, queue together, use alternate accounts, automate inputs, or otherwise collude. No rating, anti-cheat, unique-nickname enforcement, moderation console, prize, or payment entitlement relies on these stats. Monitor for farming before expanding use. Nicknames can still contain personal information or impersonate other players; tell users not to use personal information and establish a moderation/contact process before public rollout.

## Data and authentication

Google Authorization Code + S256 PKCE uses browser-bound, one-time state and nonce (10-minute expiry). The only scope is `openid`. The server verifies the ID token against Google's fixed JWKS using JOSE, checking signature, RS256, issuer, audience, expiry, issue time and nonce. Identity maps canonical Google issuer + subject to an internal random account UUID. It is never based on email. Google profile/avatar, ID tokens, access tokens and refresh tokens are not persisted or logged by the app. There is no Stripe or wallet linkage. The internal UUID leaves room for future identity relationships only if separately designed and authorized.

Session tokens are random, stored only as hashes, and sent in `__Host-`, Secure, HttpOnly, SameSite=Lax cookies. Sessions expire after seven days without sliding renewal, rotate on login, and are revocable on sign-out. Exact configured-origin POST checks and a custom header on profile and sign-out actions protect against CSRF. Callback destinations are fixed same-origin paths, with no third-party resources and no referrer. Expired sessions and attempts are pruned in bounded batches on sign-in activity. Removing a listing is not account deletion: private account and match records remain; agree on a retention/deletion policy before rollout.

## Operator rollout (not applied by this change)

1. Keep `LEADERBOARD_ENABLED=0`. Require independent review and green Instabox checks, including the disposable PostgreSQL 16 job. Verify the browser fixture at narrow and wide widths with a CI-built artifact and confirm real OAuth separately on an approved HTTPS test origin and isolated, non-production data. Confirm clocks are synchronized across the app and PostgreSQL hosts.
2. In the existing **`movestop-wired`** project, complete Google Auth Platform **Branding** (MOVESTOP app name, maintained support/contact addresses, verified authorized domain `wired.rs`, home and privacy-policy URLs before publishing). Under **Audience**, choose External / Testing and allowlist only authorized testers. Under **Data Access**, request only `openid`; do not add email, profile, or Google API access. Under **Clients**, select **Web application** and register the exact authorized redirect URI:

   ```text
   https://movestop.wired.rs/api/leaderboard/auth/google/callback
   ```

   No wildcard, trailing slash, or JavaScript origin is needed for the server flow. Use separate credentials with an exact corresponding callback for any approved test environment. Keep restricted testing until the callback/cookie behavior and consent screen are verified. Before moving Audience to Production, publish the privacy policy and meet whatever branding/domain verification Google requires; do not enable billing or paid GCP services. See [Google OIDC](https://developers.google.com/identity/openid-connect/openid-connect) and [Google Auth Platform setup](https://developers.google.com/workspace/guides/configure-oauth-consent).
3. Reuse the existing shared PostgreSQL cluster on `core`, only in its dedicated **`movestop`** database. Do not touch other applications, the control-plane DB, or the payments schema. Use the private connection path, no public PostgreSQL exposure, no new infrastructure or paid service. Verify backup and restore coverage for `movestop` (do not assume it is already included), then take a verified backup before applying any migration. Use a dedicated migration owner (e.g. `movestop_migrator`) scoped to this database; the non-owner `movestop_leaderboard_app` runtime login gets CONNECT to this database and only the `leaderboard` grants in [`001_leaderboard.sql`](../server/leaderboard/migrations/001_leaderboard.sql). Do not grant membership in the owner or payment roles, DB/schema CREATE, or privileges on unrelated schemas or databases. Review shared-cluster `PUBLIC` grants and private network/role access as part of operator approval; do not change unrelated applications' permissions. Apply the numbered migrations once, in order, with stop-on-error as the migration owner and record versions in the existing operator migration inventory. The application never migrates automatically.
4. Configure **only at runtime through Coolify**, not through Vite/build args, containers' `.env` files, or GitHub workflow secrets. Do not put credentials in command history or logs.

   | Variable | Value |
   | --- | --- |
   | `LEADERBOARD_ENABLED` | `0` (default); `1` only after explicit rollout approval |
   | `LEADERBOARD_PUBLIC_ORIGIN` | `https://movestop.wired.rs` (HTTPS, no path or trailing slash) |
   | `LEADERBOARD_GOOGLE_CLIENT_ID` | Google Web client ID |
   | `LEADERBOARD_GOOGLE_CLIENT_SECRET` | Corresponding secret; keep private |
   | `LEADERBOARD_DATABASE_URL` | Private DSN for `movestop_leaderboard_app` on `movestop`; only `sslmode` is accepted as a query option; separate from payments `DATABASE_URL` |

   Verify TLS, private DB access, and proxy handling of Origin. Disable CDN caching on `/api/leaderboard` and `/api/leaderboard/*`; exclude callback query strings and auth/API cookies, bodies and headers from proxy/CDN access logs, tracing and analytics. Do not log database bind values for this role. Check that there are no redirects to another host at the callback. Leave Stripe flags and keys unchanged.
5. With consent from authorized testers, verify refusal/cancel and success, nickname edits, opt-out, sign-out, alternate-origin rejection, refreshing a match result, guest campaign/public/private play, two opted-in eligible testers, one mixed guest game, and reconnect behavior. Check health without tying readiness to the DB or provider. If anything goes wrong, set `LEADERBOARD_ENABLED=0` in Coolify and redeploy the existing image; the page/API and result writes will be disabled without destructive schema changes. Existing sessions expire on schedule; treat leaked secrets separately. Do not drop the schema as part of routine rollback.

## Verification commands

- `bun test tests/leaderboard.test.ts`: dummy RSA-signed claims, fake HTTP store, and deterministic room checks; no listener or external services.
- `.github/workflows/ci.yml`: disposable PostgreSQL 16 container on a private Docker network only. Runs the versioned migration as owner and exercises restricted-role queries, ordering/limit, privacy, opt-in timing, session revocation/expiry, duplicate results, and same-account exclusion. Never aim this test at shared or production data.
- `bun e2e/leaderboard.e2e.ts` on a CI-built `dist/` with Playwright Chromium installed: browser/fixture checks without a server listener or Google requests. This does not validate real OAuth, Google branding, or production proxy/DB configuration.
