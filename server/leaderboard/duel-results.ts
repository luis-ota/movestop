import { DEFAULT_SKIN } from '../../src/game/catalog';
import type { CompletedDuel } from '../duel-room';
import type { LeaderboardService } from './service';

export function rankedDuelHandler(leaderboard: LeaderboardService | null, privateRoom: boolean) {
  if (!leaderboard || privateRoom) return undefined;
  return ({ id, startedAt, completedAt, winner, loser }: CompletedDuel) => {
    if (!winner.rankingSession || !loser.rankingSession || winner.rankingSession === loser.rankingSession) return;
    leaderboard.record({ id, startedAt, completedAt,
      winner: { session: winner.rankingSession, skin: winner.skin ?? DEFAULT_SKIN },
      loser: { session: loser.rankingSession, skin: loser.skin ?? DEFAULT_SKIN },
    });
  };
}
