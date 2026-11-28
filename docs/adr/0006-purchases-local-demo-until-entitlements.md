# 0006 — Purchases: local demo until server-side entitlements

- **Status:** Accepted for the current behavior at base `d74d5a0`. The payment
  evolution at the end is **Proposed** and **not deployed**.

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

## Proposed evolution (NOT deployed)

The direction is a server-side payment service with these properties. Details are
still open and will be recorded in a later ADR when the work is reviewed:

- Payments disabled by default and enabled through the deployment environment
  (Coolify), never through committed files.
- The server, not the client, decides prices and rewards.
- The fulfilment grant is created from a verified provider event, not from a
  browser redirect.
- Paid state is stored server-side with idempotency, so a repeated event cannot
  grant twice.
- Refunds and disputes can revoke or freeze a grant.

Until these are implemented, reviewed and deployed, this section is a plan only.
Do not describe it as live or promise paid features in launch material.
