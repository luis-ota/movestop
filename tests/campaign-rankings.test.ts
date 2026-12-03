import { expect, test } from 'bun:test';
import { campaignStandings, speedStandings, formatRankingTime, type VerifiedCampaignRun } from '../src/shared/campaign-rankings';
import { createDuelStandings, initialRankingFilters, RANKING_MODES, unavailableRankings, type StandingsState } from '../src/ui/leaderboard-modes';

let sequence = 0;
function run(accountId: string, level: number, stars: VerifiedCampaignRun['stars'], elapsedMs: number,
  overrides: Partial<VerifiedCampaignRun> = {}): VerifiedCampaignRun {
  return { attemptId: `run-${++sequence}`, accountId, level, stars, elapsedMs, ruleset: 'v1', difficulty: 'normal', skin: 'skin-ronin', ...overrides };
}

test('Campaign counts distinct levels and uses stars and time from the same clear', () => {
  const best = run('progress', 1, 3, 5000, { skin: 'skin-oni' });
  const records = [best, best, run('progress', 1, 2, 2000), run('progress', 1, 3, 5500), run('progress', 2, 1, 7000),
    run('slow', 1, 3, 6000), run('fast', 1, 3, 4000), run('tie-a', 1, 3, 4000), run('low-stars', 1, 2, 1000),
    run('different', 1, 3, 1000, { difficulty: 'hard' }), run('old', 1, 3, 1000, { ruleset: 'v0' }), run('bad', 333, 3, 300)];
  const results = campaignStandings(records, 'v1', 'normal');
  expect(results[0]).toEqual({ accountId: 'progress', skin: 'skin-oni', levels: 2, stars: 4, elapsedMs: 12_000 });
  expect(results.map(row => row.accountId)).toEqual(['progress', 'fast', 'tie-a', 'slow', 'low-stars']);
  expect(campaignStandings([...records].reverse(), 'v1', 'normal')).toEqual(results);
  expect(campaignStandings(records, 'v1', 'hard').map(row => row.accountId)).toEqual(['different']);
});

test('Speed is the best elapsed time per account within one level, difficulty and ruleset', () => {
  const base = run('b', 1, 3, 3000);
  const records = [base, run('b', 1, 1, 2800, { skin: 'skin-oni' }), run('a', 1, 2, 2800),
    run('b', 2, 3, 100), run('c', 1, 3, 10, { difficulty: 'easy' }), run('d', 1, 3, 10, { ruleset: 'v2' }), run('invalid', 1, 3, NaN)];
  expect(speedStandings(records, 'v1', 'normal', 1)).toEqual([
    { accountId: 'a', skin: 'skin-ronin', elapsedMs: 2800 }, { accountId: 'b', skin: 'skin-oni', elapsedMs: 2800 },
  ]);
  expect(speedStandings(records, 'v1', 'normal', 2).map(row => row.elapsedMs)).toEqual([100]);
  expect(speedStandings(records, 'v1', 'easy', 1).map(row => row.accountId)).toEqual(['c']);
  const field = Array.from({ length: 12 }, (_, i) => run(`p${i}`, 1, 3, 1000 + i));
  expect(speedStandings(field, 'v1', 'normal', 1)).toHaveLength(10);
  expect(campaignStandings(field, 'v1', 'normal')).toHaveLength(10);
  expect([100, 60_010, 3_600_505].map(formatRankingTime)).toEqual(['0:00.100', '1:00.010', '60:00.505']);
});

test('Campaign opens on Normal and unavailable copy identifies the selected division', () => {
  expect(RANKING_MODES).toEqual(['campaign', 'speed', 'duels']);
  expect(initialRankingFilters()).toEqual({ campaignDifficulty: 'normal', speedDifficulty: 'normal', speedLevel: 1 });
  expect(unavailableRankings('campaign', 'hard', 2)).toStartWith('Hard: public standings are not available yet.');
  expect(unavailableRankings('speed', 'impossible', 9)).toStartWith('Level 09 · Impossible: public standings are not available yet.');
});

test('Duels distinguishes disabled, empty, failed and malformed responses', async () => {
  const states: StandingsState[] = [];
  for (const response of [new Response(null, { status: 404 }), Response.json({ players: [] }),
    new Response(null, { status: 503 }), Response.json({ players: [{}] })]) {
    await createDuelStandings(async () => response, state => states.push(state)).refresh();
  }
  expect(states.map(state => state.status)).toEqual(['loading', 'unavailable', 'loading', 'empty', 'loading', 'error', 'loading', 'error']);
});

test('Duels ignores requests from a previous tab visit or a superseded refresh', async () => {
  const pending: Array<(response: Response) => void> = [];
  const states: StandingsState[] = [];
  const duels = createDuelStandings(() => new Promise(resolve => pending.push(resolve)), state => states.push(state));
  const old = duels.refresh();
  duels.invalidate();
  const current = duels.refresh();
  const refresh = duels.refresh();
  pending[2](Response.json({ players: [{ nickname: 'New', skin: 'skin-ronin', wins: 1, matches: 1 }] }));
  await refresh;
  pending[1](Response.json({ players: [] }));
  pending[0](new Response(null, { status: 503 }));
  await Promise.all([old, current]);
  expect(states.map(state => state.status)).toEqual(['loading', 'loading', 'loading', 'ready']);
});
