import type { SupabaseClient } from '@supabase/supabase-js';
import type { Progress } from '../storage';
import { CloudError, getSupabase } from './client';
import {
  cloudRowToProgress,
  makeClientEventId,
  mergeProgress,
  progressToCloudRow,
} from './helpers';
import {
  submitGameScoreRpc,
  type GameScoreSubmission,
} from './gameScores';
import { flushQueue, SyncQueueStore, type QueuedItem } from './queue';
import type { Profile, ScoreEventInput } from './types';

let queueStore: SyncQueueStore | null = null;

export function syncQueue(): SyncQueueStore {
  if (!queueStore) {
    queueStore = new SyncQueueStore({
      getItem: (key) => {
        try {
          return localStorage.getItem(key);
        } catch {
          return null;
        }
      },
      setItem: (key, value) => {
        try {
          localStorage.setItem(key, value);
        } catch {
          // In-memory only for this session.
        }
      },
    });
  }
  return queueStore;
}

export function pendingSyncCount(profileId: string): number {
  return syncQueue().list(profileId).length;
}

/**
 * Progress writes use optimistic concurrency: the progress row carries
 * a `version` column bumped by a database trigger on every update.
 * A sync reads the row with its version, merges locally, then writes
 * back conditional on that version still being current. If another
 * device wrote in between, the conditional update matches no row and
 * the sync refetches, re-merges (so the other device's progress is
 * folded in, never overwritten) and retries, up to a bounded number
 * of attempts. Exhausting them throws, so queued changes stay queued
 * instead of being silently dropped.
 */
export const MAX_PROGRESS_SYNC_ATTEMPTS = 4;

/** Which optional solo-game columns the backend actually has:
 * 0 = necklace + detective, 1 = necklace only, 2 = neither. Older
 * backends that have not run a solo-game migration yet keep syncing
 * everything else; the missing game's state simply stays local. */
type ProgressColumnStage = 0 | 1 | 2;

function progressColumns(stage: ProgressColumnStage, withVersion: boolean): string {
  const columns = [
    'profile_id',
    'family_id',
    'current_level',
    'unlocked_level',
    'best_scores',
    'best_times_ms',
    'theme',
    'sound',
    'vibration',
  ];
  if (stage < 2) columns.push('necklace');
  if (stage < 1) columns.push('detective');
  if (withVersion) columns.push('version');
  columns.push('updated_at');
  return columns.join(',');
}

/** True when the backend has not run a solo-game migration yet, so the
 * client keeps syncing everything else instead of failing outright.
 * Fallback is staged: drop only the newest column first, so an older
 * solo game's sync is not paused while a newer migration is pending. */
function isMissingColumn(
  error: { code?: string; message?: string },
  column: 'necklace' | 'detective' | 'version',
): boolean {
  if (error.code !== '42703' && error.code !== 'PGRST204') {
    return new RegExp(column).test(error.message ?? '');
  }
  // A schema-cache error may not name the column; treat it as the
  // newest column first and let the staged retry find out.
  return true;
}

interface FetchedProgressRow {
  exists: boolean;
  progress: Progress | null;
  /** Row version for the conditional write; null when the backend has
   * no version column (writes then fall back to a plain upsert). */
  version: number | null;
  stage: ProgressColumnStage;
}

function parseVersion(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) {
    return Number(value);
  }
  return null;
}

async function fetchProgressRow(
  profile: Profile,
  supabase: SupabaseClient,
): Promise<FetchedProgressRow> {
  let lastError: { code?: string; message?: string } | null = null;
  // Prefer the full column set with version; walk down the staged
  // fallbacks (drop detective, then necklace, then version) while the
  // error looks like a missing column.
  for (const withVersion of [true, false]) {
    for (const stage of [0, 1, 2] as ProgressColumnStage[]) {
      const { data, error } = await supabase
        .from('progress')
        .select(progressColumns(stage, withVersion))
        .eq('profile_id', profile.id)
        .maybeSingle();
      if (!error) {
        const row = (data ?? null) as Record<string, unknown> | null;
        return {
          exists: row !== null,
          progress: cloudRowToProgress(row),
          version: withVersion && row ? parseVersion(row.version) : null,
          stage,
        };
      }
      lastError = error;
      const missing =
        (stage < 1 && isMissingColumn(error, 'detective')) ||
        (stage < 2 && isMissingColumn(error, 'necklace')) ||
        (withVersion && isMissingColumn(error, 'version'));
      if (!missing) throw error;
    }
  }
  throw lastError ?? new Error('progress_fetch_failed');
}

export async function fetchCloudProgress(
  profile: Profile,
  client?: SupabaseClient | null,
): Promise<Progress | null> {
  const supabase = client === undefined ? getSupabase() : client;
  if (!supabase) return null;
  const fetched = await fetchProgressRow(profile, supabase);
  return fetched.progress;
}

