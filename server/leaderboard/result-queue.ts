import type { RankedMatch } from './store';

const CAPACITY = 2_048; // Includes in-flight writes; more than ten full room waves.
const WORKERS = 2;
const MAX_AGE_MS = 60 * 60_000;
const RETRY_MIN_MS = 250;
const RETRY_MAX_MS = 30_000;

interface Pending {
  match: RankedMatch;
  expires: number;
}

/** PostgreSQL owns committed results. This queue only bridges transient errors in this process. */
export class ResultQueue {
  private readonly pending = new Map<string, Pending>();
  private readonly active = new Set<string>();
  private readonly waiters = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private resumeAt = 0;
  private backoff = 0;
  private failures = 0;

  constructor(private readonly write: (match: RankedMatch) => Promise<boolean>,
    private readonly report: (event: 'retry' | 'capacity' | 'expired') => void,
    private readonly now = () => performance.now(),
    private readonly schedule = setTimeout) {}

  enqueue(match: RankedMatch): void {
    if (this.pending.has(match.id)) return;
    if (this.pending.size >= CAPACITY) {
      this.report('capacity');
      return;
    }
    this.pending.set(match.id, { match, expires: this.now() + MAX_AGE_MS });
    this.wake();
  }

  /** Try to drain after sockets close, without exceeding the caller's shutdown budget. */
  async flush(timeoutMs: number): Promise<number> {
    if (!this.pending.size) return 0;
    await new Promise<void>(resolve => {
      const done = () => {
        clearTimeout(deadline);
        this.waiters.delete(done);
        resolve();
      };
      const deadline = setTimeout(done, timeoutMs);
      this.waiters.add(done);
    });
    return this.pending.size;
  }

  private wake(): void {
    if (this.timer !== undefined || this.active.size >= WORKERS || this.pending.size <= this.active.size) return;
    this.timer = this.schedule(() => {
      this.timer = undefined;
      this.pump();
    }, Math.max(0, this.resumeAt - this.now()));
  }

  private pump(): void {
    const now = this.now();
    if (now < this.resumeAt) return this.wake();
    // Probe with only one worker during/after a DB outage. A successful query
    // (including an ineligible or duplicate result) restores normal concurrency.
    const slots = this.backoff ? 1 : WORKERS;
    for (const [id, entry] of this.pending) {
      if (this.active.size >= slots) break;
      if (this.active.has(id)) continue;
      if (now >= entry.expires) {
        this.pending.delete(id);
        this.report('expired');
        continue;
      }
      this.active.add(id);
      const failures = this.failures;
      void Promise.resolve().then(() => this.write(entry.match)).then(() => {
        this.pending.delete(id);
        if (failures === this.failures) {
          this.backoff = 0;
          this.resumeAt = 0;
        }
      }, () => {
        // Rotate a failed write to the back so one problematic row cannot
        // prevent already-queued unrelated results from being attempted.
        this.pending.delete(id);
        this.pending.set(id, entry);
        this.failures++;
        this.backoff = Math.min(RETRY_MAX_MS, this.backoff ? this.backoff * 2 : RETRY_MIN_MS);
        this.resumeAt = this.now() + this.backoff;
        this.report('retry');
      }).finally(() => {
        this.active.delete(id);
        this.notifyEmpty();
        this.wake();
      });
    }
    this.notifyEmpty();
  }

  private notifyEmpty(): void {
    if (!this.pending.size) for (const done of this.waiters) done();
  }
}
