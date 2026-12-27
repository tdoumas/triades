import { isBlocksDifficulty, type BlocksDifficulty } from '../blocks/engine';
import { fetchFamilyProfiles } from './auth';
import { CloudError, getSupabase } from './client';
import { normalizeCode, normalizeRank, safeAvatar, sanitizeDisplayName } from './helpers';
import type { BlocksBattle, BlocksBattleState, BlocksPlayer, Profile } from './types';

/**
 * «🧱 Μπλοκάκια» family battles: 2–4 players, same seeded piece
 * sequence for everyone (src/blocks/engine.ts pieceAt), host-chosen
 * difficulty. The seed is server-secret until the countdown starts —
 * it lives in blocks_secrets (no client policies) and only appears in
 * RPC state payloads from countdown on. Score/moves are
 * client-reported within the family trust model; the server ranks by
 * score descending at finalize, ties sharing a rank.
 * All RPCs return the uniform { battle, players } state.
 */

const BLOCKS_STATUSES = ['waiting', 'countdown', 'playing', 'finished', 'cancelled', 'expired'];
const BLOCKS_PLAYER_STATUSES = ['joined', 'ready', 'playing', 'finished', 'left'];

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

export function normalizeBlocksBattle(value: unknown): BlocksBattle {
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
    difficulty: isBlocksDifficulty(difficulty) ? difficulty : 'family',
    seed,
    status: (BLOCKS_STATUSES.includes(status)
      ? status
      : 'waiting') as BlocksBattle['status'],
    createdBy: str(r, 'created_by', 'createdBy'),
    startsAt: nullableStr(r, 'starts_at', 'startsAt'),
    finishedAt: nullableStr(r, 'finished_at', 'finishedAt'),
    winnerProfileId: nullableStr(r, 'winner_profile_id', 'winnerProfileId'),
    expiresAt: nullableStr(r, 'expires_at', 'expiresAt'),
    createdAt: nullableStr(r, 'created_at', 'createdAt'),
  };
}

export function normalizeBlocksPlayer(value: unknown): BlocksPlayer {
  const r = asRecord(value);
  const status = str(r, 'status');
  const elapsed = num(r, 'elapsed_ms', 'elapsedMs');
  const player: BlocksPlayer = {
    battleId: str(r, 'battle_id', 'battleId'),
    profileId: str(r, 'profile_id', 'profileId'),
    slot: Math.round(num(r, 'slot')),
    isHost: r.is_host === true || r.isHost === true,
    ready: r.ready === true,
    status: (BLOCKS_PLAYER_STATUSES.includes(status)
      ? status
      : 'joined') as BlocksPlayer['status'],
    score: Math.max(0, Math.round(num(r, 'score'))),
    moves: Math.max(0, Math.round(num(r, 'moves'))),
    unitsCleared: Math.max(0, Math.round(num(r, 'units_cleared', 'unitsCleared'))),
    elapsedMs: elapsed > 0 ? Math.round(elapsed) : null,
    finishedAt: nullableStr(r, 'finished_at', 'finishedAt'),
    rank: normalizeRank(r.rank),
  };
  const displayName = str(r, 'display_name', 'displayName');
  if (displayName) player.displayName = sanitizeDisplayName(displayName);
  if (typeof r.avatar === 'string' && r.avatar) player.avatar = safeAvatar(r.avatar);
  return player;
}

export function normalizeBlocksState(value: unknown): BlocksBattleState {
  const r = asRecord(value);
  const battle = normalizeBlocksBattle(r.battle ?? value);
  const players = (Array.isArray(r.players) ? r.players : [])
    .map((row) => normalizeBlocksPlayer(row))
    .sort((a, b) => a.slot - b.slot);
  return { battle, players };
}

/**
 * Display ordering: server rank when assigned; otherwise live by
 * score descending (finished players keep their final score in the
 * same list), then moves, then slot for stability.
 */
export function rankBlocksPlayers(players: BlocksPlayer[]): BlocksPlayer[] {
  return [...players].sort((a, b) => {
    if (a.rank !== null && b.rank !== null && a.rank !== b.rank) return a.rank - b.rank;
    if (a.rank !== null && b.rank === null) return -1;
    if (a.rank === null && b.rank !== null) return 1;
    if (b.score !== a.score) return b.score - a.score;
    if (a.moves !== b.moves) return a.moves - b.moves;
    return a.slot - b.slot;
  });
}

async function rpcBlocksState(
  fn: string,
  args: Record<string, unknown>,
): Promise<BlocksBattleState> {
  const supabase = getSupabase();
  if (!supabase) {
    throw new CloudError('not_configured', 'Οι μάχες δεν είναι διαθέσιμες αυτή τη στιγμή.');
  }
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw error;
  const state = normalizeBlocksState(data);
  if (!state.battle.id) {
    throw new CloudError('server_error', 'Κάτι πήγε στραβά με τη μάχη. Δοκίμασε ξανά.');
  }
  return state;
}

