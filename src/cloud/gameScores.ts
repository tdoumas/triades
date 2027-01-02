import type { SupabaseClient } from '@supabase/supabase-js';
import { getSupabase } from './client';
import { normalizeRole, safeAvatar, sanitizeDisplayName } from './helpers';
import type { ProfileRole } from './types';

/**
 * Per-game family leaderboard («Βαθμολογία οικογένειας»).
 *
 * Every game submits one result per finished solo run / battle through
 * submit_game_score(); the server keeps, per profile+game+difficulty,
 * the best score plus plays/wins counts (game_scores table). The
 * leaderboard aggregates difficulties per game: best score is the max
 * (for Τριάδες the solo total wins over a single battle score), plays
 * and wins are summed.
 *
 * Score meaning per game (also shown in the UI):
 *  - triades: solo total = sum of best score per level (battle rows
 *    store the single battle score under difficulty 'battle')
 *  - spot:    best round score (20/difference + 50 completion;
 *    battles: points claimed over 3 rounds)
 *  - draw:    best battle points (practice has no score)
 *  - arrows:  highest level cleared
 *  - quiz:    best score over 10 questions
 *  - lingo:   best word points (see lingoWordPoints)
 *  - blocks:  best game score
 *  - solitaire: best game score (wins = completed / battle 1st)
 */

export type GameScoreGame =
  | 'triades'
  | 'spot'
  | 'draw'
  | 'arrows'
  | 'quiz'
  | 'lingo'
  | 'blocks'
  | 'solitaire';

export interface GameScoreMeta {
  game: GameScoreGame;
  icon: string;
  name: string;
  /** What the big number means, shown under the tabs. */
  scoreLabel: string;
}

export const GAME_SCORE_GAMES: GameScoreMeta[] = [
  {
    game: 'triades',
    icon: '🧩',
    name: 'Τριάδες',
    scoreLabel: 'Συνολικό σκορ solo (άθροισμα καλύτερων ανά επίπεδο)',
  },
  {
    game: 'spot',
    icon: '🔍',
    name: 'Διαφορά',
    scoreLabel: 'Καλύτερο σκορ γύρου (μάχη: πόντοι 3 γύρων)',
  },
  {
    game: 'draw',
    icon: '🎨',
    name: 'Σκίτσο',
    scoreLabel: 'Καλύτεροι πόντοι μάχης',
  },
  {
    game: 'arrows',
    icon: '🏹',
    name: 'Βέλη',
    scoreLabel: 'Μεγαλύτερο επίπεδο που καθάρισες',
  },
  {
    game: 'quiz',
    icon: '❓',
    name: 'Κουίζ',
    scoreLabel: 'Καλύτερο σκορ σε 10 ερωτήσεις',
  },
  {
    game: 'lingo',
    icon: '🔤',
    name: 'Lingo',
    scoreLabel: 'Καλύτεροι πόντοι λέξης (λιγότερες προσπάθειες = περισσότεροι)',
  },
  {
    game: 'blocks',
    icon: '🧱',
    name: 'Μπλοκάκια',
    scoreLabel: 'Καλύτερο σκορ παιχνιδιού',
  },
  {
    game: 'solitaire',
    icon: '🃏',
    name: 'Πασιέντζα',
    scoreLabel: 'Καλύτερο σκορ παιχνιδιού',
  },
];

export function gameScoreMeta(game: GameScoreGame): GameScoreMeta {
  return GAME_SCORE_GAMES.find((meta) => meta.game === game) ?? (GAME_SCORE_GAMES[0] as GameScoreMeta);
}

const DIFFICULTY_LABELS: Record<string, string> = {
  solo: 'Solo',
  battle: 'Μάχη',
  kids: '🟢 Παιδιά',
  kids5: '🧒 Παιδιά 5',
  family: '🟡 Οικογενειακό',
  hard: '🔴 Δύσκολο',
  easy: '🟢 Εύκολο',
  medium: '🟡 Μεσαίο',
};

