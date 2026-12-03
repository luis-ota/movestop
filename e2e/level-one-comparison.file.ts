import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { chromium } from 'playwright';
import { canonicalLevelOneTrace, capturePrototype, compareLevelOneTraces, replayPrototype } from '../tests/support/level-one-trace';
import { assertEmptyFireTrace, COMPLETION_TRACE_CAP, completionReport, EMPTY_FIRE_TRACE } from '../tests/support/level-one-completion';
import { assertBrowserProjectileDeath, DEATH_AUTHOR_CAP, historicalFullStickInputs, historicalNoFireInputs } from '../tests/support/level-one-death';
import type { BrowserLevelOneTrace, BrowserTraceRequest } from './level-one-comparison.fixture';

const args = Bun.argv.slice(2);
assert.ok(args.length === 0 || (args.length === 2 && args[0] === '--save-completion-inputs'),
  'Usage: level-one-comparison.file.ts [--save-completion-inputs path]');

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
  async function capture(request: BrowserTraceRequest): Promise<BrowserLevelOneTrace> {
    const page = await context.newPage();
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    try {
      await page.goto(origin);
      const result = await page.evaluate(trace => {
        const fixture = window as unknown as { runComparisonTrace: (inputs: typeof trace) => BrowserLevelOneTrace };
        return fixture.runComparisonTrace(trace);
      }, request);
      assert.deepEqual(errors, []);
      return result;
    } finally { await page.close(); }
  }
  const historical = { kind: 'historical', inputs } as const;
  const first = await capture(historical);
  const report = compareLevelOneTraces(first.samples, prototype);
  console.log(JSON.stringify({ inputTicks: inputs.length, browserStarsUsingWorldTime: first.stars, ...report }));
  assert.deepEqual(await capture(historical), first, 'The controlled Game run must repeat exactly in the same Chromium runtime');
  const [initial, firstMove] = first.samples;
  const initialPrototype = prototype[0];
  assert.ok(first.samples.length >= 61, 'The browser must execute the opening movement segment');
  assert.deepEqual(initial.player, { x: initialPrototype.player.x, z: initialPrototype.player.z, hp: 2, ammo: 9, fireCd: 0 });
  const startup = ({ x, z, hp, cooldown, strafeDir, grace }: typeof initial.enemies[number]) => ({ x, z, hp, cooldown, strafeDir, grace });
  assert.deepEqual(initial.enemies.map(startup), initialPrototype.enemies.map(startup), 'Seeded gunner initialization agrees');
  assert.ok(firstMove.player.z < initial.player.z, 'Movement comes from the real Game input path');
  assert.equal(first.samples[48].enemies.length, prototype[48].enemies.length);
  for (const [i, enemy] of first.samples[48].enemies.entries()) {
    const other = prototype[48].enemies[i];
    assert.ok(Math.hypot(enemy.x - other.x, enemy.z - other.z) < 1e-8, `Gunner ${i + 1} shares the tick-48 steering checkpoint`);
  }

  const authored = await capture({ kind: 'completion-author' });
  const frozen = Object.freeze(authored.inputs.map(input => Object.freeze(input)));
  assert.ok(frozen.length > 0 && frozen.length <= COMPLETION_TRACE_CAP);
  const encoded = JSON.stringify(frozen);
  const sha256 = new Bun.CryptoHasher('sha256').update(encoded).digest('hex');
  const replay = await capture({ kind: 'completion-replay', inputs: frozen });
  const headless = capturePrototype(frozen);
  console.log(JSON.stringify({ trace: 'browser-authored completion attempt', inputTicks: frozen.length, sha256,
    comparison: compareLevelOneTraces(replay.samples, headless.samples),
    completion: completionReport(replay.samples, replay.stars, headless.samples, headless.outcome) }));
  assert.deepEqual(replay, authored, 'Frozen completion inputs must reproduce the browser-authored attempt');
  if (args.length) await Bun.write(args[1], `${encoded}\n`);

  const emptyBrowser = await capture({ kind: 'completion-replay', inputs: EMPTY_FIRE_TRACE });
  const emptyHeadless = capturePrototype(EMPTY_FIRE_TRACE);
  const dryFireCheckpoints = (samples: typeof emptyBrowser.samples) => [105, 117, 118, 131, 132, 150]
    .map(tick => samples[tick] && { tick, ammo: samples[tick].player.ammo, fireCd: samples[tick].player.fireCd,
      projectiles: samples[tick].projectiles.length });
  console.log(JSON.stringify({ trace: 'stationary held fire through empty ammo', inputTicks: EMPTY_FIRE_TRACE.length,
    dryFireCheckpoints: { browser: dryFireCheckpoints(emptyBrowser.samples), prototype: dryFireCheckpoints(emptyHeadless.samples) },
    comparison: compareLevelOneTraces(emptyBrowser.samples, emptyHeadless.samples),
    completion: completionReport(emptyBrowser.samples, emptyBrowser.stars, emptyHeadless.samples, emptyHeadless.outcome) }));
  assert.deepEqual(emptyBrowser.inputs, EMPTY_FIRE_TRACE);
  assertEmptyFireTrace(emptyBrowser.samples);
  assertEmptyFireTrace(emptyHeadless.samples);

  const noFire = historicalNoFireInputs();
  const noFireBrowser = await capture({ kind: 'completion-replay', inputs: noFire });
  const noFireHeadless = capturePrototype(noFire);
  const noFireReport = completionReport(noFireBrowser.samples, noFireBrowser.stars, noFireHeadless.samples, noFireHeadless.outcome);
  console.log(JSON.stringify({ trace: 'historical no-fire dead-zone approach', inputTicks: noFire.length,
    comparison: compareLevelOneTraces(noFireBrowser.samples, noFireHeadless.samples), completion: noFireReport }));
  for (const samples of [noFireBrowser.samples, noFireHeadless.samples]) {
    assert.equal(samples.length, noFire.length + 1);
    const last = samples.at(-1)!;
    assert.equal(last.outcome, null);
    assert.equal(last.player.hp, 1);
  }
  assert.deepEqual(noFireBrowser.defeats, []);
  assert.equal(noFireReport.rankedProjection.browser, null);
  assert.equal(noFireReport.rankedProjection.prototype, null);

  const fullStick = historicalFullStickInputs();
  const fullStickBrowser = await capture({ kind: 'completion-replay', inputs: fullStick });
  const fullStickHeadless = capturePrototype(fullStick);
  const fullStickReport = completionReport(fullStickBrowser.samples, fullStickBrowser.stars, fullStickHeadless.samples, fullStickHeadless.outcome);
  console.log(JSON.stringify({ trace: 'historical full-stick friendly fire', inputTicks: fullStick.length,
    comparison: compareLevelOneTraces(fullStickBrowser.samples, fullStickHeadless.samples), completion: fullStickReport }));
  for (const samples of [fullStickBrowser.samples, fullStickHeadless.samples]) {
    assert.equal(samples.length, fullStick.length + 1);
    assert.equal(samples[432].kills, 0);
    assert.equal(samples[432].enemyShots, 2);
    assert.equal(samples[433].kills, 1);
    assert.equal(samples[433].enemyShots, 1);
    const last = samples.at(-1)!;
    assert.equal(last.outcome, null);
    assert.equal(last.player.hp, 1);
  }
  assert.deepEqual(fullStickBrowser.defeats, []);
  assert.equal(fullStickReport.rankedProjection.browser, null);
  assert.equal(fullStickReport.rankedProjection.prototype, null);

  const deathAuthored = await capture({ kind: 'death-author' });
  const deathInputs = Object.freeze(deathAuthored.inputs.map(input => Object.freeze(input)));
  const deathHash = new Bun.CryptoHasher('sha256').update(JSON.stringify(deathInputs)).digest('hex');
  const deathBrowser = await capture({ kind: 'completion-replay', inputs: deathInputs });
  const deathHeadless = capturePrototype(deathInputs);
  const deathReport = completionReport(deathBrowser.samples, deathBrowser.stars, deathHeadless.samples, deathHeadless.outcome);
  const exactBrowserReplay = isDeepStrictEqual(deathBrowser, deathAuthored);
  console.log(JSON.stringify({ trace: 'browser-authored no-fire defeat', inputTicks: deathInputs.length, sha256: deathHash,
    exactBrowserReplay, authoredTerminal: deathAuthored.samples.at(-1), authoredDefeats: deathAuthored.defeats,
    browserDefeats: deathBrowser.defeats,
    ...(!exactBrowserReplay && { browserReplayComparison: compareLevelOneTraces(deathAuthored.samples, deathBrowser.samples) }),
    comparison: compareLevelOneTraces(deathBrowser.samples, deathHeadless.samples), completion: deathReport }));
  assert.ok(deathInputs.length > 0 && deathInputs.length <= DEATH_AUTHOR_CAP);
  assertBrowserProjectileDeath(deathAuthored.samples, deathAuthored.defeats);
  assert.equal(deathAuthored.stars, null);
  assert.deepEqual(deathBrowser, deathAuthored, 'Frozen defeat inputs must reproduce the actual browser observation');
  assertBrowserProjectileDeath(deathBrowser.samples, deathBrowser.defeats);
  assert.equal(deathHeadless.outcome?.kind, 'death');
  assert.equal(deathBrowser.samples.at(-1)?.tick, deathHeadless.outcome.ticks, 'Both defeats must occur on the same tick');
  assert.equal(deathHeadless.samples.at(-1)?.player.hp, 0);
  assert.equal(deathReport.rankedProjection.prototype, null);
  assert.equal(deathReport.rankedProjection.browser, null);
} finally { await browser.close(); }