export function createBlocksBattle(
  difficulty: BlocksDifficulty,
): Promise<BlocksBattleState> {
  return rpcBlocksState('create_blocks_battle', { p_difficulty: difficulty });
}

export function joinBlocksBattle(code: string): Promise<BlocksBattleState> {
  return rpcBlocksState('join_blocks_battle', { p_code: normalizeCode(code) });
}

export function setBlocksReady(
  battleId: string,
  ready: boolean,
): Promise<BlocksBattleState> {
  return rpcBlocksState('set_blocks_ready', { p_battle_id: battleId, p_ready: ready });
}

export interface BlocksProgress {
  score: number;
  moves: number;
  unitsCleared: number;
}

export function reportBlocksProgress(
  battleId: string,
  progress: BlocksProgress,
): Promise<BlocksBattleState> {
  return rpcBlocksState('report_blocks_progress', {
    p_battle_id: battleId,
    p_score: progress.score,
    p_moves: progress.moves,
    p_units_cleared: progress.unitsCleared,
  });
}

/** Game over for the caller: final score stands, ranking at finalize. */
export function finishBlocksBattle(
  battleId: string,
  progress: BlocksProgress,
): Promise<BlocksBattleState> {
  return rpcBlocksState('finish_blocks_battle', {
    p_battle_id: battleId,
    p_score: progress.score,
    p_moves: progress.moves,
    p_units_cleared: progress.unitsCleared,
  });
}

export function leaveBlocksBattle(battleId: string): Promise<BlocksBattleState> {
  return rpcBlocksState('leave_blocks_battle', { p_battle_id: battleId });
}

export function rematchBlocksBattle(battleId: string): Promise<BlocksBattleState> {
  return rpcBlocksState('rematch_blocks_battle', { p_battle_id: battleId });
}

export function expireBlocksBattle(battleId: string): Promise<BlocksBattleState> {
  return rpcBlocksState('expire_blocks_battle', { p_battle_id: battleId });
}

/**
 * Fetches battle + players through the state RPC (the seed is masked
 * server-side until countdown, so a direct table read is not enough),
 * decorating players with names/avatars.
 */
export async function fetchBlocksBattleState(
  battleId: string,
  familyId?: string,
): Promise<BlocksBattleState | null> {
  const supabase = getSupabase();
  if (!supabase) return null;
  const { data, error } = await supabase.rpc('get_blocks_battle_state', {
    p_battle_id: battleId,
  });
  if (error) throw error;
  if (!data) return null;
  const state = normalizeBlocksState(data);
  if (!state.battle.id) return null;
  await decorateBlocksPlayers(state.players, familyId ?? state.battle.familyId);
  return state;
}

async function decorateBlocksPlayers(
  players: BlocksPlayer[],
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
export function subscribeBlocksBattle(battleId: string, onChange: () => void): () => void {
  const supabase = getSupabase();
  if (!supabase) return () => undefined;
  const channel = supabase
    .channel(`blocks-battle-${battleId}`)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'blocks_battles', filter: `id=eq.${battleId}` },
      () => onChange(),
    )
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'blocks_players',
        filter: `battle_id=eq.${battleId}`,
      },
      () => onChange(),
    )
    .subscribe();
  return () => {
    void supabase.removeChannel(channel);
  };
}

/** Shareable link that carries the blocks battle code in ?blocks=CODE. */
export function blocksShareUrl(baseUrl: string, code: string): string {
  try {
    const url = new URL(baseUrl);
    url.searchParams.set('blocks', normalizeCode(code));
    return url.toString();
  } catch {
    const separator = baseUrl.includes('?') ? '&' : '?';
    return `${baseUrl}${separator}blocks=${encodeURIComponent(normalizeCode(code))}`;
  }
}

// --- Pending / active blocks battle remembered on this device ----------

const PENDING_BLOCKS_KEY = 'triades-pending-blocks-code';
const ACTIVE_BLOCKS_KEY = 'triades-active-blocks-battle';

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

export function pendingBlocksCode(): string {
  return normalizeCode(storageGet(PENDING_BLOCKS_KEY) ?? '');
}

export function setPendingBlocksCode(code: string | null): void {
  const normalized = code ? normalizeCode(code) : '';
  storageSet(PENDING_BLOCKS_KEY, normalized || null);
}

export interface ActiveBlocksRef {
  battleId: string;
  code: string;
  profileId: string;
}

export function activeBlocksRef(): ActiveBlocksRef | null {
  try {
    const raw = storageGet(ACTIVE_BLOCKS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ActiveBlocksRef>;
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

export function setActiveBlocksRef(ref: ActiveBlocksRef | null): void {
  storageSet(ACTIVE_BLOCKS_KEY, ref ? JSON.stringify(ref) : null);
}
