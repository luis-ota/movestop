const STORAGE_KEY = 'movestop.dragToFire';

type StorageAccess = Pick<Storage, 'getItem' | 'setItem'>;

export function loadDragToFire(storage: StorageAccess): boolean {
  try { return storage.getItem(STORAGE_KEY) === 'true'; } catch { return false; }
}

export function saveDragToFire(storage: StorageAccess, enabled: boolean): void {
  try { storage.setItem(STORAGE_KEY, String(enabled)); } catch { /* Storage may be unavailable. */ }
}

/** Report only the current authoritative remaining time, never an inferred duration. */
export function cooldownFeedback(remaining: number): { state: 'ready' | 'cooling' | 'unknown'; label: string } {
  if (!Number.isFinite(remaining) || remaining < 0) return { state: 'unknown', label: 'Unavailable' };
  if (remaining === 0) return { state: 'ready', label: 'Ready' };
  return { state: 'cooling', label: `Cooling ${(Math.ceil(remaining * 100) / 100).toFixed(2)}s` };
}

/** Keep firing until every independent input source has released. */
export class TouchFireSources {
  private button = false;
  private aim = false;

  constructor(private readonly onChange: (on: boolean) => void) {}

  set(source: 'button' | 'aim', on: boolean): void {
    const wasFiring = this.button || this.aim;
    this[source] = on;
    const firing = this.button || this.aim;
    if (wasFiring !== firing) this.onChange(firing);
  }

  reset(): void {
    const wasFiring = this.button || this.aim;
    this.button = this.aim = false;
    if (wasFiring) this.onChange(false);
  }
}
