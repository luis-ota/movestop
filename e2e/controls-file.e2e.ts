/** Offline Controls UI fixture. No web server, gamepad hardware, or network required. */
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';

const dir = await mkdtemp(join(tmpdir(), 'movestop-controls-'));
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
try {
  const entry = join(dir, 'fixture.ts');
  const uiEntry = join(dir, 'ui-fixture.ts');
  await writeFile(entry, `import { renderSettings } from ${JSON.stringify(resolve('src/ui/settings.ts'))};\nimport { defaultSave } from ${JSON.stringify(resolve('src/game/save.ts'))};\nimport { loadControls } from ${JSON.stringify(resolve('src/game/control-preferences.ts'))};\nimport { installMouseInput } from ${JSON.stringify(resolve('src/game/mouse-input.ts'))};\nconst save = defaultSave(), controls = loadControls(), fixture = { save, controls, shots: 0 }; Object.assign(window, { fixture }); renderSettings(document.querySelector('#screen')!, save, controls); const canvas = document.createElement('canvas'); document.body.append(canvas); installMouseInput(window, canvas, () => true, () => controls.mouse, { aim() {}, fire(on) { if (on) fixture.shots++; }, action() { fixture.shots++; } });`);
  await writeFile(uiEntry, `import { UI } from ${JSON.stringify(resolve('src/ui/ui.ts'))}; import { defaultSave } from ${JSON.stringify(resolve('src/game/save.ts'))}; import { loadControls } from ${JSON.stringify(resolve('src/game/control-preferences.ts'))}; const save = defaultSave(); const ui = new UI(document.querySelector('#ui')!, () => save, new Proxy({}, { get: () => () => {} }) as any, loadControls(), () => save); Object.assign(window, { ui }); ui.showMenu();`);
  const result = await Bun.build({ entrypoints: [entry, uiEntry], outdir: dir, target: 'browser', define: { 'import.meta.env.VITE_STRIPE_ENABLED': '"0"' } });
  if (!result.success) throw new Error(`Fixture build failed: ${result.logs}`);
  await writeFile(join(dir, 'style.css'), await readFile('src/style.css'));
  await writeFile(join(dir, 'index.html'), '<!doctype html><html lang="en"><head><meta charset="UTF-8"><link rel="stylesheet" href="style.css"><style>html,body{height:100%;background:#101715}#screen{height:100%;display:flex}</style></head><body><div id="screen"></div><script type="module" src="fixture.js"></script></body></html>');
  await writeFile(join(dir, 'ui.html'), '<!doctype html><html lang="en"><head><meta charset="UTF-8"><link rel="stylesheet" href="style.css"></head><body><div id="ui"></div><script type="module" src="ui-fixture.js"></script></body></html>');
  browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_EXECUTABLE ? { executablePath: process.env.CHROMIUM_EXECUTABLE } : {}), args: ['--allow-file-access-from-files', ...(process.env.CONTROLS_TEST_NO_SANDBOX === '1' ? ['--no-sandbox'] : [])] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    const state = { connected: true, pressed: false, mapping: 'standard' };
    Object.assign(window, { mockPad: state });
    Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => state.connected ? [{ id: 'Sony DualSense', index: 0, connected: true, mapping: state.mapping, axes: [0, 0, 0, 0], buttons: Array.from({ length: 16 }, (_, i) => ({ pressed: i === 5 && state.pressed, value: i === 5 && state.pressed ? 1 : 0 })) }] : [] });
  });
  await page.goto(`file://${dir}/index.html`);
  await page.getByRole('heading', { name: 'Controls' }).waitFor();
  if (process.env.CONTROLS_ARTIFACT_DIR) {
    await page.screenshot({ path: join(process.env.CONTROLS_ARTIFACT_DIR, 'controls-desktop.png') });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: join(process.env.CONTROLS_ARTIFACT_DIR, 'controls-mobile.png') });
    await page.setViewportSize({ width: 1280, height: 800 });
  }
  const button = (name: string) => page.getByRole('button', { name });
  const assertText = async (name: string, expected: string) => { const text = await button(name).textContent(); if (text !== expected) throw new Error(`${name}: expected ${expected}, received ${text}`); };
  await button('Change Move up key binding').click(); await page.keyboard.press('KeyS');
  await assertText('Change Move up key binding', 'S'); await assertText('Change Move down key binding', 'W');
  await button('Change Fire mouse binding').click(); await page.keyboard.press('Escape'); await assertText('Change Fire mouse binding', 'Left mouse');
  await button('Change Fire mouse binding').click();
  await page.evaluate(() => { const canvas = document.querySelector('canvas')!; canvas.style.cssText = 'position:fixed;left:0;bottom:0;width:30px;height:30px;z-index:9999'; });
  await page.mouse.click(10, 790);
  const shots = await page.evaluate(() => (window as unknown as { fixture: { shots: number } }).fixture.shots);
  if (shots !== 0) throw new Error('Mouse capture leaked into gameplay.');
  await button('Change Fire mouse binding').click(); await page.locator('main').click({ button: 'right', position: { x: 10, y: 10 } });
  await assertText('Change Fire mouse binding', 'Right mouse'); await assertText('Change Slash mouse binding', 'Left mouse');
  await button('Change Slash pad binding').click();
  await page.evaluate(() => { (window as unknown as { mockPad: { pressed: boolean } }).mockPad.pressed = true; });
  await page.waitForFunction(() => document.querySelector('[data-bind-kind="pad"][data-bind-action="slash"]')?.textContent === 'R1');
  if (!await button('Change Slash pad binding').evaluate(element => element === document.activeElement)) throw new Error('Focus was not restored after controller capture.');
  await page.evaluate(() => { (window as unknown as { mockPad: { connected: boolean } }).mockPad.connected = false; });
  await page.getByText('No controller detected.', { exact: false }).waitFor();
  await page.evaluate(() => { const state = (window as unknown as { mockPad: { connected: boolean; pressed: boolean; mapping: string } }).mockPad; state.connected = true; state.pressed = false; state.mapping = ''; });
  await button('Configure generic controller').click();
  await page.getByLabel('Move horizontal axis').selectOption('1');
  await page.getByLabel('Invert Move horizontal').check();
  const profile = await page.evaluate(() => Object.values((window as unknown as { fixture: { controls: { profiles: Record<string, { axes: number[]; invert: boolean[] }> } } }).fixture.controls.profiles).find(p => p.axes[0] === 1));
  if (!profile?.invert[0]) throw new Error('Generic axis calibration was not saved.');
  await button('Reset all controls').click(); await assertText('Change Fire mouse binding', 'Left mouse');
  await page.goto(`file://${dir}/ui.html`);
  await page.evaluate(() => (window as any).ui.showShop('personagens'));
  if (!(await page.locator('[data-screen="shop"]').innerText()).includes('DAIMYO')) throw new Error('Earned shop is unavailable before controls.');
  await page.evaluate(() => (window as any).ui.showMenu());
  await page.locator('[data-screen="menu"] [data-action="settings"]').click();
  await page.getByRole('heading', { name: 'Controls' }).waitFor();
  await button('Change Fire mouse binding').click();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  if (!await page.locator('[data-screen="menu"] [data-action="settings"]').evaluate(element => element === document.activeElement)) throw new Error('Menu focus was not restored.');
  await page.evaluate(() => (window as unknown as { ui: { showPause(): void } }).ui.showPause());
  await page.locator('[data-screen="pause"] [data-action="settings"]').click();
  await page.getByRole('heading', { name: 'Controls' }).waitFor();
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  if (!await page.locator('[data-screen="pause"] [data-action="settings"]').evaluate(element => element === document.activeElement)) throw new Error('Pause focus was not restored.');
  await page.evaluate(() => { const ui = (window as any).ui; ui.showHUD(); ui.showMouseFeedback('slash'); });
  if (!(await page.locator('[data-screen="hud"]').isVisible())) throw new Error('HUD not visible after controls return.');
  if (await page.locator('#crosshair').evaluate(element => element.classList.contains('parry'))) throw new Error('Slash incorrectly showed parry feedback.');
  await page.evaluate(() => (window as any).ui.showMouseFeedback('parry'));
  if (!await page.locator('#crosshair').evaluate(element => element.classList.contains('parry'))) throw new Error('Parry feedback was not shown.');
  await page.evaluate(() => (window as any).ui.showMouseFeedback('slash'));
  if (await page.locator('#crosshair').evaluate(element => element.classList.contains('parry'))) throw new Error('Slash did not clear old parry feedback.');
  if (errors.length) throw new Error(`Page errors: ${errors.join('; ')}`);
  console.log('Controls file fixture: keyboard swap, Escape, mouse swap, gamepad capture/disconnect and reset passed.');
} finally {
  await browser?.close();
  await rm(dir, { recursive: true, force: true });
}
