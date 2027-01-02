import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';
import { defaultProgress, type Progress } from '../storage';
import { progressToCloudRow } from './helpers';
import {
  MAX_PROGRESS_SYNC_ATTEMPTS,
  flushSyncQueue,
  queueProgressSync,
  recordSoloWin,
  syncOnLogin,
  syncQueue,
  upsertCloudProgress,
} from './sync';
import {
  ProfileGeneration,
  SingleFlight,
  completeGuardedSync,
  mergeSyncResult,
} from './syncGuard';
import type { Profile } from './types';

function profile(id: string): Profile {
  return {
    id,
    familyId: 'family-1',
    displayName: 'Δοκιμή',
    avatar: '⭐',
    role: 'child',
  } as Profile;
}

function progress(partial: Partial<Progress>): Progress {
  return { ...defaultProgress(), ...partial };
}

interface FakeError {
  code?: string;
  message?: string;
}

/**
 * Minimal in-memory stand-in for the Supabase query builder surface
 * sync.ts uses, with a version column bumped on every write exactly
 * like the database trigger. Hooks let a test interleave another
 * device's write between our fetch and our conditional update.
 */
class FakeProgressDb {
  row: Record<string, unknown> | null = null;
  version = 0;
  fetches = 0;
  writes = 0;
  scoreEvents: Array<Record<string, unknown>> = [];
  /** Columns the fake backend does not have (older migrations). */
  missingColumns = new Set<string>();
  onFetch: (() => void) | null = null;
  onWriteAttempt: (() => void) | null = null;

  seed(progressValue: Progress, version = 1): void {
    this.row = progressToCloudRow('p1', 'family-1', progressValue);
    this.version = version;
  }

  /** Simulates another device writing progress directly. */
  writeAsOtherDevice(progressValue: Progress): void {
    this.row = progressToCloudRow('p1', 'family-1', progressValue);
    this.version += 1;
  }

  storedProgress(): Progress | null {
    if (!this.row) return null;
    return {
      ...defaultProgress(),
      currentLevel: this.row.current_level as number,
      unlockedLevel: this.row.unlocked_level as number,
      bestScores: this.row.best_scores as Record<string, number>,
      bestTimesMs: this.row.best_times_ms as Record<string, number>,
      theme: this.row.theme as Progress['theme'],
      sound: this.row.sound as boolean,
      vibration: this.row.vibration as boolean,
      necklace: (this.row.necklace as Progress['necklace']) ?? defaultProgress().necklace,
      detective:
        (this.row.detective as Progress['detective']) ?? defaultProgress().detective,
    };
  }

  private missingColumnError(columns: string[]): FakeError | null {
    const missing = columns.find((column) => this.missingColumns.has(column));
    return missing
      ? { code: '42703', message: `column progress.${missing} does not exist` }
      : null;
  }

  client(): SupabaseClient {
    const db = this;
    const builder = (table: string) => ({
      select(columns: string) {
        const filters: Array<[string, unknown]> = [];
        const chain = {
          eq(column: string, value: unknown) {
            filters.push([column, value]);
            return chain;
          },
          async maybeSingle() {
            db.fetches += 1;
            const error = db.missingColumnError(columns.split(','));
            if (error) return { data: null, error };
            // Snapshot first, then run the hook: it simulates another
            // device writing after our fetch but before our update.
            let data: Record<string, unknown> | null = null;
            if (db.row) {
              data = { ...db.row };
              if (columns.split(',').includes('version')) data.version = db.version;
            }
            const hook = db.onFetch;
            db.onFetch = null;
            hook?.();
            return { data, error: null };
          },
        };
        return chain;
      },
      async insert(row: Record<string, unknown>) {
        db.onWriteAttempt?.();
        if (table === 'score_events') {
          db.scoreEvents.push(row);
          return { data: null, error: null };
        }
        const error = db.missingColumnError(Object.keys(row));
        if (error) return { data: null, error };
        if (db.row) {
          return {
            data: null,
            error: { code: '23505', message: 'duplicate key value' },
          };
        }
        db.row = { ...row };
        db.version = 1;
        db.writes += 1;
        return { data: null, error: null };
      },
      async upsert(row: Record<string, unknown>) {
        db.onWriteAttempt?.();
        const error = db.missingColumnError(Object.keys(row));
        if (error) return { data: null, error };
        db.row = { ...row };
        db.version += 1;
        db.writes += 1;
        return { data: null, error: null };
      },
      update(row: Record<string, unknown>) {
        const filters: Array<[string, unknown]> = [];
        const chain = {
          eq(column: string, value: unknown) {
            filters.push([column, value]);
            return chain;
          },
          async select() {
            db.onWriteAttempt?.();
            const error = db.missingColumnError(Object.keys(row));
            if (error) return { data: null, error };
            const versionFilter = filters.find(([column]) => column === 'version');
            if (!db.row || (versionFilter && versionFilter[1] !== db.version)) {
              return { data: [], error: null };
            }
            db.row = { ...db.row, ...row };
            db.version += 1;
            db.writes += 1;
            return { data: [{ profile_id: row.profile_id }], error: null };
          },
        };
        return chain;
      },
    });
    return {
      from: (table: string) => builder(table),
      rpc: async () => ({ data: true, error: null }),
    } as unknown as SupabaseClient;
  }
}

