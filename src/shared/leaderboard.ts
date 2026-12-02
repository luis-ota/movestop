export const LEADERBOARD_API = '/api/leaderboard';
export const LEADERBOARD_PATH = '/leaderboard';
export const LEADERBOARD_LIMIT = 10;
export const NICKNAME_LIMIT = 24;

export interface RankedPlayer {
  nickname: string;
  skin: string;
  wins: number;
  matches: number;
}

export interface RankingProfile {
  nickname: string | null;
}
