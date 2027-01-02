import { normalizeProgress, type Progress } from '../storage';
import { closedCaseIds } from '../detective/engine';
import { mergeProgress, sanitizeDisplayName } from './helpers';
import type { ProfileRole } from './types';

/**
 * Progress backup/export: a plain JSON file the family can keep outside
 * the cloud (new device, lost family code, own archive). One schema for
 * every export — a single guest/child profile is just a one-entry
 * `profiles` array, a parent export carries the whole family.
 *
 * Import never replaces progress: it merges (see mergeBackupProgress),
 * so importing an older file can only add what is missing, never take
 * away levels, scores, times, necklaces or closed cases.
 */

export const BACKUP_APP = 'triades';
export const BACKUP_KIND = 'progress-backup';
export const BACKUP_SCHEMA_VERSION = 1;
/** Hard cap on the file size we are willing to parse (bytes of text). */
export const BACKUP_MAX_BYTES = 2 * 1024 * 1024;
/** A family has a handful of profiles; anything beyond this is not ours. */
export const BACKUP_MAX_PROFILES = 32;
/** Display names are capped at 24 chars in the app; allow some slack. */
export const BACKUP_MAX_NAME_LENGTH = 64;

export interface BackupProfile {
  /** Cloud profile id when known; absent for guest exports. */
  profileId?: string;
  displayName: string;
  role?: ProfileRole;
  progress: Progress;
}

export interface ProgressBackup {
  app: typeof BACKUP_APP;
  kind: typeof BACKUP_KIND;
  schemaVersion: number;
  /** ISO timestamp of the export; '' when an older file lacks it. */
  exportedAt: string;
  profiles: BackupProfile[];
}

/** Greek, user-facing import failure. The message is safe to show as-is. */
export class BackupError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BackupError';
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Builds the backup object for export. Progress is normalized on the way
 * out so the file always matches the current Progress shape.
 */
export function buildBackup(
  profiles: BackupProfile[],
  now: Date = new Date(),
): ProgressBackup {
  return {
    app: BACKUP_APP,
    kind: BACKUP_KIND,
    schemaVersion: BACKUP_SCHEMA_VERSION,
    exportedAt: now.toISOString(),
    profiles: profiles.map((entry) => {
      const out: BackupProfile = {
        displayName: sanitizeDisplayName(entry.displayName) || 'Προφίλ',
        progress: normalizeProgress(entry.progress),
      };
      if (entry.profileId) out.profileId = entry.profileId;
      if (entry.role) out.role = entry.role;
      return out;
    }),
  };
}

/** Serializes profiles to the downloadable backup JSON text. */
export function serializeBackup(
  profiles: BackupProfile[],
  now: Date = new Date(),
): string {
  return JSON.stringify(buildBackup(profiles, now), null, 2);
}

/** `triades-backup-YYYYMMDD.json` in local time. */
export function backupFilename(now: Date = new Date()): string {
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `triades-backup-${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}.json`;
}

/**
 * Parses and validates a backup file's text.
 *
 * Rejects (BackupError, Greek message): oversize text, invalid JSON,
 * a file that is not a Τριάδες progress backup, a schemaVersion newer
 * than this app understands, and an empty/oversized profiles list.
 * Older files are welcomed: a missing/older schemaVersion and progress
 * saved before newer fields existed (necklace, detective, …) are
 * normalized with safe defaults instead of failing.
 */
