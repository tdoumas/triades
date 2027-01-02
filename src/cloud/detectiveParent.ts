import {
  defaultDetectiveState,
  normalizeDetectiveState,
  type DetectiveState,
} from '../detective/engine';
import { fetchFamilyProfiles } from './auth';
import { getSupabase } from './client';
import type { Profile } from './types';

/**
 * Shared progress report data for «Ο Φάκελος του Αγνώστου»: progress
 * rows are family-readable, so a parent profile can read every family
 * member's detective state for the report. Read-only — no RPC needed.
 * A missing detective column (migration not applied yet) reads as
 * empty state rather than breaking the report.
 */

export interface DetectiveFamilyEntry {
  profile: Profile;
  state: DetectiveState;
}

export async function fetchDetectiveFamily(
  familyId: string,
): Promise<DetectiveFamilyEntry[]> {
  const supabase = getSupabase();
  const profiles = await fetchFamilyProfiles(familyId);
  if (!supabase) {
    return profiles.map((profile) => ({ profile, state: defaultDetectiveState() }));
  }
  const { data, error } = await supabase
    .from('progress')
    .select('profile_id,detective')
    .eq('family_id', familyId);
  const byProfile = new Map<string, DetectiveState>();
  if (!error && Array.isArray(data)) {
    for (const row of data as Array<Record<string, unknown>>) {
      if (typeof row.profile_id === 'string') {
        byProfile.set(row.profile_id, normalizeDetectiveState(row.detective));
      }
    }
  }
  return profiles.map((profile) => ({
    profile,
    state: byProfile.get(profile.id) ?? defaultDetectiveState(),
  }));
}
