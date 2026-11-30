// Enabled-client fixture: all payment responses are in-memory stubs, never Stripe.
import { chromium } from 'playwright';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const dir = await mkdtemp('/tmp/opencode/movestop-paid-shop-');
const build = await Bun.build({
  entrypoints: [resolve('e2e/earned-game.fixture.ts')], target: 'browser', format: 'esm',
  define: { 'import.meta.env.DEV': 'true', 'import.meta.env.VITE_STRIPE_ENABLED': '"1"' },
  plugins: [{ name: 'fixture-css', setup(builder) {
    builder.onLoad({ filter: /style\.css$/ }, () => ({ contents: '', loader: 'css' }));
  } }],
});
if (!build.success) throw new Error(build.logs.join('\n'));
const script = build.outputs.find((output) => output.path.endsWith('.js'));
if (!script) throw new Error('No game bundle');
await writeFile(join(dir, 'game.js'), await script.text());
const css = await Bun.file('src/style.css').text();
await writeFile(join(dir, 'index.html'), `<html><head><style>${css}</style></head><body><canvas id="stage"></canvas><div id="ui"></div><div id="online-ui"></div><div id="boot"></div><script type="module" src="./game.js"></script></body></html>`);
const browser = await chromium.launch({ headless: true, args: ['--allow-file-access-from-files', '--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage();
  const network: string[] = [];
  const errors: string[] = [];
  page.on('request', (request) => { if (request.url().includes('/api/payments')) network.push(request.url()); });
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript(() => {
    localStorage.setItem('movestop.payment-recovery.v1', 'c'.repeat(64));
    localStorage.setItem('movestop.save.v1', JSON.stringify({ version: 2, coins: 100,
      owned: ['skin-ronin', 'theme-washi', 'trail-tinta'], skin: 'skin-daimyo', theme: 'theme-neon', trail: 'trail-plasma',
      unlocked: 1, stars: {}, best: {}, purchases: ['legacy-record'] }));
    const remote = { enabled: true, wallet: { balance: 600, items: ['skin-daimyo', 'theme-neon', 'trail-plasma'], review: false }, calls: [] as string[], release: null as null | (() => void), wait: true, deferConfig: false, releaseConfig: null as null | (() => void) };
    (window as any).remoteFixture = remote;
    window.fetch = async (input) => {
      const path = String(input);
      remote.calls.push(path);
      if (path.endsWith('/config')) {
        if (remote.deferConfig) await new Promise<void>((resolve) => { remote.releaseConfig = resolve; });
        return Response.json({ enabled: remote.enabled });
      }
      if (path.endsWith('/receipts')) {
        if (remote.wait) await new Promise<void>((resolve) => { remote.release = resolve; });
        return Response.json({ receipts: [{ id: 'fixture' }], wallet: remote.wallet });
      }
      if (path.endsWith('/spend')) {
        remote.wallet.balance -= 420;
        remote.wallet.items.push('skin-kitsune');
        return Response.json({ wallet: remote.wallet });
      }
      throw new Error(`Unexpected request: ${path}`);
    };
  });
  await page.goto(`file://${join(dir, 'index.html')}`);
  await page.waitForFunction(() => !!(window as any).__MOVESTOP__ && !!(window as any).remoteFixture.release, null, { timeout: 30_000 });
  const read = () => page.evaluate(() => {
    const m = (window as any).__MOVESTOP__;
    return { applied: [m.game.loadout.skin.id, m.game.loadout.theme.id, m.game.loadout.trail.id],
      selected: [m.save.skin, m.save.theme, m.save.trail], coins: m.save.coins,
      stored: localStorage.getItem('movestop.save.v1'), key: localStorage.getItem('movestop.payment-recovery.v1') };
  });
  const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  const base = ['skin-ronin', 'theme-washi', 'trail-tinta'];
  const selected = ['skin-daimyo', 'theme-neon', 'trail-plasma'];
  const before = await read();
  if (!equal(before.applied, base) || !equal(before.selected, selected)) throw new Error('Startup did not gate unverified loadout');
  await page.evaluate(() => { const r = (window as any).remoteFixture; r.wait = false; r.release(); });
  await page.waitForFunction(() => (window as any).__MOVESTOP__.game.loadout.skin.id === 'skin-daimyo');
  if (!equal((await read()).applied, selected)) throw new Error('Verified loadout not applied');
  await page.evaluate(async () => { (window as any).remoteFixture.enabled = false; await (window as any).fixtureSyncPayments(); });
  if (!equal((await read()).applied, selected)) throw new Error('Previously verified in-memory items lost on temporary unavailability');
  await page.evaluate(async () => { const r = (window as any).remoteFixture; r.enabled = true; r.wallet.items = []; await (window as any).fixtureSyncPayments(); });
  const lost = await read();
  if (!equal(lost.applied, base) || !equal(lost.selected, selected) || lost.stored !== before.stored || lost.key !== before.key) throw new Error('Wallet removal changed stored selections or failed to fall back');
  await page.evaluate(() => (window as any).__MOVESTOP__.ui.showRoster());
  if (!(await page.locator('[data-screen="roster"] [data-id="skin-ronin"]').innerText()).includes('Equipado')) throw new Error('UI retained an unowned equipped selection');
  await page.evaluate(() => { const m = (window as any).__MOVESTOP__; m.ui.showShop('personagens'); m.ui.openItemModal('skin-daimyo'); });
  if (await page.locator('#modal [data-action="confirm-item"]').count()) throw new Error('DAIMYO must not be offered for paid coins');
  await page.evaluate(async () => { const r = (window as any).remoteFixture; r.wallet.review = true; await (window as any).fixtureSyncPayments(); (window as any).__MOVESTOP__.ui.openItemModal('skin-kitsune'); });
  if (await page.locator('#modal [data-action="confirm-item"]').count()) throw new Error('Review wallet was offered for spending');
  await page.evaluate(async () => { const r = (window as any).remoteFixture; r.wallet.review = false; r.wallet.balance = 350; await (window as any).fixtureSyncPayments(); (window as any).__MOVESTOP__.ui.openItemModal('skin-kitsune'); });
  if (await page.locator('#modal [data-action="confirm-item"]').count()) throw new Error('Balances were combined');
  await page.evaluate(async () => { const r = (window as any).remoteFixture; r.wallet.balance = 600; await (window as any).fixtureSyncPayments(); });
  await page.evaluate(() => { const m = (window as any).__MOVESTOP__; m.ui.showShop('personagens'); m.ui.openItemModal('skin-kitsune'); });
  const button = page.locator('#modal [data-action="confirm-item"]');
  if (await button.getAttribute('data-source') !== 'paid' || !(await button.innerText()).includes('paid coins')) throw new Error('Paid balance is not explicit');
  for (const balance of [700, 500, 350]) {
    await page.evaluate(() => { const m = (window as any).__MOVESTOP__; m.ui.openItemModal('skin-kitsune'); });
    await page.evaluate((value) => { (window as any).fixtureGetPaidWallet().balance = value; }, balance);
    await button.dispatchEvent('click');
    if (await page.evaluate(() => (window as any).remoteFixture.calls.some((path: string) => path.endsWith('/spend')))) throw new Error(`Stale paid quote spent at ${balance}`);
    await page.evaluate(() => { (window as any).fixtureGetPaidWallet().balance = 600; });
  }
  await page.evaluate(() => (window as any).__MOVESTOP__.ui.openItemModal('skin-kitsune'));
  await page.evaluate(() => { (window as any).__MOVESTOP__.save.coins = 420; });
  await button.dispatchEvent('click');
  if (await page.evaluate(() => (window as any).remoteFixture.calls.some((path: string) => path.endsWith('/spend')))) throw new Error('Changed balance silently changed purchase source');
  if ((await read()).coins !== 420) throw new Error('Earned balance spent after confirmation changed');
  await page.evaluate(() => { const m = (window as any).__MOVESTOP__; m.ui.openItemModal('skin-kitsune'); });
  if (await button.getAttribute('data-source') !== 'earned') throw new Error('Earned coins should take priority');
  await page.evaluate(() => { const m = (window as any).__MOVESTOP__; m.save.coins = 100; m.ui.openItemModal('skin-kitsune'); });
  await page.evaluate(() => { (window as any).remoteFixture.deferConfig = true; });
  await button.dispatchEvent('click');
  await page.waitForFunction(() => !!(window as any).remoteFixture.releaseConfig);
  await page.evaluate(() => { const m = (window as any).__MOVESTOP__; m.save.coins = 420; const r = (window as any).remoteFixture; r.deferConfig = false; r.releaseConfig(); });
  await page.waitForFunction(() => !(document.querySelector('#modal [data-action="confirm-item"]') as HTMLButtonElement)?.disabled);
  if (await page.evaluate(() => (window as any).remoteFixture.calls.some((path: string) => path.endsWith('/spend')))) throw new Error('Deferred availability accepted a stale quote');
  if ((await read()).coins !== 420) throw new Error('Deferred availability spent earned coins');
  await page.evaluate(() => { const m = (window as any).__MOVESTOP__; m.save.coins = 100; m.ui.openItemModal('skin-kitsune'); });
  await page.evaluate(() => { const b = document.querySelector<HTMLButtonElement>('#modal [data-action="confirm-item"]')!; b.click(); b.click(); });
  await page.waitForFunction(() => (window as any).__MOVESTOP__.save.skin === 'skin-kitsune');
  const final = await page.evaluate(() => ({ coins: (window as any).__MOVESTOP__.save.coins, remote: (window as any).remoteFixture }));
  if (final.coins !== 100 || final.remote.wallet.balance !== 180 || final.remote.calls.filter((path: string) => path.endsWith('/spend')).length !== 1) throw new Error('Paid purchase used the wrong balance');
  await page.evaluate(() => { const m = (window as any).__MOVESTOP__; m.ui.openItemModal('skin-kitsune'); });
  if (await button.count()) await button.dispatchEvent('click');
  if (await page.evaluate(() => (window as any).remoteFixture.calls.filter((path: string) => path.endsWith('/spend')).length) !== 1) throw new Error('Already owned item was purchased twice');
  if (network.length || errors.length) throw new Error(JSON.stringify({ network, errors }));
  console.log('Enabled-client mocked wallet and purchase checks passed; no payment network requests.');
} finally { await browser.close(); }
