import { fetchFamilyProfiles } from './auth';
import { CloudError, getSupabase } from './client';
import { normalizeCode, normalizeRank, safeAvatar, sanitizeDisplayName } from './helpers';
import type {
  LingoBattle,
  LingoBattleState,
  LingoGuessInfo,
  LingoPlayer,
  Profile,
} from './types';
import {
  isLingoVariant,
  lingoVariantInfo,
  type LingoVariant,
} from '../lingo/engine';
import {
  isLingoDifficulty,
  lingoDifficultyInfo,
  type LingoDifficulty,
} from '../lingo/words';

/**
 * «🔤 Lingo» family battles: 2-4 players guess the same secret word
 * simultaneously, each on their own board. The server picks the word
 * from the mirrored pool, validates guesses, computes the color
 * pattern and timestamps finishes; other players only ever see
 * attempts counts and finished status, never letters. The word is
 * revealed in the payload only once the battle is finished.
 * All RPCs return the uniform { battle, players, my_guesses, ... }
 * state.
 */

const LINGO_STATUSES = ['waiting', 'countdown', 'playing', 'finished', 'cancelled', 'expired'];
const LINGO_PLAYER_STATUSES = ['joined', 'ready', 'playing', 'finished', 'left'];

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function str(record: Record<string, unknown>, ...keys: string[]): string {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'string' && value.length > 0) return value;
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  }
  return '';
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

function nullableStr(record: Record<string, unknown>, ...keys: string[]): string | null {
  const value = str(record, ...keys);
  return value === '' ? null : value;
}

export function normalizeLingoBattle(value: unknown): LingoBattle {
  const r = asRecord(value);
  const status = str(r, 'status');
  const difficulty = str(r, 'difficulty');
  const info = lingoDifficultyInfo(
    isLingoDifficulty(difficulty) ? difficulty : 'family',
  );
  const variantRaw = str(r, 'variant');
  const variant: LingoVariant = isLingoVariant(variantRaw)
    ? variantRaw
    : 'classic';
  const timeLimit = Math.round(
    num(r, 'time_limit_seconds', 'timeLimitSeconds'),
  );
  return {
    id: str(r, 'id', 'battle_id', 'battleId'),
    familyId: str(r, 'family_id', 'familyId'),
    code: normalizeCode(str(r, 'code')),
    difficulty: info.id,
    variant,
    hardMode: r.hard_mode === true || r.hardMode === true,
    // The clock only exists in the timed variant; fall back to the
    // variant's own limit if an old payload omits the column.
    timeLimitSeconds:
      variant === 'first-timed'
        ? timeLimit > 0
          ? timeLimit
          : lingoVariantInfo(variant).timeLimitSeconds
        : null,
    status: (LINGO_STATUSES.includes(status) ? status : 'waiting') as LingoBattle['status'],
    wordLength:
      Math.round(num(r, 'word_length', 'wordLength')) || info.wordLength,
    maxAttempts:
      Math.round(num(r, 'max_attempts', 'maxAttempts')) || info.maxAttempts,
    createdBy: str(r, 'created_by', 'host_profile_id', 'createdBy'),
    startsAt: nullableStr(r, 'starts_at', 'startsAt'),
    finishedAt: nullableStr(r, 'finished_at', 'finishedAt'),
    winnerProfileId: nullableStr(r, 'winner_profile_id', 'winnerProfileId'),
    expiresAt: nullableStr(r, 'expires_at', 'expiresAt'),
    createdAt: nullableStr(r, 'created_at', 'createdAt'),
  };
}

export function normalizeLingoPlayer(value: unknown): LingoPlayer {
  const r = asRecord(value);
  const status = str(r, 'status');
  const player: LingoPlayer = {
    battleId: str(r, 'battle_id', 'battleId'),
    profileId: str(r, 'profile_id', 'profileId'),
    slot: Math.round(num(r, 'slot')),
    isHost: r.is_host === true || r.isHost === true,
    ready: r.ready === true,
    status: (LINGO_PLAYER_STATUSES.includes(status)
      ? status
      : 'joined') as LingoPlayer['status'],
    attemptsUsed: Math.max(0, Math.round(num(r, 'attempts_used', 'attemptsUsed'))),
    hintsUsed: Math.max(0, Math.round(num(r, 'hints_used', 'hintsUsed'))),
    solved: r.solved === true,
    finishedAt: nullableStr(r, 'finished_at', 'finishedAt'),
    rank: normalizeRank(r.rank),
  };
  const displayName = str(r, 'display_name', 'displayName');
  if (displayName) player.displayName = sanitizeDisplayName(displayName);
  if (typeof r.avatar === 'string' && r.avatar) player.avatar = safeAvatar(r.avatar);
  return player;
}

