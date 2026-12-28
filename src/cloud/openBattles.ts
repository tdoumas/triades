import { getSupabase } from './client';
import { difficultyLabel, gameScoreMeta, type GameScoreGame } from './gameScores';
import { normalizeCode, safeAvatar, sanitizeDisplayName } from './helpers';

/**
 * Open family battles discovery («⚔️ Διαθέσιμες μάχες»).
 *
 * get_open_family_battles() lists the signed-in profile's family
 * battles still in the lobby across all eight games, so a family
 * member can join with one tap instead of typing the code (code/link
 * entry remains as fallback for guests / other families). Joining goes
 * through the existing per-game join-by-code flow with the returned
 * code. No secrets are exposed by the RPC.
 */

export interface OpenBattle {
  game: GameScoreGame;
  battleId: string;
  code: string;
  hostProfileId: string;
  hostName: string;
  hostAvatar: string;
  playersJoined: number;
  maxPlayers: number;
  difficulty: string | null;
  level: number | null;
  /** Quiz category / lingo variant / spot difference count text. */
  detail: string | null;
  /** The caller already joined this battle (resume, don't re-join). */
  isMine: boolean;
  createdAt: string;
}

const GAMES: GameScoreGame[] = [
  'triades',
  'spot',
  'draw',
  'arrows',
  'quiz',
  'lingo',
  'blocks',
  'solitaire',
];

const QUIZ_CATEGORIES: Record<string, string> = {
  all: '🎲 Όλες οι κατηγορίες',
  animals: '🦁 Ζώα',
  geography: '🌍 Γεωγραφία',
  sports: '⚽ Αθλητισμός',
  science: '🔬 Επιστήμη',
  history: '🏛️ Ιστορία & Ελλάδα',
  food: '🍎 Φαγητό',
  stories: '🎬 Παραμύθια & Ταινίες',
};

const LINGO_VARIANTS: Record<string, string> = {
  classic: '🔤 Κλασικό',
  'first-timed': '⏱️ Πρώτο γράμμα + χρόνος',
  first: '🔠 Πρώτο γράμμα',
};

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function str(record: Record<string, unknown>, key: string): string {
  const value = record[key];
  return typeof value === 'string' ? value : '';
}

function numOrNull(record: Record<string, unknown>, key: string): number | null {
  const value = record[key];
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) {
    return Number(value);
  }
  return null;
}

/** Normalizes one RPC row; returns null for unknown games / bad codes. */
export function normalizeOpenBattle(value: unknown): OpenBattle | null {
  const r = asRecord(value);
  const game = str(r, 'game') as GameScoreGame;
  if (!GAMES.includes(game)) return null;
  const code = normalizeCode(str(r, 'code'));
  if (!code) return null;
  const maxPlayers = Math.max(2, Math.round(numOrNull(r, 'max_players') ?? 4));
  return {
    game,
    battleId: str(r, 'battle_id'),
    code,
    hostProfileId: str(r, 'host_profile_id'),
    hostName: sanitizeDisplayName(str(r, 'host_name')) || 'Προφίλ',
    hostAvatar: safeAvatar(r.host_avatar),
    playersJoined: Math.max(0, Math.round(numOrNull(r, 'players_joined') ?? 0)),
    maxPlayers,
    difficulty: str(r, 'difficulty') || null,
    level: numOrNull(r, 'level'),
    detail: str(r, 'detail') || null,
    isMine: r.is_mine === true,
    createdAt: str(r, 'created_at'),
  };
}

/** «🧩 Τριάδες» style label for a battle's game. */
export function openBattleGameLabel(game: GameScoreGame): string {
  const meta = gameScoreMeta(game);
  return `${meta.icon} ${meta.name}`;
}

/** Settings line: level / difficulty / category / variant, as known. */
export function openBattleInfoLabel(battle: OpenBattle): string {
  const parts: string[] = [];
  if (battle.level !== null) parts.push(`Επίπεδο ${battle.level}`);
  const difficulty = difficultyLabel(battle.difficulty);
  if (difficulty) parts.push(difficulty);
  if (battle.detail) {
    if (battle.game === 'quiz') parts.push(QUIZ_CATEGORIES[battle.detail] ?? battle.detail);
    else if (battle.game === 'lingo') parts.push(LINGO_VARIANTS[battle.detail] ?? battle.detail);
    else if (battle.game !== 'spot') parts.push(battle.detail);
    // Spot: difficulty already encodes the difference count.
  }
  return parts.join(' · ');
}

/** Battles joinable by tap: not full. Own battles stay (resume). */
export function visibleOpenBattles(
  battles: OpenBattle[],
  game?: GameScoreGame,
): OpenBattle[] {
  return battles.filter(
    (battle) =>
      battle.playersJoined < battle.maxPlayers &&
      (game === undefined || battle.game === game),
  );
}

/** Open lobby battles of the signed-in profile's family (newest first). */
export async function fetchOpenFamilyBattles(): Promise<OpenBattle[]> {
  const supabase = getSupabase();
  if (!supabase) return [];
  const { data, error } = await supabase.rpc('get_open_family_battles');
  if (error) throw error;
  const rows = Array.isArray(data) ? data : data ? [data] : [];
  return rows
    .map((row) => normalizeOpenBattle(row))
    .filter((battle): battle is OpenBattle => battle !== null);
}
