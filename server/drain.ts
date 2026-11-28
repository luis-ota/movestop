/** Coordinates shutdown without making any gameplay decisions. */
export class DrainController {
  private state: 'running' | 'draining' | 'stopped' = 'running';
  private timer: ReturnType<typeof setTimeout> | undefined;
  private notifying = false;

  constructor(private readonly options: {
    timeoutMs: number;
    activeRooms: () => number;
    notifyWaiting: () => void;
    finish: (timedOut: boolean) => void;
    schedule?: (callback: () => void, timeoutMs: number) => ReturnType<typeof setTimeout>;
    cancel?: (timer: ReturnType<typeof setTimeout>) => void;
  }) {}

  get draining(): boolean {
    return this.state !== 'running';
  }

  begin(): void {
    if (this.state !== 'running') return;
    this.state = 'draining';
    const callback = () => this.finish(true);
    this.timer = this.options.schedule
      ? this.options.schedule(callback, this.options.timeoutMs)
      : setTimeout(callback, this.options.timeoutMs);
    this.notifying = true;
    try {
      this.options.notifyWaiting();
    } finally {
      this.notifying = false;
    }
    this.roomClosed();
  }

  roomClosed(): void {
    if (this.state === 'draining' && !this.notifying && this.options.activeRooms() === 0) this.finish(false);
  }

  private finish(timedOut: boolean): void {
    if (this.state !== 'draining') return;
    this.state = 'stopped';
    if (this.timer !== undefined) (this.options.cancel ?? clearTimeout)(this.timer);
    this.options.finish(timedOut);
  }
}

export const DRAIN_MESSAGE = {
  t: 'error',
  code: 'SERVER_DRAINING',
  message: 'The server is restarting. Please reconnect and try again.',
} as const;

export function drainHealth(clientAvailable: boolean, draining: boolean): boolean {
  return clientAvailable && !draining;
}
