import { callFamilyAuth, CloudError, getSupabase } from './client';
import { normalizeCode, normalizeProfile } from './helpers';
import type { FamilySession, Profile } from './types';

/**
 * Local (per-device) cloud bookkeeping.
 *
 * The family code is remembered in localStorage after creating or joining
 * a family so profiles can be listed again for switching on this device
 * without retyping it. Trade-off: anyone with access to this unlocked
 * device/browser profile can see which profiles exist, but they still
 * need each profile's PIN to sign in, and the code can be forgotten from
 * the profile panel. The Supabase session itself is persisted by
 * supabase-js in localStorage as usual for web apps.
 */
const FAMILY_CODE_KEY = 'triades-family-code';
const PROFILE_CACHE_KEY = 'triades-profile-cache';
const PENDING_BATTLE_KEY = 'triades-pending-battle-code';
const ACTIVE_BATTLE_KEY = 'triades-active-battle';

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
    // Private mode etc.; cloud features still work for this session.
  }
}

export function rememberedFamilyCode(): string {
  return normalizeCode(storageGet(FAMILY_CODE_KEY) ?? '');
}

export function rememberFamilyCode(code: string): void {
  const normalized = normalizeCode(code);
  storageSet(FAMILY_CODE_KEY, normalized || null);
}

export function forgetFamilyCode(): void {
  storageSet(FAMILY_CODE_KEY, null);
}

export function pendingBattleCode(): string {
  return normalizeCode(storageGet(PENDING_BATTLE_KEY) ?? '');
}

export function setPendingBattleCode(code: string | null): void {
  const normalized = code ? normalizeCode(code) : '';
  storageSet(PENDING_BATTLE_KEY, normalized || null);
}

export interface ActiveBattleRef {
  battleId: string;
  code: string;
  profileId: string;
}

