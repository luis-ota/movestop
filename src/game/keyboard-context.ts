/** Focused UI controls own their native keyboard interactions. */
export function isInteractiveTarget(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null;
  if (!element) return false;
  if (element.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes(element.tagName)) return true;
  return Boolean(element.closest?.('button, a[href], input, textarea, select, summary, [contenteditable]:not([contenteditable="false"]), [role~="button"], [role~="link"], [role~="checkbox"], [role~="radio"], [role~="switch"], [role~="slider"], [role~="textbox"], [role~="combobox"], [role~="listbox"], [role~="option"], [role~="menuitem"], [role~="tab"]'));
}

type KeyboardContext = Pick<KeyboardEvent, 'target' | 'ctrlKey' | 'altKey' | 'metaKey'> & Partial<Pick<KeyboardEvent, 'composedPath'>>;

export function isInteractiveEvent(event: Pick<KeyboardContext, 'target' | 'composedPath'>): boolean {
  return isInteractiveTarget(event.target) || (event.composedPath?.() ?? []).some(isInteractiveTarget);
}

export function ignoreKeyDown(event: KeyboardContext): boolean {
  return isInteractiveEvent(event) || event.ctrlKey || event.altKey || event.metaKey;
}

export function guardGlobalKeyDown(handler: (event: KeyboardEvent) => void): (event: KeyboardEvent) => void {
  return (event) => {
    if (!event.repeat && !ignoreKeyDown(event)) handler(event);
  };
}