export function difficultyLabel(difficulty: string | null): string {
  if (!difficulty) return '';
  return DIFFICULTY_LABELS[difficulty] ?? difficulty;
}

/** One finished run to record. clientEventId makes retries idempotent;
 * battles use a deterministic id so two devices never double-count. */
export interface GameScoreSubmission {
  game: GameScoreGame;
  difficulty: string;
  score: number;
  won: boolean;
  clientEventId?: string;
}

export interface GameLeaderboardRow {
  profileId: string;
  displayName: string;
  avatar: string;
  role: ProfileRole;
  bestScore: number;
  bestDifficulty: string | null;
  plays: number;
  wins: number;
}

/** Lingo points for one word: solved fast and without hints scores
 * most; unsolved still earns a little for finishing the game. */
export function lingoWordPoints(
  solved: boolean,
  attemptsUsed: number,
  maxAttempts: number,
  hintsUsed = 0,
): number {
  if (!solved) return 10;
  const spare = Math.max(0, maxAttempts - Math.max(1, attemptsUsed));
  return Math.max(20, 100 + spare * 15 - hintsUsed * 20);
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function num(record: Record<string, unknown>, ...keys: string[]): number {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) {
      return Number(value);
    }
  }
  return 0;
}

export function normalizeGameLeaderboardRow(value: unknown): GameLeaderboardRow {
  const r = asRecord(value);
  const bestDifficulty =
    typeof r.best_difficulty === 'string' && r.best_difficulty
      ? r.best_difficulty
      : typeof r.bestDifficulty === 'string' && r.bestDifficulty
        ? r.bestDifficulty
        : null;
  return {
    profileId: typeof r.profile_id === 'string' ? r.profile_id : '',
    displayName:
      sanitizeDisplayName(typeof r.display_name === 'string' ? r.display_name : '') || 'Προφίλ',
    avatar: safeAvatar(r.avatar),
    role: normalizeRole(r.role),
    bestScore: Math.max(0, Math.round(num(r, 'best_score', 'bestScore'))),
    bestDifficulty,
    plays: Math.max(0, Math.round(num(r, 'plays'))),
    wins: Math.max(0, Math.round(num(r, 'wins'))),
  };
}

/** Best score first; ties by wins, then plays, then name. Profiles that
 * never played this game sink to the bottom (score 0). */
export function sortGameLeaderboard(rows: GameLeaderboardRow[]): GameLeaderboardRow[] {
  return [...rows].sort(
    (a, b) =>
      b.bestScore - a.bestScore ||
      b.wins - a.wins ||
      b.plays - a.plays ||
      a.displayName.localeCompare(b.displayName, 'el'),
  );
}

/** Private per-game leaderboard via RPC, scoped server-side to the
 * signed-in profile's family. Includes every family profile. */
export async function fetchGameLeaderboard(
  game: GameScoreGame,
): Promise<GameLeaderboardRow[]> {
  const supabase = getSupabase();
  if (!supabase) return [];
  const { data, error } = await supabase.rpc('get_game_leaderboard', { p_game: game });
  if (error) throw error;
  const rows = Array.isArray(data) ? data : data ? [data] : [];
  return sortGameLeaderboard(rows.map((row) => normalizeGameLeaderboardRow(row)));
}

/** Records one result through the idempotent RPC. Returns true when the
 * submission counted, false when it was a duplicate retry. */
export async function submitGameScoreRpc(
  submission: Required<GameScoreSubmission>,
  client?: SupabaseClient | null,
): Promise<boolean> {
  const supabase = client === undefined ? getSupabase() : client;
  if (!supabase) return false;
  const { data, error } = await supabase.rpc('submit_game_score', {
    p_game: submission.game,
    p_difficulty: submission.difficulty,
    p_score: Math.max(0, Math.round(submission.score)),
    p_won: submission.won,
    p_client_event_id: submission.clientEventId,
  });
  if (error) throw error;
  return data === true;
}
