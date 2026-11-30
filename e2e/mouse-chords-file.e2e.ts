/** Real Chromium mouse chords against the production adapter; no server or network. */
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright';

const dir = await mkdtemp(join(tmpdir(), 'movestop-mouse-'));
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
try {
  const entry = join(dir, 'mouse.ts');
  await writeFile(entry, `import { installMouseInput } from ${JSON.stringify(resolve('src/game/mouse-input.ts'))};
import { InputSources } from ${JSON.stringify(resolve('src/game/input-sources.ts'))};
import { DEFAULT_MOUSE } from ${JSON.stringify(resolve('src/game/control-preferences.ts'))};
const canvas = document.querySelector('canvas')!;
const fixture = { events: [] as string[], bindings: { ...DEFAULT_MOUSE }, active: true, firing: false, feedback: [] as string[] };
const sources = new InputSources({ move() {}, aim() {}, fire(on) { fixture.firing = on; fixture.events.push('fire:' + on); } });
const adapter = installMouseInput(window, canvas, () => fixture.active, () => fixture.bindings, {
  aim() {}, fire(on) { sources.setFire('mouse', on); }, action(action) { fixture.events.push(action); }, feedback(action) { fixture.feedback.push(action); }
});
Object.assign(window, { fixture, sources, adapter });`);
  const result = await Bun.build({ entrypoints: [entry], outdir: dir, target: 'browser' });
  if (!result.success) throw new Error(`Fixture build failed: ${result.logs}`);
  await writeFile(join(dir, 'index.html'), '<!doctype html><html><body><canvas width="240" height="200" style="width:240px;height:200px;background:#222"></canvas><button style="position:absolute;left:400px;top:40px">Outside</button><script type="module" src="mouse.js"></script></body></html>');
  browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_EXECUTABLE ? { executablePath: process.env.CHROMIUM_EXECUTABLE } : {}), args: ['--allow-file-access-from-files', ...(process.env.CONTROLS_TEST_NO_SANDBOX === '1' ? ['--no-sandbox'] : [])] });
  const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
  await page.goto(`file://${dir}/index.html`);
  await page.waitForFunction(() => Boolean((window as any).fixture));
  const reset = async () => { await page.evaluate(() => { const w = window as any; w.adapter.release(); w.fixture.events.length = 0; w.fixture.feedback.length = 0; }); await page.mouse.move(100, 100); };
  const check = async (expected: string[], feedback = expected.filter(x => x !== 'fire:false').map(x => x === 'fire:true' ? 'shoot' : x)) => {
    const actual = await page.evaluate(() => ({ events: (window as any).fixture.events, feedback: (window as any).fixture.feedback, firing: (window as any).fixture.firing }));
    if (JSON.stringify(actual.events) !== JSON.stringify(expected) || JSON.stringify(actual.feedback) !== JSON.stringify(feedback) || actual.firing) throw new Error(`Unexpected mouse state: ${JSON.stringify(actual)}; expected ${JSON.stringify({ expected, feedback })}`);
  };
  const chord = async (first: 'left' | 'right' | 'middle', second: 'left' | 'right' | 'middle', releaseFirst: boolean, expected: string[]) => {
    await reset(); await page.mouse.down({ button: first }); await page.mouse.down({ button: second });
    await page.mouse.up({ button: releaseFirst ? first : second }); await page.mouse.up({ button: releaseFirst ? second : first }); await check(expected);
  };
  for (const releaseFirst of [true, false]) {
    await chord('left', 'right', releaseFirst, releaseFirst ? ['fire:true', 'slash', 'fire:false'] : ['fire:true', 'slash', 'fire:false']);
    await chord('right', 'left', releaseFirst, ['slash', 'fire:true', 'fire:false']);
    await chord('left', 'middle', releaseFirst, ['fire:true', 'parry', 'fire:false']);
    await chord('middle', 'left', releaseFirst, ['parry', 'fire:true', 'fire:false']);
  }
  await page.evaluate(() => { const b = (window as any).fixture.bindings; [b.shoot, b.slash] = [b.slash, b.shoot]; });
  await chord('right', 'left', true, ['fire:true', 'slash', 'fire:false']);
  await chord('left', 'right', false, ['slash', 'fire:true', 'fire:false']);
  // A binding can change while held: both physical buttons then own fire.
  await reset(); await page.mouse.down({ button: 'right' });
  await page.evaluate(() => { const b = (window as any).fixture.bindings; [b.shoot, b.slash] = [b.slash, b.shoot]; });
  await page.mouse.down({ button: 'left' }); await page.mouse.up({ button: 'right' });
  if (!await page.evaluate(() => (window as any).fixture.firing)) throw new Error('Releasing one remapped fire button stopped the other.');
  await page.mouse.up({ button: 'left' }); await check(['fire:true', 'fire:false'], ['shoot', 'shoot']);
  await page.evaluate(() => { const b = (window as any).fixture.bindings; [b.shoot, b.slash] = [b.slash, b.shoot]; });
  await reset(); await page.mouse.down({ button: 'right' }); await page.mouse.move(500, 400); await page.mouse.up({ button: 'right' }); await check(['fire:true', 'fire:false']);
  await reset(); await page.mouse.down({ button: 'right' }); await page.evaluate(() => window.dispatchEvent(new Event('blur'))); await page.mouse.up({ button: 'right' }); await check(['fire:true', 'fire:false']);
  await reset(); await page.mouse.move(420, 50); await page.mouse.down({ button: 'right' }); await page.mouse.up({ button: 'right' }); await check([]);
  await reset(); await page.evaluate(() => (window as any).sources.setFire('touch', true)); await page.mouse.down({ button: 'right' }); await page.mouse.up({ button: 'right' });
  const mixed = await page.evaluate(() => ({ firing: (window as any).fixture.firing, events: (window as any).fixture.events }));
  if (!mixed.firing || JSON.stringify(mixed.events) !== JSON.stringify(['fire:true'])) throw new Error(`Mouse release cleared touch: ${JSON.stringify(mixed)}`);
  await page.mouse.down({ button: 'right' }); await page.evaluate(() => window.dispatchEvent(new Event('blur'))); await page.mouse.up({ button: 'right' });
  if (!await page.evaluate(() => (window as any).fixture.firing)) throw new Error('Mouse blur cleared touch fire.');
  await page.evaluate(() => (window as any).sources.setFire('touch', false));
  await reset(); await page.mouse.down({ button: 'right' }); await page.evaluate(() => { (window as any).fixture.active = false; (window as any).adapter.release(); }); await page.mouse.up({ button: 'right' }); await check(['fire:true', 'fire:false']);
  const touch = await browser.newPage({ viewport: { width: 800, height: 600 }, hasTouch: true });
  await touch.goto(`file://${dir}/index.html`); await touch.waitForFunction(() => Boolean((window as any).fixture)); await touch.touchscreen.tap(100, 100);
  if (await touch.evaluate(() => (window as any).fixture.events.length) !== 0) throw new Error('Touch compatibility mouse events caused gameplay.');
  await touch.close();
  // Simulate browsers omitting sourceCapabilities while retaining real Chromium mouse events.
  const fallback = await browser.newPage({ viewport: { width: 800, height: 600 } });
  await fallback.addInitScript(() => Object.defineProperty(MouseEvent.prototype, 'sourceCapabilities', { configurable: true, get: () => undefined }));
  await fallback.goto(`file://${dir}/index.html`); await fallback.waitForFunction(() => Boolean((window as any).fixture));
  for (const [first, second, action] of [['left', 'right', 'slash'], ['right', 'left', 'slash'], ['left', 'middle', 'parry'], ['middle', 'left', 'parry']] as const) {
    for (const releaseFirst of [true, false]) {
      await fallback.evaluate(() => { (window as any).adapter.release(); (window as any).fixture.events.length = 0; });
      await fallback.mouse.move(100, 100); await fallback.mouse.down({ button: first });
      await fallback.evaluate(() => { const canvas = document.querySelector('canvas')!; for (const type of ['pointerdown', 'pointerup']) canvas.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType: 'touch', pointerId: 42, cancelable: true })); });
      await fallback.mouse.down({ button: second });
      await fallback.mouse.up({ button: releaseFirst ? first : second }); await fallback.mouse.up({ button: releaseFirst ? second : first });
      const events = await fallback.evaluate(() => (window as any).fixture.events);
      const expected = first === 'left' ? ['fire:true', action, 'fire:false'] : [action, 'fire:true', 'fire:false'];
      if (JSON.stringify(events) !== JSON.stringify(expected)) throw new Error(`Fallback chord ${first}/${second}: ${JSON.stringify(events)}`);
    }
  }
  await fallback.evaluate(() => { (window as any).fixture.events.length = 0; });
  await fallback.mouse.move(100, 100); await fallback.mouse.down({ button: 'left' });
  await fallback.evaluate(() => { const canvas = document.querySelector('canvas')!; for (const type of ['pointerdown', 'pointerup']) canvas.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType: 'touch', pointerId: 42 })); });
  await fallback.mouse.up({ button: 'left' });
  await fallback.mouse.down({ button: 'left' }); await fallback.mouse.up({ button: 'left' });
  let actual = await fallback.evaluate(() => (window as any).fixture.events);
  if (JSON.stringify(actual) !== JSON.stringify(['fire:true', 'fire:false', 'fire:true', 'fire:false'])) throw new Error(`Fallback physical release/repress: ${JSON.stringify(actual)}`);
  await fallback.evaluate(() => { (window as any).fixture.events.length = 0; });
  await fallback.mouse.down({ button: 'left' });
  await fallback.evaluate(() => { const canvas = document.querySelector('canvas')!; for (const type of ['pointerdown', 'pointerup']) canvas.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType: 'touch', pointerId: 42 })); for (const type of ['mousedown', 'mouseup']) canvas.dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0 })); });
  actual = await fallback.evaluate(() => (window as any).fixture.events);
  if (JSON.stringify(actual) !== JSON.stringify(['fire:true'])) throw new Error(`Fallback compatibility sequence changed physical fire: ${JSON.stringify(actual)}`);
  await fallback.mouse.up({ button: 'left' });
  actual = await fallback.evaluate(() => (window as any).fixture.events);
  if (JSON.stringify(actual) !== JSON.stringify(['fire:true', 'fire:false'])) throw new Error(`Fallback physical release after compatibility sequence: ${JSON.stringify(actual)}`);
  await fallback.evaluate(() => { (window as any).fixture.events.length = 0; });
  await fallback.mouse.down({ button: 'left' });
  await fallback.evaluate(() => { const canvas = document.querySelector('canvas')!; for (const type of ['pointerdown', 'pointerup']) canvas.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType: 'touch', pointerId: 42 })); canvas.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 })); });
  await fallback.mouse.up({ button: 'left' });
  await fallback.evaluate(() => document.querySelector('canvas')!.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 })));
  actual = await fallback.evaluate(() => (window as any).fixture.events);
  if (JSON.stringify(actual) !== JSON.stringify(['fire:true', 'fire:false'])) throw new Error(`Interleaved fallback release: ${JSON.stringify(actual)}`);
  await fallback.evaluate(() => { const w = window as any; w.adapter.release(); w.fixture.events.length = 0; const c = document.querySelector('canvas')!; c.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0, buttons: 1 })); c.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0, buttons: 0 })); });
  actual = await fallback.evaluate(() => (window as any).fixture.events);
  if (JSON.stringify(actual) !== JSON.stringify(['fire:true', 'fire:false'])) throw new Error(`Plain mouse without pointer evidence: ${JSON.stringify(actual)}`);
  await fallback.close();
  console.log('Real Chromium mouse: simultaneous fire/slash and fire/parry in both press/release orders, remap, outside release, blur, focused controls, mixed touch and touch compatibility passed.');
} finally { await browser?.close(); await rm(dir, { recursive: true, force: true }); }
