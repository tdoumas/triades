import { fetchFamilyProfiles } from './auth';
import { CloudError, getSupabase } from './client';
import { normalizeBattle, normalizeBattlePlayer, normalizeCode } from './helpers';
import type { Battle, BattlePlayer, BattleState, Profile } from './types';

/** RPCs may return a single row object or a one-element array depending on
 * how the function is declared; accept both. */
function unwrapBattle(data: unknown): Battle {
  const wrapped =
    data && typeof data === 'object' && !Array.isArray(data) && 'battle' in data
      ? (data as { battle?: unknown }).battle
      : data;
  const row = Array.isArray(wrapped) ? wrapped[0] : wrapped;
  const battle = normalizeBattle(row);
  if (!battle.id) {
    throw new CloudError('server_error', 'Κάτι πήγε στραβά με τη μάχη. Δοκίμασε ξανά.');
  }
  return battle;
}

async function rpcBattle(
  fn: string,
  args: Record<string, unknown>,
): Promise<Battle> {
  const supabase = getSupabase();
  if (!supabase) {
    throw new CloudError('not_configured', 'Οι μάχες δεν είναι διαθέσιμες αυτή τη στιγμή.');
  }
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw error;
  return unwrapBattle(data);
}

export function createBattle(level: number): Promise<Battle> {
  const clamped = Math.min(30, Math.max(1, Math.round(level)));
  return rpcBattle('create_battle', { p_level: clamped });
}

export function joinBattle(code: string): Promise<Battle> {
  return rpcBattle('join_battle', { p_code: normalizeCode(code) });
}

export function setBattleReady(battleId: string, ready: boolean): Promise<Battle> {
  return rpcBattle('set_battle_ready', { p_battle_id: battleId, p_ready: ready });
}

export async function updateBattleProgress(
  battleId: string,
  progress: {
    tilesCleared: number;
    tilesRemaining: number;
    score: number;
    moves: number;
  },
): Promise<void> {
  const supabase = getSupabase();
  if (!supabase) return;
  const { error } = await supabase.rpc('update_battle_progress', {
    p_battle_id: battleId,
    p_tiles_cleared: progress.tilesCleared,
    p_tiles_remaining: progress.tilesRemaining,
    p_score: progress.score,
    p_moves: progress.moves,
  });
  if (error) throw error;
}

export function finishBattle(
  battleId: string,
  result: { score: number; moves: number; tilesCleared: number; tilesRemaining: number },
): Promise<Battle> {
  return rpcBattle('finish_battle', {
    p_battle_id: battleId,
    p_score: result.score,
    p_moves: result.moves,
    p_tiles_cleared: result.tilesCleared,
    p_tiles_remaining: result.tilesRemaining,
  });
}

export function failBattle(
  battleId: string,
  result: { score: number; moves: number; tilesCleared: number; tilesRemaining: number },
): Promise<Battle> {
  return rpcBattle('fail_battle', {
    p_battle_id: battleId,
    p_score: result.score,
    p_moves: result.moves,
    p_tiles_cleared: result.tilesCleared,
    p_tiles_remaining: result.tilesRemaining,
  });
}

export function leaveBattle(battleId: string): Promise<Battle> {
  return rpcBattle('leave_battle', { p_battle_id: battleId });
}

export function rematchBattle(battleId: string): Promise<Battle> {
  return rpcBattle('rematch_battle', { p_battle_id: battleId });
}

/**
 * Fetches the battle plus its players, decorating players with profile
 * names/avatars from the family list. Returns null when the battle no
 * longer exists or is not visible to this profile.
 */
export async function fetchBattleState(
  battleId: string,
  familyId?: string,
): Promise<BattleState | null> {
  const supabase = getSupabase();
  if (!supabase) return null;
  const { data: battleRow, error: battleError } = await supabase
    .from('battles')
    .select(
      'id,family_id,code,level,seed,status,created_by,starts_at,finished_at,winner_profile_id,expires_at,created_at',
    )
    .eq('id', battleId)
    .maybeSingle();
  if (battleError) throw battleError;
  if (!battleRow) return null;
  const battle = normalizeBattle(battleRow);
  const playerColumns =
    'battle_id,profile_id,slot,ready,status,tiles_cleared,tiles_remaining,score,moves,elapsed_ms,finished_at,rank';
  let playerRows: unknown[] | null = null;
  let playersError: unknown = null;
  {
    const result = await supabase
      .from('battle_players')
      .select(playerColumns)
      .eq('battle_id', battleId)
      .order('slot', { ascending: true });
    playerRows = result.data;
    playersError = result.error;
  }
  if (playersError) {
    // Older backend without the rank column yet.
    const result = await supabase
      .from('battle_players')
      .select(playerColumns.replace(',rank', ''))
      .eq('battle_id', battleId)
      .order('slot', { ascending: true });
    playerRows = result.data;
    playersError = result.error;
  }
  if (playersError) throw playersError;
  const players = (playerRows ?? []).map((row) => normalizeBattlePlayer(row));
  await decoratePlayers(players, familyId ?? battle.familyId);
  return { battle, players };
}

async function decoratePlayers(players: BattlePlayer[], familyId: string): Promise<void> {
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

/**
 * Realtime subscription on the battle row and its player rows. The caller
 * also polls every few seconds as a fallback, so a dropped websocket only
 * delays updates slightly. Returns an unsubscribe function.
 */
export function subscribeBattle(battleId: string, onChange: () => void): () => void {
  const supabase = getSupabase();
  if (!supabase) return () => undefined;
  const channel = supabase
    .channel(`battle-${battleId}`)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'battles', filter: `id=eq.${battleId}` },
      () => onChange(),
    )
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'battle_players',
        filter: `battle_id=eq.${battleId}`,
      },
      () => onChange(),
    )
    .subscribe();
  return () => {
    void supabase.removeChannel(channel);
  };
}
