/** Real entry/lifecycle + actual native dialog, offline Chromium only. No listening server. */
import { chromium, type Page } from 'playwright';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { assertNoTutorialWebSockets, trackTutorialWebSockets } from './tutorial-network';

const dir = resolve(process.env.TUTORIAL_ARTIFACT_DIR ?? '/tmp/opencode/movestop-first-tutorial-evidence');
await mkdir(dir, { recursive: true });
const build = await Bun.build({
  entrypoints: [resolve('src/main.ts')], target: 'browser', format: 'esm',
  define: { 'import.meta.env.DEV': 'true', 'import.meta.env.VITE_STRIPE_ENABLED': '"0"' },
  plugins: [{ name: 'offline-css', setup(builder) { builder.onLoad({ filter: /\.css$/ }, () => ({ contents: '', loader: 'css' })); } }],
});
if (!build.success) throw Error(build.logs.join('\n'));
const script = build.outputs.find(output => output.path.endsWith('.js'))!;
await writeFile(`${dir}/game.js`, await script.text());
const css = (await Bun.file('src/style.css').text()).replaceAll("url('/fonts/", `url('file://${resolve('public/fonts')}/`);
await writeFile(`${dir}/index.html`, `<!doctype html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}\n${await Bun.file('src/ui/first-play-tutorial.css').text()}</style></head><body><canvas id="stage"></canvas><div id="ui"></div><div id="online-ui"></div><div id="boot"></div><script type="module" src="game.js"></script></body></html>`);
const checks: string[] = [];
function check(name: string, result: unknown): asserts result { if (!result) throw Error(name); checks.push(name); console.log(`PASS ${name}`); }
const browser = await chromium.launch({ headless: true, args: ['--allow-file-access-from-files', '--enable-unsafe-swiftshader'] });
const errors: string[] = [], external: string[] = [], warnings: string[] = [], webSocketUrls: string[] = [];
async function page(options: { marker?: string; denied?: boolean; controller?: boolean; coarse?: boolean } = {}): Promise<Page> {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, hasTouch: options.coarse, isMobile: options.coarse });
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error') errors.push(message.text());
    else if (message.type() === 'warning') warnings.push(message.text());
  });
  page.on('requestfailed', request => errors.push(`${request.url()}: ${request.failure()?.errorText}`));
  page.on('request', request => { if (/^https?:/.test(request.url())) external.push(request.url()); });
  trackTutorialWebSockets(page, webSocketUrls);
  await page.addInitScript(({ marker, denied, controller }) => {
    // Select the shipped low-quality renderer on software-only CI hardware.
    Object.defineProperty(navigator, 'hardwareConcurrency', { configurable: true, value: 2 });
    if (!sessionStorage.getItem('tutorial-fixture-initialized')) {
      localStorage.clear();
      if (marker) localStorage.setItem('movestop.tutorial.v1', marker);
      sessionStorage.setItem('tutorial-fixture-initialized', '1');
    }
    const original = Storage.prototype.setItem;
    (window as any).tutorialWrites = 0;
    Storage.prototype.setItem = function(key, value) {
      if (key === 'movestop.tutorial.v1') (window as any).tutorialWrites++;
      if (denied) throw Error('Fixture storage denied');
      original.call(this, key, value);
    };
    (window as any).fixtureController = controller;
    (window as any).fixtureHeldButtons = [];
    Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => (window as any).fixtureController ? [{ id: 'Sony DualSense', mapping: 'standard', index: 0, connected: true, axes: [0, 0, 0, 0], buttons: Array.from({ length: 16 }, (_, index) => ({ pressed: (window as any).fixtureHeldButtons.includes(index), value: (window as any).fixtureHeldButtons.includes(index) ? 1 : 0 })) }] : [] });
  }, options);
  await page.goto(`file://${dir}/index.html`);
  await page.waitForFunction(() => !!(window as any).__MOVESTOP__, null, { timeout: 90_000 });
  return page;
}
async function begin(p: Page): Promise<void> {
  await p.evaluate(() => (window as any).__MOVESTOP__.startLevel(0));
  await p.locator('[data-screen="briefing"] [data-action="begin"]').click();
}
async function state(p: Page) {
  return p.evaluate(() => {
    const m = (window as any).__MOVESTOP__, g = m.game;
    return { state: g.getState(), time: g.levelTime, hp: g.player.hp, ammo: g.player.ammo, wave: g.waveIndex,
      x: g.player.x, z: g.player.z, dash: g.player.dashCd, parry: g.player.parryCd, slash: g.player.slashCd,
      keys: Array.from(g.keys), bullets: g.bullets.length, writes: (window as any).tutorialWrites };
  });
}
try {
  const p = await page({ marker: '{corrupt' });
  check('menus do not trigger tutorial', await p.locator('dialog').count() === 0);
  await p.locator('[data-screen="menu"] [data-action="online"]').click();
  check('opening online lobby does not trigger or mark tutorial', await p.locator('dialog').count() === 0 && await p.evaluate(() => (window as any).tutorialWrites === 0));
  await p.evaluate(() => (window as any).__MOVESTOP__.closeOnline());
  await p.evaluate(() => {
    const m = (window as any).__MOVESTOP__;
    m.ui.showMenu(); document.querySelector<HTMLElement>('[data-screen="menu"] [data-action="settings"]')!.click();
  });
  await p.getByRole('button', { name: 'Change Fire key binding' }).click();
  await p.keyboard.press('Enter');
  await p.getByRole('button', { name: 'Change Fire mouse binding' }).click();
  await p.locator('.accessibility-settings').click({ button: 'right', position: { x: 12, y: 12 } });
  await p.getByRole('button', { name: 'Back', exact: true }).click();
  await begin(p);
  await p.getByRole('dialog').waitFor();
  check('new/corrupt profile is paused before spawning a wave', (await state(p)).state === 'paused' && (await state(p)).wave === -1);
  check('entry has not written completion marker', (await state(p)).writes === 0);
  check('initial focus is tutorial heading', await p.locator('#first-play-tutorial-title').evaluate(el => el === document.activeElement));
  const before = await state(p);
  await p.keyboard.press('KeyW'); await p.keyboard.press('KeyF'); await p.keyboard.press('KeyE'); await p.keyboard.press('ShiftLeft'); await p.keyboard.press('KeyR');
  await p.keyboard.press('Space'); await p.keyboard.press('Enter');
  await p.mouse.click(2, 2);
  await p.locator('#stage').dispatchEvent('mousedown', { button: 2, clientX: 20, clientY: 20 });
  await p.locator('#stage').dispatchEvent('mouseup', { button: 2 });
  await p.waitForTimeout(450);
  check('game input, health, ammo and world clock stay frozen', JSON.stringify(await state(p)) === JSON.stringify(before));
  await p.keyboard.press('Escape');
  check('Escape on first page does not dismiss or start gameplay', await p.locator('dialog[open][data-step="move"]').count() === 1);
  await p.screenshot({ path: `${dir}/desktop-movement.png` });
  await p.getByRole('button', { name: 'Next', exact: true }).focus();
  await p.keyboard.press('Space');
  check('native Space advances one step without gameplay', await p.locator('dialog[data-step="combat"]').count() === 1 && (await state(p)).state === 'paused');
  check('latest settings labels are shown, including remapped mouse and Enter', await p.locator('[data-action="shoot"] .tutorial-token[data-label="Right mouse"]').count() === 1 && await p.locator('[data-action="shoot"] .tutorial-token[data-code="Enter"]').count() === 1);
  await p.screenshot({ path: `${dir}/desktop-combat.png` });
  await writeFile(`${dir}/desktop-combat.aria.txt`, await p.getByRole('dialog').ariaSnapshot());
  await p.keyboard.down('Enter'); await p.keyboard.down('Enter'); await p.keyboard.up('Enter');
  check('held Enter cannot complete through repeated keydown', await p.locator('dialog[data-step="flow"]').count() === 1 && (await state(p)).writes === 0);
  await p.keyboard.press('Escape');
  await p.keyboard.press('Escape');
  check('Escape goes back without marking seen', await p.locator('dialog[data-step="move"]').count() === 1 && (await state(p)).writes === 0);
  await p.getByRole('button', { name: 'Next', exact: true }).click();
  await p.getByRole('button', { name: 'Back', exact: true }).click();
  check('Back returns to initial page', await p.locator('dialog[data-step="move"]').count() === 1);
  // Native dialog focus cycling never reaches the background controls.
  for (let i = 0; i < 7; i++) {
    await p.keyboard.press('Tab');
    check(`focus remains modal after Tab ${i + 1}`, await p.evaluate(() => document.activeElement === document.body || !!document.activeElement?.closest('dialog')));
  }
  await p.getByRole('button', { name: 'Next', exact: true }).focus(); await p.keyboard.press('Enter');
  await p.keyboard.press('Enter');
  check('native Enter advances without a shot', await p.locator('dialog[data-step="flow"]').count() === 1 && (await state(p)).ammo === before.ammo);
  await p.screenshot({ path: `${dir}/desktop-iai.png` });
  const balances = await p.evaluate(() => { const s = (window as any).__MOVESTOP__.save; return JSON.stringify([s.coins, s.owned, s.purchases]); });
  await p.getByRole('button', { name: 'Start match', exact: true }).focus();
  await p.keyboard.press('Enter');
  check('completion enters gameplay and writes once', (await state(p)).state === 'playing' && (await state(p)).writes === 1);
  const entered = await state(p);
  check('completion with Enter remapped to Fire consumes no ammo or combat cooldown', entered.ammo === before.ammo && entered.dash === 0 && entered.slash === 0 && entered.parry === 0);
  check('completion preserves balances and ownership', balances === await p.evaluate(() => { const s = (window as any).__MOVESTOP__.save; return JSON.stringify([s.coins, s.owned, s.purchases]); }));
  check('focus leaves hidden briefing for game canvas', await p.locator('#stage').evaluate(el => el === document.activeElement));
  await begin(p);
  check('second campaign match does not show tutorial', await p.locator('dialog').count() === 0 && (await state(p)).state === 'playing');
  await p.reload(); await p.waitForFunction(() => !!(window as any).__MOVESTOP__);
  await begin(p);
  check('actual reload preserves completion and never reopens tutorial', await p.locator('dialog').count() === 0);
  const marker = await p.evaluate(() => localStorage.getItem('movestop.tutorial.v1')!);
  await p.close();
  const reload = await page({ marker }); await begin(reload);
  check('persisted completion survives a fresh document', await reload.locator('dialog').count() === 0 && (await state(reload)).state === 'playing'); await reload.close();

  const skipped = await page(); await begin(skipped);
  await skipped.getByRole('button', { name: 'Skip tutorial' }).focus(); await skipped.keyboard.press('Space');
  check('Skip has native Space activation and one write', (await state(skipped)).writes === 1 && (await state(skipped)).state === 'playing');
  await skipped.reload(); await skipped.waitForFunction(() => !!(window as any).__MOVESTOP__); await begin(skipped);
  check('actual reload preserves Skip', await skipped.locator('dialog').count() === 0);
  const skipMarker = await skipped.evaluate(() => localStorage.getItem('movestop.tutorial.v1')!); await skipped.close();
  const skipReload = await page({ marker: skipMarker }); await begin(skipReload);
  check('Skip persists for the next document', await skipReload.locator('dialog').count() === 0); await skipReload.close();

  const denied = await page({ denied: true }); await begin(denied); await denied.getByRole('button', { name: 'Skip tutorial' }).click();
  await begin(denied);
  check('denied storage does not create a same-session loop', await denied.locator('dialog').count() === 0);
  await denied.close();

  const pad = await page({ controller: true });
  await pad.evaluate(() => { (window as any).__MOVESTOP__.save.accessibility.reducedMotion = true; });
  await begin(pad);
  check('detected controller selects controller-oriented instructions', await pad.locator('dialog[data-device="controller"]').count() === 1);
  check('saved local reduced motion is read at display time', await pad.locator('dialog.is-reduced-motion').count() === 1);
  await pad.getByRole('button', { name: 'Next', exact: true }).click();
  check('controller family labels are derived from reported device', await pad.locator('.tutorial-pad[data-label="R2"]').count() === 1 && await pad.locator('.tutorial-pad[data-label="Square"]').count() === 1);
  await pad.screenshot({ path: `${dir}/controller-combat.png` });
  await pad.evaluate(() => { (window as any).fixtureController = false; });
  await pad.locator('dialog:not([data-device="controller"])').waitFor();
  check('controller disconnect falls back without closing tutorial', await pad.locator('dialog[open]').count() === 1);
  await pad.evaluate(() => { (window as any).__MOVESTOP__.save.accessibility.reducedMotion = false; });
  await pad.emulateMedia({ reducedMotion: 'reduce' });
  await pad.waitForFunction(() => document.querySelector('dialog')?.classList.contains('is-reduced-motion'));
  check('system reduced motion disables all demo animations', await pad.locator('.tutorial-token, .tutorial-token *').evaluateAll(elements => elements.every(el => getComputedStyle(el).animationName === 'none')));
  await pad.screenshot({ path: `${dir}/reduced-motion-combat.png` });
  await pad.close();

  const heldPad = await page({ controller: true }); await begin(heldPad);
  const heldBefore = await state(heldPad);
  await heldPad.evaluate(() => { (window as any).fixtureHeldButtons = [7, 2, 0]; });
  await heldPad.waitForTimeout(120);
  check('held controller fire slash and dash cannot act during tutorial', JSON.stringify(await state(heldPad)) === JSON.stringify(heldBefore));
  await heldPad.getByRole('button', { name: 'Skip tutorial' }).click();
  await heldPad.waitForTimeout(150);
  const heldAfter = await state(heldPad);
  check('Skip suppresses already-held controller triggers and action edges', heldAfter.ammo === heldBefore.ammo && heldAfter.slash === 0 && heldAfter.dash === 0);
  await heldPad.evaluate(() => { (window as any).fixtureHeldButtons = []; });
  await heldPad.waitForTimeout(100);
  await heldPad.evaluate(() => { (window as any).fixtureHeldButtons = [7, 2, 0]; });
  await heldPad.waitForFunction(() => {
    const game = (window as any).__MOVESTOP__.game;
    return game.player.fireCd > 0 && game.player.slashCd > 0 && game.player.dashCd > 0;
  });
  check('released and newly pressed controller actions work after Skip', (await state(heldPad)).ammo < heldBefore.ammo);
  await heldPad.close();

  const mobile = await page({ coarse: true });
  for (const [width, height] of [[740, 360], [390, 844]]) {
    await mobile.setViewportSize({ width, height }); await begin(mobile);
    check(`touch hints ${width}x${height}`, await mobile.locator('dialog[data-device="touch"]').count() === 1);
    for (const step of ['movement', 'combat', 'iai']) {
      const card = mobile.locator('.tutorial-card');
      check(`no horizontal overflow ${width}x${height} ${step}`, await card.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
      await mobile.getByRole('button', { name: step === 'iai' ? 'Start match' : 'Next', exact: true }).scrollIntoViewIfNeeded();
      check(`44px targets ${width}x${height} ${step}`, await mobile.locator('.tutorial-button').evaluateAll(elements => elements.every(el => el.getBoundingClientRect().height >= 44)));
      await mobile.screenshot({ path: `${dir}/touch-${width}x${height}-${step}.png` });
      if (step !== 'iai') await mobile.getByRole('button', { name: 'Next', exact: true }).click();
    }
    // Unfinished teardown: reload must show it again, not silently count completion.
    await mobile.reload(); await mobile.waitForFunction(() => !!(window as any).__MOVESTOP__);
  }
  await mobile.close();
  check('no uncaught browser errors', errors.length === 0);
  check('no external HTTP requests', external.length === 0);
  assertNoTutorialWebSockets(webSocketUrls);
  check('dedicated WebSocket observer recorded no connections', webSocketUrls.length === 0);
  const paths = ['src/main.ts', 'src/game/tutorial-preferences.ts', 'src/ui/tutorial-model.ts', 'src/ui/first-play-tutorial.ts', 'src/ui/first-play-tutorial.css', 'e2e/first-play-tutorial.file.ts', 'e2e/tutorial-network.ts', 'tests/tutorial-network.test.ts', 'tests/first-play-tutorial.test.ts', 'docs/FIRST-PLAY-TUTORIAL.md'];
  const files = await Promise.all(paths.map(async path => ({ path,
    gitBlob: Bun.spawnSync(['git', 'hash-object', path]).stdout.toString().trim(),
    sha256: new Bun.CryptoHasher('sha256').update(await Bun.file(path).arrayBuffer()).digest('hex') })));
  const revision = Bun.spawnSync(['git', 'rev-parse', 'HEAD']).stdout.toString().trim();
  await writeFile(`${dir}/manifest.json`, JSON.stringify({ revision, browser: browser.version(), url: `file://${dir}/index.html`, checks, files, errors, warnings, external, webSocketUrls, note: 'Real entrypoint with DEV inspection only; Stripe disabled; simulated input devices; no server, physical hardware, or full-match acceptance.' }, null, 2));
  console.log(`${checks.length} offline checks passed. Evidence: ${dir}`);
} finally { await browser.close(); }