export function normalizeLingoGuess(value: unknown): LingoGuessInfo | null {
  const r = asRecord(value);
  const guess = str(r, 'guess');
  const pattern = str(r, 'pattern');
  if (!guess || !/^[GYX]+$/.test(pattern) || pattern.length !== guess.length) {
    return null;
  }
  return { guess, pattern };
}

export function normalizeLingoState(value: unknown): LingoBattleState {
  const r = asRecord(value);
  const battle = normalizeLingoBattle(r.battle ?? value);
  const players = (Array.isArray(r.players) ? r.players : [])
    .map((row) => normalizeLingoPlayer(row))
    .sort((a, b) => a.slot - b.slot);
  const myGuesses = (Array.isArray(r.my_guesses ?? r.myGuesses)
    ? ((r.my_guesses ?? r.myGuesses) as unknown[])
    : []
  )
    .map((row) => normalizeLingoGuess(row))
    .filter((guess): guess is LingoGuessInfo => guess !== null);
  return {
    battle,
    players,
    myGuesses,
    categoryEmoji: nullableStr(r, 'category_emoji', 'categoryEmoji'),
    // The given first letter is an intended reveal in the
    // first-letter variants; never trust one in classic.
    firstLetter: (() => {
      if (battle.variant === 'classic') return null;
      const letter = nullableStr(r, 'first_letter', 'firstLetter');
      return letter !== null && /^[Α-Ω]$/.test(letter) ? letter : null;
    })(),
    myHints: (Array.isArray(r.my_hints ?? r.myHints)
      ? ((r.my_hints ?? r.myHints) as unknown[])
      : []
    ).flatMap((row) => {
      const hint = asRecord(row);
      const position = Math.round(num(hint, 'position'));
      const letter = str(hint, 'letter');
      return /^[Α-Ω]$/.test(letter) && position >= 0 && position < battle.wordLength
        ? [{ position, letter }]
        : [];
    }),
    // Anti-leak: only trust a revealed word once the battle finished,
    // even if a buggy/old payload sent one earlier.
    word:
      battle.status === 'finished'
        ? nullableStr(r, 'word')
        : null,
  };
}

/**
 * Display ordering: server rank, else solved first, then fewest
 * attempts, then earliest finish, then slot. Players who left go
 * last.
 */
export function rankLingoPlayers(players: LingoPlayer[]): LingoPlayer[] {
  return [...players].sort((a, b) => {
    if (a.rank !== null && b.rank !== null) return a.rank - b.rank;
    if (a.rank !== null) return -1;
    if (b.rank !== null) return 1;
    const aLeft = a.status === 'left' ? 1 : 0;
    const bLeft = b.status === 'left' ? 1 : 0;
    if (aLeft !== bLeft) return aLeft - bLeft;
    if (a.solved !== b.solved) return a.solved ? -1 : 1;
    if (a.attemptsUsed !== b.attemptsUsed) {
      return a.attemptsUsed - b.attemptsUsed;
    }
    const aTime = a.finishedAt ? Date.parse(a.finishedAt) : Number.POSITIVE_INFINITY;
    const bTime = b.finishedAt ? Date.parse(b.finishedAt) : Number.POSITIVE_INFINITY;
    if (aTime !== bTime) return aTime - bTime;
    return a.slot - b.slot;
  });
}

async function rpcLingoState(
  fn: string,
  args: Record<string, unknown>,
): Promise<LingoBattleState> {
  const supabase = getSupabase();
  if (!supabase) {
    throw new CloudError('not_configured', 'Οι μάχες δεν είναι διαθέσιμες αυτή τη στιγμή.');
  }
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw error;
  const state = normalizeLingoState(data);
  if (!state.battle.id) {
    throw new CloudError('server_error', 'Κάτι πήγε στραβά με τη μάχη. Δοκίμασε ξανά.');
  }
  return state;
}

export function createLingoBattle(
  difficulty: LingoDifficulty,
  variant: LingoVariant = 'classic',
  hardMode = false,
): Promise<LingoBattleState> {
  return rpcLingoState('create_lingo_battle', {
    p_difficulty: difficulty,
    p_variant: variant,
    p_hard_mode: hardMode,
  });
}

