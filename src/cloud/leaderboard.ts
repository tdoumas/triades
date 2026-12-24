import { getSupabase } from './client';
import { normalizeLeaderboardRow, sortLeaderboard } from './helpers';
import type { LeaderboardRow } from './types';

/** Private family leaderboard via RPC; row-level security/the function
 * scope it to the signed-in profile's family only. */
export async function fetchLeaderboard(): Promise<LeaderboardRow[]> {
  const supabase = getSupabase();
  if (!supabase) return [];
  const { data, error } = await supabase.rpc('get_family_leaderboard');
  if (error) throw error;
  const rows = Array.isArray(data) ? data : data ? [data] : [];
  return sortLeaderboard(rows.map((row) => normalizeLeaderboardRow(row)));
}
