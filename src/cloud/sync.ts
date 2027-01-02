import type { Progress } from '../storage';
import { getSupabase } from './client';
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

const PROGRESS_COLUMNS =
  'profile_id,family_id,current_level,unlocked_level,best_scores,best_times_ms,theme,sound,vibration,necklace,detective,updated_at';
const PROGRESS_COLUMNS_NO_DETECTIVE =
  'profile_id,family_id,current_level,unlocked_level,best_scores,best_times_ms,theme,sound,vibration,necklace,updated_at';
const PROGRESS_COLUMNS_LEGACY =
  'profile_id,family_id,current_level,unlocked_level,best_scores,best_times_ms,theme,sound,vibration,updated_at';

/** True when the backend has not run a solo-game migration yet, so the
 * client keeps syncing everything else instead of failing outright.
 * Fallback is staged: drop only the newest column first, so an older
 * solo game's sync is not paused while a newer migration is pending. */
function isMissingColumn(
  error: { code?: string; message?: string },
  column: 'necklace' | 'detective',
): boolean {
  if (error.code !== '42703' && error.code !== 'PGRST204') {
    return new RegExp(column).test(error.message ?? '');
  }
  // A schema-cache error may not name the column; treat it as the
  // newest column first and let the staged retry find out.
  return true;
}

export async function fetchCloudProgress(profile: Profile): Promise<Progress | null> {
  const supabase = getSupabase();
  if (!supabase) return null;
  const first = await supabase
    .from('progress')
    .select(PROGRESS_COLUMNS)
    .eq('profile_id', profile.id)
    .maybeSingle();
  if (!first.error) return cloudRowToProgress(first.data);
  if (!isMissingColumn(first.error, 'detective')) throw first.error;
  const second = await supabase
    .from('progress')
    .select(PROGRESS_COLUMNS_NO_DETECTIVE)
    .eq('profile_id', profile.id)
    .maybeSingle();
  if (!second.error) return cloudRowToProgress(second.data);
  if (!isMissingColumn(second.error, 'necklace')) throw second.error;
  const { data, error } = await supabase
    .from('progress')
    .select(PROGRESS_COLUMNS_LEGACY)
    .eq('profile_id', profile.id)
    .maybeSingle();
  if (error) throw error;
  return cloudRowToProgress(data);
}

async function upsertProgressRow(
  profile: Profile,
  progress: Progress,
): Promise<void> {
  const supabase = getSupabase();
  if (!supabase) return;
  const row = progressToCloudRow(profile.id, profile.familyId, progress);
  const { error } = await supabase
    .from('progress')
    .upsert(row, { onConflict: 'profile_id' });
  if (!error) return;
  if (!isMissingColumn(error, 'detective')) throw error;
  const { detective: _detective, ...noDetectiveRow } = row;
  const retry = await supabase
    .from('progress')
    .upsert(noDetectiveRow, { onConflict: 'profile_id' });
  if (!retry.error) return;
  if (!isMissingColumn(retry.error, 'necklace')) throw retry.error;
  const { necklace: _necklace, ...legacyRow } = noDetectiveRow;
  const lastRetry = await supabase
    .from('progress')
    .upsert(legacyRow, { onConflict: 'profile_id' });
  if (lastRetry.error) throw lastRetry.error;
}

/**
 * Writes progress to the cloud, first merging with whatever is already
 * there so another device's further progress is never overwritten:
 * levels/scores take the maximum, best times the minimum, and the
 * settings of the device performing the sync win.
 */
export async function upsertCloudProgress(
  profile: Profile,
  progress: Progress,
): Promise<Progress> {
  const supabase = getSupabase();
  if (!supabase) return progress;
  const existing = await fetchCloudProgress(profile);
  const merged = mergeProgress(progress, existing, 'local');
  await upsertProgressRow(profile, merged);
  return merged;
}

export async function insertScoreEvent(
  profile: Profile,
  event: ScoreEventInput,
): Promise<void> {
  const supabase = getSupabase();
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

async function handleQueuedItem(profile: Profile, item: QueuedItem): Promise<void> {
  if (item.kind === 'progress') {
    await upsertCloudProgress(profile, item.progress);
  } else if (item.kind === 'gameScore') {
    await submitGameScoreRpc(item.event);
  } else {
    await insertScoreEvent(profile, item.event);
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
  const { remaining } = await flushSyncQueue(profile);
  return { remaining };
}

export async function flushSyncQueue(
  profile: Profile,
): Promise<{ sent: number; remaining: number }> {
  return flushQueue(syncQueue(), profile.id, (item) => handleQueuedItem(profile, item));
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
): Promise<{ remaining: number }> {
  syncQueue().enqueue({
    kind: 'score',
    profileId: profile.id,
    familyId: profile.familyId,
    queuedAt: Date.now(),
    event: { ...win, clientEventId: makeClientEventId() },
  });
  queueProgressSync(profile, progress);
  const { remaining } = await flushSyncQueue(profile);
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
 * the local progress is uploaded as-is), writes the merge back, and
 * flushes anything queued offline for this profile.
 */
export async function syncOnLogin(
  profile: Profile,
  localProgress: Progress,
): Promise<LoginSyncResult> {
  const cloud = await fetchCloudProgress(profile);
  const merged = mergeProgress(localProgress, cloud, 'cloud');
  const written = await upsertCloudProgress(profile, merged);
  // upsertCloudProgress merges again with device settings winning; on
  // first login the cloud settings must win, so re-apply them here.
  const progress: Progress =
    cloud === null
      ? written
      : {
          ...written,
          theme: cloud.theme,
          sound: cloud.sound,
          vibration: cloud.vibration,
        };
  if (cloud !== null) {
    // Persist the settings-corrected merge so cloud and device agree.
    await upsertProgressRow(profile, progress);
  }
  const { remaining } = await flushSyncQueue(profile);
  return { progress, cloudExisted: cloud !== null, pending: remaining };
}
