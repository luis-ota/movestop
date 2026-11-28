# 0006 — Purchases: local demo until server-side entitlements

- **Status:** Accepted for the deployed demo (base `d74d5a0`). The payment
  evolution below is **Proposed**, not deployed.

## Context

Coins and packs are in the shop. The business plan (`docs/BUSINESS.md`) prefers
payments that a server verifies. Client-side grants can be edited by anyone with
DevTools, and the online duel has no accounts or entitlements (`docs/ONLINE.md`).

## Current decision (Accepted, deployed on `main`)

- `src/game/payments.ts` `purchasePack()` is a **demo**: no network, no charge,
  and an instant local grant (`provider: 'demo'`). Its comments say a real
  checkout needs a hosted URL and a verified entitlement endpoint.
- The `PurchaseResult` type has `pendingVerification` for a future server check.
- No purchase, entitlement or webhook exists on the server. The duel server has
  no payment routes.

## Proposed evolution (under development, NOT deployed)

An uncommitted change on the `feat/stripe-payments` worktree adds a payment
service. The description below is from its `docs/PAYMENTS.md` and is a plan, not
a verified production state:

- Payments off by default (`PAYMENTS_ENABLED`); the demo grant is removed.
- The server owns prices, rewards and status. Stripe-hosted Checkout; a signed
  webhook, not the redirect, creates the grant.
- Paid orders and grants in PostgreSQL, with uniqueness, transactions and row
  locks to prevent double credit. Refunds and disputes freeze the wallet.
- A 256-bit recovery key acts as a bearer credential; it is stored hashed on
  the server.
- Configuration through Coolify environment variables only.

Do not describe these as live. Before merge and deploy they need review, a Stripe
test environment and an explicit decision on the database setup under the
infra rules (`~/.agents/INFRA.md`).

## Consequences

- Until the Proposed service is deployed, shop purchases in production grant
  nothing real and are not a revenue source. Do not promise paid features.
- Any competitive advantage bought for money must wait for server-side
  entitlements. The duel never reads purchases.
- Campaign coins and progress stay local and editable; they are not an
  anti-cheat boundary.
