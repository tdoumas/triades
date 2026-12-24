import { fetchFamilyProfiles } from './auth';
import { CloudError, getSupabase } from './client';
import { normalizeCode, normalizeRank, safeAvatar, sanitizeDisplayName } from './helpers';
import type {
  ArrowsBattle,
  ArrowsBattleState,
  ArrowsPlayer,
  Profile,
} from './types';

/**
 * «🏹 Βέλη» family battles: 2-4 players race on the same seeded arrow
 * board. Progress (arrows cleared/remaining, hearts, moves) is
 * client-reported within the family trust model, like the tile battle;
 * the server timestamps decide finish order and final ranking.
 * All RPCs return the uniform { battle, players } state.
 */

const ARROWS_STATUSES = ['waiting', 'countdown', 'playing', 'finished', 'cancelled', 'expired'];
const ARROWS_PLAYER_STATUSES = ['joined', 'ready', 'playing', 'finished', 'failed', 'left'];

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

export function normalizeArrowsBattle(value: unknown): ArrowsBattle {
  const r = asRecord(value);
  const status = str(r, 'status');
  return {
    id: str(r, 'id', 'battle_id', 'battleId'),
    familyId: str(r, 'family_id', 'familyId'),
    code: normalizeCode(str(r, 'code')),
    level: Math.min(30, Math.max(1, Math.round(num(r, 'level')) || 1)),
    seed: Math.max(0, Math.round(num(r, 'seed'))),
    totalArrows: Math.max(0, Math.round(num(r, 'total_arrows', 'totalArrows'))),
    status: (ARROWS_STATUSES.includes(status)
      ? status
      : 'waiting') as ArrowsBattle['status'],
    createdBy: str(r, 'created_by', 'createdBy'),
    startsAt: nullableStr(r, 'starts_at', 'startsAt'),
    finishedAt: nullableStr(r, 'finished_at', 'finishedAt'),
    winnerProfileId: nullableStr(r, 'winner_profile_id', 'winnerProfileId'),
    expiresAt: nullableStr(r, 'expires_at', 'expiresAt'),
    createdAt: nullableStr(r, 'created_at', 'createdAt'),
  };
}

export function normalizeArrowsPlayer(value: unknown): ArrowsPlayer {
  const r = asRecord(value);
  const status = str(r, 'status');
  const elapsed = num(r, 'elapsed_ms', 'elapsedMs');
  const player: ArrowsPlayer = {
    battleId: str(r, 'battle_id', 'battleId'),
    profileId: str(r, 'profile_id', 'profileId'),
    slot: Math.round(num(r, 'slot')),
    isHost: r.is_host === true || r.isHost === true,
    ready: r.ready === true,
    status: (ARROWS_PLAYER_STATUSES.includes(status)
      ? status
      : 'joined') as ArrowsPlayer['status'],
    arrowsCleared: Math.max(0, Math.round(num(r, 'arrows_cleared', 'arrowsCleared'))),
    arrowsRemaining: Math.max(0, Math.round(num(r, 'arrows_remaining', 'arrowsRemaining'))),
    hearts: Math.min(3, Math.max(0, Math.round(num(r, 'hearts')))),
    moves: Math.max(0, Math.round(num(r, 'moves'))),
    elapsedMs: elapsed > 0 ? Math.round(elapsed) : null,
    finishedAt: nullableStr(r, 'finished_at', 'finishedAt'),
    rank: normalizeRank(r.rank),
  };
  const displayName = str(r, 'display_name', 'displayName');
  if (displayName) player.displayName = sanitizeDisplayName(displayName);
  if (typeof r.avatar === 'string' && r.avatar) player.avatar = safeAvatar(r.avatar);
  return player;
}

export function normalizeArrowsState(value: unknown): ArrowsBattleState {
  const r = asRecord(value);
  const battle = normalizeArrowsBattle(r.battle ?? value);
  const players = (Array.isArray(r.players) ? r.players : [])
    .map((row) => normalizeArrowsPlayer(row))
    .sort((a, b) => a.slot - b.slot);
  return { battle, players };
}

/**
 * Display ordering: server rank when assigned; otherwise finishers
 * first (by elapsed), then by arrows cleared, hearts and slot.
 */
export function rankArrowsPlayers(players: ArrowsPlayer[]): ArrowsPlayer[] {
  return [...players].sort((a, b) => {
    if (a.rank !== null && b.rank !== null) return a.rank - b.rank;
    if (a.rank !== null) return -1;
    if (b.rank !== null) return 1;
    const aFinished = a.status === 'finished' ? 0 : 1;
    const bFinished = b.status === 'finished' ? 0 : 1;
    if (aFinished !== bFinished) return aFinished - bFinished;
    if (aFinished === 0) {
      const byElapsed = (a.elapsedMs ?? Infinity) - (b.elapsedMs ?? Infinity);
      if (byElapsed !== 0) return byElapsed;
    }
    if (b.arrowsCleared !== a.arrowsCleared) return b.arrowsCleared - a.arrowsCleared;
    if (b.hearts !== a.hearts) return b.hearts - a.hearts;
    return a.slot - b.slot;
  });
}

async function rpcArrowsState(
  fn: string,
  args: Record<string, unknown>,
): Promise<ArrowsBattleState> {
  const supabase = getSupabase();
  if (!supabase) {
    throw new CloudError('not_configured', 'Οι μάχες δεν είναι διαθέσιμες αυτή τη στιγμή.');
  }
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw error;
  const state = normalizeArrowsState(data);
  if (!state.battle.id) {
    throw new CloudError('server_error', 'Κάτι πήγε στραβά με τη μάχη. Δοκίμασε ξανά.');
  }
  return state;
}

