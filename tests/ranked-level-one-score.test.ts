import { expect, test } from 'bun:test';
import { LEVEL_ONE_SCORE_RULES, projectLevelOneScore } from '../src/game/ranked-level-one-score';

test('versioned scoring rounds up once at 60 Hz and uses inclusive par boundaries', () => {
  for (const [ticks, elapsedMs, stars] of [
    [1, 17, 3], [3, 50, 3], [484, 8067, 3],
    [1799, 29984, 3], [1800, 30000, 3], [1801, 30017, 2],
    [2879, 47984, 2], [2880, 48000, 2], [2881, 48017, 1], [3600, 60000, 1],
  ] as const) {
    expect(projectLevelOneScore({ kind: 'clear', ticks })).toEqual({ ruleset: 'level-one-active-ticks-v1', elapsedMs, stars });
  }
});

test('only an in-budget clear with whole positive ticks yields a score', () => {
  expect(projectLevelOneScore(null)).toBeNull();
  for (const kind of ['death', 'timeout', 'budget-exceeded', 'aborted', 'playing']) {
    expect(projectLevelOneScore({ kind, ticks: 484 })).toBeNull();
  }
  for (const ticks of [0, -1, 484.5, NaN, Infinity, LEVEL_ONE_SCORE_RULES.maxTicks + 1]) {
    expect(projectLevelOneScore({ kind: 'clear', ticks })).toBeNull();
  }
});
