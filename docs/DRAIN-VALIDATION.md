# Controlled same-SHA drain validation (issue #1)

The deployed behavior is bounded drain plus browser retry, not a FIFO for new
connections. The old process rejects upgrades and does not transfer queued
players, arrival order, or rooms. Quick-match clients retry independently with
jitter within a continuous 60-second window starting at the first retry. If a
server-side queue or preserved order across replacements is required, agree on
that scope before closing #1; this probe does not test or implement it. The
25-second limit can also interrupt a round that does not finish in time.

## Before the window

Only the authorized production operator should run this. Choose a quiet window,
ensure there is no other rollout in flight, and verify the old process is
drain-capable. Confirm it is the sole serving Movestop container and that its
direct `/healthz` and public `/healthz` agree (`200`, `ok:true`, `draining:false`,
zero rooms, players and connections, consistent uptime). Record the old full
container ID, image ID/digest, configured SHA, startup time and initial health.
Use the currently deployed immutable image (same SHA **and** same image ID/digest
for the replacement). Do not push, rebuild, change the tag/configuration, stop a
container by hand, or create infrastructure. Do not trigger anything if the
image, observers, clocks (host and probe runner UTC synchronized to within one
second), or quiet baseline cannot be confirmed. Have the normal incident and
rollback procedure available if recovery stalls; do not automate rollback or
retry a failed probe against production.

## One replacement, two private participants

1. Before starting clients, attach a bounded, **read-only** log follower to the
   pinned old container (`docker logs --since <window-start-UTC> --follow <old-id>`)
   and prepare to retain Docker lifecycle events for this window, the Coolify
   deployment record, and targeted direct HTTP observations. Stop the observers
   at the end of the window. Use only narrowly selected log lines and inspect
   fields; do not capture container environment, tokens, or raw WebSocket frames.
2. In a fresh private directory on the probe runner, choose a nonexistent marker
   file. Run the probe in the background, retain stdout/stderr and its exit status:

   ```sh
   run_dir=$(mktemp -d)
   marker="$run_dir/old-sigterm.utc"
   timeout --kill-after=5s 17m bun scripts/probe-drain.ts --approved-window \
     "$PUBLIC_HTTPS_ORIGIN" "$marker" 900 >"$run_dir/probe.jsonl" 2>"$run_dir/probe.err" &
   probe_pid=$!
   ```

   The probe first checks public readiness, then a host creates an unlisted room
   and the second player joins that exact code. No public matchmaking, browser
   accounts, payment routes, reconnects, gameplay inputs, or additional players.
   Wait for `private_duel_ready`: both sockets must have a welcome and match for
   the same private room, then countdown and at least two advancing `live`
   snapshots each identifying the two different participants in the correct
   slots. Verify the old container now reports
   exactly `rooms:1, players:2, connections:2` and is still the sole serving
   container. This baseline-to-pair transition, observed on the old container
   before replacement starts, links the public sockets to it. If other traffic
   or ambiguous routing makes that link uncertain, stop before deploying.
3. The authorized operator triggers **one** Coolify replacement of that exact
   SHA and records the deployment ID. Keep the same two sockets through pull,
   startup and cutover. The pre-drain budget is 900 seconds by default (allowed
   10–1200); it starts when the duel is live, not when a deployment is queued.
   Adjust the outer timeout if changing this budget (allow at least 80 additional
   seconds). A pre-signal close, a stalled duel, an expired probe or a missing
   signal means the run is incomplete; do not substitute a second duel, use an
   earlier timestamp, or rerun the deploy automatically.
4. When the **old container's app log** emits `[duel <UTC>] draining (SIGTERM)`,
   forward the embedded UTC timestamp (not the observation time) to the runner
   immediately. Use a read-only follower filtering that exact line from the
   pinned old ID, or a dedicated observer; atomically publish the marker within
   five seconds of the logged event. Example once `old_sigterm_at` contains that
   exact timestamp, formatted as `YYYY-MM-DDTHH:MM:SS.mmmZ`:

   ```sh
   printf '%s\n' "$old_sigterm_at" >"$marker.tmp" && mv "$marker.tmp" "$marker"
   ```

   Never derive the marker from a 502, an unscoped log stream, a proxy event or
   the command that requested deployment. The separate verification interval is
   anchored to the old signal; a missing or stale marker cannot pass. Capture
   old readiness and upgrade rejection during this interval (see below).
5. After verification, collect the probe status via `wait "$probe_pid"`. Check
   the actual replacement container ID, same image, direct readiness, public
   readiness and public home. Preserve a timestamped, redacted evidence summary.

