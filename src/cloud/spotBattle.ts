import { fetchFamilyProfiles } from './auth';
import { CloudError, getSupabase } from './client';
import { normalizeCode, normalizeRank, safeAvatar, sanitizeDisplayName } from './helpers';
import type {
  Profile,
  SpotBattle,
  SpotBattleState,
  SpotClaim,
  SpotPlayer,
} from './types';

/**
 * «Βρες τη Διαφορά» family battles: 2-4 players, 3 rounds, 5/8/12
 * differences per round (host-chosen difficulty, kept on rematch).
 * Each difference is claimed by exactly one player; the server
 * (claim_spot_difference) arbitrates races. All RPCs return the uniform
 * { battle, players, claims } state; claim additionally returns `claimed`.
 */

export const SPOT_ROUNDS = 3;
export const SPOT_DIFFERENCE_COUNTS = [5, 8, 12] as const;

const SPOT_STATUSES = ['waiting', 'countdown', 'playing', 'finished', 'cancelled', 'expired'];
const SPOT_PLAYER_STATUSES = ['joined', 'ready', 'playing', 'finished', 'left'];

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

export function normalizeSpotBattle(value: unknown): SpotBattle {
  const r = asRecord(value);
  const status = str(r, 'status');
  const rawSeeds = Array.isArray(r.seeds) ? r.seeds : [];
  const seeds = rawSeeds
    .map((seed) => (typeof seed === 'number' ? Math.round(seed) : Number(seed)))
    .filter((seed) => Number.isFinite(seed));
  return {
    id: str(r, 'id', 'battle_id', 'battleId'),
    familyId: str(r, 'family_id', 'familyId'),
    code: normalizeCode(str(r, 'code')),
    seeds,
    status: (SPOT_STATUSES.includes(status) ? status : 'waiting') as SpotBattle['status'],
    currentRound: Math.min(SPOT_ROUNDS, Math.max(1, Math.round(num(r, 'current_round', 'currentRound')) || 1)),
    differenceCount: (SPOT_DIFFERENCE_COUNTS as readonly number[]).includes(
      Math.round(num(r, 'difference_count', 'differenceCount')),
    )
      ? Math.round(num(r, 'difference_count', 'differenceCount'))
      : 5,
    createdBy: str(r, 'created_by', 'createdBy'),
    startsAt: nullableStr(r, 'starts_at', 'startsAt'),
    roundStartsAt: nullableStr(r, 'round_starts_at', 'roundStartsAt'),
    finishedAt: nullableStr(r, 'finished_at', 'finishedAt'),
    winnerProfileId: nullableStr(r, 'winner_profile_id', 'winnerProfileId'),
    expiresAt: nullableStr(r, 'expires_at', 'expiresAt'),
    createdAt: nullableStr(r, 'created_at', 'createdAt'),
  };
}

export function normalizeSpotPlayer(value: unknown): SpotPlayer {
  const r = asRecord(value);
  const status = str(r, 'status');
  const player: SpotPlayer = {
    battleId: str(r, 'battle_id', 'battleId'),
    profileId: str(r, 'profile_id', 'profileId'),
    slot: Math.round(num(r, 'slot')),
    isHost: r.is_host === true || r.isHost === true,
    ready: r.ready === true,
    status: (SPOT_PLAYER_STATUSES.includes(status)
      ? status
      : 'joined') as SpotPlayer['status'],
    score: Math.max(0, Math.round(num(r, 'score'))),
    rank: normalizeRank(r.rank),
  };
  const displayName = str(r, 'display_name', 'displayName');
  if (displayName) player.displayName = sanitizeDisplayName(displayName);
  if (typeof r.avatar === 'string' && r.avatar) player.avatar = safeAvatar(r.avatar);
  return player;
}

export function normalizeSpotClaim(value: unknown): SpotClaim {
  const r = asRecord(value);
  return {
    battleId: str(r, 'battle_id', 'battleId'),
    round: Math.round(num(r, 'round')),
    differenceIndex: Math.round(num(r, 'difference_index', 'differenceIndex')),
    profileId: str(r, 'profile_id', 'profileId'),
    claimedAt: nullableStr(r, 'claimed_at', 'claimedAt'),
  };
}

export function normalizeSpotState(value: unknown): SpotBattleState {
  const r = asRecord(value);
  const battle = normalizeSpotBattle(r.battle ?? value);
  const players = (Array.isArray(r.players) ? r.players : [])
    .map((row) => normalizeSpotPlayer(row))
    .sort((a, b) => a.slot - b.slot);
  const claims = (Array.isArray(r.claims) ? r.claims : []).map((row) =>
    normalizeSpotClaim(row),
  );
  return { battle, players, claims };
}

/** Claims of one round as differenceIndex -> claiming profileId. */
export function claimsForRound(
  claims: SpotClaim[],
  round: number,
): Map<number, string> {
  const map = new Map<number, string>();
  for (const claim of claims) {
    if (claim.round === round) map.set(claim.differenceIndex, claim.profileId);
  }
  return map;
}

async function rpcSpotState(
  fn: string,
  args: Record<string, unknown>,
): Promise<SpotBattleState> {
  const supabase = getSupabase();
  if (!supabase) {
    throw new CloudError('not_configured', 'Οι μάχες δεν είναι διαθέσιμες αυτή τη στιγμή.');
  }
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw error;
  const state = normalizeSpotState(data);
  if (!state.battle.id) {
    throw new CloudError('server_error', 'Κάτι πήγε στραβά με τη μάχη. Δοκίμασε ξανά.');
  }
  return state;
}