describe('optimistic concurrency progress sync', () => {
  it('inserts when no cloud row exists yet', async () => {
    const db = new FakeProgressDb();
    const local = progress({ currentLevel: 3, unlockedLevel: 3 });
    const result = await upsertCloudProgress(profile('p1'), local, db.client());
    expect(result.unlockedLevel).toBe(3);
    expect(db.storedProgress()?.unlockedLevel).toBe(3);
    expect(db.version).toBe(1);
  });

  it('conflict then success folds in the other device write instead of overwriting it', async () => {
    const db = new FakeProgressDb();
    db.seed(progress({ currentLevel: 2, unlockedLevel: 2, bestScores: { '1': 500 } }));
    // After our fetch, another device unlocks level 9 with a better score.
    db.onFetch = () =>
      db.writeAsOtherDevice(
        progress({ currentLevel: 9, unlockedLevel: 9, bestScores: { '1': 900 } }),
      );
    const local = progress({
      currentLevel: 4,
      unlockedLevel: 4,
      bestScores: { '2': 700 },
    });
    const result = await upsertCloudProgress(profile('p1'), local, db.client());
    // Both devices' progress survives: level 9 and both best scores.
    expect(result.unlockedLevel).toBe(9);
    expect(result.bestScores).toEqual({ '1': 900, '2': 700 });
    expect(db.storedProgress()?.unlockedLevel).toBe(9);
    expect(db.storedProgress()?.bestScores).toEqual({ '1': 900, '2': 700 });
    expect(db.fetches).toBe(2);
  });

  it('insert race: row appearing between fetch and insert merges on retry', async () => {
    const db = new FakeProgressDb();
    db.onFetch = () =>
      db.writeAsOtherDevice(progress({ currentLevel: 6, unlockedLevel: 6 }));
    const result = await upsertCloudProgress(
      profile('p1'),
      progress({ currentLevel: 3, unlockedLevel: 3 }),
      db.client(),
    );
    expect(result.unlockedLevel).toBe(6);
    expect(db.storedProgress()?.unlockedLevel).toBe(6);
  });

  it('exhausting retries throws a clear conflict error and writes nothing', async () => {
    const db = new FakeProgressDb();
    db.seed(progress({ currentLevel: 2, unlockedLevel: 2 }));
    // Every fetch is followed by another device's write, so the
    // conditional update never matches the version we read.
    const interfere = () => {
      db.writeAsOtherDevice(progress({ currentLevel: 5, unlockedLevel: 5 }));
      db.onFetch = interfere;
    };
    db.onFetch = interfere;
    await expect(
      upsertCloudProgress(
        profile('p1'),
        progress({ currentLevel: 3, unlockedLevel: 3 }),
        db.client(),
      ),
    ).rejects.toMatchObject({ code: 'sync_conflict' });
    expect(db.fetches).toBe(MAX_PROGRESS_SYNC_ATTEMPTS);
    expect(db.writes).toBe(0);
  });

  it('missing detective/necklace columns fall back in stages', async () => {
    const db = new FakeProgressDb();
    db.missingColumns = new Set(['detective', 'necklace']);
    db.seed(progress({ currentLevel: 2, unlockedLevel: 2 }));
    if (db.row) {
      delete db.row.detective;
      delete db.row.necklace;
    }
    const result = await upsertCloudProgress(
      profile('p1'),
      progress({ currentLevel: 4, unlockedLevel: 4 }),
      db.client(),
    );
    expect(result.unlockedLevel).toBe(4);
    expect(db.storedProgress()?.unlockedLevel).toBe(4);
    expect(db.row).not.toHaveProperty('detective');
    expect(db.row).not.toHaveProperty('necklace');
  });

  it('syncOnLogin writes once with cloud settings winning', async () => {
    const db = new FakeProgressDb();
    db.seed(
      progress({
        currentLevel: 2,
        unlockedLevel: 8,
        theme: 'wizard',
        sound: false,
        vibration: false,
      }),
    );
    const local = progress({
      currentLevel: 5,
      unlockedLevel: 5,
      theme: 'forest',
      sound: true,
      vibration: true,
    });
    const result = await syncOnLogin(profile('p1'), local, db.client());
    expect(result.cloudExisted).toBe(true);
    expect(result.progress.unlockedLevel).toBe(8);
    expect(result.progress.currentLevel).toBe(5);
    expect(result.progress.theme).toBe('wizard');
    expect(result.progress.sound).toBe(false);
    expect(db.writes).toBe(1);
    expect(db.storedProgress()?.theme).toBe('wizard');
  });

  it('syncOnLogin uploads local progress as-is when no cloud copy exists', async () => {
    const db = new FakeProgressDb();
    const local = progress({ currentLevel: 5, unlockedLevel: 5, theme: 'forest' });
    const result = await syncOnLogin(profile('p1'), local, db.client());
    expect(result.cloudExisted).toBe(false);
    expect(result.progress.theme).toBe('forest');
    expect(db.writes).toBe(1);
  });
});

