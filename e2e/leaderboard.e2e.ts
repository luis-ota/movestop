import assert from 'node:assert/strict';
import { resolve, sep } from 'node:path';
import { chromium } from 'playwright';
import { securedHeaders } from '../server/security';
import { LEADERBOARD_API, LEADERBOARD_PATH, type RankedPlayer } from '../src/shared/leaderboard';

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
let nickname: string | null | undefined;
const failures: string[] = [];
page.on('pageerror', error => { failures.push(error.message); });

await context.route('**/*', async route => {
  const url = new URL(route.request().url());
  if (url.origin !== origin) return route.abort();
  const path = url.pathname;
  if (path === `${LEADERBOARD_API}/status`) {
    return route.fulfill({ status: enabled ? 200 : 404, json: { enabled } });
  }
  if (path === LEADERBOARD_API) return route.fulfill({ json: { players } });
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
  await page.locator('.ranking-podium').waitFor();
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Duel leaderboard');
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
  await page.keyboard.press('Shift+Tab');
  assert.match(await page.evaluate(() => document.activeElement?.textContent ?? ''), /Home/);
  await page.getByRole('button', { name: 'Sign in with Google' }).waitFor();

  players = [];
  nickname = null;
  await page.reload();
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
  assert.deepEqual(failures, []);
  console.log('Leaderboard browser fixtures passed at 390px and 1280px');
} finally {
  await browser.close();
}