export function createSpotBattle(differenceCount = 5): Promise<SpotBattleState> {
  return rpcSpotState('create_spot_battle', { p_difference_count: differenceCount });
}

export function joinSpotBattle(code: string): Promise<SpotBattleState> {
  return rpcSpotState('join_spot_battle', { p_code: normalizeCode(code) });
}

export function setSpotReady(
  battleId: string,
  ready: boolean,
): Promise<SpotBattleState> {
  return rpcSpotState('set_spot_ready', { p_battle_id: battleId, p_ready: ready });
}

export interface SpotClaimResult {
  /** True when this player won the difference; false when someone else
   * claimed it first (or the round had already moved on). */
  claimed: boolean;
  state: SpotBattleState;
}

export async function claimSpotDifference(
  battleId: string,
  round: number,
  differenceIndex: number,
): Promise<SpotClaimResult> {
  const supabase = getSupabase();
  if (!supabase) {
    throw new CloudError('not_configured', 'Οι μάχες δεν είναι διαθέσιμες αυτή τη στιγμή.');
  }
  const { data, error } = await supabase.rpc('claim_spot_difference', {
    p_battle_id: battleId,
    p_round: round,
    p_difference_index: differenceIndex,
  });
  if (error) throw error;
  const record = asRecord(data);
  return { claimed: record.claimed === true, state: normalizeSpotState(data) };
}

export function leaveSpotBattle(battleId: string): Promise<SpotBattleState> {
  return rpcSpotState('leave_spot_battle', { p_battle_id: battleId });
}

export function rematchSpotBattle(battleId: string): Promise<SpotBattleState> {
  return rpcSpotState('rematch_spot_battle', { p_battle_id: battleId });
}

/**
 * Fetches the spot battle plus players and claims, decorating players with
 * profile names/avatars. Returns null when not visible to this profile
 * (e.g. backend migration not applied yet is reported as an error instead,
 * so callers can show a friendly message).
 */
export async function fetchSpotBattleState(
  battleId: string,
  familyId?: string,
): Promise<SpotBattleState | null> {
  const supabase = getSupabase();
  if (!supabase) return null;
  const { data: battleRow, error: battleError } = await supabase
    .from('spot_battles')
    .select(
      'id,family_id,code,seeds,status,current_round,difference_count,created_by,starts_at,round_starts_at,finished_at,winner_profile_id,expires_at,created_at',
    )
    .eq('id', battleId)
    .maybeSingle();
  if (battleError) throw battleError;
  if (!battleRow) return null;
  const battle = normalizeSpotBattle(battleRow);
  const [playersResult, claimsResult] = await Promise.all([
    supabase
      .from('spot_players')
      .select('battle_id,profile_id,slot,is_host,ready,status,score,rank')
      .eq('battle_id', battleId)
      .order('slot', { ascending: true }),
    supabase
      .from('spot_claims')
      .select('battle_id,round,difference_index,profile_id,claimed_at')
      .eq('battle_id', battleId)
      .order('round', { ascending: true })
      .order('difference_index', { ascending: true }),
  ]);
  if (playersResult.error) throw playersResult.error;
  if (claimsResult.error) throw claimsResult.error;
  const players = (playersResult.data ?? []).map((row) => normalizeSpotPlayer(row));
  const claims = (claimsResult.data ?? []).map((row) => normalizeSpotClaim(row));
  await decorateSpotPlayers(players, familyId ?? battle.familyId);
  return { battle, players, claims };
}

async function decorateSpotPlayers(
  players: SpotPlayer[],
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

/** Realtime on battle/players/claims; caller also polls as fallback. */
export function subscribeSpotBattle(battleId: string, onChange: () => void): () => void {
  const supabase = getSupabase();
  if (!supabase) return () => undefined;
  const channel = supabase
    .channel(`spot-battle-${battleId}`)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'spot_battles', filter: `id=eq.${battleId}` },
      () => onChange(),
    )
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'spot_players',
        filter: `battle_id=eq.${battleId}`,
      },
      () => onChange(),
    )
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'spot_claims',
        filter: `battle_id=eq.${battleId}`,
      },
      () => onChange(),
    )
    .subscribe();
  return () => {
    void supabase.removeChannel(channel);
  };
}

/** Shareable link that carries the spot battle code in ?spot=CODE. */
export function spotShareUrl(baseUrl: string, code: string): string {
  try {
    const url = new URL(baseUrl);
    url.searchParams.set('spot', normalizeCode(code));
    return url.toString();
  } catch {
    const separator = baseUrl.includes('?') ? '&' : '?';
    return `${baseUrl}${separator}spot=${encodeURIComponent(normalizeCode(code))}`;
  }
}

// --- Pending / active spot battle remembered on this device -------------

const PENDING_SPOT_KEY = 'triades-pending-spot-code';
const ACTIVE_SPOT_KEY = 'triades-active-spot-battle';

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

export function pendingSpotCode(): string {
  return normalizeCode(storageGet(PENDING_SPOT_KEY) ?? '');
}

export function setPendingSpotCode(code: string | null): void {
  const normalized = code ? normalizeCode(code) : '';
  storageSet(PENDING_SPOT_KEY, normalized || null);
}

export interface ActiveSpotRef {
  battleId: string;
  code: string;
  profileId: string;
}

export function activeSpotRef(): ActiveSpotRef | null {
  try {
    const raw = storageGet(ACTIVE_SPOT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ActiveSpotRef>;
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

export function setActiveSpotRef(ref: ActiveSpotRef | null): void {
  storageSet(ACTIVE_SPOT_KEY, ref ? JSON.stringify(ref) : null);
}
