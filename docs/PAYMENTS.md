# Stripe payments

## Scope and trust boundary

Payments are **off by default**. The old local demo grant is removed: a missing
configuration never silently grants coins or pretends a purchase succeeded.

The frontend additionally requires the build-time `VITE_STRIPE_ENABLED=1` flag
and a positive response from `/api/payments/config`. Leave it absent or `0` in
Coolify's build environment and rebuild the image to keep payment UI and client
requests disabled. Runtime-only changes do not change an already-built bundle.
The Dockerfile declares a build argument defaulting to `0`; when deploying a
prebuilt image, the image-building pipeline must pass the argument instead of
setting only a container runtime variable in Coolify.
The server flags remain the security boundary; the frontend flag is not a security
control. Never enable live payments without the existing release gates below.

While disabled, the shop and HUD show and spend earned coins only. DAIMYO costs
800 earned coins, just above the previous highest-priced character (720). Default
items remain free and owned. Existing payment records and recovery keys are not
deleted, converted, or revoked on the server. Locally owned IDs and any already
verified in-memory entitlements remain usable. The old client did not cache
verified paid entitlements, so a paid item absent from those local sources cannot
be restored or verified while payment sync is disabled. No purchases are assumed
to exist or not exist, and no unverified entitlement is granted. Account for this
limitation before production rollout.

The Bun HTTP process routes `/api/payments/*` to the payment service in the same
process. It is not a separate process or service, so its failures are not isolated.

**Startup coupling.** When `PAYMENTS_ENABLED=1`, the server runs the payment database
migration at boot, before it starts listening. If the database is unreachable,
the migration fails, or the configuration is invalid, the whole Bun process fails
to start. That takes down the duel server and static client with it, not just
checkout. Game availability therefore depends on the payment database while payments
are enabled. With `PAYMENTS_ENABLED` absent or `0`, no payment code connects to a
database and this coupling does not apply. Keep payments disabled on any deployment
whose game availability must not depend on the payment database, or split the payment
service into its own process before enabling it there.
No duel simulation, protocol, room rules or competitive state is changed.

- The server owns pack prices, currency, rewards, payment status and paid spending.
- The browser opens Stripe-hosted Checkout. No card information passes through MOVESTOP.
- A signed webhook, not the redirect, creates the grant.
- Paid orders, grants and item spending live in PostgreSQL. Order/event uniqueness,
  transactions and buyer row locks prevent duplicate credit and overspending.
  Prices and rewards are snapshotted per order.
- A refund (including a partial refund) or dispute freezes that wallet for manual
  review. Revoked grants cannot be resurrected by an older paid event. There is no
  automatic administrative unfreeze UI yet.
- Earned campaign coins and progression remain local and editable. They are not
  imported into the paid wallet. This is not an anti-cheat system for the campaign.
- Paid and earned balances do not mix for one item purchase. The game uses earned
  coins when they cover the full item, otherwise paid coins when they cover it.
  Revives currently use earned coins only. The shop explains these restrictions.

## Recovery

Before checkout the player must save a 256-bit recovery key. It acts as a bearer
credential: **anyone with it can access and spend that wallet**. It is transmitted
only in an Authorization header over HTTPS and stored as a SHA-256 hash on the
server. It must never appear in URLs, analytics, logs or support tickets.

The browser stores the key separately from the campaign save. `Restore purchases`
accepts that key on another device and restores the remaining paid balance and
paid item unlocks. It does not restore local campaign progress or earned coins.

If this browser already holds a different recovery key, a restore does not replace
it silently. The shop shows the current key in the modal and requires an explicit
confirmation that it has been saved; only then is it replaced. The check runs before
any network request. A replaced key that was never saved can no longer open its
paid wallet from this browser.
There is no email recovery, account login, key rotation or account merging yet.
Losing both the key and browser storage requires manual support reconciliation;
do not promise email-based restoration in launch material.

## Configuration (Coolify environment variables)

| Variable | Value |
| --- | --- |
| `VITE_STRIPE_ENABLED` | Build-time `1` enables the client gate; absent/`0` keeps it off |
| `PAYMENTS_ENABLED` | `1` to enable; absent/`0` disables all payment routes |
| `STRIPE_RESTRICTED_KEY` | A restricted `rk_test_…` key initially; never a `VITE_*` variable |
| `STRIPE_WEBHOOK_SECRET` | The signing secret of this environment's webhook endpoint |
| `PAYMENTS_PUBLIC_URL` | `https://movestop.wired.rs` (an origin without a path) |
| `DATABASE_URL` | PostgreSQL connection string for the dedicated MOVESTOP database/user |
| `PAYMENTS_ALLOW_LIVE` | Keep `0` for tests; explicit `1` required for `rk_live_…` |

