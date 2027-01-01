import {
  defaultNecklaceState,
  normalizeNecklaceState,
  type NecklaceFocus,
  type NecklaceState,
} from '../necklace/engine';
import { fetchFamilyProfiles } from './auth';
import { getSupabase } from './client';
import type { Profile } from './types';

/**
 * Parent view data for «Το Κολιέ της Νεράιδας»: every family profile's
 * necklace state (progress rows are family-readable) and the parent-only
 * focus write, which goes through the set_necklace_focus RPC because
 * progress rows are otherwise own-profile updatable only.
 */

export interface NecklaceFamilyEntry {
  profile: Profile;
  state: NecklaceState;
}

export async function fetchNecklaceFamily(
  familyId: string,
): Promise<NecklaceFamilyEntry[]> {
  const supabase = getSupabase();
  const profiles = await fetchFamilyProfiles(familyId);
  if (!supabase) {
    return profiles.map((profile) => ({ profile, state: defaultNecklaceState() }));
  }
  const { data, error } = await supabase
    .from('progress')
    .select('profile_id,necklace')
    .eq('family_id', familyId);
  const byProfile = new Map<string, NecklaceState>();
  if (!error && Array.isArray(data)) {
    for (const row of data as Array<Record<string, unknown>>) {
      if (typeof row.profile_id === 'string') {
        byProfile.set(row.profile_id, normalizeNecklaceState(row.necklace));
      }
    }
  }
  // A missing necklace column (migration not applied yet) reads as empty
  // state rather than breaking the parent screen.
  return profiles.map((profile) => ({
    profile,
    state: byProfile.get(profile.id) ?? defaultNecklaceState(),
  }));
}

/** Parent-only: set the mission focus for a child profile in the family. */
export async function setNecklaceFocus(
  childProfileId: string,
  focus: NecklaceFocus,
): Promise<void> {
  const supabase = getSupabase();
  if (!supabase) throw new Error('cloud_unavailable');
  const { error } = await supabase.rpc('set_necklace_focus', {
    p_profile_id: childProfileId,
    p_focus: focus,
  });
  if (error) throw error;
}