export function parseBackup(text: string): ProgressBackup {
  if (typeof text !== 'string' || text.length === 0) {
    throw new BackupError('Το αρχείο είναι κενό. Διάλεξε ένα αρχείο αντιγράφου προόδου.');
  }
  // text.length counts UTF-16 code units; Greek text is 2 bytes/char in
  // UTF-8, so this is a conservative lower bound — good enough as a cap
  // before JSON.parse, and exact for the ASCII-heavy JSON structure.
  if (text.length > BACKUP_MAX_BYTES) {
    throw new BackupError(
      'Το αρχείο είναι πολύ μεγάλο για αντίγραφο προόδου. Έλεγξε ότι διάλεξες το σωστό αρχείο.',
    );
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text) as unknown;
  } catch {
    throw new BackupError(
      'Το αρχείο δεν διαβάζεται. Διάλεξε το αρχείο JSON που κατέβασες από το «Αντίγραφο προόδου».',
    );
  }
  if (!isRecord(raw) || raw.app !== BACKUP_APP || raw.kind !== BACKUP_KIND) {
    throw new BackupError(
      'Αυτό το αρχείο δεν είναι αντίγραφο προόδου από τις Τριάδες.',
    );
  }
  const schemaVersion =
    typeof raw.schemaVersion === 'number' && Number.isFinite(raw.schemaVersion)
      ? Math.floor(raw.schemaVersion)
      : 0;
  if (schemaVersion > BACKUP_SCHEMA_VERSION) {
    throw new BackupError(
      'Το αντίγραφο έγινε με νεότερη έκδοση της εφαρμογής. Ενημέρωσε την εφαρμογή και δοκίμασε ξανά.',
    );
  }
  if (!Array.isArray(raw.profiles) || raw.profiles.length === 0) {
    throw new BackupError('Το αντίγραφο δεν περιέχει κανένα προφίλ.');
  }
  if (raw.profiles.length > BACKUP_MAX_PROFILES) {
    throw new BackupError(
      'Το αντίγραφο περιέχει πάρα πολλά προφίλ και δεν φαίνεται σωστό.',
    );
  }
  const profiles: BackupProfile[] = raw.profiles.map((entry, index) => {
    if (!isRecord(entry)) {
      throw new BackupError(`Το προφίλ ${index + 1} στο αντίγραφο δεν φαίνεται σωστό.`);
    }
    const rawName = typeof entry.displayName === 'string' ? entry.displayName : '';
    if (rawName.length > BACKUP_MAX_NAME_LENGTH) {
      throw new BackupError(
        `Το όνομα του προφίλ ${index + 1} στο αντίγραφο είναι πολύ μεγάλο.`,
      );
    }
    const profile: BackupProfile = {
      displayName: sanitizeDisplayName(rawName) || 'Προφίλ',
      // normalizeProgress fills defaults for anything an older export
      // (or a hand-trimmed file) does not carry.
      progress: normalizeProgress(entry.progress),
    };
    if (typeof entry.profileId === 'string' && entry.profileId.length > 0) {
      profile.profileId = entry.profileId.slice(0, 128);
    }
    if (entry.role === 'parent' || entry.role === 'child') {
      profile.role = entry.role;
    }
    return profile;
  });
  return {
    app: BACKUP_APP,
    kind: BACKUP_KIND,
    schemaVersion: Math.max(schemaVersion, 0),
    exportedAt: typeof raw.exportedAt === 'string' ? raw.exportedAt.slice(0, 64) : '',
    profiles,
  };
}

/**
 * Merges imported progress into the current progress without ever
 * reducing it: furthest level, best score and best time per level,
 * necklace state (completed union by id, totalMissions max) and
 * detective state (attempts union by id) all keep the better side —
 * that is exactly what mergeProgress already guarantees for cloud sync.
 * Settings (theme/sound/vibration) and the per-device music switch stay
 * with `current`: importing a file must not flip this device's setup.
 */
export function mergeBackupProgress(current: Progress, imported: Progress): Progress {
  const merged = mergeProgress(current, normalizeProgress(imported), 'local');
  // mergeProgress already keeps music from its first argument; restate it
  // so the guarantee does not silently depend on that detail.
  return { ...merged, music: current.music };
}

export interface BackupProfileSummary {
  displayName: string;
  profileId?: string;
  role?: ProfileRole;
  unlockedLevel: number;
  /** Levels with a recorded best score. */
  scoredLevels: number;
  necklaceCompleted: number;
  necklaceTotalMissions: number;
  detectiveClosedCases: number;
}

export interface BackupSummary {
  exportedAt: string;
  profiles: BackupProfileSummary[];
}

/** Human-checkable sizes for the import confirmation dialog. */
export function backupSummary(backup: ProgressBackup): BackupSummary {
  return {
    exportedAt: backup.exportedAt,
    profiles: backup.profiles.map((entry) => {
      const summary: BackupProfileSummary = {
        displayName: entry.displayName,
        unlockedLevel: entry.progress.unlockedLevel,
        scoredLevels: Object.keys(entry.progress.bestScores).length,
        necklaceCompleted: entry.progress.necklace.completed.length,
        necklaceTotalMissions: entry.progress.necklace.totalMissions,
        detectiveClosedCases: closedCaseIds(entry.progress.detective).length,
      };
      if (entry.profileId) summary.profileId = entry.profileId;
      if (entry.role) summary.role = entry.role;
      return summary;
    }),
  };
}
