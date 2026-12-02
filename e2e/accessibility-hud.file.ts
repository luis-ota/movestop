/** Isolated file fixture: production HUDs/styles, no renderer, backend, or web server. */
import assert from 'node:assert/strict';
import { cp, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium, type Page } from 'playwright';

const dir = await mkdtemp('/tmp/opencode/movestop-a11y-');
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
const show = (page: Page, kind: 'campaign' | 'boss' | 'duel') => page.evaluate(kind => (window as any).fixture.show(kind), kind);
const actions = (page: Page) => page.evaluate(() => (window as any).fixture.actions.splice(0));
const setLongKeys = (page: Page) => page.evaluate(() => Object.assign((window as any).fixture.save.accessibility.keys, {
  up: 'NumpadMultiply', down: 'NumpadSubtract', left: 'NumpadDecimal', right: 'NumpadDivide',
  shoot: 'Enter', dash: 'BracketRight', parry: 'NumpadEqual', special: 'NumpadEnter',
}));
async function tab(page: Page, selector: string, key = 'Tab') {
  await page.keyboard.press(key);
  assert.ok(await page.locator(selector).evaluate(el => el === document.activeElement && el.matches(':focus-visible')), `Expected visible focus on ${selector}`);
}
async function contrast(page: Page, samples: [string, string][]) {
  return page.evaluate(samples => Object.fromEntries(samples.map(([text, surface]) => {
    const label = document.querySelector(text)!;
    const rgb = (css: string) => css.match(/[\d.]+/g)!.map(Number);
    const luminance = (rgb: number[]) => rgb.slice(0, 3).map(c => c / 255)
      .map(c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
      .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
    const composite = ([r, g, b, a = 1]: number[], base: number[]) => [r, g, b].map((c, i) => c * a + base[i] * (1 - a));
    const foreground = rgb(getComputedStyle(label).color);
    const background = rgb(getComputedStyle(document.querySelector(surface)!).backgroundColor);
    // Bright and dark extremes of the flat backing; gradients and live
    // motion need separate inspection rather than a CSS color calculation.
    const worst = Math.min(...[0, 255].map(gray => {
      const bg = composite(background, [gray, gray, gray]);
      const fg = composite(foreground, bg);
      const [lo, hi] = [luminance(fg), luminance(bg)].sort((a, b) => a - b);
      return (hi + 0.05) / (lo + 0.05);
    }));
    return [text, worst];
  })), samples);
}
async function layout(page: Page, mode: string, touch: boolean) {
  const result = await page.evaluate(({ mode, touch }) => {
    const selectors = mode === 'duel'
      ? ['.online-hud-score', '.online-hud-self', '.online-foe-group', '.online-forfeit', '.online-hud-base']
      : ['.hud-left', '.hud-right', mode === 'boss' ? '.boss-bar' : '.hud-objective', '.time-meter', ...(touch ? [] : ['.hud-tools'])];
    const targets = mode === 'duel' ? ['.online-forfeit'] : ['.hud-right [data-action="pause"]', '.hud-right [data-action="mute"]'];
    if (touch) targets.push('.touch-fire-mode', '.t-fullscreen', '.t-fire', '.t-dash', '.t-iai', '.t-parry', '.t-slash');
    const errors: string[] = [];
    const box = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
    const crosses = (a: DOMRect, b: DOMRect) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5;
    for (const [index, selector] of selectors.entries()) {
      const el = document.querySelector<HTMLElement>(selector)!;
      const r = box(selector);
      if (!r.width || !r.height || r.left < -0.5 || r.right > innerWidth + 0.5 || r.top < -0.5 || r.bottom > innerHeight + 0.5) errors.push(`not visible in viewport ${selector} ${JSON.stringify(r)}`);
      if (el.scrollWidth > el.clientWidth + 1) errors.push(`overflow ${selector} (${el.scrollWidth}/${el.clientWidth})`);
      for (const other of selectors.slice(index + 1)) if (crosses(r, box(other))) errors.push(`overlap ${selector} ${other}`);
    }
    let min = Infinity;
    for (const [index, selector] of targets.entries()) {
      const el = document.querySelector(selector)!;
      const r = box(selector);
      min = Math.min(min, r.width, r.height);
      if (r.width < 44 || r.height < 44) errors.push(`small ${selector}: ${r.width}x${r.height}`);
      for (const [x, y] of [[0.5, 0.5], [0.2, 0.5], [0.8, 0.5], [0.5, 0.2], [0.5, 0.8]]) {
        if (!el.contains(document.elementFromPoint(r.left + x * r.width, r.top + y * r.height))) errors.push(`miss ${selector} at ${x},${y}`);
      }
      for (const other of targets.slice(index + 1)) if (crosses(r, box(other))) errors.push(`target overlap ${selector} ${other}`);
    }
    return { errors, min };
  }, { mode, touch });
  assert.deepEqual(result.errors, [], mode);
  return result.min;
}

try {
  const fixture = await Bun.build({ entrypoints: [resolve('e2e/accessibility-hud.fixture.ts')], target: 'browser', format: 'iife', define: { 'import.meta.env.VITE_STRIPE_ENABLED': '"0"' } });
  assert.ok(fixture.success);
  const html = await Bun.file('index.html').text();
  const viewport = html.match(/<meta name="viewport"[^>]+>/)![0];
  assert.doesNotMatch(viewport, /maximum-scale|user-scalable/);
  const roots = html.match(/<div id="(?:ui|online-ui)"><\/div>/g)!.join('');
  const css = (await Promise.all(['src/style.css', 'src/online.css'].map(file => Bun.file(file).text()))).join('\n').replaceAll("url('/fonts/", "url('fonts/");
  await cp('public/fonts', join(dir, 'fonts'), { recursive: true });
  await writeFile(join(dir, 'fixture.js'), await fixture.outputs[0].text());
  await writeFile(join(dir, 'index.html'), `<!doctype html><html lang="en"><head>${viewport}<meta charset="utf-8"><style>${css}</style></head><body><canvas id="stage"></canvas>${roots}<script src="fixture.js"></script></body></html>`);
  browser = await chromium.launch(process.env.CHROMIUM_EXECUTABLE ? { executablePath: process.env.CHROMIUM_EXECUTABLE } : {});
  console.log(`Chromium ${browser.version()}`);
  const errors: string[] = [];
  for (const { width, height, touch, text } of [
    { width: 1280, height: 720, touch: false, text: 1 },
    { width: 640, height: 360, touch: false, text: 1 }, // effective layout viewport at 200% page zoom from 1280×720
    { width: 1280, height: 720, touch: false, text: 2 }, // independent 200% root text stress
    { width: 320, height: 700, touch: true, text: 1 },
    { width: 390, height: 844, touch: true, text: 1 },
    { width: 740, height: 360, touch: true, text: 1 },
  ]) {
    const page = await browser.newPage({ viewport: { width, height }, hasTouch: touch, isMobile: touch });
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    page.on('requestfailed', request => errors.push(`Failed request: ${request.url()}`));
    page.on('request', request => { if (/^https?:/.test(request.url())) errors.push(`Network request: ${request.url()}`); });
    await page.goto(pathToFileURL(join(dir, 'index.html')).href);
    await setLongKeys(page);
    await page.evaluate(async text => { document.documentElement.style.fontSize = `${14 * text}px`; await document.fonts.ready; }, text);
    const mins = [];
    for (const mode of ['campaign', 'boss', 'duel'] as const) {
      await show(page, mode);
      await page.evaluate(() => document.fonts.ready.then(() => {}));
      mins.push(`${mode}:${(await layout(page, mode, touch)).toFixed(1)}`);
      const key = mode === 'duel' ? '.online-hud-state' : '.ammo-label';
      assert.equal(await page.locator(key).evaluate(el => parseFloat(getComputedStyle(el).fontSize)), 10.5 * text);
      if (text === 1 && (width === 1280 || width === 740) && mode !== 'boss') {
        const pairs: [string, string][] = mode === 'duel'
          ? [['.online-hud-label', '.online-hud-self'], ['.online-focus-max', '.online-hud-self'], ['.online-world-label', '.online-world'], ['.online-forfeit', '.online-forfeit'], touch ? ['.online-hud-touch', '.online-hud-touch'] : ['.online-hint', '.online-hud-hints']]
          : [['.ammo-label', '.ammo-card'], ['.hud-stat .v.gold', '.hud-stat:has(.v.gold)'], ['.tm-state', '.time-meter'], ['.focus-label', '.focus-meter'], ...(touch ? [['.t-fire', '.t-fire'], ['.touch-fire-mode', '.touch-fire-mode']] as [string, string][] : [])];
        const ratios = await contrast(page, pairs);
        for (const [label, ratio] of Object.entries(ratios)) assert.ok(ratio >= 4.5, `${label}: ${ratio.toFixed(2)}:1`);
        console.log(`${mode}, ${width}px CSS contrast: ${Object.entries(ratios).map(([label, ratio]) => `${label} ${ratio.toFixed(2)}:1`).join(', ')}`);
      }
      if (process.env.A11Y_ARTIFACT_DIR) await page.screenshot({ path: join(process.env.A11Y_ARTIFACT_DIR, `${mode}-${width}x${height}-${text}.png`), animations: 'disabled' });
    }
    console.log(`${width}×${height}, pointer ${touch ? 'coarse' : 'fine'}, ${100 * text}% root text: min target edge ${mins.join(', ')} CSS px`);
    if (width === 1280 && text === 1) {
      await show(page, 'campaign');
      await actions(page);
      assert.match(await page.locator('.hud-screen').ariaSnapshot(), /button "Pause"[\s\S]*button "Mute"/);
      await page.keyboard.down('NumpadMultiply');
      await tab(page, '.hud-right [data-action="pause"]');
      await page.keyboard.up('NumpadMultiply');
      assert.deepEqual(await actions(page), ['keydown:KeyW', 'keyup:KeyW']);
      await page.keyboard.press('Space');
      assert.equal(await page.getByRole('button', { name: 'Resume' }).evaluate(el => el === document.activeElement), true);
      assert.deepEqual(await actions(page), ['fire:false']); // pause clears touch state
      await page.keyboard.press('Enter');
      await tab(page, '.hud-right [data-action="pause"]');
      assert.deepEqual(await actions(page), []);

      await page.keyboard.press('Space');
      assert.deepEqual(await actions(page), ['fire:false']);
      for (const action of ['restart', 'quit', 'mute', 'economy']) await tab(page, `[data-screen="pause"] [data-action="${action}"]`);
      const economy = page.locator('[data-screen="pause"] [data-action="economy"]');
      const initialEconomy = await economy.getAttribute('aria-pressed');
      await page.keyboard.press('Enter'); // Enter is also the saved Fire binding.
      assert.notEqual(await economy.getAttribute('aria-pressed'), initialEconomy);
      assert.ok(await economy.evaluate(el => el === document.activeElement && el.matches(':focus-visible')));
      // Each Pause render requests a touch-only release, even on a fine pointer.
      // Match the entire log: no Fire press, translated key, or other action.
      assert.deepEqual(await actions(page), ['fire:false'], 'Enter rerender only releases touch fire');
      await page.keyboard.press('Space');
      assert.equal(await economy.getAttribute('aria-pressed'), initialEconomy);
      assert.ok(await economy.evaluate(el => el === document.activeElement && el.matches(':focus-visible')));
      assert.deepEqual(await actions(page), ['fire:false'], 'Space rerender only releases touch fire');
      await page.keyboard.press('Escape');
      assert.ok(await page.locator('.hud-screen').evaluate(el => el === document.activeElement));
      assert.deepEqual(await actions(page), []);
      await page.keyboard.press('Enter');
      assert.deepEqual(await actions(page), ['keyFire:true', 'keyFire:false']);

      await tab(page, '.hud-right [data-action="pause"]');
      await page.keyboard.press('Space');
      assert.deepEqual(await actions(page), ['fire:false']);
      const pauseSettings = '[data-screen="pause"] [data-action="settings"]';
      for (const action of ['restart', 'quit', 'mute', 'economy', 'settings']) await tab(page, `[data-screen="pause"] [data-action="${action}"]`);
      await page.keyboard.press('Enter');
      assert.ok(await page.getByRole('heading', { name: 'Controls' }).evaluate(el => el === document.activeElement));
      assert.deepEqual(await actions(page), ['fire:false'], 'opening Controls releases touch fire');
      await page.keyboard.press('Escape');
      assert.ok(await page.locator(pauseSettings).evaluate(el => el === document.activeElement));
      assert.deepEqual(await actions(page), ['fire:false'], 'returning to Pause releases touch fire');
      await page.keyboard.press('Escape');
      assert.ok(await page.locator('.hud-screen').evaluate(el => el === document.activeElement));
      assert.deepEqual(await actions(page), [], 'resuming from Pause emits no gameplay action or touch cleanup');

      await show(page, 'duel');
      await actions(page);
      assert.match(await page.locator('.online-hud').ariaSnapshot(), /button "Leave"/);
      await page.locator('body').evaluate(el => { el.tabIndex = -1; el.focus(); });
      await page.keyboard.press('Enter');
      assert.deepEqual(await actions(page), ['keyFire:true', 'keyFire:false']);
      await page.locator('body').evaluate(el => { el.tabIndex = -1; el.focus(); });
      await tab(page, '.online-forfeit');
      await page.keyboard.press('Space');
      assert.equal(await page.locator('.online-forfeit').textContent(), 'Confirm leave');
      await page.keyboard.press('Enter');
      assert.deepEqual(await actions(page), ['leave']);
      await show(page, 'campaign');
      await page.evaluate(() => (window as any).fixture.ui.showMenu());
      await page.getByRole('button', { name: 'Controls' }).click();
      assert.equal(await page.getByRole('heading', { name: 'Controls' }).evaluate(el => el === document.activeElement), true);
      await tab(page, '[data-settings-motion]');
      await page.keyboard.press('Space');
      assert.equal(await page.getByLabel('Reduce motion').isChecked(), true);
      await tab(page, '[data-bind-kind="key"][data-bind-action="up"]');
      await page.keyboard.press('Enter');
      await tab(page, '[data-bind-kind="key"][data-bind-action="down"]');
      await page.keyboard.press('Space');
      await page.keyboard.press('KeyZ');
      assert.equal(await page.locator('[data-bind-kind="key"][data-bind-action="down"]').textContent(), 'Z');
      await page.reload();
      assert.equal(await page.evaluate(() => (window as any).fixture.save.accessibility.keys.down), 'KeyZ');
      const motion = () => page.evaluate(() => ({
        effective: (window as any).fixture.motion(),
        flashes: ['.flash-red', '.flash-special'].map(s => getComputedStyle(document.querySelector(s)!).display),
        duration: parseFloat(getComputedStyle(document.querySelector('.online-world-dot')!).animationDuration),
        iterations: getComputedStyle(document.querySelector('.online-world-dot')!).animationIterationCount,
      }));
      const reduced = { effective: true, flashes: ['none', 'none'], duration: 0.00001, iterations: '1' };
      await show(page, 'duel');
      assert.deepEqual(await motion(), reduced, 'persisted local motion choice');
      await show(page, 'campaign');
      await page.evaluate(() => { const fixture = (window as any).fixture; fixture.ui.showMenu(); });
      await page.getByRole('button', { name: 'Controls' }).click();
      await page.getByLabel('Reduce motion').uncheck();
      await show(page, 'duel');
      assert.deepEqual(await motion(), { effective: false, flashes: ['block', 'block'], duration: 1.6, iterations: 'infinite' });
      await page.emulateMedia({ reducedMotion: 'reduce' });
      assert.deepEqual(await motion(), reduced, 'system motion change without reload');
    }
    if (width === 740) {
      await actions(page);
      await page.locator('body').evaluate(el => { el.tabIndex = -1; el.focus(); });
      const order = ['.online-forfeit', '.t-fullscreen', '.touch-fire-mode', '.t-iai', '.t-dash', '.t-fire', '.t-parry', '.t-slash'];
      for (const selector of order) await tab(page, selector);
      await page.keyboard.press('Enter');
      await tab(page, '.t-parry', 'Shift+Tab');
      await page.keyboard.press('Space');
      await tab(page, '.t-fire', 'Shift+Tab');
      await page.keyboard.press('Space');
      assert.deepEqual(await actions(page), ['slash', 'parry', 'fire:true', 'fire:false']);
      await page.locator('.t-fire').tap();
      await page.locator('.t-dash').tap();
      assert.deepEqual(await actions(page), ['fire:true', 'fire:false', 'dash']);
    }
    if (width === 390) {
      const cdp = await page.context().newCDPSession(page);
      // Check the non-control region's policy separately from forced viewport scaling.
      assert.equal(await page.locator('#stage').evaluate(el => getComputedStyle(el).touchAction), 'pinch-zoom');
      assert.equal(await page.locator('.touch-aim').evaluate(el => getComputedStyle(el).touchAction), 'none');
      await cdp.send('Emulation.setPageScaleFactor', { pageScaleFactor: 2 });
      assert.equal(await page.evaluate(() => visualViewport?.scale), 2);
      console.log('390×844 touch emulation: CDP forced 2× visual viewport scale');
    }
    await page.close();
  }
  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  await rm(dir, { recursive: true, force: true });
}