describe('single-flight queue flush', () => {
  it('items enqueued during a flush are flushed by the same flight', async () => {
    const db = new FakeProgressDb();
    const p = profile('flush-profile');
    db.seed(progress({ currentLevel: 1, unlockedLevel: 1 }));
    // The first write attempt enqueues a solo win and asks for a flush
    // while the first flush is still running.
    let joined: Promise<{ remaining: number }> | null = null;
    db.onWriteAttempt = () => {
      db.onWriteAttempt = null;
      joined = recordSoloWin(
        p,
        progress({ currentLevel: 7, unlockedLevel: 7 }),
        { level: 7, score: 1000, elapsedMs: 60000, moves: 30 },
        db.client(),
      );
    };
    queueProgressSync(p, progress({ currentLevel: 2, unlockedLevel: 2 }));
    const first = flushSyncQueue(p, db.client());
    const result = await first;
    expect(joined).not.toBeNull();
    const joinedResult = await (joined as unknown as Promise<{ remaining: number }>);
    expect(result.remaining).toBe(0);
    expect(joinedResult.remaining).toBe(0);
    expect(syncQueue().list(p.id)).toHaveLength(0);
    expect(db.scoreEvents).toHaveLength(1);
    // The progress enqueued mid-flush landed too.
    expect(db.storedProgress()?.unlockedLevel).toBe(7);
  });

  it('a failed item stays queued and the next flush can retry', async () => {
    const db = new FakeProgressDb();
    const p = profile('flush-retry-profile');
    db.seed(progress({ currentLevel: 1, unlockedLevel: 1 }));
    const interfere = () => {
      db.writeAsOtherDevice(progress({ currentLevel: 5, unlockedLevel: 5 }));
      db.onFetch = interfere;
    };
    db.onFetch = interfere;
    queueProgressSync(p, progress({ currentLevel: 3, unlockedLevel: 3 }));
    const failed = await flushSyncQueue(p, db.client());
    expect(failed.remaining).toBe(1);
    db.onFetch = null;
    const retried = await flushSyncQueue(p, db.client());
    expect(retried.remaining).toBe(0);
    expect(db.storedProgress()?.unlockedLevel).toBe(5);
  });
});