function rowForStage(
  profile: Profile,
  progress: Progress,
  stage: ProgressColumnStage,
): Record<string, unknown> {
  const row = progressToCloudRow(profile.id, profile.familyId, progress);
  if (stage >= 1) delete row.detective;
  if (stage >= 2) delete row.necklace;
  return row;
}

/**
 * One write attempt against the fetched row state. Returns true when
 * the merged progress landed, false on a concurrency conflict (the
 * row changed — or appeared — since the fetch), and throws on any
 * other error. Missing-column errors downgrade the column stage and
 * retry the same attempt, mirroring the fetch fallback.
 */
async function writeProgressRow(
  profile: Profile,
  progress: Progress,
  fetched: FetchedProgressRow,
  supabase: SupabaseClient,
): Promise<boolean> {
  for (let stage = fetched.stage; stage <= 2; stage++) {
    const row = rowForStage(profile, progress, stage as ProgressColumnStage);
    let error: { code?: string; message?: string } | null = null;
    let conflict = false;
    if (!fetched.exists) {
      const result = await supabase.from('progress').insert(row);
      error = result.error;
      // Another device inserted the row first: refetch and merge.
      conflict = error?.code === '23505';
    } else if (fetched.version === null) {
      const result = await supabase
        .from('progress')
        .upsert(row, { onConflict: 'profile_id' });
      error = result.error;
    } else {
      const result = await supabase
        .from('progress')
        .update(row)
        .eq('profile_id', profile.id)
        .eq('version', fetched.version)
        .select('profile_id');
      error = result.error;
      // No row matched the version we read: someone else wrote first.
      conflict = !error && (!Array.isArray(result.data) || result.data.length === 0);
    }
    if (!error) return !conflict;
    if (conflict) return false;
    const missing =
      (stage < 1 && isMissingColumn(error, 'detective')) ||
      (stage < 2 && isMissingColumn(error, 'necklace'));
    if (!missing) throw error;
  }
  return false;
}

interface ProgressSyncOutcome {
  progress: Progress;
  cloudExisted: boolean;
}

async function syncProgressWithRetry(
  profile: Profile,
  localProgress: Progress,
  settingsFrom: 'cloud' | 'local',
  supabase: SupabaseClient,
): Promise<ProgressSyncOutcome> {
  for (let attempt = 1; attempt <= MAX_PROGRESS_SYNC_ATTEMPTS; attempt++) {
    const fetched = await fetchProgressRow(profile, supabase);
    const merged = mergeProgress(localProgress, fetched.progress, settingsFrom);
    const written = await writeProgressRow(profile, merged, fetched, supabase);
    if (written) return { progress: merged, cloudExisted: fetched.exists };
    // Conflict: loop refetches and re-merges, folding in whatever the
    // other device just wrote instead of overwriting it.
  }
  throw new CloudError(
    'sync_conflict',
    'Η πρόοδος άλλαξε ταυτόχρονα σε άλλη συσκευή. Δοκίμασε ξανά σε λίγο.',
  );
}

/**
 * Writes progress to the cloud, first merging with whatever is already
 * there so another device's further progress is never overwritten:
 * levels/scores take the maximum, best times the minimum, and the
 * settings of the device performing the sync win. The write is
 * conditional on the row version that was read (see above).
 */
export async function upsertCloudProgress(
  profile: Profile,
  progress: Progress,
  client?: SupabaseClient | null,
): Promise<Progress> {
  const supabase = client === undefined ? getSupabase() : client;
  if (!supabase) return progress;
  const outcome = await syncProgressWithRetry(profile, progress, 'local', supabase);
  return outcome.progress;
}

export async function insertScoreEvent(
  profile: Profile,
  event: ScoreEventInput,
  client?: SupabaseClient | null,
): Promise<void> {
  const supabase = client === undefined ? getSupabase() : client;
  if (!supabase) return;
  const { error } = await supabase.from('score_events').insert({
    profile_id: profile.id,
    family_id: profile.familyId,
    level: event.level,
    score: event.score,
    elapsed_ms: event.elapsedMs,
    moves: event.moves,
    client_event_id: event.clientEventId,
  });
  // 23505 = unique violation: this client_event_id was already recorded,
  // which is exactly the idempotency we want on retries.
  if (error && error.code !== '23505') throw error;
}

async function handleQueuedItem(
  profile: Profile,
  item: QueuedItem,
  client?: SupabaseClient | null,
): Promise<void> {
  if (item.kind === 'progress') {
    await upsertCloudProgress(profile, item.progress, client);
  } else if (item.kind === 'gameScore') {
    await submitGameScoreRpc(item.event, client);
  } else {
    await insertScoreEvent(profile, item.event, client);
  }
}

/**
 * Records one finished run for the per-game family leaderboard: queues
 * it (idempotent client_event_id, deterministic for battles) and tries
 * to flush immediately. Offline it stays queued and flushes on the
 * next login/online event, exactly like solo score events.
 */
