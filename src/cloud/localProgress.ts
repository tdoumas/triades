import { defaultProgress, normalizeProgress, type Progress } from '../storage';

/**
 * Per-profile local progress snapshots.
 *
 * The game itself keeps one active Progress object. Without snapshots,
 * switching profiles on a shared device would merge the previous
 * profile's local progress into the next profile at sign-in. Snapshots
 * keep each profile's device copy separate, and guest progress is only
 * merged into the first profile that signs in on this device.
 */
const PROFILE_KEY = 'triades-progress-by-profile-v1';
const GUEST_KEY = 'triades-guest-progress-v1';
const GUEST_CLAIMED_KEY = 'triades-guest-progress-claimed-v1';

export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function browserStorage(): KeyValueStorage | null {
  try {
    return localStorage;
  } catch {
    return null;
  }
}

function readJson(storage: KeyValueStorage | null, key: string): unknown {
  if (!storage) return null;
  try {
    const raw = storage.getItem(key);
    return raw ? (JSON.parse(raw) as unknown) : null;
  } catch {
    return null;
  }
}

function writeJson(storage: KeyValueStorage | null, key: string, value: unknown): void {
  if (!storage) return;
  try {
    storage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage may be unavailable; cloud sync remains the source of truth.
  }
}

export function loadProfileSnapshot(
  profileId: string,
  storage: KeyValueStorage | null = browserStorage(),
): Progress | null {
  const all = readJson(storage, PROFILE_KEY);
  if (!all || typeof all !== 'object' || Array.isArray(all)) return null;
  const entry = (all as Record<string, unknown>)[profileId];
  return entry ? normalizeProgress(entry) : null;
}

export function saveProfileSnapshot(
  profileId: string,
  progress: Progress,
  storage: KeyValueStorage | null = browserStorage(),
): void {
  const all = readJson(storage, PROFILE_KEY);
  const map =
    all && typeof all === 'object' && !Array.isArray(all)
      ? { ...(all as Record<string, unknown>) }
      : {};
  map[profileId] = progress;
  writeJson(storage, PROFILE_KEY, map);
}

export function loadGuestSnapshot(
  storage: KeyValueStorage | null = browserStorage(),
): Progress {
  const entry = readJson(storage, GUEST_KEY);
  return entry ? normalizeProgress(entry) : defaultProgress();
}

export function saveGuestSnapshot(
  progress: Progress,
  storage: KeyValueStorage | null = browserStorage(),
): void {
  writeJson(storage, GUEST_KEY, progress);
}

export function guestProgressClaimed(
  storage: KeyValueStorage | null = browserStorage(),
): boolean {
  return readJson(storage, GUEST_CLAIMED_KEY) === true;
}

/** Marks guest progress as merged into a profile and resets the guest
 * copy so later profiles on this device do not inherit it. */
export function claimGuestProgress(
  storage: KeyValueStorage | null = browserStorage(),
): void {
  writeJson(storage, GUEST_CLAIMED_KEY, true);
  saveGuestSnapshot(defaultProgress(), storage);
}
