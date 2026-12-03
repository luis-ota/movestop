import assert from 'node:assert/strict';
import { resolve, sep } from 'node:path';
import { chromium } from 'playwright';
import { securedHeaders } from '../server/security';
import { DuelRoom } from '../server/duel-room';
import { rankedDuelHandler } from '../server/leaderboard/duel-results';
import type { RankedMatch } from '../server/leaderboard/store';
import { ACTIONS, DUEL_ROUNDS_TO_WIN } from '../src/shared/duel';
import { LEADERBOARD_API, LEADERBOARD_PATH, type RankedPlayer } from '../src/shared/leaderboard';
import { act, enterLive, fakeSocket, makePlayer, place, stepRoom, stopTimer } from '../tests/support/duel-harness';

// Serve an already-built dist via browser interception only. No game/HTTP
// listener, Google request, real cookies, or persistent user data is needed.
const origin = 'https://movestop.e2e.invalid';
const dist = resolve('dist');
assert.ok(await Bun.file(resolve(dist, 'index.html')).exists(), 'Use a CI-built dist artifact');
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] });
const context = await browser.newContext({ reducedMotion: 'reduce', serviceWorkers: 'block' });
const page = await context.newPage();
page.setDefaultTimeout(10_000);

const unsafeNickname = '<img src=x onerror=alert(1)>';
const fullBoard: RankedPlayer[] = Array.from({ length: 10 }, (_, index) => ({
  nickname: index === 3 ? unsafeNickname : `Fighter ${index + 1}`,
  skin: ['skin-ronin', 'skin-oni', 'skin-kitsune'][index % 3], wins: 10 - index, matches: 20 - index,
}));
let enabled = false;
let players = fullBoard;
let boardStatus = 200;
let duelReads = 0;
let nickname: string | null | undefined;
const failures: string[] = [];
page.on('pageerror', error => { failures.push(error.message); });

const results: RankedMatch[] = [];
const publicResult = rankedDuelHandler({
  record(result) { results.push(result); }, socketSession: () => undefined,
  handle: async () => new Response(null, { status: 404 }), flushResults: async () => 0,
}, false);
const joined: Array<{ intent: Record<string, unknown>; room: DuelRoom }> = [];

await context.routeWebSocket('**/ws', socket => {
  if (socket.url() !== origin.replace('https:', 'wss:') + '/ws') return socket.close();
  // The fixture supplies a waiting opponent to each new quick-match socket;
  // the real client, wire frames, DuelRoom and completion hook run unchanged.
  let joinedThisSocket = false;
  socket.onMessage(message => {
    const intent = JSON.parse(String(message));
    if (intent.t !== 'join') return;
    assert.equal(joinedThisSocket, false, 'A rematch opens a fresh socket');
    joinedThisSocket = true;
    const room = new DuelRoom({ code: `RANK0${joined.length + 1}`, onEmpty() {}, onClosed() {}, onCompleted: publicResult });
    stopTimer(room);
    const first = makePlayer(fakeSocket(), 0, 'browser-player', 'Browser player');
    first.ws = { send: data => socket.send(data), close: () => socket.close() };
    const opponent = makePlayer(fakeSocket(), 1, 'waiting-opponent', 'Waiting opponent');
    first.rankingSession = 'fixture-browser';
    opponent.rankingSession = 'fixture-opponent';
    joined.push({ intent, room });
    room.join(first);
    room.join(opponent);
  });
});

function finishDuel(room: DuelRoom) {
  const [winner, loser] = room.players;
  for (let round = 1; round <= DUEL_ROUNDS_TO_WIN; round++) {
    enterLive(room);
    place(winner, -1.5, -3, [1, 0]);
    place(loser, 0, -3, [0, 1]);
    act(room, winner, round, ACTIONS.slash);
    while (room.state === 'roundEnd') stepRoom(room, 1);
  }
}

await context.route('**/*', async route => {
  const url = new URL(route.request().url());
  if (url.origin !== origin) return route.abort();
  const path = url.pathname;
  if (path === `${LEADERBOARD_API}/status`) {
    return route.fulfill({ status: enabled ? 200 : 404, json: { enabled } });
  }
  if (path === LEADERBOARD_API) {
    duelReads++;
    return route.fulfill({ status: boardStatus, json: { players } });
  }
  if (path === `${LEADERBOARD_API}/profile`) {
    if (route.request().method() === 'POST') {
      const input = route.request().postDataJSON();
      nickname = input.action === 'remove' ? null : input.nickname;
    }
    return route.fulfill({ json: { profile: nickname === undefined ? null : { nickname } } });
  }
  if (path === `${LEADERBOARD_API}/sign-out`) {
    nickname = undefined;
    return route.fulfill({ status: 204 });
  }
  const file = resolve(dist, path === '/' || path === LEADERBOARD_PATH ? 'index.html' : `.${path}`);
  if (!file.startsWith(dist + sep) || !(await Bun.file(file).exists())) return route.fulfill({ status: 404 });
  return route.fulfill({ path: file, headers: Object.fromEntries(securedHeaders()) });
});

