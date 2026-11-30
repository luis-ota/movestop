import { expect, test } from 'bun:test';
import type { Page } from 'playwright';
import { assertNoTutorialWebSockets, trackTutorialWebSockets } from '../e2e/tutorial-network';

test('dedicated WebSocket callback makes the offline guard fail without a real connection', () => {
  let callback: ((socket: { url(): string }) => void) | undefined;
  const emitter = { on(event: string, listener: typeof callback) {
    expect(event).toBe('websocket'); callback = listener;
  } };
  const urls: string[] = [];
  trackTutorialWebSockets(emitter as unknown as Pick<Page, 'on'>, urls);
  expect(() => assertNoTutorialWebSockets(urls)).not.toThrow();
  callback!({ url: () => 'wss://offline.invalid/synthetic-negative-case' });
  expect(urls).toEqual(['wss://offline.invalid/synthetic-negative-case']);
  expect(() => assertNoTutorialWebSockets(urls)).toThrow('Offline tutorial opened WebSockets');
});