export function createArrowsBattle(
  level: number,
  totalArrows: number,
): Promise<ArrowsBattleState> {
  return rpcArrowsState('create_arrows_battle', {
    p_level: Math.min(30, Math.max(1, Math.round(level) || 1)),
    p_total_arrows: Math.max(1, Math.round(totalArrows) || 1),
  });
}

export function joinArrowsBattle(code: string): Promise<ArrowsBattleState> {
  return rpcArrowsState('join_arrows_battle', { p_code: normalizeCode(code) });
}

export function setArrowsReady(
  battleId: string,
  ready: boolean,
): Promise<ArrowsBattleState> {
  return rpcArrowsState('set_arrows_ready', { p_battle_id: battleId, p_ready: ready });
}

export interface ArrowsProgress {
  arrowsCleared: number;
  hearts: number;
  moves: number;
}

export function reportArrowsProgress(
  battleId: string,
  progress: ArrowsProgress,
): Promise<ArrowsBattleState> {
  return rpcArrowsState('report_arrows_progress', {
    p_battle_id: battleId,
    p_arrows_cleared: progress.arrowsCleared,
    p_hearts: progress.hearts,
    p_moves: progress.moves,
  });
}

export function finishArrowsBattle(
  battleId: string,
  progress: ArrowsProgress,
): Promise<ArrowsBattleState> {
  return rpcArrowsState('finish_arrows_battle', {
    p_battle_id: battleId,
    p_arrows_cleared: progress.arrowsCleared,
    p_hearts: progress.hearts,
    p_moves: progress.moves,
  });
}

export function failArrowsBattle(
  battleId: string,
  progress: ArrowsProgress & { arrowsRemaining: number },
): Promise<ArrowsBattleState> {
  return rpcArrowsState('fail_arrows_battle', {
    p_battle_id: battleId,
    p_arrows_cleared: progress.arrowsCleared,
    p_arrows_remaining: progress.arrowsRemaining,
    p_moves: progress.moves,
  });
}

export function leaveArrowsBattle(battleId: string): Promise<ArrowsBattleState> {
  return rpcArrowsState('leave_arrows_battle', { p_battle_id: battleId });
}

export function rematchArrowsBattle(battleId: string): Promise<ArrowsBattleState> {
  return rpcArrowsState('rematch_arrows_battle', { p_battle_id: battleId });
}

export function expireArrowsBattle(battleId: string): Promise<ArrowsBattleState> {
  return rpcArrowsState('expire_arrows_battle', { p_battle_id: battleId });
}

/** Fetches battle + players, decorating players with names/avatars. */
export async function fetchArrowsBattleState(
  battleId: string,
  familyId?: string,
): Promise<ArrowsBattleState | null> {
  const supabase = getSupabase();
  if (!supabase) return null;
  const { data: battleRow, error: battleError } = await supabase
    .from('arrows_battles')
    .select(
      'id,family_id,code,level,seed,total_arrows,status,created_by,starts_at,finished_at,winner_profile_id,expires_at,created_at',
    )
    .eq('id', battleId)
    .maybeSingle();
  if (battleError) throw battleError;
  if (!battleRow) return null;
  const battle = normalizeArrowsBattle(battleRow);
  const { data: playerRows, error: playersError } = await supabase
    .from('arrows_players')
    .select(
      'battle_id,profile_id,slot,is_host,ready,status,arrows_cleared,arrows_remaining,hearts,moves,elapsed_ms,finished_at,rank',
    )
    .eq('battle_id', battleId)
    .order('slot', { ascending: true });
  if (playersError) throw playersError;
  const players = (playerRows ?? []).map((row) => normalizeArrowsPlayer(row));
  await decorateArrowsPlayers(players, familyId ?? battle.familyId);
  return { battle, players };
}

async function decorateArrowsPlayers(
  players: ArrowsPlayer[],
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
export function subscribeArrowsBattle(battleId: string, onChange: () => void): () => void {
  const supabase = getSupabase();
  if (!supabase) return () => undefined;
  const channel = supabase
    .channel(`arrows-battle-${battleId}`)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'arrows_battles', filter: `id=eq.${battleId}` },
      () => onChange(),
    )
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'arrows_players',
        filter: `battle_id=eq.${battleId}`,
      },
      () => onChange(),
    )
    .subscribe();
  return () => {
    void supabase.removeChannel(channel);
  };
}

/** Shareable link that carries the arrows battle code in ?arrows=CODE. */
export function arrowsShareUrl(baseUrl: string, code: string): string {
  try {
    const url = new URL(baseUrl);
    url.searchParams.set('arrows', normalizeCode(code));
    return url.toString();
  } catch {
    const separator = baseUrl.includes('?') ? '&' : '?';
    return `${baseUrl}${separator}arrows=${encodeURIComponent(normalizeCode(code))}`;
  }
}

// --- Pending / active arrows battle remembered on this device ----------

const PENDING_ARROWS_KEY = 'triades-pending-arrows-code';
const ACTIVE_ARROWS_KEY = 'triades-active-arrows-battle';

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

export function pendingArrowsCode(): string {
  return normalizeCode(storageGet(PENDING_ARROWS_KEY) ?? '');
}

export function setPendingArrowsCode(code: string | null): void {
  const normalized = code ? normalizeCode(code) : '';
  storageSet(PENDING_ARROWS_KEY, normalized || null);
}

export interface ActiveArrowsRef {
  battleId: string;
  code: string;
  profileId: string;
}

export function activeArrowsRef(): ActiveArrowsRef | null {
  try {
    const raw = storageGet(ACTIVE_ARROWS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ActiveArrowsRef>;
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

export function setActiveArrowsRef(ref: ActiveArrowsRef | null): void {
  storageSet(ACTIVE_ARROWS_KEY, ref ? JSON.stringify(ref) : null);
}
