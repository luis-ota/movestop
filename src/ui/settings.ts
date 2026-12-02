import { persist, type SaveData } from '../game/save';
import { ACTIONS, DEFAULT_KEYS, KEY_OPTIONS, keyLabel, type KeyAction } from '../game/settings';
import { COMBAT_ACTIONS, DEFAULT_MOUSE, defaultProfile, mouseLabel, padFamily, padKey, padLabel, saveControls, swapBinding, type CombatAction, type ControlPreferences } from '../game/control-preferences';

const LABELS: Record<KeyAction, string> = {
  up: 'Move up', down: 'Move down', left: 'Move left', right: 'Move right',
  shoot: 'Fire', slash: 'Slash', parry: 'Parry', dash: 'Dash', special: 'Iai',
};
export function applyMotionSetting(save: SaveData): void {
  document.documentElement.classList.toggle('accessibility-reduced-motion', save.accessibility.reducedMotion);
}

/** Returns a cleanup callback; capture never dispatches gameplay input. */
export function renderSettings(screen: HTMLElement, save: SaveData, controls: ControlPreferences, onBack?: () => void): () => void {
  screen.innerHTML = `<main class="accessibility-settings" aria-labelledby="settings-title">
    <h1 id="settings-title" tabindex="-1">Controls</h1>
    <p>Saved on this device. Select a binding, then press a key or button. Escape cancels. Conflicting bindings swap automatically.</p>
    <label class="settings-motion"><input type="checkbox" data-settings-motion> Reduce motion</label>
    <p>System reduced-motion preferences also apply. Tab and Escape are reserved for navigation, and M for mute. Browser shortcuts may not be available as bindings.</p>
    <fieldset><legend>Keyboard</legend><div data-keys></div></fieldset>
    <fieldset><legend>Mouse</legend><p>Default: left fires, right slashes, middle parries. Mouse 4 and 5 may be reserved by your browser.</p><div data-mouse></div></fieldset>
    <fieldset><legend>Controller</legend><p>Connect a controller and press a button to make it visible to your browser. Controller menu navigation is not supported.</p>
      <p data-pad-status role="status"></p><div data-pad></div></fieldset>
    <p class="settings-status" role="status" aria-live="polite"></p>
    <button type="button" data-settings-reset>Reset all controls</button>
    <button type="button" data-action="settings-back">Back</button>
  </main>`;
  const status = screen.querySelector<HTMLElement>('.settings-status')!;
  const motion = screen.querySelector<HTMLInputElement>('[data-settings-motion]')!;
  motion.checked = save.accessibility.reducedMotion;
  motion.addEventListener('change', () => { save.accessibility.reducedMotion = motion.checked; applyMotionSetting(save); persist(save); });
  const keys = screen.querySelector<HTMLElement>('[data-keys]')!;
  const mouse = screen.querySelector<HTMLElement>('[data-mouse]')!;
  const padArea = screen.querySelector<HTMLElement>('[data-pad]')!;
  const padStatus = screen.querySelector<HTMLElement>('[data-pad-status]')!;
  let capture: { kind: 'key' | 'mouse' | 'pad'; action: KeyAction; button: HTMLButtonElement } | null = null;
  let selectedPad: Gamepad | null = null;
  let previousButtons: boolean[] = [];
  let frame = 0;
  let stopped = false;
  let suppressClick = false;
  const ensureProfile = (key: string) => {
    if (controls.profiles[key]) return controls.profiles[key];
    if (Object.keys(controls.profiles).length >= 32) { status.textContent = 'Profile limit reached. Reset all controls to configure more devices.'; return null; }
    return controls.profiles[key] = defaultProfile();
  };
  const finish = (message: string) => { const button = capture?.button; capture = null; status.textContent = message; refreshLabels(); button?.focus(); };
  const begin = (kind: 'key' | 'mouse' | 'pad', action: KeyAction, button: HTMLButtonElement) => {
    if (capture) finish('Previous capture cancelled.');
    capture = { kind, action, button }; button.textContent = 'Waiting…'; status.textContent = `Press a ${kind === 'key' ? 'key' : kind === 'mouse' ? 'mouse button' : 'controller button'} for ${LABELS[action]}. Escape cancels.`;
    if (kind === 'pad') previousButtons = selectedPad ? selectedPad.buttons.map(b => b.pressed || b.value > 0.5) : [];
  };
  const makeRow = (parent: HTMLElement, action: KeyAction, kind: 'key' | 'mouse' | 'pad') => {
    const row = document.createElement('div'); row.className = 'settings-key';
    const label = document.createElement('span'); label.textContent = LABELS[action];
    const button = document.createElement('button'); button.type = 'button'; button.dataset.bindKind = kind; button.dataset.bindAction = action;
    button.setAttribute('aria-label', `Change ${LABELS[action]} ${kind} binding`);
    button.addEventListener('click', () => begin(kind, action, button)); row.append(label, button); parent.append(row);
  };
  ACTIONS.forEach(a => makeRow(keys, a, 'key'));
  COMBAT_ACTIONS.forEach(a => makeRow(mouse, a, 'mouse'));
  function refreshLabels() {
    screen.querySelectorAll<HTMLButtonElement>('[data-bind-kind]').forEach(button => {
      if (capture?.button === button) return;
      const action = button.dataset.bindAction as KeyAction;
      if (button.dataset.bindKind === 'key') button.textContent = keyLabel(save.accessibility.keys[action]);
      else if (button.dataset.bindKind === 'mouse') button.textContent = mouseLabel(controls.mouse[action as CombatAction]);
      else if (selectedPad) {
        const profile = controls.profiles[padKey(selectedPad.id, selectedPad.mapping)] ?? defaultProfile();
        button.textContent = padLabel(profile.buttons[action as CombatAction], padFamily(selectedPad.id));
      }
    });
  }
  const onKey = (e: KeyboardEvent) => {
    if (!capture) { if (e.code === 'Escape' && onBack) { e.preventDefault(); e.stopImmediatePropagation(); onBack(); } return; }
    if (e.code === 'Tab') { finish('Capture cancelled.'); return; }
    e.preventDefault(); e.stopImmediatePropagation();
    if (e.code === 'Escape') { finish('Capture cancelled.'); return; }
    if (capture.kind !== 'key') return;
    if (!KEY_OPTIONS.includes(e.code)) { status.textContent = 'That key is reserved or unavailable. Try another key, or Escape to cancel.'; return; }
    const action = capture.action; const old = save.accessibility.keys[action];
    const other = ACTIONS.find(a => a !== action && save.accessibility.keys[a] === e.code);
    if (other) save.accessibility.keys[other] = old;
    save.accessibility.keys[action] = e.code; persist(save);
    finish(`${LABELS[action]} saved${other ? `; swapped with ${LABELS[other]}` : ''}.`);
  };
  const onPointer = (e: PointerEvent) => {
    if (!capture) return;
    e.preventDefault(); e.stopImmediatePropagation();
    if (capture.kind !== 'mouse' || e.pointerType === 'touch') return;
    if (e.button < 0 || e.button > 4) { status.textContent = 'Use mouse button 1 to 5, or Escape to cancel.'; return; }
    suppressClick = e.button === 0;
    const action = capture.action as CombatAction; const other = COMBAT_ACTIONS.find(a => a !== action && controls.mouse[a] === e.button);
    swapBinding(controls.mouse, action, e.button); saveControls(controls); finish(`${LABELS[action]} saved${other ? `; swapped with ${LABELS[other]}` : ''}.`);
  };
  const onClick = (e: MouseEvent) => { if (suppressClick) { suppressClick = false; e.preventDefault(); e.stopImmediatePropagation(); } };
  const onPointerUp = () => { if (suppressClick) window.setTimeout(() => { suppressClick = false; }, 0); };
  window.addEventListener('keydown', onKey, true); window.addEventListener('pointerdown', onPointer, true); window.addEventListener('pointerup', onPointerUp, true); window.addEventListener('click', onClick, true);
  let padSignature = '';
  function drawPad(pad: Gamepad | null) {
    padArea.replaceChildren(); if (!pad) return;
    const key = padKey(pad.id, pad.mapping); const configured = Boolean(controls.profiles[key]);
    if (pad.mapping !== 'standard' && !configured) {
      const button = document.createElement('button'); button.type = 'button'; button.textContent = 'Configure generic controller';
      button.addEventListener('click', () => { if (ensureProfile(key)) { saveControls(controls); padSignature = ''; } }); padArea.append(button); return;
    }
    COMBAT_ACTIONS.forEach(a => makeRow(padArea, a, 'pad'));
    const profile = controls.profiles[key] ?? defaultProfile();
    const description = document.createElement('p'); description.textContent = 'Axis indices are zero-based. Adjust axes and inversion if movement or aim is wrong.'; padArea.append(description);
    const readout = document.createElement('p'); readout.dataset.axisReadout = ''; readout.setAttribute('aria-live', 'off'); padArea.append(readout);
    ['Move horizontal', 'Move vertical', 'Aim horizontal', 'Aim vertical'].forEach((name, i) => {
      const row = document.createElement('label'); row.className = 'settings-key'; row.append(document.createTextNode(name));
      const select = document.createElement('select'); select.setAttribute('aria-label', `${name} axis`);
      for (let n = 0; n < Math.min(32, Math.max(4, pad.axes.length)); n++) { const option = document.createElement('option'); option.value = String(n); option.textContent = `Axis ${n}`; select.append(option); }
      select.value = String(profile.axes[i]);
      select.addEventListener('change', () => { const p = ensureProfile(key); if (!p) { select.value = String(profile.axes[i]); return; } p.axes[i] = Number(select.value); saveControls(controls); });
      const invert = document.createElement('input'); invert.type = 'checkbox'; invert.checked = profile.invert[i]; invert.setAttribute('aria-label', `Invert ${name}`);
      invert.addEventListener('change', () => { const p = ensureProfile(key); if (!p) { invert.checked = profile.invert[i]; return; } p.invert[i] = invert.checked; saveControls(controls); });
      row.append(select, invert, document.createTextNode(' Invert')); padArea.append(row);
    });
    const dead = document.createElement('label'); dead.className = 'settings-key'; dead.textContent = 'Stick deadzone';
    const range = document.createElement('input'); range.type = 'range'; range.min = '0.05'; range.max = '0.8'; range.step = '0.05'; range.value = String(profile.deadzone); range.setAttribute('aria-label', 'Stick deadzone');
    range.addEventListener('input', () => { const p = ensureProfile(key); if (!p) { range.value = String(profile.deadzone); return; } p.deadzone = Number(range.value); saveControls(controls); }); dead.append(range); padArea.append(dead);
    refreshLabels();
  }
  function poll() {
    if (stopped) return;
    try {
      if (typeof navigator.getGamepads !== 'function') { padStatus.textContent = 'Controller API unavailable in this browser.'; selectedPad = null; }
      else {
        const pads = Array.from(navigator.getGamepads()).filter((p): p is Gamepad => Boolean(p?.connected));
        selectedPad = pads.find(p => p.index === selectedPad?.index && p.id === selectedPad.id) ?? pads[0] ?? null;
        padStatus.textContent = selectedPad ? `${padFamily(selectedPad.id)}-style controller detected (${selectedPad.mapping === 'standard' ? 'standard mapping' : 'nonstandard mapping; configure manually'}). Identification is approximate.` : 'No controller detected. Press a controller button; browser permission and support vary.';
      }
      const signature = selectedPad ? `${selectedPad.index}:${selectedPad.id}:${selectedPad.mapping}:${selectedPad.mapping === 'standard' || Boolean(controls.profiles[padKey(selectedPad.id, selectedPad.mapping)])}` : '';
      if (signature !== padSignature) { if (capture?.kind === 'pad') finish('Controller changed; capture cancelled.'); padSignature = signature; previousButtons = selectedPad?.buttons.map(b => b.pressed || b.value > 0.5) ?? []; drawPad(selectedPad); }
      if (selectedPad) {
        const readout = padArea.querySelector<HTMLElement>('[data-axis-readout]');
        if (readout) readout.textContent = `Live axes: ${selectedPad.axes.slice(0, 32).map((n, i) => `${i}: ${Number.isFinite(n) ? n.toFixed(2) : '0.00'}`).join(' · ') || 'none'}`;
        const now = selectedPad.buttons.map(b => b.pressed || b.value > 0.5);
        if (capture?.kind === 'pad') {
          const index = now.findIndex((pressed, i) => pressed && !previousButtons[i]);
          if (index >= 0 && index <= 31) {
            const action = capture.action as CombatAction; const key = padKey(selectedPad.id, selectedPad.mapping); const profile = ensureProfile(key);
            if (!profile) { finish('Profile limit reached. Reset all controls to configure more devices.'); previousButtons = now; frame = requestAnimationFrame(poll); return; }
            const other = COMBAT_ACTIONS.find(a => a !== action && profile.buttons[a] === index);
            swapBinding(profile.buttons, action, index); saveControls(controls); finish(`${LABELS[action]} saved${other ? `; swapped with ${LABELS[other]}` : ''}.`);
          }
        }
        previousButtons = now;
      }
    } catch { selectedPad = null; padStatus.textContent = 'Controller access failed. Check browser permissions and reconnect.'; if (padSignature) { padSignature = ''; drawPad(null); } if (capture?.kind === 'pad') finish('Controller access failed; capture cancelled.'); }
    frame = requestAnimationFrame(poll);
  }
  screen.querySelector<HTMLButtonElement>('[data-settings-reset]')!.addEventListener('click', () => {
    if (capture) finish('Capture cancelled.');
    save.accessibility.keys = { ...DEFAULT_KEYS }; controls.mouse = { ...DEFAULT_MOUSE }; controls.profiles = Object.create(null); persist(save); saveControls(controls); padSignature = ''; refreshLabels(); status.textContent = 'All controls reset to defaults.';
  });
  refreshLabels(); screen.querySelector<HTMLElement>('#settings-title')!.focus(); frame = requestAnimationFrame(poll);
  return () => { stopped = true; cancelAnimationFrame(frame); window.removeEventListener('keydown', onKey, true); window.removeEventListener('pointerdown', onPointer, true); window.removeEventListener('pointerup', onPointerUp, true); window.removeEventListener('click', onClick, true); };
}
