/**
 * Family leaderboard entry point. The leaderboard is per game now
 * (game_scores table + get_game_leaderboard RPC); see gameScores.ts for
 * the score meaning of each game. The old Triades-only
 * get_family_leaderboard RPC stays in the database unused, and its
 * totals were migrated into game_scores.
 */
export {
  GAME_SCORE_GAMES,
  difficultyLabel,
  fetchGameLeaderboard,
  gameScoreMeta,
  lingoWordPoints,
  type GameLeaderboardRow,
  type GameScoreGame,
  type GameScoreSubmission,
} from './gameScores';
