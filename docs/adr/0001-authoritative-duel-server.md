# 0001 — Authoritative duel server

- **Status:** Accepted (base `d74d5a0`)

## Context

The 1v1 online duel must not let a modified browser choose its position, health,
ammo, damage, rounds or result. See `docs/ONLINE.md`.

## Decision

`server/duel-room.ts` (`DuelRoom`) is the only source of gameplay state. It runs a
30 Hz simulation (`DUEL_TICK = 30` in `src/shared/duel.ts`).

- Clients send only intents: `input` (normalized move and aim vectors, with `seq`)
  and `action` (edge-triggered bitmask with `id`).
- Positions, cooldowns, ammo, bullets, parry, dash, slash, special, rounds, score
  and the winner are computed on the server. Client packets never carry them.
- `server/index.ts` validates types, sizes and ranges before calling the room.
  The room also deduplicates `seq`/`id`, clamps vectors and enforces cooldowns
  and a 50 ms action budget.
- The room is structural (`RoomSocket`), so the simulation is testable without
  Bun's WebSocket types.

## Consequences

- State cheating (damage, position, ammo) is blocked by design.
- Input cheating (aimbot, triggerbot, lag switch) is **not** detected.
- Clients receive full snapshots of both players and all bullets, so
  wallhack is not avoidable by a modified client. There is no fog of war.
- Every gameplay change must be made in `src/shared/duel.ts` and
  `server/duel-room.ts`, never only in the browser.
