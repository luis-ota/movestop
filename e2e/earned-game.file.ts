// Exercise the real Game completion, reward and shop actions without a server.
import { chromium } from 'playwright';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const dir = await mkdtemp('/tmp/opencode/movestop-earned-game-');
const build = await Bun.build({
  entrypoints: [resolve('e2e/earned-game.fixture.ts')], target: 'browser', format: 'esm',
  define: { 'import.meta.env.DEV': 'true', 'import.meta.env.VITE_STRIPE_ENABLED': '"0"' },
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
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const requests: string[] = [];
  const errors: string[] = [];
  page.on('request', (request) => { if (request.url().includes('/api/payments')) requests.push(request.url()); });
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript(() => {
    localStorage.setItem('movestop.payment-recovery.v1', 'a'.repeat(64));
    localStorage.setItem('movestop.save.v1', JSON.stringify({
      version: 1, coins: 300, owned: ['skin-ronin', 'theme-washi', 'trail-tinta', 'theme-neon'],
      skin: 'skin-ronin', theme: 'theme-neon', trail: 'trail-tinta', unlocked: 1,
      stars: {}, best: {}, purchases: ['legacy-purchase-record'],
    }));
  });
  await page.goto(`file://${join(dir, 'index.html')}`);
  await page.waitForFunction(() => !!(window as any).__MOVESTOP__, null, { timeout: 30_000 });
  await page.waitForFunction(() => !!(window as any).fixturePaidWallet);
  const start = await page.evaluate(() => {
    const m = (window as any).__MOVESTOP__;
    const wallet = (window as any).fixturePaidWallet;
    // Synthetic pre-existing in-memory entitlement and paid balance.
    wallet.balance = 9000;
    wallet.items.push('skin-oni');
    m.ui.showShop('personagens');
    m.ui.openItemModal('skin-daimyo');
    return { coins: m.save.coins, wallet: JSON.stringify(wallet) };
  });
  if (!(await page.locator('#modal').innerText()).includes('Not enough coins')) throw new Error('Earned balance must control affordability');
  if (await page.locator('#modal [data-action="confirm-item"]').count()) throw new Error('Paid balance made an item affordable');
  await page.evaluate(() => {
    const button = document.createElement('button');
    button.dataset.action = 'confirm-item';
    button.dataset.id = 'skin-daimyo';
    document.querySelector('#ui')!.append(button);
    button.click();
    button.remove();
  });
  if (await page.evaluate(() => (window as any).__MOVESTOP__.save.coins) !== start.coins) throw new Error('Stale action spent coins');
  await page.locator('#modal [data-action="close-modal"]').first().dispatchEvent('click');
  await page.evaluate(() => (window as any).__MOVESTOP__.ui.showRoster());
  await page.locator('[data-screen="roster"] [data-action="equip"][data-id="skin-oni"]').dispatchEvent('click');
  if (await page.evaluate(() => (window as any).__MOVESTOP__.save.skin) !== 'skin-oni') throw new Error('In-memory owned item could not be equipped');
  // Drive Game's actual completion path, replacing combat with a defeated final
  // wave/boss fixture. emitWin is called twice to verify its existing guard.
  const complete = async (index: number, boss: boolean) => page.evaluate(({ index, boss }) => {
    const m = (window as any).__MOVESTOP__;
    m.startLevel(index);
    const game = m.game;
    game.beginPlay();
    if (boss) {
      if (!game.boss) throw new Error('Expected campaign boss');
      game.boss.hp = 0;
    } else {
      game.waveIndex = game.level.waves.length - 1;
      for (const enemy of game.enemies) enemy.alive = false;
    }
    const before = m.save.coins;
    game.checkWaveProgress(0);
    if (game.getState() !== 'won') throw new Error('Game did not complete the level');
    game.emitWin();
    const after = m.save.coins;
    game.emitWin();
    if (m.save.coins !== after) throw new Error('Duplicate completion paid twice');
    return { before, after, reward: m.LEVELS[index].reward };
  }, { index, boss });
  const level = await complete(0, false);
  const boss = await complete(8, true);
  if (level.after - level.before !== level.reward || boss.after - boss.before !== boss.reward) throw new Error('Incorrect first-clear reward');
  await page.evaluate(() => {
    const m = (window as any).__MOVESTOP__;
    m.ui.showShop('personagens');
    m.ui.openItemModal('skin-daimyo');
  });
  await page.locator('#modal [data-action="confirm-item"]').dispatchEvent('click');
  await page.waitForFunction(() => (window as any).__MOVESTOP__.save.skin === 'skin-daimyo');
  const repeat = await complete(0, false);
  if (repeat.after - repeat.before !== 44) throw new Error('Replay reward or DAIMYO perk changed');
  await complete(1, false);
  await page.evaluate(() => {
    const m = (window as any).__MOVESTOP__;
    m.ui.showShop('rastros');
    m.ui.openItemModal('trail-plasma');
  });
  await page.locator('#modal [data-action="confirm-item"]').dispatchEvent('click');
  await page.waitForFunction(() => (window as any).__MOVESTOP__.save.trail === 'trail-plasma');
  const result = await page.evaluate(() => {
    const m = (window as any).__MOVESTOP__;
    return { save: JSON.parse(localStorage.getItem('movestop.save.v1')!), wallet: JSON.stringify((window as any).fixturePaidWallet), key: localStorage.getItem('movestop.payment-recovery.v1') };
  });
  if (!result.save.owned.includes('skin-daimyo') || !result.save.owned.includes('trail-plasma')) throw new Error('Earned purchases not persisted');
  if (!result.save.owned.includes('theme-neon') || result.save.theme !== 'theme-neon' || result.save.purchases[0] !== 'legacy-purchase-record') throw new Error('Legacy save data changed');
  if (result.wallet !== start.wallet || result.key !== 'a'.repeat(64)) throw new Error('Paid data changed');
  console.log('Offline Game reward/purchase checks passed:', { level, boss, repeat, finalCoins: result.save.coins });
  if (requests.length || errors.length) throw new Error(JSON.stringify({ requests, errors }));
} finally { await browser.close(); }
