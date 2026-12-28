import {
  isSolitaireDifficulty,
  type SolitaireDifficulty,
} from '../solitaire/engine';
import { fetchFamilyProfiles } from './auth';
import { CloudError, getSupabase } from './client';
import { normalizeCode, normalizeRank, safeAvatar, sanitizeDisplayName } from './helpers';
import type {
  Profile,
  SolitaireBattle,
  SolitaireBattleState,
  SolitairePlayer,
} from './types';

/**
 * «🃏 Πασιέντζα» family battles: 2–4 players, same seeded deal for
 * everyone (src/solitaire/engine.ts createSolitaireGame), host-chosen
 * difficulty. The seed is server-secret until the countdown starts —
 * it lives in solitaire_secrets (no client policies) and only appears
 * in RPC state payloads from countdown on. Score/foundation count are
 * client-reported within the family trust model; the server ranks a
 * winner (52 foundation cards) first, then foundation count, then
 * score. All RPCs return the uniform { battle, players } state.
 */

const SOLITAIRE_STATUSES = ['waiting', 'countdown', 'playing', 'finished', 'cancelled', 'expired'];
const SOLITAIRE_PLAYER_STATUSES = ['joined', 'ready', 'playing', 'finished', 'left'];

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

export function normalizeSolitaireBattle(value: unknown): SolitaireBattle {
  const r = asRecord(value);
  const status = str(r, 'status');
  const difficulty = str(r, 'difficulty');
  const seedRaw = r.seed;
  const seed =
    typeof seedRaw === 'number' && Number.isFinite(seedRaw)
      ? Math.max(0, Math.round(seedRaw))
      : typeof seedRaw === 'string' && seedRaw.trim() !== '' && Number.isFinite(Number(seedRaw))
        ? Math.max(0, Math.round(Number(seedRaw)))
        : null;
  return {
    id: str(r, 'id', 'battle_id', 'battleId'),
    familyId: str(r, 'family_id', 'familyId'),
    code: normalizeCode(str(r, 'code')),
    difficulty: isSolitaireDifficulty(difficulty) ? difficulty : 'family',
    seed,
    status: (SOLITAIRE_STATUSES.includes(status)
      ? status
      : 'waiting') as SolitaireBattle['status'],
    createdBy: str(r, 'created_by', 'createdBy'),
    startsAt: nullableStr(r, 'starts_at', 'startsAt'),
    finishedAt: nullableStr(r, 'finished_at', 'finishedAt'),
    winnerProfileId: nullableStr(r, 'winner_profile_id', 'winnerProfileId'),
    expiresAt: nullableStr(r, 'expires_at', 'expiresAt'),
    createdAt: nullableStr(r, 'created_at', 'createdAt'),
  };
}

export function normalizeSolitairePlayer(value: unknown): SolitairePlayer {
  const r = asRecord(value);
  const status = str(r, 'status');
  const elapsed = num(r, 'elapsed_ms', 'elapsedMs');
  const player: SolitairePlayer = {
    battleId: str(r, 'battle_id', 'battleId'),
    profileId: str(r, 'profile_id', 'profileId'),
    slot: Math.round(num(r, 'slot')),
    isHost: r.is_host === true || r.isHost === true,
    ready: r.ready === true,
    status: (SOLITAIRE_PLAYER_STATUSES.includes(status)
      ? status
      : 'joined') as SolitairePlayer['status'],
    score: Math.max(0, Math.round(num(r, 'score'))),
    foundationCount: Math.min(
      52,
      Math.max(0, Math.round(num(r, 'foundation_count', 'foundationCount'))),
    ),
    moves: Math.max(0, Math.round(num(r, 'moves'))),
    won: r.won === true,
    elapsedMs: elapsed > 0 ? Math.round(elapsed) : null,
    finishedAt: nullableStr(r, 'finished_at', 'finishedAt'),
    rank: normalizeRank(r.rank),
  };
  const displayName = str(r, 'display_name', 'displayName');
  if (displayName) player.displayName = sanitizeDisplayName(displayName);
  if (typeof r.avatar === 'string' && r.avatar) player.avatar = safeAvatar(r.avatar);
  return player;
}

export function normalizeSolitaireState(value: unknown): SolitaireBattleState {
  const r = asRecord(value);
  const battle = normalizeSolitaireBattle(r.battle ?? value);
  const players = (Array.isArray(r.players) ? r.players : [])
    .map((row) => normalizeSolitairePlayer(row))
    .sort((a, b) => a.slot - b.slot);
  return { battle, players };
}

/**
 * Display ordering: server rank when assigned; otherwise live —
 * winner first, then foundation cards, then score, then slot.
 * Players who left sink below everyone still in.
 */
export function rankSolitairePlayers(players: SolitairePlayer[]): SolitairePlayer[] {
  return [...players].sort((a, b) => {
    if (a.rank !== null && b.rank !== null && a.rank !== b.rank) return a.rank - b.rank;
    if (a.rank !== null && b.rank === null) return -1;
    if (a.rank === null && b.rank !== null) return 1;
    const aLeft = a.status === 'left' ? 1 : 0;
    const bLeft = b.status === 'left' ? 1 : 0;
    if (aLeft !== bLeft) return aLeft - bLeft;
    if (a.won !== b.won) return a.won ? -1 : 1;
    if (b.foundationCount !== a.foundationCount) {
      return b.foundationCount - a.foundationCount;
    }
    if (b.score !== a.score) return b.score - a.score;
    return a.slot - b.slot;
  });
}

