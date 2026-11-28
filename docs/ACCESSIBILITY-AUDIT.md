# Accessibility audit: campaign and duel

This is a source inspection, not a device, browser, assistive-technology, or WCAG conformance test. No local server or visual inspection was used.

## Keyboard and hints

- `src/game/keyboard-mapping.ts` translates configured physical codes before campaign and duel window listeners see them. It translates both press and release; former bindings are suppressed, while unchanged default aliases remain available. The game and duel client still validate and send their usual actions; no competitive state is stored in settings.
- `src/ui/ui.ts` refreshes menu, level, briefing and campaign HUD hints when each screen activates. `src/ui/online.ts` refreshes duel HUD hints when a duel is shown. `src/ui/binding-hints.ts` uses `textContent` for labels.
- The settings screen uses native labelled selects in DOM order, a checkbox, reset, and back; entering it focuses the heading and leaving restores focus to the menu settings button. Duplicate assignments are rejected. Settings are local and old saves use defaults.
- Automated tests cover normalization, label formatting, translation dispatch and the actual duel input adapter with a simulated event target. They do not prove physical keyboard behavior in a browser, campaign gameplay, IME behavior, or every combination of simultaneous keys. The existing capture-and-redispatch adapter needs real-browser regression testing, including keys held across focus and mode changes.

## Reduced motion

- Local and system preferences suppress campaign and duel camera shake amplitude and the menu camera sway, and CSS suppresses full-screen hit/special flashes. Animation and transition durations are shortened and infinite CSS animations limited to one iteration. Gameplay time, camera tracking, telegraphs, particles and other in-world effects are unchanged. Damage and ability information remains in the HUD, but their perceptibility without flashes needs testing.
- The local setting cannot override an operating-system request to reduce motion. Preference changes are read dynamically for the camera; CSS tracks the system preference.
- `src/game/game.ts` overlap with other work is limited to the settings import, one motion preference field/getter, the two existing shake-amplitude expressions in the duel and campaign camera methods, and the existing menu sway condition. No camera tracking algorithm or combat rules were changed.

## Scaling, focus and touch: static findings

- The settings content scrolls, uses relative text sizing, native controls, explicit focus outlines and controls at least 44 CSS pixels high. The heading receives programmatic focus. The existing online coarse-pointer buttons and code field have 46px minimum height.
- Existing campaign HUD text includes values as small as 6–8px; this change increases desktop binding labels to 10px, not the whole HUD. Some narrow/mobile styles use even smaller text. The existing HUD pause/mute icons are 36px normally and 32px in a compact rule. These are below a 44px target guideline; actual separation and effective hit areas were not measured. Touch action buttons have individual dimensions and absolute positioning; sizing and overlap need checks on devices, particularly compact landscape. These existing mobile layout areas are owned by another issue and were not changed.
- Duel desktop hints wrap but include small type in existing CSS; coarse pointers hide those hints in favor of touch instructions. Long remapped key names, browser zoom, narrow displays and mixed input devices may still clip, overlap or become unreadable. No claim of readable scaling or contrast compliance is made without rendered checks.
- Touch controls follow DOM order, but joystick and aim areas are pointer-driven rather than keyboard-operable controls. Their announced names, focus visibility, activation, and the relationship between visual and focus order need manual checks; no assertion of screen-reader or switch-control support is made.

## Required manual follow-up

Test campaign and online duel with a physical keyboard: remap every action, check simultaneous movement, releases, defaults/aliases, reload, focus loss, and reserved shortcuts. Check both OS and local reduced motion for camera shake, flashes, remaining particles and visible combat feedback. At mobile and desktop sizes, check 200% zoom, long labels, safe areas, orientation, clipping, contrast, focus order, focus restoration, and touch hit boxes/spacing. Repeat representative flows with screen readers and switch/keyboard navigation. This audit does not replace those checks.
