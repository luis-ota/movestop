# 0002 — Snapshots and client interpolation

- **Status:** Accepted (base `d74d5a0`)

## Context

Clients need smooth motion without owning the simulation. Latency varies between
players.

## Decision

- The server broadcasts a full `snapshot` (tick, `serverTime`, round, score,
  state, players, bullets). Discrete effects (`shot`, `hit`, `parry`, `dash`,
  `slash`, `special`, `round`, `spawn`, `match`) come as separate `event`
  messages.
- Snapshots are sent on each room tick (about 30 Hz) and forced on state
  changes. The throttle in `tickRoom` allows up to 60 Hz, but the tick rate caps
  it in practice. Do not document a 60 Hz rate as fact without measuring.
- The client (`src/multiplayer/duel-client.ts`) keeps the last 3 snapshots with
  their local `receivedAt` time. It renders at `serverTime` minus a
  **50 ms** interpolation delay (configurable, clamped 0–500 ms), lerping
  positions, angles and bullet life between the two surrounding snapshots.
- Out-of-order snapshots (older `serverTime`) are dropped.
- Inputs are not predicted in the authority; the client renders what the
  server reports.

## Consequences

- Motion is smooth at network jitter below roughly the 50 ms buffer; larger
  jitter causes the newest state to be held.
- Bandwidth scales with players and bullets per room and with up to 200 rooms.
  Monitor CPU and connections under load (`docs/ONLINE.md`).
- Changing the snapshot shape is a protocol change: update `src/shared/duel.ts`
  and both ends together.