async function rpcSolitaireState(
  fn: string,
  args: Record<string, unknown>,
): Promise<SolitaireBattleState> {
  const supabase = getSupabase();
  if (!supabase) {
    throw new CloudError('not_configured', 'Οι μάχες δεν είναι διαθέσιμες αυτή τη στιγμή.');
  }
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw error;
  const state = normalizeSolitaireState(data);
  if (!state.battle.id) {
    throw new CloudError('server_error', 'Κάτι πήγε στραβά με τη μάχη. Δοκίμασε ξανά.');
  }
  return state;
}

export function createSolitaireBattle(
  difficulty: SolitaireDifficulty,
): Promise<SolitaireBattleState> {
  return rpcSolitaireState('create_solitaire_battle', { p_difficulty: difficulty });
}

export function joinSolitaireBattle(code: string): Promise<SolitaireBattleState> {
  return rpcSolitaireState('join_solitaire_battle', { p_code: normalizeCode(code) });
}

export function setSolitaireReady(
  battleId: string,
  ready: boolean,
): Promise<SolitaireBattleState> {
  return rpcSolitaireState('set_solitaire_ready', {
    p_battle_id: battleId,
    p_ready: ready,
  });
}

export interface SolitaireProgress {
  score: number;
  foundationCount: number;
  moves: number;
}

export function reportSolitaireProgress(
  battleId: string,
  progress: SolitaireProgress,
): Promise<SolitaireBattleState> {
  return rpcSolitaireState('report_solitaire_progress', {
    p_battle_id: battleId,
    p_score: progress.score,
    p_foundation_count: progress.foundationCount,
    p_moves: progress.moves,
  });
}

/**
 * Caller is done: won (52 foundation cards — finalizes the battle
 * for everyone) or gave up / stuck. Final numbers stand for ranking.
 */
export function finishSolitaireBattle(
  battleId: string,
  progress: SolitaireProgress,
  won: boolean,
): Promise<SolitaireBattleState> {
  return rpcSolitaireState('finish_solitaire_battle', {
    p_battle_id: battleId,
    p_score: progress.score,
    p_foundation_count: progress.foundationCount,
    p_moves: progress.moves,
    p_won: won,
  });
}

export function leaveSolitaireBattle(battleId: string): Promise<SolitaireBattleState> {
  return rpcSolitaireState('leave_solitaire_battle', { p_battle_id: battleId });
}

export function rematchSolitaireBattle(battleId: string): Promise<SolitaireBattleState> {
  return rpcSolitaireState('rematch_solitaire_battle', { p_battle_id: battleId });
}

export function expireSolitaireBattle(battleId: string): Promise<SolitaireBattleState> {
  return rpcSolitaireState('expire_solitaire_battle', { p_battle_id: battleId });
}

/**
 * Fetches battle + players through the state RPC (the seed is masked
 * server-side until countdown), decorating players with names/avatars.
 */
export async function fetchSolitaireBattleState(
  battleId: string,
  familyId?: string,
): Promise<SolitaireBattleState | null> {
  const supabase = getSupabase();
  if (!supabase) return null;
  const { data, error } = await supabase.rpc('get_solitaire_battle_state', {
    p_battle_id: battleId,
  });
  if (error) throw error;
  if (!data) return null;
  const state = normalizeSolitaireState(data);
  if (!state.battle.id) return null;
  await decorateSolitairePlayers(state.players, familyId ?? state.battle.familyId);
  return state;
}

async function decorateSolitairePlayers(
  players: SolitairePlayer[],
  familyId: string,
): Promise<void> {
  if (!familyId || players.every((player) => player.displayName)) return;
  try {
    const profiles = await fetchFamilyProfiles(familyId);
    const byId = new Map<string, Profile>(profiles.map((profile) => [profile.id, profile]));
    for (const player of players) {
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
export function subscribeSolitaireBattle(
  battleId: string,
  onChange: () => void,
): () => void {
  const supabase = getSupabase();
  if (!supabase) return () => undefined;
  const channel = supabase
    .channel(`solitaire-battle-${battleId}`)
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'solitaire_battles',
        filter: `id=eq.${battleId}`,
      },
      () => onChange(),
    )
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'solitaire_players',
        filter: `battle_id=eq.${battleId}`,
      },
      () => onChange(),
    )
    .subscribe();
  return () => {
    void supabase.removeChannel(channel);
  };
}

/** Shareable link that carries the battle code in ?pasientza=CODE. */
export function solitaireShareUrl(baseUrl: string, code: string): string {
  try {
    const url = new URL(baseUrl);
    url.searchParams.set('pasientza', normalizeCode(code));
    return url.toString();
  } catch {
    const separator = baseUrl.includes('?') ? '&' : '?';
    return `${baseUrl}${separator}pasientza=${encodeURIComponent(normalizeCode(code))}`;
  }
}

// --- Pending / active solitaire battle remembered on this device -------

const PENDING_SOLITAIRE_KEY = 'triades-pending-solitaire-code';
const ACTIVE_SOLITAIRE_KEY = 'triades-active-solitaire-battle';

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

export function pendingSolitaireCode(): string {
  return normalizeCode(storageGet(PENDING_SOLITAIRE_KEY) ?? '');
}

export function setPendingSolitaireCode(code: string | null): void {
  const normalized = code ? normalizeCode(code) : '';
  storageSet(PENDING_SOLITAIRE_KEY, normalized || null);
}

export interface ActiveSolitaireRef {
  battleId: string;
  code: string;
  profileId: string;
}

export function activeSolitaireRef(): ActiveSolitaireRef | null {
  try {
    const raw = storageGet(ACTIVE_SOLITAIRE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ActiveSolitaireRef>;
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

export function setActiveSolitaireRef(ref: ActiveSolitaireRef | null): void {
  storageSet(ACTIVE_SOLITAIRE_KEY, ref ? JSON.stringify(ref) : null);
}
