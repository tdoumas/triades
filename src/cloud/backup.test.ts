import { describe, expect, it } from 'vitest';
import { defaultProgress, type Progress } from '../storage';
import {
  BACKUP_MAX_BYTES,
  BackupError,
  backupFilename,
  backupSummary,
  mergeBackupProgress,
  parseBackup,
  serializeBackup,
  type BackupProfile,
} from './backup';

function progress(partial: Partial<Progress>): Progress {
  return { ...defaultProgress(), ...partial };
}

function richProgress(): Progress {
  const base = defaultProgress();
  return {
    ...base,
    currentLevel: 7,
    unlockedLevel: 9,
    bestScores: { '1': 1200, '2': 900 },
    bestTimesMs: { '1': 45000 },
    necklace: {
      ...base.necklace,
      totalMissions: 23,
      roundsPlayed: 5,
      completed: [
        {
          id: 'necklace-a',
          marbles: ['purple', 'pink'],
          gemId: 'gem-1',
          completedAt: 1000,
          name: '',
          clasp: 'gold',
          theme: 'classic',
          updatedAt: 1000,
        },
      ],
    },
    detective: {
      ...base.detective,
      history: [
        {
          id: 'attempt-1',
          caseId: 'case-1',
          finishedAt: 2000,
          activeMs: 60000,
          totalMs: 70000,
          hints: 0,
          mistakes: [],
          stages: base.detective.history[0]?.stages ?? ({} as never),
          categories: {},
          cluesSolved: [],
        },
      ],
    },
  };
}

const NOW = new Date('2027-01-02T12:00:00.000Z');

describe('serializeBackup / parseBackup round-trip', () => {
  it('round-trips a family backup with ids and roles', () => {
    const profiles: BackupProfile[] = [
      { profileId: 'p-parent', displayName: 'Γονέας', role: 'parent', progress: richProgress() },
      { profileId: 'p-child', displayName: 'Παιδί', role: 'child', progress: progress({ unlockedLevel: 3 }) },
    ];
    const parsed = parseBackup(serializeBackup(profiles, NOW));
    expect(parsed.app).toBe('triades');
    expect(parsed.kind).toBe('progress-backup');
    expect(parsed.schemaVersion).toBe(1);
    expect(parsed.exportedAt).toBe(NOW.toISOString());
    expect(parsed.profiles).toHaveLength(2);
    expect(parsed.profiles[0]?.profileId).toBe('p-parent');
    expect(parsed.profiles[0]?.role).toBe('parent');
    expect(parsed.profiles[0]?.progress.unlockedLevel).toBe(9);
    expect(parsed.profiles[0]?.progress.bestScores).toEqual({ '1': 1200, '2': 900 });
    expect(parsed.profiles[0]?.progress.necklace.totalMissions).toBe(23);
    expect(parsed.profiles[0]?.progress.necklace.completed).toHaveLength(1);
    expect(parsed.profiles[1]?.progress.unlockedLevel).toBe(3);
  });

  it('round-trips a single guest profile without id/role', () => {
    const parsed = parseBackup(
      serializeBackup([{ displayName: 'Επισκέπτης', progress: richProgress() }], NOW),
    );
    expect(parsed.profiles).toHaveLength(1);
    expect(parsed.profiles[0]?.profileId).toBeUndefined();
    expect(parsed.profiles[0]?.role).toBeUndefined();
  });

  it('names the file triades-backup-YYYYMMDD.json', () => {
    expect(backupFilename(new Date(2027, 0, 2))).toBe('triades-backup-20270102.json');
  });
});

describe('parseBackup validation', () => {
  const valid = (): Record<string, unknown> =>
    JSON.parse(
      serializeBackup([{ displayName: 'Παιδί', progress: defaultProgress() }], NOW),
    ) as Record<string, unknown>;

  it('rejects invalid JSON with a Greek message', () => {
    expect(() => parseBackup('{not json')).toThrow(BackupError);
    expect(() => parseBackup('{not json')).toThrow(/[Ͱ-Ͽ]/);
    expect(() => parseBackup('')).toThrow(BackupError);
  });

  it('rejects a file from another app/kind', () => {
    expect(() => parseBackup(JSON.stringify({ ...valid(), app: 'other' }))).toThrow(BackupError);
    expect(() => parseBackup(JSON.stringify({ ...valid(), kind: 'settings' }))).toThrow(
      BackupError,
    );
    expect(() => parseBackup(JSON.stringify([1, 2, 3]))).toThrow(BackupError);
  });

  it('rejects a newer schemaVersion and says to update the app', () => {
    const text = JSON.stringify({ ...valid(), schemaVersion: 99 });
    expect(() => parseBackup(text)).toThrow(/νεότερη έκδοση/);
  });

  it('rejects oversize text before parsing', () => {
    const text = 'x'.repeat(BACKUP_MAX_BYTES + 1);
    expect(() => parseBackup(text)).toThrow(/πολύ μεγάλο/);
  });

  it('rejects empty or oversized profiles lists', () => {
    expect(() => parseBackup(JSON.stringify({ ...valid(), profiles: [] }))).toThrow(BackupError);
    expect(() => parseBackup(JSON.stringify({ ...valid(), profiles: 'nope' }))).toThrow(
      BackupError,
    );
    const many = Array.from({ length: 33 }, (_, i) => ({
      displayName: `Π${i}`,
      progress: defaultProgress(),
    }));
    expect(() => parseBackup(JSON.stringify({ ...valid(), profiles: many }))).toThrow(
      BackupError,
    );
  });

  it('rejects an over-long display name, defaults a missing one', () => {
    const longName = {
      ...valid(),
      profiles: [{ displayName: 'α'.repeat(65), progress: defaultProgress() }],
    };
    expect(() => parseBackup(JSON.stringify(longName))).toThrow(BackupError);
    const noName = { ...valid(), profiles: [{ progress: defaultProgress() }] };
    expect(parseBackup(JSON.stringify(noName)).profiles[0]?.displayName).toBe('Προφίλ');
  });

  it('accepts an older backup: no schemaVersion, progress without necklace/detective', () => {
    const old = {
      app: 'triades',
      kind: 'progress-backup',
      profiles: [
        {
          displayName: 'Παλιό',
          progress: {
            currentLevel: 4,
            unlockedLevel: 6,
            bestScores: { '1': 500 },
            sound: false,
          },
        },
      ],
    };
    const parsed = parseBackup(JSON.stringify(old));
    const imported = parsed.profiles[0]?.progress as Progress;
    expect(parsed.schemaVersion).toBe(0);
    expect(parsed.exportedAt).toBe('');
    expect(imported.unlockedLevel).toBe(6);
    expect(imported.bestTimesMs).toEqual({});
    expect(imported.necklace.totalMissions).toBe(0);
    expect(imported.detective.history).toEqual([]);
  });
});