export function activeBattleRef(): ActiveBattleRef | null {
  try {
    const raw = storageGet(ACTIVE_BATTLE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ActiveBattleRef>;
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

export function setActiveBattleRef(ref: ActiveBattleRef | null): void {
  storageSet(ACTIVE_BATTLE_KEY, ref ? JSON.stringify(ref) : null);
}

function cacheProfile(profile: Profile | null): void {
  storageSet(PROFILE_CACHE_KEY, profile ? JSON.stringify(profile) : null);
}

export function cachedProfile(): Profile | null {
  try {
    const raw = storageGet(PROFILE_CACHE_KEY);
    if (!raw) return null;
    const profile = normalizeProfile(JSON.parse(raw) as unknown);
    return profile.id ? profile : null;
  } catch {
    return null;
  }
}

interface SessionPayload {
  access_token?: string;
  refresh_token?: string;
  expires_at?: number;
  user?: { id?: string };
}

function normalizeSession(payload: SessionPayload | undefined): FamilySession {
  return {
    accessToken: payload?.access_token ?? '',
    refreshToken: payload?.refresh_token ?? '',
    ...(payload?.expires_at !== undefined ? { expiresAt: payload.expires_at } : {}),
    ...(payload?.user?.id ? { userId: payload.user.id } : {}),
  };
}

async function adoptSession(
  profile: Profile,
  sessionPayload: SessionPayload | undefined,
  familyCode?: string,
): Promise<Profile> {
  const session = normalizeSession(sessionPayload);
  const supabase = getSupabase();
  if (!supabase || !session.accessToken || !session.refreshToken) {
    throw new CloudError('server_error', 'Κάτι πήγε στραβά στη σύνδεση. Δοκίμασε ξανά.');
  }
  const { error } = await supabase.auth.setSession({
    access_token: session.accessToken,
    refresh_token: session.refreshToken,
  });
  if (error) {
    throw new CloudError('server_error', 'Κάτι πήγε στραβά στη σύνδεση. Δοκίμασε ξανά.');
  }
  const adopted: Profile = {
    ...profile,
    ...(session.userId ? { authUserId: session.userId } : {}),
  };
  if (familyCode) rememberFamilyCode(familyCode);
  cacheProfile(adopted);
  return adopted;
}

export interface CreateFamilyResult {
  profile: Profile;
  familyCode: string;
}

export async function createFamily(input: {
  displayName: string;
  avatar: string;
  pin: string;
}): Promise<CreateFamilyResult> {
  const data = await callFamilyAuth<{
    family?: { id?: string };
    family_code?: string;
    profile?: unknown;
    session?: SessionPayload;
  }>('create_family', {
    display_name: input.displayName,
    avatar: input.avatar,
    pin: input.pin,
  });
  const profile = normalizeProfile(data.profile);
  if (!profile.familyId && data.family?.id) profile.familyId = data.family.id;
  const familyCode = normalizeCode(data.family_code ?? '');
  const adopted = await adoptSession(profile, data.session, familyCode);
  return { profile: adopted, familyCode };
}

export async function listProfilesForCode(
  familyCode: string,
): Promise<{ familyId: string; profiles: Profile[] }> {
  const data = await callFamilyAuth<{
    family?: { id?: string };
    profiles?: unknown[];
  }>('list_profiles', { family_code: normalizeCode(familyCode) });
  const familyId = data.family?.id ?? '';
  const profiles = (data.profiles ?? []).map((entry) => {
    const profile = normalizeProfile(entry);
    if (!profile.familyId) profile.familyId = familyId;
    return profile;
  });
  return { familyId, profiles };
}

export async function loginWithPin(input: {
  familyCode: string;
  profileId: string;
  pin: string;
}): Promise<Profile> {
  const familyCode = normalizeCode(input.familyCode);
  const data = await callFamilyAuth<{
    family?: { id?: string };
    profile?: unknown;
    session?: SessionPayload;
  }>('login', { family_code: familyCode, profile_id: input.profileId, pin: input.pin });
  const profile = normalizeProfile(data.profile);
  if (!profile.familyId && data.family?.id) profile.familyId = data.family.id;
  return adoptSession(profile, data.session, familyCode);
}

/** Parent-only: adds a child or another parent profile to the family. */
export async function createFamilyProfile(input: {
  displayName: string;
  avatar: string;
  pin: string;
  role: 'child' | 'parent';
}): Promise<Profile> {
  const data = await callFamilyAuth<{ profile?: unknown }>(
    'create_profile',
    {
      display_name: input.displayName,
      avatar: input.avatar,
      pin: input.pin,
      role: input.role,
    },
    { asUser: true },
  );
  return normalizeProfile(data.profile);
}

/** Parent-only: resets another profile's PIN (length by its role). */
export async function resetChildPin(profileId: string, pin: string): Promise<void> {
  await callFamilyAuth<{ profile_id?: string; reset?: boolean }>(
    'reset_pin',
    { profile_id: profileId, pin },
    { asUser: true },
  );
}

/** Parent-only: issues a new family code; the old one stops working. */
export async function regenerateFamilyCode(): Promise<string> {
  const data = await callFamilyAuth<{ family_code?: string }>(
    'regenerate_family_code',
    {},
    { asUser: true },
  );
  const familyCode = normalizeCode(data.family_code ?? '');
  if (familyCode) rememberFamilyCode(familyCode);
  return familyCode;
}

export async function signOut(): Promise<void> {
  const supabase = getSupabase();
  try {
    await supabase?.auth.signOut();
  } catch {
    // Even if the network call fails, clear local state below.
  }
  cacheProfile(null);
  setActiveBattleRef(null);
}

/**
 * Resolves the signed-in profile from the persisted Supabase session.
 * Falls back to the cached profile when the network is unavailable so the
 * UI can still show who is signed in; cloud calls will fail gracefully.
 */
export async function currentProfile(): Promise<Profile | null> {
  const supabase = getSupabase();
  if (!supabase) return null;
  const { data } = await supabase.auth.getSession();
  const userId = data.session?.user.id;
  if (!userId) {
    cacheProfile(null);
    return null;
  }
  const cached = cachedProfile();
  try {
    const { data: row, error } = await supabase
      .from('profiles')
      .select('id,family_id,auth_user_id,role,display_name,avatar')
      .eq('auth_user_id', userId)
      .maybeSingle();
    if (!error && row) {
      const profile = normalizeProfile(row);
      cacheProfile(profile);
      return profile;
    }
  } catch {
    // Offline: use the cache below.
  }
  if (cached && (!cached.authUserId || cached.authUserId === userId)) return cached;
  return null;
}

/** All profiles in the same family (row-level security scoped). */
export async function fetchFamilyProfiles(familyId: string): Promise<Profile[]> {
  const supabase = getSupabase();
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('profiles')
    .select('id,family_id,auth_user_id,role,display_name,avatar')
    .eq('family_id', familyId)
    .order('role', { ascending: true })
    .order('display_name', { ascending: true });
  if (error) throw error;
  return (data ?? []).map((row) => normalizeProfile(row));
}
