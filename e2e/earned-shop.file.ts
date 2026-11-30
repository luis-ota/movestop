// Offline rendered-shop smoke test. No game or payment server is started.
import { chromium } from 'playwright';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { SKINS, THEMES, TRAILS, UPGRADES } from '../src/game/catalog';

const dir = await mkdtemp('/tmp/opencode/movestop-shop-');
const bundle = await Bun.build({ entrypoints: [resolve('e2e/earned-shop.fixture.ts')], target: 'browser', format: 'iife', define: { 'import.meta.env.VITE_STRIPE_ENABLED': '"0"' } });
if (!bundle.success) throw new Error('Fixture build failed');
const css = await Bun.file('src/style.css').text();
await writeFile(join(dir, 'fixture.js'), await bundle.outputs[0].text());
await writeFile(join(dir, 'index.html'), `<html><head><style>${css}</style></head><body><div id="ui"></div><script src="fixture.js"></script></body></html>`);
const browser = await chromium.launch({ headless: true });
try {
  for (const size of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
    const page = await browser.newPage({ viewport: size });
    const requests: string[] = [];
    const errors: string[] = [];
    page.on('request', (request) => { if (request.url().includes('/api/payments')) requests.push(request.url()); });
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(`file://${join(dir, 'index.html')}`);
    await page.addStyleTag({ content: '*, *::before, *::after { animation-duration: 0s !important; transition-duration: 0s !important; }' });
    const screen = page.locator('[data-screen="shop"]');
    const banned = /founder|R\$|recovery|restore purchases|refresh purchases|paid balance|stripe/i;
    for (const [tab, items] of [['personagens', SKINS], ['temas', THEMES], ['rastros', TRAILS], ['melhorias', UPGRADES]] as const) {
      await page.evaluate((tab) => (window as any).fixtureUI.showShop(tab), tab);
      const text = await screen.innerText();
      const attributes = await screen.locator('[title]:visible, [aria-label]:visible').evaluateAll((elements) => elements.map((el) => `${el.getAttribute('title')} ${el.getAttribute('aria-label')}`).join(' '));
      if (banned.test(`${text} ${attributes}`)) throw new Error(`Payment content visible in ${tab}`);
      if (await screen.locator('[data-tab="moedas"], [data-action="buy-pack"], [data-action="restore-payments"], [data-action="refresh-payments"]').count()) throw new Error('Payment entry point visible');
      for (const item of items) {
        if (await screen.locator(`[data-id="${item.id}"]`).count() !== 1) throw new Error(`Missing catalog item ${item.id}`);
      }
    }
    await page.evaluate(() => (window as any).fixtureUI.showRoster());
    const roster = page.locator('[data-screen="roster"]');
    if (banned.test(await roster.innerText())) throw new Error('Payment content visible in roster');
    await page.evaluate(() => (window as any).fixtureUI.showShop('personagens'));
    await page.screenshot({ path: join(dir, `catalog-${size.width}.png`) });
    await page.evaluate(() => (window as any).fixtureUI.showShop('moedas'));
    if (!(await screen.innerText()).includes('DAIMYO')) throw new Error('Invalid fallback tab');
    await page.evaluate(() => (window as any).fixtureUI.openCheckout('pack-founder'));
    await page.evaluate(() => {
      for (const action of ['buy-pack', 'confirm-pack', 'restore-payments', 'restore-payments-confirm', 'restore-payments-replace', 'refresh-payments', 'go-packs']) {
        const button = document.createElement('button');
        button.dataset.action = action;
        button.dataset.id = 'pack-founder';
        document.querySelector('#ui')!.append(button);
        button.click();
        button.remove();
      }
    });
    await page.evaluate(() => (window as any).fixtureUI.openItemModal('skin-daimyo'));
    if (!(await page.locator('#modal').innerText()).includes('Not enough coins')) throw new Error('Missing insufficient balance state');
    if (await page.locator('#modal [data-action="go-packs"]').count()) throw new Error('Unexpected paid suggestion');
    if (requests.length) throw new Error(`Unexpected payment request: ${requests.join(', ')}`);
    if (errors.length) throw new Error(`Browser errors: ${errors.join(', ')}`);
    await page.screenshot({ path: join(dir, `shop-${size.width}.png`) });
    await page.close();
  }
  console.log(`Offline shop checks passed; screenshots: ${dir}`);
} finally { await browser.close(); }
