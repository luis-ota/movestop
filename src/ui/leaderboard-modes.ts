import { DEFAULT_DIFFICULTY, type Difficulty } from '../game/difficulty';
import { LEVELS } from '../game/levels';
import { LEADERBOARD_LIMIT, type RankedPlayer } from '../shared/leaderboard';

export const RANKING_MODES = ['campaign', 'speed', 'duels'] as const;
export type RankingMode = typeof RANKING_MODES[number];
export const RANKING_DIFFICULTIES: Record<Difficulty, string> = {
  easy: 'Easy', normal: 'Normal', hard: 'Hard', impossible: 'Impossible',
};

export type StandingsState<Row = RankedPlayer> =
  | { status: 'unavailable' | 'loading' | 'empty' | 'error' }
  | { status: 'ready'; players: readonly Row[] };

export const initialRankingFilters = () => ({
  campaignDifficulty: DEFAULT_DIFFICULTY, speedDifficulty: DEFAULT_DIFFICULTY, speedLevel: LEVELS[0].id,
});

export function unavailableRankings(mode: 'campaign' | 'speed', difficulty: Difficulty, level: number): string {
  const division = mode === 'campaign' ? RANKING_DIFFICULTIES[difficulty]
    : `Level ${String(level).padStart(2, '0')} · ${RANKING_DIFFICULTIES[difficulty]}`;
  return `${division}: public standings are not available yet. Runs must be verified before they can count.`;
}

/** Only duels has a read endpoint. Superseded requests cannot publish state. */
export function createDuelStandings(read: () => Promise<Response>, show: (state: StandingsState) => void) {
  let request = 0;
  return {
    invalidate() { request++; },
    async refresh() {
      const current = ++request;
      show({ status: 'loading' });
      let state: StandingsState;
      try {
        const response = await read();
        if (response.status === 404) state = { status: 'unavailable' };
        else {
          if (!response.ok) throw new Error('Duels request failed');
          const { players } = await response.json();
          if (!Array.isArray(players) || !players.every(isRankedPlayer)) throw new Error('Invalid duels response');
          state = players.length ? { status: 'ready', players: players.slice(0, LEADERBOARD_LIMIT) } : { status: 'empty' };
        }
      } catch {
        state = { status: 'error' };
      }
      if (current === request) show(state);
    },
  };
}

function isRankedPlayer(player: unknown): player is RankedPlayer {
  if (!player || typeof player !== 'object') return false;
  const { nickname, skin, matches, wins } = player as Partial<RankedPlayer>;
  return typeof nickname === 'string' && typeof skin === 'string' &&
    typeof matches === 'number' && Number.isSafeInteger(matches) && matches > 0 &&
    typeof wins === 'number' && Number.isSafeInteger(wins) && wins >= 0 && wins <= matches;
}
