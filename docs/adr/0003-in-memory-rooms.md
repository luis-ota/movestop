# 0003 — In-memory rooms in a single process

- **Status:** Accepted (base `d74d5a0`)

## Context

Matches are short (first to 3 rounds, `DUEL_ROUNDS_TO_WIN = 3`). The project runs
on a zero-cost budget (see `~/.agents/INFRA.md`), with no database for the duel.

## Decision

- Rooms live in a `Map<string, DuelRoom>` in the one Bun process
  (`server/index.ts`). Nothing about a room is persisted.
- Limits: `MAX_ROOMS` (default 200, hard cap 200), 2 players per room, 5
  connections per IP, 1 KiB text frames, 60 messages per second per connection,
  15 failed joins per connection.
- Room codes are 6 characters from `crypto.getRandomValues`, used as bearer tokens.
- Quick match fills the oldest public room with one player; private rooms
  (`create: true`) are never auto-filled.
- No reconnection: a dropped socket during a match is a forfeit
  (`DuelRoom.leave`).

## Consequences

- A restart ends every match and clears all rooms. See ADR 0005.
- **The service cannot scale horizontally.** Two replicas behind a load balancer
  would route a room code to the wrong replica. Scaling needs a shared room
  registry or room-aware routing first (`docs/ONLINE.md`).
- Memory and CPU grow with active rooms; the 200-room cap is the main guard.
- No history, ranking or persistence exists for the online mode.
