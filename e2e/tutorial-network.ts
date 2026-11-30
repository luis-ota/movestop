import type { Page } from 'playwright';

/** WebSockets have their own Playwright event; HTTP request observation is not sufficient. */
export function trackTutorialWebSockets(page: Pick<Page, 'on'>, urls: string[]): void {
  page.on('websocket', socket => { urls.push(socket.url()); });
}

export function assertNoTutorialWebSockets(urls: readonly string[]): void {
  if (urls.length) throw new Error(`Offline tutorial opened WebSockets: ${urls.join(', ')}`);
}