describe('mergeBackupProgress never reduces progress', () => {
  it('keeps the better level, score and time from each side', () => {
    const current = progress({
      currentLevel: 8,
      unlockedLevel: 10,
      bestScores: { '1': 1500, '2': 300 },
      bestTimesMs: { '1': 60000, '2': 30000 },
    });
    const imported = progress({
      currentLevel: 5,
      unlockedLevel: 6,
      bestScores: { '1': 900, '2': 800, '3': 700 },
      bestTimesMs: { '1': 40000, '2': 90000 },
    });
    const merged = mergeBackupProgress(current, imported);
    expect(merged.unlockedLevel).toBe(10);
    expect(merged.currentLevel).toBe(8);
    expect(merged.bestScores).toEqual({ '1': 1500, '2': 800, '3': 700 });
    expect(merged.bestTimesMs).toEqual({ '1': 40000, '2': 30000 });
    // And the other direction: importing the richer file lifts current.
    const lifted = mergeBackupProgress(imported, current);
    expect(lifted.unlockedLevel).toBe(10);
    expect(lifted.bestScores['1']).toBe(1500);
  });

  it('unions necklace completions and keeps the max mission count', () => {
    const rich = richProgress();
    const other = progress({});
    other.necklace = {
      ...other.necklace,
      totalMissions: 40,
      completed: [
        {
          id: 'necklace-b',
          marbles: ['turquoise'],
          gemId: 'gem-2',
          completedAt: 3000,
          name: '',
          clasp: 'gold',
          theme: 'classic',
          updatedAt: 3000,
        },
      ],
    };
    const merged = mergeBackupProgress(rich, other);
    expect(merged.necklace.completed.map((n) => n.id).sort()).toEqual([
      'necklace-a',
      'necklace-b',
    ]);
    expect(merged.necklace.totalMissions).toBe(40);
    // Importing an empty/older necklace state loses nothing.
    const kept = mergeBackupProgress(rich, defaultProgress());
    expect(kept.necklace.completed).toHaveLength(1);
    expect(kept.necklace.totalMissions).toBe(23);
  });

  it('unions detective attempts so closed cases never disappear', () => {
    const rich = richProgress();
    const kept = mergeBackupProgress(rich, defaultProgress());
    expect(kept.detective.history.map((a) => a.caseId)).toContain('case-1');
    const lifted = mergeBackupProgress(defaultProgress(), rich);
    expect(lifted.detective.history.map((a) => a.caseId)).toContain('case-1');
  });

  it('keeps settings and music from current, not from the file', () => {
    const current = progress({ sound: false, music: false, vibration: false });
    const imported = progress({ sound: true, music: true, vibration: true });
    const merged = mergeBackupProgress(current, imported);
    expect(merged.sound).toBe(false);
    expect(merged.music).toBe(false);
    expect(merged.vibration).toBe(false);
    expect(merged.theme).toBe(current.theme);
  });
});

describe('backupSummary', () => {
  it('reports per-profile sizes for the confirmation dialog', () => {
    const backup = parseBackup(
      serializeBackup(
        [{ profileId: 'p1', displayName: 'Παιδί', role: 'child', progress: richProgress() }],
        NOW,
      ),
    );
    const summary = backupSummary(backup);
    expect(summary.exportedAt).toBe(NOW.toISOString());
    expect(summary.profiles[0]).toMatchObject({
      displayName: 'Παιδί',
      profileId: 'p1',
      unlockedLevel: 9,
      scoredLevels: 2,
      necklaceCompleted: 1,
      necklaceTotalMissions: 23,
      detectiveClosedCases: 1,
    });
  });
});
