import type { Difficulty } from '../game/difficulty';
import { LEVELS } from '../game/levels';
import { LEADERBOARD_LIMIT } from './leaderboard';

/** Internal projection of a successful server-verified run, never an input contract. */
export interface VerifiedCampaignRun {
  readonly attemptId: string;
  readonly accountId: string;
  readonly ruleset: string;
  readonly level: number;
  readonly difficulty: Difficulty;
  readonly stars: 1 | 2 | 3;
  readonly elapsedMs: number;
  readonly skin: string;
}

export interface CampaignStanding {
  accountId: string;
  skin: string;
  levels: number;
  stars: number;
  elapsedMs: number;
}

export interface SpeedStanding {
  accountId: string;
  skin: string;
  elapsedMs: number;
}

const levelIds = new Set(LEVELS.map(level => level.id));
const compareId = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
const fasterRun = (a: VerifiedCampaignRun, b: VerifiedCampaignRun) =>
  a.elapsedMs - b.elapsedMs || compareId(a.attemptId, b.attemptId);
const betterClear = (a: VerifiedCampaignRun, b: VerifiedCampaignRun) => b.stars - a.stars || fasterRun(a, b);

function inDivision(run: VerifiedCampaignRun, ruleset: string, difficulty: Difficulty): boolean {
  return run.ruleset === ruleset && run.difficulty === difficulty && levelIds.has(run.level) &&
    Number.isSafeInteger(run.elapsedMs) && run.elapsedMs > 0 &&
    run.elapsedMs <= Number.MAX_SAFE_INTEGER / levelIds.size && [1, 2, 3].includes(run.stars);
}

// Only call with a trusted verifier's records belonging to currently opted-in
// accounts. IDs are internal tie-breaks; do not serialize these projections.
export function campaignStandings(runs: readonly VerifiedCampaignRun[], ruleset: string, difficulty: Difficulty): CampaignStanding[] {
  const accounts = new Map<string, Map<number, VerifiedCampaignRun>>();
  for (const run of runs) {
    if (!inDivision(run, ruleset, difficulty)) continue;
    const levels = accounts.get(run.accountId) ?? new Map<number, VerifiedCampaignRun>();
    const previous = levels.get(run.level);
    if (!previous || betterClear(run, previous) < 0) levels.set(run.level, run);
    accounts.set(run.accountId, levels);
  }
  return Array.from(accounts, ([accountId, levels]) => {
    const clears = [...levels.values()].sort((a, b) => a.level - b.level);
    return { accountId, skin: clears[0].skin, levels: clears.length,
      stars: clears.reduce((sum, run) => sum + run.stars, 0),
      elapsedMs: clears.reduce((sum, run) => sum + run.elapsedMs, 0) };
  }).sort((a, b) => b.levels - a.levels || b.stars - a.stars || a.elapsedMs - b.elapsedMs ||
    compareId(a.accountId, b.accountId)).slice(0, LEADERBOARD_LIMIT);
}

export function speedStandings(runs: readonly VerifiedCampaignRun[], ruleset: string, difficulty: Difficulty, level: number): SpeedStanding[] {
  const best = new Map<string, VerifiedCampaignRun>();
  for (const run of runs) {
    if (run.level !== level || !inDivision(run, ruleset, difficulty)) continue;
    const previous = best.get(run.accountId);
    if (!previous || fasterRun(run, previous) < 0) best.set(run.accountId, run);
  }
  return [...best.values()].sort((a, b) => a.elapsedMs - b.elapsedMs || compareId(a.accountId, b.accountId))
    .slice(0, LEADERBOARD_LIMIT).map(({ accountId, skin, elapsedMs }) => ({ accountId, skin, elapsedMs }));
}

export function formatRankingTime(elapsedMs: number): string {
  const minutes = Math.floor(elapsedMs / 60_000);
  const seconds = String(Math.floor(elapsedMs / 1000) % 60).padStart(2, '0');
  const milliseconds = String(elapsedMs % 1000).padStart(3, '0');
  return `${minutes}:${seconds}.${milliseconds}`;
}
