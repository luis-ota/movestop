const STORAGE_KEY = 'movestop.dragToFire';

type StorageAccess = Pick<Storage, 'getItem' | 'setItem'>;

export function loadDragToFire(storage: StorageAccess): boolean {
  try { return storage.getItem(STORAGE_KEY) === 'true'; } catch { return false; }
}

export function saveDragToFire(storage: StorageAccess, enabled: boolean): void {
  try { storage.setItem(STORAGE_KEY, String(enabled)); } catch { /* Storage may be unavailable. */ }
}

/** Convert a remaining time and its observed starting value into ready progress. */
export function cooldownProgress(remaining: number, duration: number): number {
  if (!Number.isFinite(remaining) || remaining <= 0) return 1;
  if (!Number.isFinite(duration) || duration <= 0) return 0;
  return Math.max(0, Math.min(1, 1 - remaining / duration));
}

/** The HUD emits immediately when a cooldown starts; track that observed duration. */
export class CooldownFeedback {
  private previous = 0;
  private duration = 0;

  update(remaining: number): number {
    if (!Number.isFinite(remaining) || remaining <= 0) {
      this.previous = this.duration = 0;
      return 1;
    }
    if (this.duration === 0 || remaining > this.previous) this.duration = remaining;
    this.previous = remaining;
    return cooldownProgress(remaining, this.duration);
  }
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