try {
  const link = page.locator('[data-ranking-link]');
  await page.goto(origin);
  await page.locator('[data-screen="menu"].active').waitFor();
  assert.equal(await link.isVisible(), false);
  assert.equal(await page.locator('[data-action="play"]').isVisible(), true);
  assert.equal(await page.locator('[data-action="online"]').isVisible(), true);

  enabled = true;
  await page.reload();
  await link.waitFor({ state: 'visible' });
  await link.focus();
  await page.keyboard.press('Enter');
  await page.waitForURL(origin + LEADERBOARD_PATH);
  const campaignTab = page.getByRole('tab', { name: 'Campaign' });
  const speedTab = page.getByRole('tab', { name: 'Speed' });
  const duelsTab = page.getByRole('tab', { name: 'Duels' });
  const campaign = page.getByRole('tabpanel', { name: 'Campaign' });
  const speed = page.getByRole('tabpanel', { name: 'Speed' });
  const duels = page.getByRole('tabpanel', { name: 'Duels' });
  await campaign.waitFor();
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Leaderboard');
  await page.keyboard.press('Shift+Tab');
  assert.match(await page.evaluate(() => document.activeElement?.textContent ?? ''), /Home/);
  await page.keyboard.press('Tab');
  assert.equal(await campaignTab.getAttribute('aria-selected'), 'true');
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Campaign');
  const campaignDifficulty = campaign.getByLabel('Difficulty');
  assert.equal(await campaignDifficulty.inputValue(), 'normal');
  await campaignDifficulty.selectOption('hard');
  await campaign.getByText(/^Hard: public standings are not available yet/).waitFor();
  assert.equal(await campaign.locator('.ranking-entry').count(), 0);
  await campaignTab.focus();
  await page.keyboard.press('ArrowRight');
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Speed');
  assert.equal(await speedTab.getAttribute('aria-selected'), 'false');
  await page.keyboard.press('Space');
  const speedDifficulty = speed.getByLabel('Difficulty');
  const speedLevel = speed.getByLabel('Level', { exact: true });
  assert.equal(await speedDifficulty.inputValue(), 'normal');
  assert.equal(await speedLevel.inputValue(), '1');
  await speedLevel.selectOption('9');
  await speedDifficulty.selectOption('impossible');
  await speed.getByText(/^Level 09 · Impossible: public standings are not available yet/).waitFor();
  assert.equal(await speed.locator('.ranking-entry').count(), 0);
  await campaignTab.click();
  assert.equal(await campaignDifficulty.inputValue(), 'hard');
  assert.equal(duelReads, 0);
  await page.keyboard.press('End');
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Duels');
  await page.keyboard.press('Enter');
  await duels.locator('.ranking-podium').waitFor();
  assert.equal(await page.locator('.ranking-podium > li').count(), 3);
  assert.equal(await page.locator('.ranking-list > li').count(), 7);
  assert.equal(await page.locator('.ranking-list li').first().locator('.ranking-nick').textContent(), unsafeNickname);
  assert.equal(await page.locator('.ranking-nick img').count(), 0);
  assert.equal(await page.locator('[data-rank="1"] dd').last().textContent(), '50%');
  assert.equal(await page.locator('.ranking-podium img, .ranking-podium .pv-skin').count(), 3);
  assert.equal(await page.locator('.ranking-list img, .ranking-list .pv-skin').count(), 7);

  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 760 });
    const sizes = await page.locator('.ranking-screen').evaluate(el => ({ scroll: el.scrollWidth, width: el.clientWidth }));
    assert.ok(sizes.scroll <= sizes.width, `No horizontal overflow at ${width}px`);
    const [first, second] = await Promise.all([page.locator('[data-rank="1"]').boundingBox(), page.locator('[data-rank="2"]').boundingBox()]);
    assert.ok(first && second && first.x > second.x && first.height > second.height);
  }
  await page.getByRole('button', { name: 'Sign in with Google' }).waitFor();

  boardStatus = 404;
  await speedTab.click();
  assert.equal(await speedLevel.inputValue(), '9');
  await duelsTab.click();
  await duels.locator('[data-status="unavailable"]').waitFor();
  boardStatus = 503;
  await campaignTab.click();
  await duelsTab.click();
  await duels.locator('[data-status="error"]').waitFor();
  boardStatus = 200;
  players = [];
  nickname = null;
  await page.reload();
  await duelsTab.click();
  await page.getByText('No ranked duels yet.').waitFor();
  const input = page.getByLabel('Public nickname');
  await input.fill('New Ronin');
  await page.getByRole('button', { name: 'Opt in and publish nickname' }).click();
  await page.getByRole('button', { name: 'Save nickname' }).waitFor();
  await input.fill('Edited Ronin');
  await page.getByRole('button', { name: 'Save nickname' }).click();
  await page.getByRole('button', { name: 'Remove me from the leaderboard' }).click();
  await page.getByText('Your profile is no longer public.').waitFor();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await page.getByRole('button', { name: 'Sign in with Google' }).waitFor();

  await page.getByRole('link', { name: /Home/ }).click();
  await page.locator('[data-action="online"]').click();
  await page.locator('[data-quick]').click();
  await page.locator('.online-hud').waitFor();
  assert.equal(joined.length, 1);
  finishDuel(joined[0].room);
  const rematch = page.locator('[data-rematch]');
  await rematch.waitFor();
  assert.equal(results.length, 1);
  // Let the real UI's 420 ms double-queue guard expire after quick match.
  await page.waitForTimeout(450);
  await rematch.click();
  await page.locator('.online-hud').waitFor();
  assert.equal(joined.length, 2);
  for (const { intent } of joined) {
    assert.equal(intent.room, undefined, 'Rematch joins a new public queue, not the previous room');
    assert.notEqual(intent.create, true);
  }
  assert.notEqual(joined[0].room.code, joined[1].room.code);
  finishDuel(joined[1].room);
  await rematch.waitFor();
  assert.equal(results.length, 2);
  assert.notEqual(results[0].id, results[1].id);
  for (const { room } of joined) stepRoom(room, 130); // repeated end frames do not write results
  assert.equal(results.length, 2);
  assert.deepEqual(failures, []);
  console.log('Leaderboard browser fixtures passed at 390px and 1280px; result button queued a new ranked match');
} finally {
  await browser.close();
}
