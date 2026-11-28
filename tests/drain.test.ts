import { afterEach, describe, expect, it, mock } from 'bun:test';
import { DrainController, DRAIN_MESSAGE, drainHealth, stopAfterSocketClose } from '../server/drain';
import { DuelRoom } from '../server/duel-room';
import { fakeSocket, makePlayer, messagesOf } from './support/duel-harness';

afterEach(() => mock.restore());

describe('server drain', () => {
  it('notifies waiting clients and waits for active rooms, even on repeated signals', () => {
    let active = 2;
    const finish = mock(() => {});
    const notifyWaiting = mock(() => {});
    const drain = new DrainController({ timeoutMs: 25_000, activeRooms: () => active, notifyWaiting, finish });
    expect(drainHealth(true, drain.draining)).toBe(true);
    drain.begin();
    drain.begin();
    expect(drain.draining).toBe(true);
    expect(drainHealth(true, drain.draining)).toBe(false);
    expect(drainHealth(false, false)).toBe(false);
    expect(notifyWaiting).toHaveBeenCalledTimes(1);
    active--;
    drain.roomClosed();
    expect(finish).not.toHaveBeenCalled();
    active--;
    drain.roomClosed();
    drain.roomClosed();
    expect(finish).toHaveBeenCalledTimes(1);
    expect(finish).toHaveBeenCalledWith(false);
  });

  it('bounds shutdown and does not declare a winner when a live room is closed', () => {
    let timeout: (() => void) | undefined;
    const a = fakeSocket();
    const b = fakeSocket();
    const room = new DuelRoom({ code: 'DRAIN1', onEmpty: () => {}, onClosed: () => {} });
    room.join(makePlayer(a, 0, 'a', 'Alpha'));
    room.join(makePlayer(b, 1, 'b', 'Beta'));
    const finish = mock(() => room.close());
    const drain = new DrainController({
      timeoutMs: 25_000, activeRooms: () => 1, notifyWaiting: () => {}, finish,
      schedule: (callback, ms) => { expect(ms).toBe(25_000); timeout = callback; return 1 as unknown as ReturnType<typeof setTimeout>; },
      cancel: () => {},
    });
    drain.begin();
    expect(finish).not.toHaveBeenCalled();
    timeout!();
    expect(finish).toHaveBeenCalledWith(true);
    expect(messagesOf(a, 'end')).toHaveLength(0);
    expect(messagesOf(b, 'end')).toHaveLength(0);
    expect(room.matchWinner).toBeNull();
  });

  it('finishes immediately when no match is active and notification completes first', () => {
    const events: string[] = [];
    let drain: DrainController;
    drain = new DrainController({
      timeoutMs: 25_000,
      activeRooms: () => 0,
      notifyWaiting: () => { events.push('notify'); drain.roomClosed(); events.push('notified'); },
      finish: () => events.push('finish'),
    });
    drain.begin();
    expect(events).toEqual(['notify', 'notified', 'finish']);
    expect(DRAIN_MESSAGE.code).toBe('SERVER_DRAINING');
  });

  it('allows a real active room to close naturally before the deadline', () => {
    let active = true;
    let cancelled = false;
    let timeout: (() => void) | undefined;
    const finish = mock(() => {});
    const drain = new DrainController({
      timeoutMs: 25_000,
      activeRooms: () => active ? 1 : 0,
      notifyWaiting: () => {},
      finish,
      schedule: (callback) => { timeout = callback; return 1 as unknown as ReturnType<typeof setTimeout>; },
      cancel: () => { cancelled = true; },
    });
    const room = new DuelRoom({
      code: 'DRAIN2', onEmpty: () => {},
      onClosed: () => { active = false; drain.roomClosed(); },
    });
    const a = fakeSocket();
    const b = fakeSocket();
    room.join(makePlayer(a, 0, 'a', 'Alpha'));
    room.join(makePlayer(b, 1, 'b', 'Beta'));
    drain.begin();
    expect(room.players).toHaveLength(2);
    expect(finish).not.toHaveBeenCalled();
    room.close();
    expect(cancelled).toBe(true);
    expect(finish).toHaveBeenCalledWith(false);
    timeout!();
    expect(finish).toHaveBeenCalledTimes(1);
  });
});

describe('shutdown socket flush', () => {
  it('first waits for graceful stop and exits when connections close', async () => {
    let resolve!: () => void;
    const pending = new Promise<void>((done) => { resolve = done; });
    const stop = mock(() => pending);
    const exit = mock(() => {});
    const cancel = mock(() => {});
    let timeout!: () => void;
    stopAfterSocketClose({
      stop, exit, cancel,
      schedule: (callback, ms) => { expect(ms).toBe(500); timeout = callback; return 1 as unknown as ReturnType<typeof setTimeout>; },
    });
    expect(stop).toHaveBeenCalledWith(false);
    expect(exit).not.toHaveBeenCalled();
    resolve();
    await Promise.resolve();
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledWith(0);
    timeout();
    expect(stop).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledTimes(1);
  });

  it('forces a bounded shutdown if connections do not close', async () => {
    const stop = mock((force: boolean) => force ? Promise.resolve() : new Promise<void>(() => {}));
    const exit = mock(() => {});
    let timeout!: () => void;
    stopAfterSocketClose({
      stop, exit, cancel: () => {},
      schedule: (callback) => { timeout = callback; return 1 as unknown as ReturnType<typeof setTimeout>; },
    });
    timeout();
    expect(stop.mock.calls.map(([force]) => force)).toEqual([false, true]);
    expect(exit).toHaveBeenCalledWith(0);
    await Promise.resolve();
    expect(exit).toHaveBeenCalledTimes(1);
  });
});