export async function recordGameScore(
  profile: Profile,
  submission: GameScoreSubmission,
  client?: SupabaseClient | null,
): Promise<{ remaining: number }> {
  syncQueue().enqueue({
    kind: 'gameScore',
    profileId: profile.id,
    familyId: profile.familyId,
    queuedAt: Date.now(),
    event: {
      game: submission.game,
      difficulty: submission.difficulty,
      score: Math.max(0, Math.round(submission.score)),
      won: submission.won,
      clientEventId: submission.clientEventId ?? makeClientEventId(),
    },
  });
  const { remaining } = await flushSyncQueue(profile, client);
  return { remaining };
}

interface FlushInFlight {
  promise: Promise<{ sent: number; remaining: number }>;
  /** Set when another flush is requested while one is running: items
   * enqueued after the running flush took its snapshot must still be
   * flushed by the same flight instead of waiting for the next login. */
  rerun: boolean;
}

const flushesInFlight = new Map<string, FlushInFlight>();

/**
 * Flushes the offline queue for one profile, single-flight: concurrent
 * callers (a solo win landing while a login flush runs, say) join the
 * running flush and flag a rerun pass, so items they just enqueued are
 * picked up by that flight rather than left behind.
 */
export function flushSyncQueue(
  profile: Profile,
  client?: SupabaseClient | null,
): Promise<{ sent: number; remaining: number }> {
  const existing = flushesInFlight.get(profile.id);
  if (existing) {
    existing.rerun = true;
    return existing.promise;
  }
  const entry: FlushInFlight = {
    rerun: false,
    promise: Promise.resolve({ sent: 0, remaining: 0 }),
  };
  // Register before starting so a flush requested re-entrantly from a
  // queue handler joins this flight instead of starting a second one.
  flushesInFlight.set(profile.id, entry);
  entry.promise = (async () => {
    let sent = 0;
    let remaining = pendingSyncCount(profile.id);
    try {
      for (;;) {
        const result = await flushQueue(syncQueue(), profile.id, (item) =>
          handleQueuedItem(profile, item, client),
        );
        sent += result.sent;
        remaining = result.remaining;
        if (!entry.rerun) break;
        entry.rerun = false;
      }
      return { sent, remaining };
    } finally {
      // No await between the rerun check above and removing the
      // entry, so a flush requested after this point starts a
      // fresh flight instead of joining a finished one.
      if (flushesInFlight.get(profile.id) === entry) {
        flushesInFlight.delete(profile.id);
      }
    }
  })();
  return entry.promise;
}

export function queueProgressSync(profile: Profile, progress: Progress): void {
  syncQueue().enqueue({
    kind: 'progress',
    profileId: profile.id,
    familyId: profile.familyId,
    progress: JSON.parse(JSON.stringify(progress)) as Progress,
    queuedAt: Date.now(),
  });
}

export interface SoloWinEvent {
  level: number;
  score: number;
  elapsedMs: number;
  moves: number;
}

/**
 * Records a solo win: queues the score event (idempotent) and the new
 * progress snapshot, then tries to flush immediately. Offline, both stay
 * queued and flush on the next login/online event. Battle results never
 * go through here, so they never add to the solo total.
 */
export async function recordSoloWin(
  profile: Profile,
  progress: Progress,
  win: SoloWinEvent,
  client?: SupabaseClient | null,
): Promise<{ remaining: number }> {
  syncQueue().enqueue({
    kind: 'score',
    profileId: profile.id,
    familyId: profile.familyId,
    queuedAt: Date.now(),
    event: { ...win, clientEventId: makeClientEventId() },
  });
  queueProgressSync(profile, progress);
  const { remaining } = await flushSyncQueue(profile, client);
  return { remaining };
}

export interface LoginSyncResult {
  progress: Progress;
  cloudExisted: boolean;
  pending: number;
}

/**
 * First sync after sign-in: merges guest/device progress with the cloud
 * copy (cloud settings win when a cloud copy already existed, otherwise
 * the local progress is uploaded as-is) in one version-conditional
 * write, then flushes anything queued offline for this profile.
 */
export async function syncOnLogin(
  profile: Profile,
  localProgress: Progress,
  client?: SupabaseClient | null,
): Promise<LoginSyncResult> {
  const supabase = client === undefined ? getSupabase() : client;
  if (!supabase) {
    const { remaining } = await flushSyncQueue(profile, client);
    return { progress: localProgress, cloudExisted: false, pending: remaining };
  }
  const outcome = await syncProgressWithRetry(profile, localProgress, 'cloud', supabase);
  const { remaining } = await flushSyncQueue(profile, client);
  return {
    progress: outcome.progress,
    cloudExisted: outcome.cloudExisted,
    pending: remaining,
  };
}
