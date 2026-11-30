import { ACTIONS, bindingLabel, type KeyAction, type KeyBindings } from '../game/settings';
import { COMBAT_ACTIONS, mouseLabel, type CombatBindings, type CombatAction } from '../game/control-preferences';

export function updateBindingHints(root: ParentNode, keys: KeyBindings, mouse?: CombatBindings): void {
  root.querySelectorAll<HTMLElement>('[data-binding]').forEach((element) => {
    const action = element.dataset.binding;
    if (action === 'move' || ACTIONS.includes(action as KeyAction)) {
      element.textContent = bindingLabel(action as KeyAction | 'move', keys) + (mouse && COMBAT_ACTIONS.includes(action as CombatAction) ? ` / ${mouseLabel(mouse[action as CombatAction])}` : '');
    }
  });
}
