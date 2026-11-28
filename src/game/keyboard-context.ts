/** Text entry and browser shortcuts never start gameplay or global shortcuts. */
export function isEditableTarget(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null;
  return Boolean(element && (element.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(element.tagName)));
}

export function ignoreKeyDown(event: Pick<KeyboardEvent, 'target' | 'ctrlKey' | 'altKey' | 'metaKey'>): boolean {
  return isEditableTarget(event.target) || event.ctrlKey || event.altKey || event.metaKey;
}

export function guardGlobalKeyDown(handler: (event: KeyboardEvent) => void): (event: KeyboardEvent) => void {
  return (event) => {
    if (!event.repeat && !ignoreKeyDown(event)) handler(event);
  };
}
