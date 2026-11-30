# CI cache

## Current zero-cost setup

Both workflows keep `runs-on: instabox-medium`. Each job still receives a fresh,
isolated machine, and the shared InstaBox queue remains responsible for scheduling;
there is no GitHub `concurrency` block and no cancellation of waiting jobs.

The workflows cache only Bun's package archive at `~/.bun/install/cache`:

- The primary key includes the runner OS, architecture, installed Bun version, and
  `bun.lock` hash.
- A version-specific `restore-keys` prefix reuses an older lockfile cache when
  dependencies change.
- `bun install --frozen-lockfile` always runs, so the lockfile remains authoritative.
- Restore and save are separate steps. The cache is saved immediately after a
  successful install instead of waiting for tests, image publication, or deployment
  to finish.
- Existing BuildKit GHA caches remain unchanged: `movestop-ci` for pull-request
  checks and `movestop` for releases.

`node_modules`, the checkout, and Playwright browsers are not cached. CI does not
run the browser E2E suite, and Bun can safely rebuild `node_modules` from its
package archive and the frozen lockfile.

## Why warm snapshots are not enabled

InstaBox warm CI snapshots are manual, not automatic. A job uses one only when its
label explicitly names a saved snapshot, such as
`instabox-medium-snapshot-<snapshot-name>`.

Official eligibility requirements are:

- a paid InstaBox plan;
- a private GitHub repository;
- **Run workflows from fork pull requests** disabled under repository
  **Settings > Actions > General**;
- the GitHub App linked to the workspace that owns the snapshot; and
- a snapshot saved from a machine created from the `ci` template.

The project must remain on the free, zero-cost plan, so changing `runs-on` now
would make jobs ineligible. A job that names a missing, saving, failed, or invalid
snapshot is refused; InstaBox does not fall back to a fresh machine.

## Future snapshot configuration

Only after the requirements above are approved and met:

1. Create a `ci` machine in the linked InstaBox workspace and install Bun 1.4.4.
2. Clone the repository to `~/work/movestop/movestop`, the location used by
   `actions/checkout`, and run the workflow's setup commands, including
   `bun install --frozen-lockfile`.
3. Stop services, stop the machine, and save a uniquely named snapshot.
4. Change both labels to `instabox-medium-snapshot-<snapshot-name>` and keep the
   normal setup steps in the workflows.
5. Confirm the `SNAPSHOT` column in `instabox ci` after an authorized run.

Refresh snapshots manually when dependencies change substantially and at least
monthly. A snapshot retains its GitHub Actions runner, and GitHub stops assigning
work to runners more than 30 days behind its latest release. Snapshot machines
also start after the job arrives, unlike pre-started fresh CI machines.

## Security and limitations

Never put `.env` files, tokens, SSH keys, registry credentials, or other secrets in
a snapshot. Any workflow on a branch of a linked repository can name the snapshot
and read its disk. Keep workflow credentials in GitHub Actions secrets.

Likewise, cache only package data. GitHub caches are branch-scoped but are not
signed, and contributors who can open pull requests can read caches available to
those pull requests. Bun's cache path must never contain credentials.

Warm snapshots reduce repeated setup downloads; they do not share mutable state
between jobs, remove cold-start time, or refresh themselves. No performance
benchmark has been run for this change. Compare install duration and cache-hit
logs on the next authorized CI run before claiming a speedup.

## References

- [InstaBox warm CI snapshots](https://instabox.sh/changelog/ci-warm-snapshots)
- [InstaBox custom CI setup](https://instabox.sh/docs/use-cases/ci/custom-setup)
- [InstaBox dependency caching](https://instabox.sh/docs/use-cases/ci/dependencies)
- [Bun global package cache](https://bun.sh/docs/pm/global-cache)
- [GitHub Actions cache security](https://docs.github.com/en/actions/using-workflows/caching-dependencies-to-speed-up-workflows#best-practices-for-using-caches-securely)
