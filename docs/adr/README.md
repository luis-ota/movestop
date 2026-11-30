# Architecture Decision Records

Short records of the architecture decisions behind MOVESTOP. Tracked in
[issue #5](https://github.com/luis-ota/movestop/issues/5).

Each ADR has a **Status**:

- **Accepted** — describes what the code and deploy do today (base `d74d5a0`).
- **Proposed** — a direction under development. It is not deployed and may change.

| ADR | Title | Status |
| --- | --- | --- |
| [0001](0001-authoritative-duel-server.md) | Authoritative duel server | Accepted |
| [0002](0002-snapshots-and-interpolation.md) | Snapshots and client interpolation | Accepted |
| [0003](0003-in-memory-rooms.md) | In-memory rooms in a single process | Accepted |
| [0004](0004-shared-instabox-ci-queue.md) | Shared instabox CI queue | Accepted |
| [0005](0005-coolify-deploy-and-room-restart.md) | Coolify deploy and room restart | Accepted |
| [0006](0006-purchases-local-demo-until-entitlements.md) | Purchases: local demo until server-side entitlements | Superseded in part (payment branch, not deployed; production stays local demo) |

Format: Context, Decision, Consequences. Keep records short; supersede a decision
with a new ADR instead of rewriting history.
