# 0005 — Coolify deploy and room restart

- **Status:** Accepted (base `d74d5a0`)

## Context

Production runs as a Coolify application (`movestop`) from the GHCR image, behind
Cloudflare. Deploy is `deploy.yml`: build and push the image tagged with the
commit SHA, PATCH `docker_registry_image_tag`, POST `/deploy?force=true`, poll the
deployment, and check `/healthz` and the home page (`docs/DEPLOY.md`).

## Decision

- Configuration and secrets live only in Coolify environment variables. No `.env`
  files on the server, in the repo or in containers.
- A deploy is accepted only when the deployment is `finished`, the stored tag
  equals the SHA, and `/healthz` plus `/` return 200.
- Rollback is a PATCH to the previous SHA followed by a POST deploy.
- The server handles `SIGTERM`/`SIGINT` (`shutdown()` in `server/index.ts`): it
  stops the heartbeat, closes every room, stops the server and exits after 100 ms.

## Consequences

- **Rooms are not preserved across a deploy or restart.** Every live match
  closes. `shutdown()` closes sockets with code 1000 and does not send an `end`
  message with a result, so players see the connection close, not a declared
  winner.
- **Graceful drain is pending** (issue #1). It is not implemented: the server does
  not stop accepting new matches and wait for live ones before exiting.
- **Do not claim zero-downtime games.** Even with a clean `SIGTERM` handler, a
  deploy ends in-progress matches. Schedule deploys when the room count is low
  and say so in release notes.
- The runbook (`RUNBOOK-DEPLOY-PROD.md`, section 11) warns about 502s when a
  container ignores `SIGTERM` as PID 1. Whether Coolify overlaps the old and new
  containers for this app is **not verified** in this record; confirm it on the
  server before relying on overlap.
- Rolling-style deploys cannot keep in-memory rooms, because the new process
  starts with an empty `Map`.
