// Offline screenshots of the integrated UI; no game server or physical device.
import { chromium } from 'playwright';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const dir = '/tmp/opencode/movestop-integrated-hud';
await mkdir(dir, { recursive: true });
const build = await Bun.build({ entrypoints: [resolve('e2e/integrated-hud.fixture.ts')], target: 'browser', format: 'iife', define: { 'import.meta.env.VITE_STRIPE_ENABLED': '"0"' } });
if (!build.success) throw new Error('Fixture build failed');
await writeFile(`${dir}/fixture.js`, await build.outputs[0].text());
await writeFile(`${dir}/index.html`, `<html><head><style>${await Bun.file('src/style.css').text()}\n${await Bun.file('src/online.css').text()}</style></head><body class="touch playing"><div id="ui"></div><div id="online-ui"></div><script src="fixture.js"></script></body></html>`);
const browser = await chromium.launch({ headless: true });
try {
  for (const [width, height] of [[740, 360], [844, 390], [915, 412], [1280, 720], [390, 844]]) {
    const page = await browser.newPage({ viewport: { width, height } });
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`file://${dir}/index.html`);
    await page.evaluate(() => { const w = window as any; w.fixtureUI.showHUD(); w.fixtureUI.toast('Wave complete'); });
    await page.screenshot({ path: `${dir}/campaign-${width}x${height}.png` });
    await page.evaluate(() => { const w = window as any; w.fixtureOnline.showDuel(); const hud = document.querySelector('.online-hud')!; hud.append(w.createDuelForfeit(() => {})); });
    await page.screenshot({ path: `${dir}/duel-${width}x${height}.png` });
    if (errors.length) throw new Error(errors.join('; '));
    await page.close();
  }
  console.log(`Integrated HUD fixture screenshots: ${dir}`);
} finally { await browser.close(); }
