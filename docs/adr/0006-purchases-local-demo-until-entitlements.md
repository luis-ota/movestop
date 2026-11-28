# 0006 — Purchases: local demo until server-side entitlements

- **Status:** Superseded in part by `docs/PAYMENTS.md` on the payment
  implementation branch (`feat/stripe-payments`, commit `d52ae2c`, also merged
  into `integration/parallel-issues-payments`). That document is not in this
  branch, so it is cited by path rather than linked.
- **Historical context:** the "Current behavior" section below was accurate at
  base `d74d5a0`, and it remains the description of the code on this branch.

> **Production note:** current production remains the **local demo** described
> below. The Stripe/PostgreSQL implementation is implemented on its branch but
> **not deployed**, and per its documentation payments are disabled by default
> (`PAYMENTS_ENABLED`). Nothing here means payments are live. This status changes
> only after that work is merged and deployed, and payments are explicitly
> enabled.

## Context

The shop sells coin packs. The game is a static SPA, and the duel server has no
accounts, entitlements or payment routes (`docs/ONLINE.md`). Anything the client
grants alone can be edited by anyone with developer tools, so the project needs a
server-side check before money can buy anything that matters.

## Current behavior (Accepted, base `d74d5a0`)

`src/game/payments.ts` `purchasePack()` has two paths, chosen by the build-time
variable `VITE_CHECKOUT_BASE`:

1. **Default: local demo.** When `VITE_CHECKOUT_BASE` is unset or empty, the
   function waits about 1.45 s, makes no network request and charges nothing. It
   returns `{ ok: true, provider: 'demo', reference: <random id> }`, and the
   caller grants the pack locally. This is a labelled demo, not a purchase.
2. **Optional: hosted redirect.** When `VITE_CHECKOUT_BASE` is set, the function
   opens that URL in a new tab with `pack` and `utm_source=movestop` added as
   query parameters, and returns `{ ok: true, provider: 'checkout',
   reference: 'redirect:<pack id>', pendingVerification: true }`. Nothing is
   verified on return. The game treats the result as pending
   (`src/main.ts` checks `pendingVerification`), so no paid grant is made by the
   client. Verification would depend on a provider webhook and an entitlement
   endpoint, which **do not exist in this repository**.

Consequences of the current behavior:

- In production, shop purchases grant coins only through the local demo. They are
  not a revenue source and not verified.
- With `VITE_CHECKOUT_BASE` set, the player is sent to an external checkout, but
  the game cannot confirm payment. Do not enable it for real sales until the
  server-side verification exists.
- The duel never reads purchases; no paid advantage exists in online play.
- Campaign coins and progress are local and editable. They are not an anti-cheat
  boundary.

## Payment evolution (implemented on a branch, NOT deployed)

The direction is a server-side payment service. Per `docs/PAYMENTS.md` on
`feat/stripe-payments`, it has these properties. Treat them as the branch's
claims until they are reviewed and deployed:

- Payments disabled by default and enabled through the deployment environment
  (Coolify), never through committed files.
- The server, not the client, decides prices and rewards.
- The fulfilment grant is created from a verified provider event, not from a
  browser redirect.
- Paid state is stored server-side with idempotency, so a repeated event cannot
  grant twice.
- Refunds and disputes can revoke or freeze a grant.

Until that branch is merged, deployed and explicitly enabled, these properties
are not live. Do not describe them as live or promise paid features in launch
material.
