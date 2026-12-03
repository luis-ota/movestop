import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { canonicalLevelOneTrace, compareLevelOneTraces, replayPrototype } from '../tests/support/level-one-trace';
import type { BrowserLevelOneTrace } from './level-one-comparison.fixture';

// Run only on the parent-coordinated Instabox. The browser intercepts both
// fixture files in memory. No listener or network service is needed.
const build = await Bun.build({ entrypoints: ['e2e/level-one-comparison.fixture.ts'], target: 'browser', format: 'esm' });
if (!build.success) throw new Error(build.logs.join('\n'));
const script = build.outputs.find(output => output.path.endsWith('.js'));
assert.ok(script, 'Missing comparison bundle');
const source = await script.text();
const origin = 'https://level-one.fixture.invalid';
const inputs = canonicalLevelOneTrace();
const prototype = replayPrototype(inputs);
const browser = await chromium.launch({ headless: true, args: ['--enable-unsafe-swiftshader'] });
try {
  const context = await browser.newContext({ viewport: { width: 960, height: 600 }, serviceWorkers: 'block' });
  await context.route('**/*', route => {
    const url = route.request().url();
    if (url === `${origin}/`) return route.fulfill({ contentType: 'text/html',
      body: '<!doctype html><html lang="en"><head><title>Level 1 comparison fixture</title></head><body><script type="module" src="/fixture.js"></script></body></html>' });
    if (url === `${origin}/fixture.js`) return route.fulfill({ contentType: 'text/javascript', body: source });
    return route.abort();
  });
  async function capture(): Promise<BrowserLevelOneTrace> {
    const page = await context.newPage();
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    try {
      await page.goto(origin);
      const result = await page.evaluate(trace => {
        const fixture = window as unknown as { runComparisonTrace: (inputs: typeof trace) => BrowserLevelOneTrace };
        return fixture.runComparisonTrace(trace);
      }, inputs);
      assert.deepEqual(errors, []);
      return result;
    } finally { await page.close(); }
  }
  const first = await capture();
  assert.deepEqual(await capture(), first, 'The controlled Game run must repeat exactly in the same Chromium runtime');
  const report = compareLevelOneTraces(first.samples, prototype);
  const [initial, firstMove] = first.samples;
  const initialPrototype = prototype[0];
  assert.ok(first.samples.length >= 61, 'The browser must execute the opening movement segment');
  assert.deepEqual(initial.player, { x: initialPrototype.player.x, z: initialPrototype.player.z, hp: 2, ammo: 9 });
  const startup = ({ x, z, hp, cooldown, strafeDir, grace }: typeof initial.enemies[number]) => ({ x, z, hp, cooldown, strafeDir, grace });
  assert.deepEqual(initial.enemies.map(startup), initialPrototype.enemies.map(startup), 'Seeded gunner initialization agrees');
  assert.ok(firstMove.player.z < initial.player.z, 'Movement comes from the real Game input path');
  assert.equal(first.samples[48].enemies.length, prototype[48].enemies.length);
  for (const [i, enemy] of first.samples[48].enemies.entries()) {
    const other = prototype[48].enemies[i];
    assert.ok(Math.hypot(enemy.x - other.x, enemy.z - other.z) < 1e-8, `Gunner ${i + 1} shares the tick-48 steering checkpoint`);
  }
  assert.notEqual(report.first, null, 'The known-divergent prototype must not be reported as equivalent');
  console.log(JSON.stringify({ result: 'divergence observed, not parity', inputTicks: inputs.length,
    browserStarsUsingWorldTime: first.stars, ...report }));
} finally { await browser.close(); }
