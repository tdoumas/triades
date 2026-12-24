import { DEFAULT_THEME, normalizeThemeId, type ThemeId } from './themes';

export interface Progress {
  currentLevel: number;
  unlockedLevel: number;
  bestScores: Record<string, number>;
  sound: boolean;
  vibration: boolean;
  theme: ThemeId;
}

const KEY = 'tile-trio-progress-v1';

const DEFAULTS: Progress = {
  currentLevel: 1,
  unlockedLevel: 1,
  bestScores: {},
  sound: true,
  vibration: true,
  theme: DEFAULT_THEME,
};

function positiveInteger(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(1, Math.floor(value))
    : fallback;
}

function booleanOr(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function normalizeBestScores(value: unknown): Record<string, number> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const scores: Record<string, number> = {};
  for (const [level, score] of Object.entries(value)) {
    if (typeof score === 'number' && Number.isFinite(score)) scores[level] = score;
  }
  return scores;
}

/**
 * Normalizes stored progress. Progress saved before themes existed has no
 * theme field and therefore migrates to the classic theme; an invalid theme
 * also falls back safely without discarding the rest of the progress.
 */
export function normalizeProgress(value: unknown): Progress {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { ...DEFAULTS };
  const parsed = value as Partial<Progress>;
  return {
    currentLevel: positiveInteger(parsed.currentLevel, DEFAULTS.currentLevel),
    unlockedLevel: positiveInteger(parsed.unlockedLevel, DEFAULTS.unlockedLevel),
    bestScores: normalizeBestScores(parsed.bestScores),
    sound: booleanOr(parsed.sound, DEFAULTS.sound),
    vibration: booleanOr(parsed.vibration, DEFAULTS.vibration),
    theme: normalizeThemeId(parsed.theme),
  };
}

/** Per-device progress in localStorage; no accounts, no network. */
export function loadProgress(): Progress {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { ...DEFAULTS };
    return normalizeProgress(JSON.parse(raw) as unknown);
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveProgress(progress: Progress): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(progress));
  } catch {
    // Storage may be unavailable (private mode); the game still works.
  }
}
