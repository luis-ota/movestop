import { ACTIONS, bindingLabel, type KeyAction, type KeyBindings } from '../game/settings';

export function updateBindingHints(root: ParentNode, keys: KeyBindings): void {
  root.querySelectorAll<HTMLElement>('[data-binding]').forEach((element) => {
    const action = element.dataset.binding;
    if (action === 'move' || ACTIONS.includes(action as KeyAction)) {
      element.textContent = bindingLabel(action as KeyAction | 'move', keys);
    }
  });
}
