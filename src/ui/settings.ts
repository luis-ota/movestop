import { persist, type SaveData } from '../game/save';
import { ACTIONS, DEFAULT_KEYS, KEY_OPTIONS, keyLabel, type KeyAction } from '../game/settings';

const LABELS: Record<KeyAction, string> = {
  up: 'Move up', down: 'Move down', left: 'Move left', right: 'Move right',
  shoot: 'Shoot', slash: 'Slash', parry: 'Parry', dash: 'Dash', special: 'Special',
};

export function applyMotionSetting(save: SaveData): void {
  document.documentElement.classList.toggle('accessibility-reduced-motion', save.accessibility.reducedMotion);
}

export function renderSettings(screen: HTMLElement, save: SaveData): void {
  const options = (selected: string) => KEY_OPTIONS.map((code) =>
    `<option value="${code}"${code === selected ? ' selected' : ''}>${keyLabel(code)}</option>`).join('');
  screen.innerHTML = `<main class="accessibility-settings" aria-labelledby="settings-title">
    <h1 id="settings-title" tabindex="-1">Accessibility settings</h1>
    <p>Settings are stored on this device. Mouse and touch controls remain available.</p>
    <label class="settings-motion"><input type="checkbox" data-settings-motion ${save.accessibility.reducedMotion ? 'checked' : ''}> Reduce motion</label>
    <p>System reduced-motion preferences also apply. Camera shake and screen flashes are reduced; gameplay movement and effects remain visible.</p>
    <fieldset><legend>Keyboard controls</legend>
      <p>Choose a different physical key for each action. Escape is reserved for navigation and M for mute.</p>
      ${ACTIONS.map((action) => `<label class="settings-key"><span>${LABELS[action]}</span><select data-settings-key="${action}">${options(save.accessibility.keys[action])}</select></label>`).join('')}
    </fieldset>
    <p class="settings-status" role="status" aria-live="polite"></p>
    <button type="button" data-settings-reset>Reset keyboard controls</button>
    <button type="button" data-action="settings-back">Back to menu</button>
  </main>`;
  screen.querySelector<HTMLInputElement>('[data-settings-motion]')!.addEventListener('change', (event) => {
    save.accessibility.reducedMotion = (event.target as HTMLInputElement).checked;
    applyMotionSetting(save);
    persist(save);
  });
  screen.querySelectorAll<HTMLSelectElement>('[data-settings-key]').forEach((select) => {
    select.addEventListener('change', () => {
      const action = select.dataset.settingsKey as KeyAction;
      const status = screen.querySelector<HTMLElement>('.settings-status')!;
      if (ACTIONS.some((other) => other !== action && save.accessibility.keys[other] === select.value)) {
        select.value = save.accessibility.keys[action];
        status.textContent = 'That key is already assigned. Choose another key.';
        return;
      }
      save.accessibility.keys[action] = select.value;
      persist(save);
      status.textContent = `${LABELS[action]}: ${keyLabel(select.value)}. Saved.`;
    });
  });
  screen.querySelector<HTMLButtonElement>('[data-settings-reset]')!.addEventListener('click', () => {
    save.accessibility.keys = { ...DEFAULT_KEYS };
    persist(save);
    screen.querySelectorAll<HTMLSelectElement>('[data-settings-key]').forEach((select) => {
      select.value = save.accessibility.keys[select.dataset.settingsKey as KeyAction];
    });
    screen.querySelector<HTMLElement>('.settings-status')!.textContent = 'Keyboard controls reset.';
  });
  screen.querySelector<HTMLElement>('#settings-title')!.focus();
}
