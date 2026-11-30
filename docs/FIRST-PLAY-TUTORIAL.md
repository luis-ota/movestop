# First-play tutorial (#16)

## Scope and lifecycle

“First match” means the first **campaign entry** in this browser, not visiting a menu, online lobby, queue, spectator view, live duel, or developer sandbox. Selecting any unlocked campaign level and activating its briefing's entry button uses the same gate. Online-first players retain eligibility for their first later campaign entry. This intentionally does not block one player in an authoritative live duel.

The three-page guide covers movement/time, aim, fire, slash, timed parry, dash, Iai/focus, and earned versus paid balances. Animated keycaps, highlighted mouse buttons, touch targets, or controller prompts follow the current in-memory settings, including changes made in Controls before starting. Keyboard and mouse alternatives remain visible. Connected supported controllers use the saved profile (axes and buttons); standard controllers fall back to the existing standard profile. Family names are heuristics based on browser-reported IDs, not hardware verification. Nonstandard unconfigured devices are not claimed as supported. Controller menu navigation is unchanged: keyboard, mouse, or touch operates the guide.

`beginCampaignPlay` in `src/main.ts` releases keyboard, mouse, touch, and controller state, hides the briefing, then calls the existing `Game.pause()` **from briefing**. No wave has spawned and the game has never entered `playing`. The existing paused branch does not update simulation, wave timers, damage, or the level clock. Closing the guide restores briefing using `resume()`, then starts the game normally. No gameplay, server, combat, payment, reward, or database rules were changed.

## Local presentation persistence

- Key: `movestop.tutorial.v1`.
- Value: `{"version":1,"seen":true}`.
- Only a literal version 1 with `seen: true` suppresses the guide. Missing, corrupt, wrong-version, or wrong-type values remain eligible.
- Entry and page navigation do **not** write the marker. Both **Skip tutorial** and **Start match** share one idempotent completion path and one local write.
- Reloading before completion/Skip intentionally shows the unfinished guide again. Reloading after either path or starting another campaign match does not show it again while storage is retained.
- Denied/unavailable storage is best effort: completion suppresses repeats in the same session, with an explicit toast explaining that it may return after reload. It cannot guarantee persistence across browser data deletion or denied storage.
- This flag is independent of campaign saves and control preferences. It grants no coins, items, purchases, entitlements, or competitive authority; there is no network request.

## Accessibility and layout

A native modal `<dialog>` makes the background inert, contains sequential focus, and receives initial focus on the English-language heading. Native buttons preserve Space/Enter activation; gameplay/global key listeners cannot receive the tutorial's key events. Repeated Space/Enter does not race through pages. Back and Next navigate manually. Escape goes back one page (no action on page 1), never silently skips or launches the match. Skip stays explicit. Completion focuses the game canvas rather than the now-hidden briefing button. Targets are at least 44 CSS pixels high; the card scrolls when required by viewport size or text scaling.

Local reduced motion and system `prefers-reduced-motion` disable demo animations and transitions entirely, not merely shorten them. System changes are observed while the guide is open. Text and labels remain visible in the static state. Demo text uses the existing Manrope/Shippori fonts and the game's ink/washi palette. Native dialog support is required, consistent with the modern browser target.

## Repeatable verification

Use the already installed dependencies and Chromium:

```sh
bun test
bun run build
bun run typecheck:server
bun e2e/first-play-tutorial.file.ts
```

The file fixture bundles the actual `src/main.ts` entrypoint with Stripe disabled and DEV inspection hooks. It runs the actual campaign entry/UI methods and input adapters, not a mock tutorial screenshot. Only controller hardware/browser storage failures are simulated. Software-only Chromium selects the shipped low-quality renderer. It never starts a listening server or contacts production.

Default evidence directory: `/tmp/opencode/movestop-first-tutorial-evidence` (override with `TUTORIAL_ARTIFACT_DIR`). Contains desktop, 740×360 landscape, 390×844 portrait, simulated controller, and reduced-motion screenshots, a dialog accessibility snapshot, and `manifest.json` with browser version, source SHA-256 hashes, git revision, individual checks and network/error results. Screenshots are external test artifacts, not repository assets. Re-run after committing to record the final revision.

Automated coverage includes corrupt/missing markers, one-write semantics, actual reload after completion and Skip, later matches, interrupted-entry retry, denied-storage session fallback, current remapped keyboard/mouse labels, supported/generic controller profile labels, controller disconnect, keyboard focus/Space/Enter/Escape/Back/Tab, local/system reduced motion, 44px targets, horizontal overflow, and frozen game state/level timer/health/ammo before wave activation. Completing with Enter remapped to Fire consumes no ammo/cooldown. Simulated held fire/slash/dash inputs remain suppressed through Skip until release and a new press. HTTP requests and WebSocket connections are observed separately (`request` and `websocket` events); the manifest includes `webSocketUrls`. A stub-emitter negative test proves a synthetic WebSocket event makes the offline guard reject, without opening a real network connection. Online eligibility is covered by the pure gate and the real lobby entry, not a two-player connection.

## Manual acceptance still required

- Play complete campaign matches after completion/Skip; test pause/resume, difficulty changes, retries, and long sessions. The fixture tests initial gameplay entry, not skill acquisition, parry timing, or a full campaign clear.
- Test physical keyboards, mouse chords/auxiliary buttons, touch devices, and real supported/custom-profile controllers, including trigger release and reconnect. Simulated devices do not certify physical compatibility.
- Test screen readers, switch control, 200% text/zoom, browser-specific native-dialog behavior, safe-area notches, rotation, and devices smaller than the fixture sizes. No WCAG conformance or assistive-technology certification is claimed.
- Confirm online-first users can play a full live duel without interruption, then receive the guide on later campaign entry. No live server, queue, or real two-player session was used here.
