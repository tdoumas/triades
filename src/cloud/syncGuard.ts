import type { Progress } from '../storage';
import { mergeProgress } from './helpers';

/**
 * Race guards for profile syncs.
 *
 * A sync is asynchronous and the user can switch profile, sign out or
 * sign in as someone else while it runs. Every such transition bumps
 * the generation; a sync captures the generation (and profile) it
 * started under and may only apply its result to the UI while that
 * generation is still current. A stale result is still merged into
 * the original profile's local snapshot, so no progress is lost — it
 * just never lands on the new profile's screen.
 */
export class ProfileGeneration {
  private value = 0;

  current(): number {
    return this.value;
  }

  /** Invalidates every sync started under earlier generations. */
  bump(): number {
    this.value += 1;
    return this.value;
  }

  isCurrent(generation: number): boolean {
    return generation === this.value;
  }
}

/**
 * Single-flight runner keyed by an arbitrary string (profile +
 * generation): concurrent callers with the same key join the running
 * task instead of starting a second one, and the key is released as
 * soon as the task settles, success or failure.
 */
export class SingleFlight<T> {
  private readonly inFlight = new Map<string, Promise<T>>();

  run(key: string, task: () => Promise<T>): Promise<T> {
    const existing = this.inFlight.get(key);
    if (existing) return existing;
    const holder: { promise: Promise<T> | null } = { promise: null };
    holder.promise = (async () => {
      try {
        return await task();
      } finally {
        if (this.inFlight.get(key) === holder.promise) {
          this.inFlight.delete(key);
        }
      }
    })();
    this.inFlight.set(key, holder.promise);
    return holder.promise;
  }

  get size(): number {
    return this.inFlight.size;
  }
}

function sameProgress(a: Progress, b: Progress): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Folds a finished sync result into the local progress that is current
 * *now*. If local progress did not move while the sync ran, the synced
 * result applies as-is (cloud settings included). If it did move —
 * the player kept playing, or changed a setting — the two are merged
 * so earned progress never rewinds, and a setting changed locally
 * during the sync wins over the synced one. Music is per-device and
 * always comes from the current local copy.
 */
export function mergeSyncResult(
  startLocal: Progress,
  currentLocal: Progress,
  synced: Progress,
): Progress {
  if (sameProgress(startLocal, currentLocal)) {
    return { ...synced, music: currentLocal.music };
  }
  const merged = mergeProgress(currentLocal, synced, 'cloud');
  if (currentLocal.theme !== startLocal.theme) merged.theme = currentLocal.theme;
  if (currentLocal.sound !== startLocal.sound) merged.sound = currentLocal.sound;
  if (currentLocal.vibration !== startLocal.vibration) {
    merged.vibration = currentLocal.vibration;
  }
  return merged;
}

export interface GuardedSyncCompletion {
  /** Whether the captured generation/profile is still the active one. */
  isCurrent(): boolean;
  /** Local progress at the moment the sync started. */
  startLocal: Progress;
  /** Baseline the sync merged from (snapshot or guest progress). */
  baseline: Progress;
  /** The synced progress returned by the cloud sync. */
  synced: Progress;
  /** Live local progress, read at completion time. */
  getLocalProgress(): Progress;
  /** Latest stored snapshot of the profile the sync belongs to. */
  loadSnapshot(): Progress | null;
  saveSnapshot(progress: Progress): void;
  applyProgress(progress: Progress): void;
}

/**
 * Applies a finished sync under the generation guard. The result is
 * always merged into the original profile's snapshot (which may have
 * advanced locally during the sync); it is applied to the UI only
 * when the profile/generation is still current. Returns whether the
 * result was applied.
 */
export function completeGuardedSync(completion: GuardedSyncCompletion): boolean {
  const latestSnapshot = completion.loadSnapshot();
  const snapshotProgress = latestSnapshot
    ? mergeSyncResult(completion.baseline, latestSnapshot, completion.synced)
    : completion.synced;
  if (!completion.isCurrent()) {
    completion.saveSnapshot(snapshotProgress);
    return false;
  }
  const applied = mergeSyncResult(
    completion.startLocal,
    completion.getLocalProgress(),
    snapshotProgress,
  );
  completion.saveSnapshot(applied);
  completion.applyProgress(applied);
  return true;
}
