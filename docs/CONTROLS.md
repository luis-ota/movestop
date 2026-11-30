# Controls

Open **Controls** from the main menu or the campaign pause screen. Settings stay on this device. Existing saves retain their keyboard and reduced-motion settings. Touch uses the dedicated fire button by default; drag-to-fire remains an independent opt-in.

Select an action's button and press the desired physical key, mouse button, or controller button. Escape cancels capture. If the input is already assigned in that section, the two actions swap; no binding is silently discarded. **Reset all controls** restores keyboard, mouse, and controller profiles. Escape and M are reserved for navigation and mute. Browsers and operating systems can intercept some keys, shortcuts, and auxiliary mouse buttons.

The keyboard defaults are WASD to move, Space to fire, F to slash, E to parry, Left Shift to dash, and R for Iai. Mouse defaults are left fire, right slash, middle parry, mouse 4 dash, and mouse 5 Iai. Mouse bindings cover combat actions; movement is configured on the keyboard or controller. Aim with the mouse cursor. The context menu is suppressed only on the active game canvas.

Connect a controller and press a button to allow the browser to expose it. A standard-mapped controller uses the standard gamepad layout: RT/R2 fire, X/Square slash, LB/L1 parry, A/Cross dash, and Y/Triangle Iai. Names are an approximation inferred from the reported device ID, not hardware verification; unknown devices use numbered labels. Controller buttons can be reassigned. Menu navigation still uses keyboard, mouse, or touch.

Nonstandard devices are not enabled automatically: choose **Configure generic controller**, bind the buttons, and use the live axis values to choose movement and aim axes. Invert individual axes and adjust the radial deadzone as needed. A profile is saved locally under a bounded hash of the reported device ID and mapping; changing the browser-reported ID can require configuration again. No physical device compatibility is guaranteed. Browser support, permissions, button exposure, and initial detection vary. If access fails, reconnect and check browser permissions. After a disconnect or read failure, release a held trigger before firing again.

Keyboard, mouse, touch, and controller fire are independent: releasing one source does not release another. Controller and mouse changes produce duel intents only; the server remains authoritative. The browser may clear local storage, and private browsing or denied storage can prevent settings from persisting.

On the active game canvas, touch pointer presses cancel browser-generated compatibility mouse events. Outside the canvas, native touch behavior remains unchanged. If a browser omits input-device metadata and nevertheless emits compatibility mouse events, those events can be indistinguishable from physical mouse events; duplicate presses of an already held button are suppressed, but perfect identification is not possible. Physical mouse chords are not blocked after touch based on a timeout.

The offline UI regression fixture can be run with `bun e2e/controls-file.e2e.ts` when a Playwright Chromium installation is available. It uses a simulated gamepad and does not start a web server.
