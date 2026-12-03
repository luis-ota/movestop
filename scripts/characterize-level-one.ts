import assert from 'node:assert/strict';
import { canonicalLevelOneTrace } from '../tests/support/level-one-trace';
import { EMPTY_FIRE_TRACE } from '../tests/support/level-one-completion';
import { levelOneDeathInputs } from '../tests/support/level-one-death';
import { interleaveLevelOne, LEVEL_ONE_LOAD_LIMITS } from '../tests/support/level-one-load';

const count = Number(Bun.argv[2] ?? '4');
assert.ok(Bun.argv.length <= 3 && Number.isInteger(count) && count >= 1 && count <= LEVEL_ONE_LOAD_LIMITS.attempts,
  'Usage: bun scripts/characterize-level-one.ts [attempts: 1–8]');
const traces = [canonicalLevelOneTrace(), EMPTY_FIRE_TRACE, levelOneDeathInputs()];
const workloads = Array.from({ length: count }, (_, i) => traces[i % traces.length]);
const fingerprint = (value: unknown) => new Bun.CryptoHasher('sha256').update(JSON.stringify(value)).digest('hex');
const solo = traces.map(trace => interleaveLevelOne([trace]).results[0]);
assert.equal(solo[2].outcome?.kind, 'death');

console.log(JSON.stringify({ bun: Bun.version, platform: process.platform, architecture: process.arch,
  attempts: count, limits: LEVEL_ONE_LOAD_LIMITS,
  traces: traces.map(trace => ({ ticks: trace.length, sha256: fingerprint(trace) })) }));

for (let repetition = 1; repetition <= LEVEL_ONE_LOAD_LIMITS.rounds; repetition++) {
  // Sample process memory, not per-attempt ownership. No forced GC or memory
  // acceptance threshold: keep allocator/GC effects visible in the report.
  const before = process.memoryUsage();
  let sampledHeap = before.heapUsed, sampledRss = before.rss;
  const sampleMemory = () => {
    const sample = process.memoryUsage();
    sampledHeap = Math.max(sampledHeap, sample.heapUsed);
    sampledRss = Math.max(sampledRss, sample.rss);
  };
  const result = interleaveLevelOne(workloads, tick => { if (tick % 30 === 0) sampleMemory(); });
  sampleMemory();
  assert.deepEqual(result.results, workloads.map((_, i) => solo[i % solo.length]), 'Interleaved attempt state differs from solo replay');
  const ordered = [...result.rounds].sort((a, b) => a - b);
  console.log(JSON.stringify({ repetition, simulationSteps: result.results.reduce((sum, item) => sum + item.ticks, 0),
    wallMs: result.wallMs, cpuUs: result.cpuUs,
    simulationRoundMs: { p95: ordered[Math.ceil(ordered.length * 0.95) - 1], max: ordered.at(-1) },
    processBytes: { beforeHeap: before.heapUsed, beforeRss: before.rss, sampledHeap, sampledRss },
    deterministicResults: result.results }));
}