export function joinLingoBattle(code: string): Promise<LingoBattleState> {
  return rpcLingoState('join_lingo_battle', { p_code: normalizeCode(code) });
}

export function setLingoReady(
  battleId: string,
  ready: boolean,
): Promise<LingoBattleState> {
  return rpcLingoState('set_lingo_ready', { p_battle_id: battleId, p_ready: ready });
}

export function getLingoBattleState(battleId: string): Promise<LingoBattleState> {
  return rpcLingoState('get_lingo_battle_state', { p_battle_id: battleId });
}

export function submitLingoGuess(
  battleId: string,
  guess: string,
): Promise<LingoBattleState> {
  return rpcLingoState('submit_lingo_guess', {
    p_battle_id: battleId,
    p_guess: guess,
  });
}

export function leaveLingoBattle(battleId: string): Promise<LingoBattleState> {
  return rpcLingoState('leave_lingo_battle', { p_battle_id: battleId });
}

export function rematchLingoBattle(battleId: string): Promise<LingoBattleState> {
  return rpcLingoState('rematch_lingo_battle', { p_battle_id: battleId });
}

export function expireLingoBattle(battleId: string): Promise<LingoBattleState> {
  return rpcLingoState('expire_lingo_battle', { p_battle_id: battleId });
}

/** Decorates players with names/avatars from the family profile list. */
export async function decorateLingoPlayers(state: LingoBattleState): Promise<void> {
  const familyId = state.battle.familyId;
  if (!familyId || state.players.every((player) => player.displayName)) return;
  try {
    const profiles = await fetchFamilyProfiles(familyId);
    const byId = new Map<string, Profile>(profiles.map((profile) => [profile.id, profile]));
    for (const player of state.players) {
      const profile = byId.get(player.profileId);
      if (profile) {
        player.displayName = profile.displayName;
        player.avatar = profile.avatar;
      }
    }
  } catch {
    // Names are cosmetic; the battle itself must not fail over them.
  }
}

/** Realtime on battle/players; caller also polls as fallback. */
export function subscribeLingoBattle(battleId: string, onChange: () => void): () => void {
  const supabase = getSupabase();
  if (!supabase) return () => undefined;
  const channel = supabase
    .channel(`lingo-battle-${battleId}`)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'lingo_battles', filter: `id=eq.${battleId}` },
      () => onChange(),
    )
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'lingo_players',
        filter: `battle_id=eq.${battleId}`,
      },
      () => onChange(),
    )
    .subscribe();
  return () => {
    void supabase.removeChannel(channel);
  };
}

/** Shareable link that carries the lingo battle code in ?lingo=CODE. */
export function lingoShareUrl(baseUrl: string, code: string): string {
  try {
    const url = new URL(baseUrl);
    url.searchParams.set('lingo', normalizeCode(code));
    return url.toString();
  } catch {
    const separator = baseUrl.includes('?') ? '&' : '?';
    return `${baseUrl}${separator}lingo=${encodeURIComponent(normalizeCode(code))}`;
  }
}

// --- Pending / active lingo battle remembered on this device ------------

const PENDING_LINGO_KEY = 'triades-pending-lingo-code';
const ACTIVE_LINGO_KEY = 'triades-active-lingo-battle';

function storageGet(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function storageSet(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Private mode etc.; the battle still works for this session.
  }
}

export function pendingLingoCode(): string {
  return normalizeCode(storageGet(PENDING_LINGO_KEY) ?? '');
}

export function setPendingLingoCode(code: string | null): void {
  const normalized = code ? normalizeCode(code) : '';
  storageSet(PENDING_LINGO_KEY, normalized || null);
}

export interface ActiveLingoRef {
  battleId: string;
  code: string;
  profileId: string;
}

export function activeLingoRef(): ActiveLingoRef | null {
  try {
    const raw = storageGet(ACTIVE_LINGO_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ActiveLingoRef>;
    if (!parsed.battleId || !parsed.profileId) return null;
    return {
      battleId: parsed.battleId,
      code: normalizeCode(parsed.code ?? ''),
      profileId: parsed.profileId,
    };
  } catch {
    return null;
  }
}

export function setActiveLingoRef(ref: ActiveLingoRef | null): void {
  storageSet(ACTIVE_LINGO_KEY, ref ? JSON.stringify(ref) : null);
}

/** 💡 Kids battle hint: server reveals one letter position. */
export function useLingoHint(battleId: string): Promise<LingoBattleState> {
  return rpcLingoState('use_lingo_hint', { p_battle_id: battleId });
}
