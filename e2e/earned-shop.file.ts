// Offline rendered-shop smoke test. No game or payment server is started.
import { chromium } from 'playwright';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const dir = await mkdtemp(join(tmpdir(), 'movestop-shop-'));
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
    const screen = page.locator('[data-screen="shop"]');
    const text = await screen.innerText();
    if (/founder|R\$|restore purchases|paid balance/i.test(text)) throw new Error('Payment content visible');
    if (await screen.locator('[data-tab="moedas"], [data-action="buy-pack"]').count()) throw new Error('Payment entry point visible');
    await page.screenshot({ path: join(dir, `catalog-${size.width}.png`) });
    await page.evaluate(() => (window as any).fixtureUI.showShop('moedas'));
    if (!(await screen.innerText()).includes('DAIMYO')) throw new Error('Invalid fallback tab');
    await page.evaluate(() => (window as any).fixtureUI.openCheckout('pack-founder'));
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
