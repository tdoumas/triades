import { DEFAULT_THEME, normalizeThemeId, type ThemeId } from './themes';
import {
  defaultNecklaceState,
  normalizeNecklaceState,
  type NecklaceState,
} from './necklace/engine';
import {
  defaultDetectiveState,
  normalizeDetectiveState,
  type DetectiveState,
} from './detective/engine';

export interface Progress {
  currentLevel: number;
  unlockedLevel: number;
  bestScores: Record<string, number>;
  /** Best completion time per level in milliseconds. Added later; older
   * stored progress simply has no times yet. */
  bestTimesMs: Record<string, number>;
  sound: boolean;
  /** Background music; stored per device, not synced to the cloud. */
  music: boolean;
  vibration: boolean;
  theme: ThemeId;
  /** «Το Κολιέ της Νεράιδας» state; older progress defaults safely. */
  necklace: NecklaceState;
  /** «Ο Φάκελος του Αγνώστου» state; older progress defaults safely. */
  detective: DetectiveState;
}

const KEY = 'tile-trio-progress-v1';

export function defaultProgress(): Progress {
  return {
    currentLevel: 1,
    unlockedLevel: 1,
    bestScores: {},
    bestTimesMs: {},
    sound: true,
    music: true,
    vibration: true,
    theme: DEFAULT_THEME,
    necklace: defaultNecklaceState(),
    detective: defaultDetectiveState(),
  };
}

function positiveInteger(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(1, Math.floor(value))
    : fallback;
}

function booleanOr(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function normalizeRecord(value: unknown, positiveOnly: boolean): Record<string, number> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const out: Record<string, number> = {};
  for (const [level, entry] of Object.entries(value)) {
    if (typeof entry !== 'number' || !Number.isFinite(entry)) continue;
    if (positiveOnly && entry <= 0) continue;
    out[level] = Math.round(entry);
  }
  return out;
}

/**
 * Normalizes stored progress. Progress saved before themes existed has no
 * theme field and therefore migrates to the classic theme; progress saved
 * before best-times tracking has no bestTimesMs and starts with none. An
 * invalid theme also falls back safely without discarding the rest.
 */
export function normalizeProgress(value: unknown): Progress {
  const defaults = defaultProgress();
  if (!value || typeof value !== 'object' || Array.isArray(value)) return defaults;
  const parsed = value as Partial<Progress>;
  const unlockedLevel = positiveInteger(parsed.unlockedLevel, defaults.unlockedLevel);
  return {
    currentLevel: Math.min(
      positiveInteger(parsed.currentLevel, defaults.currentLevel),
      unlockedLevel,
    ),
    unlockedLevel,
    bestScores: normalizeRecord(parsed.bestScores, false),
    bestTimesMs: normalizeRecord(parsed.bestTimesMs, true),
    sound: booleanOr(parsed.sound, defaults.sound),
    music: booleanOr(parsed.music, defaults.music),
    vibration: booleanOr(parsed.vibration, defaults.vibration),
    theme: normalizeThemeId(parsed.theme),
    necklace: normalizeNecklaceState(parsed.necklace),
    detective: normalizeDetectiveState(parsed.detective),
  };
}

/** Per-device progress in localStorage; the guest/offline source of truth. */
export function loadProgress(): Progress {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return defaultProgress();
    return normalizeProgress(JSON.parse(raw) as unknown);
  } catch {
    return defaultProgress();
  }
}

export function saveProgress(progress: Progress): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(progress));
  } catch {
    // Storage may be unavailable (private mode); the game still works.
  }
}
