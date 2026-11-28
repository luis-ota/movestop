# 0004 — Shared instabox CI queue

- **Status:** Accepted (base `d74d5a0`)

## Context

The owner's instabox free plan allows one box. Several projects and agents share
it. Using GitHub-hosted `ubuntu-latest` for CI is not the project standard.

## Decision

- `.github/workflows/ci.yml` and `deploy.yml` run every job on
  `runs-on: instabox-medium`, with `timeout-minutes` on jobs and steps.
- The workflows have no GitHub `concurrency` group. A pending run is not
  cancelled by a newer push. Jobs wait in the shared queue.
- `ci.yml` runs on pull requests and manual dispatch (not docs-only changes).
  `deploy.yml` runs on push to `main` (or manual dispatch on `main`) and
  publishes the image to GHCR only there.
- For local work in an instabox, use the shared queue:
  `~/.local/bin/instabox-fila.sh add movestop '<command>'`.
- Whoever uses the box releases it when done. A box is never deleted without the
  owner's authorization.

## Consequences

- Runs can wait behind other projects. The deploy is not final until the
  Coolify deployment finishes and `/healthz` answers.
- Without `concurrency`, two deploys to `main` can run in sequence; the last
  SHA written to Coolify wins.
- Cache behavior (warm snapshots, build caches) is **not** decided here. A
  separate CI cache investigation owns that question; this ADR does not assert
  that any snapshot or cache is enabled.
