# Clockmaker verification and playtest (#8)

The original issue names three difficulties; the game now offers four, including Normal. The balance gate is **Clockmaker feels harder than Ronin on each of the four**, not merely that Clockmaker has more HP or different patterns. No human comparison has been completed in this follow-up.

## Repeatable checks

From the repository root, run:

```sh
bun test tests/clockmaker.test.ts tests/clockmaker-game.test.ts tests/difficulty.test.ts tests/ronin.test.ts
```

The all-difficulty Clockmaker tests use the actual `Game` spawn, boss and hazard updates, damage and cleanup with fixed timesteps and explicit world-time inputs. They advance both health thresholds through `damageBoss` during real openings and check every windup type, phase clock, difficulty cooldown, both vulnerability cues, and defeat without ending the arena. Separate frame-order regressions drive `Game.updateGame`, where projectiles move and collide before the boss ticks. They check that release uses the marked pose and fan origin, a projectile can still damage on the last open frame but not after expiry, and a threshold-crossing hit closes the opening before a second projectile in the same frame. These tests inspect scene objects, not rendered readability or player performance.

The retained offline Chromium rerun log (`/tmp/opencode/issue-8-evidence/browser-rerun-timeout.log`, local to the test machine) records **B** and **0** spawning both bosses on all four difficulties and the Normal phase-I fan showing three visible lanes and its destination mark in scene state. The rerun timed out at screenshot capture. This is partial sandbox smoke evidence, not end-to-end telegraph verification; the human cue checks below remain open.

These comparison values are sandbox spawn measurements (HP) and configured inter-attack cooldowns, in seconds of the applicable clock. They do not include windup, recovery, travel, Ronin's special sequences, or the time a player spends standing still. In particular, the Clockmaker’s shortest cooldown does not prove greater pressure or difficulty.

| Difficulty | Clockmaker HP | Ronin total HP | Clockmaker cooldown I / II / III | Ronin cooldown I / II |
| --- | ---: | ---: | --- | --- |
| Easy | 12 | 6 | 2.1 / 1.7 / 1.4 | 2.2 / 1.5 |
| Normal | 14 | 6 | 1.8 / 1.4 / 1.1 | 2.0 / 1.3 |
| Hard | 17 | 6 | 1.5 / 1.1 / 0.8 | 1.8 / 1.1 |
| Impossible | 23 | 6 | 1.0 / 0.75 / 0.5 | 1.1 / 0.5 |

Ronin blocks bullets; the comparison is not six hits versus twelve or more equivalent hits. Ronin’s heavy-cut opening follows world time, while Clockmaker’s openings run in real time. Clockmaker II attacks progress when stationary, III progresses regardless of movement, and Ronin has an Impossible-only combo. These are reasons to test movement, openings, and mistakes rather than using HP or cadence as a verdict.

## Human gate A: sandbox cues

Use an authorized isolated development sandbox (`/?sandbox`); this mode is not in the production bundle. Select a difficulty and restart. Clear with **Backspace**, spawn Clockmaker with **B**, and spawn Ronin for a visual reference with **0** (at the cursor). For cue inspection only, enable invulnerability and infinite ammo if useful. Move in phase I; make time to stop or slow down in phase II; keep fighting to reach phase III. Advance HP using real attacks during openings, not a debug health edit. Observe a full cycle of each phase before pushing its threshold.

| Cue | What to verify in motion |
| --- | --- |
| Jump, all phases | Spot the gold destination ring before the move. The avatar lands there when the attack releases. Check at least one landing near terrain or the edge of the view. |
| Fan, all phases | Read 3 / 5 / 7 pre-release red lanes, then see shots follow those lanes. Confirm phase I stalls when world time reaches zero, phase II progresses at rest, and III proceeds both moving and stopped. |
| Mines, phases II and III | Distinguish three ground circles from fan lanes and the destination ring. Observe the fan release, then the mine detonations. Repeat near terrain to check that the visible cues accurately signal actual danger. |
| Freeze, phase III | Identify the red circle at the player’s locked position before impact. Try leaving it, staying without a guard, and parrying while facing the marked destination. Check that the cue is distinguishable from a mine while under pressure. |
| Opening, all phases | Compare the cyan ground ring and avatar aura with Ronin’s opening. They should both start with vulnerability and disappear when it ends or on phase change. Check normal animation and the steady cue with Reduced Motion enabled. |

Repeat the cue pass on all four difficulty settings. Include at least one full campaign Clockmaker pass for wall/prop occlusion and one narrow/mobile viewport pass if available. Record difficulty, phase, viewport, motion setting, whether the cue was identifiable *before* impact, and timestamps or a clip for misses. Verify that replacing Clockmaker with **B** during windup and clearing with **Backspace** leave no old marks, mines, or shots.

## Human gate B: matched campaign duels

Use a playtest save with levels 7 and 9 unlocked. Compare **level 7 (Ronin)** and **level 9 (Clockmaker)** on the same revision and device. Use stock combat resources, no sandbox cheats, and the same input device, bindings, accessibility settings and loadout for both. Keep each level’s native ammo, layout, and pickups; do not compare full campaign completion times. Restart each attempt from the level briefing. Run three attempts per boss per difficulty per tester, alternating boss order and reversing the first boss for a second tester if available. Log prior familiarity and use a fixed time cap (e.g. five minutes per attempt, counts as a timeout, not a clear).

| Difficulty | Ronin first / Clockmaker first | Ronin attempts | Clockmaker attempts | Tester verdict (and why) |
| --- | --- | --- | --- | --- |
| Easy | Alternate | Pending | Pending | Pending |
| Normal | Alternate | Pending | Pending | Pending |
| Hard | Alternate | Pending | Pending | Pending |
| Impossible | Alternate | Pending | Pending | Pending |

For each attempt record `tester, revision, difficulty, boss, order, clear/death/timeout, wall-clock time, phase reached, HP lost, successful opening punishes, most costly mistake, perceived difficulty (1–5)`. Add why the fight felt harder (e.g. simultaneous threats, stricter punish timing, or positioning), and distinguish readable pressure from failure due to an obscured cue. Report paired results and any disagreements; mark a difficulty inconclusive if results are mixed or if there are too few comparable attempts. Do not sign off #8 if any row is untested, mixed without resolution, or favors Ronin.
