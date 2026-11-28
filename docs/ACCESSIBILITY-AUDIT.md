# Accessibility audit: campaign and duel

This is a source inspection, not a device, browser, assistive-technology, or WCAG conformance test. No local server or visual inspection was used.

## Keyboard and hints

- `src/game/keyboard-mapping.ts` translates configured physical codes before campaign and duel window listeners see them. It retains the original canonical action for every accepted physical press, reference-counts aliases, and releases on focus changes, window blur, explicit gameplay transitions, and subsequent observed mode changes. Repeats cannot replace the original action. Former bindings are suppressed, while unchanged default aliases remain available. The game and duel client still validate and send their usual actions; no competitive state is stored in settings.
- `src/ui/ui.ts` refreshes menu, level, briefing and campaign HUD hints when each screen activates. `src/ui/online.ts` refreshes duel HUD hints when a duel is shown. `src/ui/binding-hints.ts` uses `textContent` for labels.
- The settings screen uses native labelled selects in DOM order, a checkbox, reset, and back; entering it focuses the heading and leaving restores focus to the menu settings button. Duplicate assignments are rejected. M is reserved for the global mute shortcut; a previously saved M binding is normalized to a valid fallback. Settings are local and old saves use defaults.
- Campaign and duel keydown listeners and global shortcuts ignore editable fields and Ctrl/Alt/Meta combinations; accepted releases remain processed. Automated tests cover normalization, label formatting, remaps while held, repeat events, simultaneous aliases, form focus, blur, mode changes, modifier and field filtering, and the actual campaign and duel input listeners with simulated event targets. They do not prove physical keyboard behavior in a browser, actual gameplay, IME behavior, or every combination of simultaneous keys. The capture-and-redispatch adapter needs real-browser regression testing.

## Reduced motion

- Local and system preferences suppress campaign and duel camera shake amplitude and the menu camera sway, and CSS suppresses full-screen hit/special flashes. Animation and transition durations are shortened and infinite CSS animations limited to one iteration. Gameplay time, camera tracking, telegraphs, particles and other in-world effects are unchanged. Damage and ability information remains in the HUD, but their perceptibility without flashes needs testing.
- The local setting cannot override an operating-system request to reduce motion. Preference changes are read dynamically for the camera; CSS tracks the system preference.
- `src/game/game.ts` overlap includes the settings import, one motion preference field/getter, the two existing shake-amplitude expressions in the duel and campaign camera methods, the menu sway condition, and the keyboard keydown guard. No camera tracking algorithm or combat rules were changed. The controller branch was inspected read-only: its `DuelInput` composition changes must be retained alongside this branch's keyboard keydown guard; no source-composition implementation was copied here.

## Scaling, focus and touch: static findings

- The settings content scrolls, uses relative text sizing, native controls, explicit focus outlines and controls at least 44 CSS pixels high. The heading receives programmatic focus. The existing online coarse-pointer buttons and code field have 46px minimum height.
- Selected campaign and duel HUD labels now use at least 0.75rem, and campaign pause/mute controls have 44px CSS width and height. This is a source-level improvement, not a measurement of effective hit area, spacing or contrast. Touch action buttons have individual dimensions and absolute positioning; sizing and overlap need checks on devices, particularly compact landscape. Existing mobile layout and fullscreen areas are owned by another issue and were not reflowed.
- Duel desktop hints wrap; coarse pointers hide those hints in favor of touch instructions. Long remapped key names, enlarged text, browser zoom, narrow displays and mixed input devices may still clip, overlap or become unreadable. No claim of readable scaling or contrast compliance is made without rendered checks.
- Touch controls follow DOM order, but joystick and aim areas are pointer-driven rather than keyboard-operable controls. Their announced names, focus visibility, activation, and the relationship between visual and focus order need manual checks; no assertion of screen-reader or switch-control support is made.

## Required manual follow-up

Test campaign and online duel with a physical keyboard: remap every action, check simultaneous movement, releases, defaults/aliases, reload, focus loss, and reserved shortcuts. Check both OS and local reduced motion for camera shake, flashes, remaining particles and visible combat feedback. At mobile and desktop sizes, check 200% zoom, long labels, safe areas, orientation, clipping, contrast, focus order, focus restoration, and touch hit boxes/spacing. Repeat representative flows with screen readers and switch/keyboard navigation. This audit does not replace those checks.