All production configuration and secrets must be entered through Coolify's
environment variable UI/API. Do not create `.env` files on the host, in the repo,
or inside a container. Do not manually edit Coolify-generated files.

Partial enabled configuration fails startup instead of running a broken checkout.
Use a separate Stripe sandbox
for development/testing, with a separate database from live payments. Switching
keys alone while reusing the same database is not an environment migration.

### Required restricted-key access

- Checkout Sessions: write (including retrieval).
- Payment Intents: read, to reconcile refund/dispute metadata.
- Configure the equivalent sandbox/live permissions and verify them with Stripe.

Products/prices are created as inline price data from the server catalog; there
are no manually configured price IDs. Eligible payment methods are managed in the
Stripe Dashboard, not an allowlist in client code. Pix availability must be
confirmed on the account. No Stripe Tax registration or tax collection is assumed.

## PostgreSQL and backups

Setup status (sandbox staging, reported by the infrastructure work; no credentials
are recorded here):

- A dedicated MOVESTOP database exists in the existing Coolify-managed PostgreSQL 16
  service (core). It is owned by a dedicated login role, not the cluster superuser.
- A real login with that role was verified from the Coolify-managed container network.
- `DATABASE_URL` is staged only in the MOVESTOP Coolify app environment, together
  with `PAYMENTS_ENABLED=0`, `PAYMENTS_ALLOW_LIVE=0` and the public origin.
- No redeploy has been made and no payment migration has run yet. Payments stay off
  until the release gates below are complete.
- The live database is not created. It stays a separate database and role.

Do not create a new standalone database server, host service, or Docker Compose
stack. Do not put database credentials in the repository, documents, issues or chat.

Use separate databases/roles for sandbox and live data. On startup an additive
versioned migration initializes only `payment_*` tables. A transaction-scoped
advisory lock serializes migration across instances. The role must own the target
schema/tables for this initial setup; do not use the cluster superuser.

The pool is limited to three connections, with connection/statement timeouts.
Each transaction uses a single checked-out connection; `SELECT ... FOR UPDATE`
serializes wallet writes by buyer. Credentials are never logged. Follow the
database service's existing Coolify/network access and backup policy; validate
a database restore before live launch. Recovery hashes and receipts are sensitive.

The Docker image bundles Stripe into `server/index.js` using Bun. The runtime
does not download packages and needs no `node_modules`.

## Webhook

Create an HTTPS destination for:

`https://movestop.wired.rs/api/payments/webhook`

Subscribe to:

- `checkout.session.completed`
- `checkout.session.async_payment_succeeded`
- `checkout.session.async_payment_failed`
- `checkout.session.expired`
- `charge.refunded`
- `charge.dispute.created`

Signature validation uses the raw request body. Only `payment_status=paid` grants
coins. Test/live mismatches are rejected.

Failures are classified, not acknowledged blindly:

- **Permanent, 400:** an invalid signature, a test/live mismatch, or a signed paid
  event whose session, amount or currency contradicts the stored order. Nothing is
  granted or recorded. Stripe still treats a non-2xx as a failed delivery, so these
  stay visible in the Stripe dashboard for review.
- **Transient, 503:** database, Stripe API or other infrastructure errors. Stripe
  retries these; the event is never acknowledged as processed.
- **Unrelated:** events for an unknown MOVESTOP order are acknowledged with 200. Events unrelated to a known MOVESTOP order are ignored.
Webhook events must not be cached, redirected to authentication, or blocked by
a browser challenge. The browser's success URL contains no session or recovery key.

## HTTP endpoints

| Route | Method | Purpose |
| --- | --- | --- |
| `/api/payments/config` | GET | Public availability and test/live indicator |
| `/api/payments/checkout` | POST | `{ pack, requestId }`; returns Stripe URL |
| `/api/payments/receipts` | POST | Returns this key's receipts and paid wallet |
| `/api/payments/spend` | POST | `{ item, requestId }`; server-priced paid item unlock |
| `/api/payments/webhook` | POST | Stripe-signed events only |

