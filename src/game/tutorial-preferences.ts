export const TUTORIAL_STORAGE_KEY = 'movestop.tutorial.v1';
export const TUTORIAL_VERSION = 1;

export interface TutorialStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export type CampaignEntryState = 'briefing' | 'playing' | 'paused' | 'other';

function browserStorage(): TutorialStorage | null {
  try {
    return globalThis.localStorage;
  } catch {
    return null;
  }
}

function readSeen(storage: TutorialStorage | null): boolean {
  if (!storage) return false;
  try {
    const value: unknown = JSON.parse(storage.getItem(TUTORIAL_STORAGE_KEY) ?? 'null');
    return Boolean(value && typeof value === 'object' &&
      (value as Record<string, unknown>).version === TUTORIAL_VERSION &&
      (value as Record<string, unknown>).seen === true);
  } catch {
    return false;
  }
}

/** Local presentation state only. It never grants rewards, entitlements, or duel authority. */
export class TutorialPreference {
  private seen: boolean;
  private persisted: boolean;

  constructor(private readonly storage: TutorialStorage | null = browserStorage()) {
    this.seen = readSeen(storage);
    this.persisted = this.seen;
  }

  get hasSeen(): boolean {
    return this.seen;
  }

  /** Completion and Skip share one idempotent write. A failed write lasts only for this session. */
  markSeen(): boolean {
    if (this.seen) return this.persisted;
    this.seen = true;
    if (!this.storage) {
      this.persisted = false;
      return false;
    }
    try {
      this.storage.setItem(TUTORIAL_STORAGE_KEY, JSON.stringify({ version: TUTORIAL_VERSION, seen: true }));
      this.persisted = true;
    } catch {
      this.persisted = false;
    }
    return this.persisted;
  }
}

/** Only a campaign briefing can start the assisted first-play flow. */
export function shouldShowFirstPlayTutorial(seen: boolean, entry: CampaignEntryState, online: boolean): boolean {
  return !seen && !online && entry === 'briefing';
}