describe('profile generation guard', () => {
  it('stale sync result goes to the original snapshot, never applied', () => {
    const generation = new ProfileGeneration();
    const started = generation.current();
    generation.bump(); // profile switched while syncing
    const appliedBox: { value: Progress | null } = { value: null };
    let snapshot: Progress | null = progress({ unlockedLevel: 2, currentLevel: 2 });
    const wasApplied = completeGuardedSync({
      isCurrent: () => generation.isCurrent(started),
      startLocal: progress({ unlockedLevel: 2, currentLevel: 2 }),
      baseline: progress({ unlockedLevel: 2, currentLevel: 2 }),
      synced: progress({ unlockedLevel: 9, currentLevel: 9 }),
      getLocalProgress: () => progress({ unlockedLevel: 1, currentLevel: 1 }),
      loadSnapshot: () => snapshot,
      saveSnapshot: (p) => {
        snapshot = p;
      },
      applyProgress: (p) => {
        appliedBox.value = p;
      },
    });
    expect(wasApplied).toBe(false);
    expect(appliedBox.value).toBeNull();
    expect(snapshot?.unlockedLevel).toBe(9);
  });

  it('current sync merges with local progress made during the sync', () => {
    const generation = new ProfileGeneration();
    const started = generation.current();
    const appliedBox: { value: Progress | null } = { value: null };
    const startLocal = progress({
      unlockedLevel: 2,
      currentLevel: 2,
      theme: 'classic',
      sound: true,
    });
    // Player advanced and muted sound while the sync ran.
    const currentLocal = progress({
      unlockedLevel: 6,
      currentLevel: 6,
      theme: 'classic',
      sound: false,
      bestScores: { '5': 800 },
    });
    const wasApplied = completeGuardedSync({
      isCurrent: () => generation.isCurrent(started),
      startLocal,
      baseline: startLocal,
      synced: progress({
        unlockedLevel: 4,
        currentLevel: 4,
        theme: 'wizard',
        sound: true,
        bestScores: { '3': 600 },
      }),
      getLocalProgress: () => currentLocal,
      loadSnapshot: () => startLocal,
      saveSnapshot: () => undefined,
      applyProgress: (p) => {
        appliedBox.value = p;
      },
    });
    const applied = appliedBox.value;
    expect(wasApplied).toBe(true);
    // Progress never rewinds, both scores survive, the local mute made
    // during the sync wins, the untouched theme takes the synced one.
    expect(applied?.unlockedLevel).toBe(6);
    expect(applied?.bestScores).toEqual({ '3': 600, '5': 800 });
    expect(applied?.sound).toBe(false);
    expect(applied?.theme).toBe('wizard');
  });

  it('mergeSyncResult applies the synced copy untouched when local did not move', () => {
    const start = progress({ unlockedLevel: 2, currentLevel: 2, music: false });
    const synced = progress({ unlockedLevel: 9, currentLevel: 9, music: true });
    const merged = mergeSyncResult(start, start, synced);
    expect(merged.unlockedLevel).toBe(9);
    // Music is per-device: the local switch position survives.
    expect(merged.music).toBe(false);
  });

  it('single-flight joins concurrent callers and releases after failure', async () => {
    const flight = new SingleFlight<number>();
    let calls = 0;
    let release: (value: number) => void = () => undefined;
    const task = () => {
      calls += 1;
      return new Promise<number>((resolve) => {
        release = resolve;
      });
    };
    const first = flight.run('p1:0', task);
    const second = flight.run('p1:0', task);
    expect(calls).toBe(1);
    release(42);
    await expect(first).resolves.toBe(42);
    await expect(second).resolves.toBe(42);
    await expect(
      flight.run('p1:0', async () => {
        throw new Error('offline');
      }),
    ).rejects.toThrow('offline');
    expect(flight.size).toBe(0);
    await expect(flight.run('p1:0', async () => 7)).resolves.toBe(7);
  });
});
