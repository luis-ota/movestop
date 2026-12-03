# Spawn fairness audit: levels 1–8

Issue #12 remains open for human Hard playtesting. The automated results below are **not completion times, star predictions, or evidence that par is fair**. They do not exercise combat, the camera, or the actual timing of wave transitions.

## Reproduce the automated sample

Run `bun test tests/spawn.test.ts tests/levels.test.ts tests/spawn-audit.test.ts`. The audit expands each level by 9 as the existing campaign tests do, samples seeds 1–16 for each of four player cells (start and three row-major quantiles of initially reachable floor), and plans every authored wave with one RNG per attempt and per-wave occupied positions. The player remains stationary across those planned waves; this is a synthetic set of snapshots, not a possible playthrough. It reconstructs the initial walls and cover using the same production helpers for collider dimensions and initial camera-foreground omission, with all created colliders active. It does not instantiate the game or exercise actual arena initialization, destructible cover, moving enemies or wave transitions. Runtime instead recalculates navigation from the actual player position and active colliders. Difficulty does not affect the placement selector; this sample does not simulate Hard combat. The older `spawn.test.ts` and `levels.test.ts` independently use uniform half-metre boxes and include cover omitted by runtime; their results are conservative model checks, not exact runtime geometry.

| Level | 3-star time limit (s) | 2-star time limit (s) | Selections | Random placements outside jitter | Maximum nav distance (m) | Distinct start plans / 16 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 30 | 48 | 256 | 0 | 30.87 | 1 |
| 2 | 42 | 67.2 | 704 | 128 | 28.63 | 16 |
| 3 | 50 | 80 | 704 | 48 | 28.87 | 16 |
| 4 | 50 | 80 | 768 | 144 | 31.63 | 16 |
| 5 | 55 | 88 | 896 | 96 | 30.04 | 16 |
| 6 | 58 | 92.8 | 832 | 144 | 31.21 | 16 |
| 7 | 90 | 144 | 64 | 0 | 29.87 | 1 |
| 8 | 80 | 128 | 1536 | 213 | 28.80 | 16 |

The two-star limit is `1.6 * par`; completion slower than that earns one star. Maximum nav distance is the largest grid path distance to a sampled player cell, not distance traveled or time spent by a player or enemy. Out-of-jitter counts indicate the selector's fallback was used; fixed spawns are excluded. Levels 1 and 7 have fixed encounters and therefore one start plan by design. Different seeds can produce the same plan; unique placement for every consecutive attempt is not guaranteed. Fixed positions are retained only when safe; unsafe fixed positions are relocated deterministically. The original tests also check repeatability and fixed encounters at the initial position.

The sample found no invalid selected cells, but distant fallback placements merit attention during playtesting. It cannot prove that no runtime placement fails: the game currently falls back to the authored coordinates if the selector returns no safe cell. No such failure occurred in this bounded sample. More seeds, positions, destroyed obstacles, and real wave transitions are needed for broader coverage.

## Required manual Hard playtest matrix

Use an isolated offline build, a fresh disposable browser profile/save, and no payment or network services. Offline browser gameplay was not run for this audit: this worktree has no installed browser dependencies and building is reserved for coordinated CI. Do not substitute the synthetic selector test for gameplay.

For **each level 1–8**, play at least three independent Hard attempts with the same recorded loadout and upgrades, including one attempt where the player finishes a wave near a different arena edge. Record actual attempt seed, level, loadout, completed/failed, elapsed time, stars, each wave transition position, and any hidden, overlapping, unreachable or unexpectedly distant spawn. In a development build, read the seed after starting the attempt with `window.__MOVESTOP__.game.getSpawnSeed()` in the browser console. The debug object is not present in production builds. Capture a screenshot or video and reproduction steps for anomalies. On a completion record `time - par` and `time - 1.6 * par`; compare runs and assess whether observed spawn placements plausibly affected time. Record deaths and incomplete attempts rather than omitting them. At least one repeat of a recorded seed should use the same player actions and positions as closely as practicable; seeded spawn choices alone do not make combat or movement deterministic. The development game API accepts a zero-based level index and seed via `game.startLevel(index, true, seed)`; invoking it directly is a debugging aid, not a substitute for checking the normal UI flow.

| Levels | Required emphasis |
| --- | --- |
| 1 | Tutorial fixed positions; assess learning and 30 s par. |
| 2–3 | Random wave variety and fallback from different player positions; level 3 has no ammo drops. |
| 4–6 | Obstacles and their destruction, reachability and distant fallback placements. |
| 7 | Fixed Ronin encounter; record observations without changing its design. |
| 8 | Dense mixed waves; check transition visibility and congestion. |

Use multiple human players and skill levels before drawing conclusions about fairness; three attempts per level are a minimum exploratory matrix, not a statistically representative study. Escalate specific evidence to the owners of separately scoped boss or camera work rather than adjusting those systems here.