### Abort and cleanup

If you stop early, use Ctrl-C for a foreground probe, or send TERM to the exact
`timeout` wrapper started above (`kill -TERM "$probe_pid"`) so it forwards TERM.
The probe aborts pending health requests, stops sending frames, and requests a
graceful close on both private sockets. It allows up to two seconds for local
close events before forcing its own process to exit. The outer `timeout` adds a
separate hard-stop guard (`--kill-after=5s`) if graceful shutdown cannot run.
Neither local exit nor the hard stop proves the server saw the closes.

On **every** exit, reap the probe with `wait` and stop and reap only the
read-only observer jobs you started. Verify that the probe room and both test
sockets are gone: the serving container's counts return to the quiet baseline,
or, if other players arrived, the pinned container logs and counts independently
account for test teardown (a verified old container exit also removes its
sockets). If cleanup cannot be confirmed, mark it uncertain and do not start
another probe. Stopping the probe does not cancel an in-flight deployment;
the authorized operator must still monitor deployment and service recovery.

## Evidence and how to call the result

| Question | Evidence required |
|---|---|
| Did Coolify replace the intended process? | Deployment ID and command using `--timeout=40` for the pinned old ID. Record old and new IDs, start/stop times, identical image ID/digest and the new deployment's `finished` status. Old `draining (SIGTERM)` and `drain finished timedOut=true` lines must come from the old ID; confirm the old exited cleanly (not SIGKILL). |
| Did the old process stop admissions? | Capture timestamped old-container `/healthz` status **and** body: `503`, `ok:false`, `draining:true`. Use loopback inside the old container or its private address from the existing host, not a public route. Once it reports draining, make one bounded, valid HTTP/1.1 WS upgrade request to old `/ws` from that same private vantage point with the allowed Origin; require `503` and `Retry-After: 5`. Do not send `join`; stop if a handshake unexpectedly succeeds. The observer needs to be ready before SIGTERM since the old container will disappear. |
| Did the active round survive until the deadline? | Both original public `/ws` sockets have advancing live snapshots before old SIGTERM, at least two advancing snapshots **generated** after old SIGTERM, and fresh generated and received times near each close. Both receive `1000`/`room closed` 23–29 seconds after the old signal (probe tolerance for observation delay; compare with the old server's 25-second drain log). Neither gets an `end` frame. An early proxy close, forfeit, abnormal close, stale snapshot or missed close frame does not pass. |
| Did service return on the replacement? | New-ID direct `/healthz` `200` with `ok:true, draining:false`, plus public `/healthz` and `/` 200 after old exit. Compare public readiness uptime with the new process's uptime/start time; if not attributable to the new container, retain evidence as inconclusive. Include any public 502s with timestamps and the probe's sampling limitations. Do not substitute public health for old readiness or infer zero downtime from samples. |

`probe_observations_complete` and exit 0 mean only that the socket and sampled
public recovery observations were collected. They are **not** an acceptance
result without the independent container and admission evidence above. The probe
tries public health about every two seconds before SIGTERM and every second
during verification (each request has a 1.5-second timeout); it waits up to 60
seconds from the old signal for public readiness observed after both closes.
The probe uses the protocol `serverTime` (from the same old host clock as the
SIGTERM log), not receipt time alone. It accepts a source time up to one second
ahead of its local clock and at most two seconds behind (one second of skew plus
one second of delivery lag). Both of the last two live frames on **each** socket
must have increasing source times and ticks strictly after the old signal; the
last must have been both generated and received within the freshness limits at
close. A three-second source or receipt gap between advancing frames fails the
probe; per-socket watchdogs enforce the receipt gap even during a health request.
If the clocks are out of tolerance or stepped during the run, classify the timing
evidence as inconclusive.

An application `end` frame and a WebSocket close frame are different evidence.
This passive timeout scenario expects **no** gameplay result. A missing signal
or uncertain correlation is inconclusive, not proof of a regression. Report
correlated failures directly; do not hide them by retrying until a run passes.

Natural match completion during drain is a **separate** case: if the owner
requires live evidence for it, use a separately approved window and two private
players, finish the duel through normal play after the pinned old SIGTERM, and
capture a legitimate `end` (matching winner/score on both sockets, no forfeit)
followed by room close and old `timedOut=false` before the drain deadline. Do not
use the passive timeout probe for this case or leave a room to force a result.

Offline check (fake clock, fake HTTP and fake sockets; no server):

```sh
bun test tests/probe-drain.test.ts tests/drain.test.ts tests/duel-client.transport.test.ts
```