Authenticated routes require the configured exact Origin and `Authorization:
Bearer <recovery-key>`. There is no CORS allowlist for third-party pages. They
are rate-limited per trusted client IP. Keep the existing trusted-proxy boundary.
Order request IDs are scoped to their buyer/pack and sent as Stripe idempotency
keys. An uncertain unattached order older than 23 hours is blocked for manual
review rather than risking a new charge after provider idempotency expiry.

## Verification and release gates

Automated tests use ephemeral in-memory PGlite (PostgreSQL in WASM), injected
Stripe methods and signed fixture webhooks. They never charge a card, contact
Stripe, use production data or listen on a local port. PGlite verifies SQL and
transaction logic but does not replace a real multi-connection PostgreSQL
concurrency/pool integration test before live release. Pool release behaviour
(a connection is destroyed only when ROLLBACK fails) is covered with an injected fake
pool in `tests/payments-database.test.ts`; it does not exercise a real server.

Run:

```sh
bun test
bun run build
bun run typecheck:server
bun build server/index.ts --target=bun --outdir=<temporary-directory>
```

## Pre-live operations gate

These operational requirements must be completed and rehearsed before any live
payment is accepted. Items marked **not implemented** are gaps in the code, not
procedures that already exist.

- **Manual wallet review and unfreeze.** A refund, partial refund or dispute sets the
  order to `review` and revokes its grants, freezing the whole buyer wallet. There is
  no admin UI or endpoint to clear this. A written runbook must state who may decide,
  what evidence is required, and how the database change is made and recorded. Until
  it exists, the owner's manual SQL procedure must be rehearsed on sandbox data.
- **`charge.dispute.closed` handling: not implemented.** The endpoint does not subscribe
  to this event, so a won dispute never clears the review. Either subscribe and handle
  it explicitly, or document that every disputed wallet stays frozen until a manual
  decision.
- **Partial refunds.** Any refund, including a partial one, freezes the wallet and
  revokes all grants for the order. Whether a partial refund should instead reduce
  coins is a product and policy decision that must be made explicitly. Until then,
  support must expect full-wallet freezes for partial refunds.
- **Backup and restore.** Take a backup of the MOVESTOP database, restore it into a
  scratch database, and verify grants, spends, receipts and recovery-key hashes match.
  Record the restore time. Recovery hashes and receipts are sensitive; the backup
  location and access follow the same policy.
- **Sandbox verification.** Run the complete sandbox journey in the sections below
  against a Stripe sandbox and a separate sandbox database: success, cancel, delayed
  confirmation, refresh, recovery on another device, duplicate and delayed webhooks,
  refund and dispute review, and spending after a process restart. Record the results.
  Automated tests with PGlite and fake Stripe are not a substitute.

Before enabling live payments, the owner must:

1. Complete Stripe account activation and confirm eligible payment methods.
2. Sandbox database setup is done (see "Setup status" above). Still open: a
   tested backup/restore of the MOVESTOP database, and a separate live database/role
   created the same way.
3. Configure a sandbox key and webhook, then complete a real sandbox Checkout
   journey: success, cancel, delayed confirmation, refresh and recovery on another
   device. Automated mocks do not establish account eligibility or permissions.
4. Test duplicate/delayed webhooks, refund/dispute review and spending after restart.
5. Publish real support contact, privacy, terms and refund policy; review applicable
   tax obligations. This implementation does not invent business/legal policies.
6. Confirm that selling coins which can buy upgrades is intentional. Do not market
   this as cosmetics-only or "no pay-to-win" while selling gameplay advantages.
7. Configure a **new live database**, live webhook/signing secret, restricted live
   key, and `PAYMENTS_ALLOW_LIVE=1`. Never post any secret in an issue or chat.

No live credentials were installed and no payment-enabled deployment was made
as part of the implementation. Adding a live key alone is not the release gate.

References: [Checkout fulfillment](https://docs.stripe.com/checkout/fulfillment),
[webhook signatures](https://docs.stripe.com/webhooks),
[restricted keys](https://docs.stripe.com/keys),
[Pix](https://docs.stripe.com/payments/pix),
[PostgreSQL transactions in pg](https://node-postgres.com/features/transactions),
[PGlite testing](https://pglite.dev/docs/).
