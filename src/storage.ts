export interface Progress {
  currentLevel: number;
  unlockedLevel: number;
  bestScores: Record<string, number>;
  sound: boolean;
  vibration: boolean;
}

const KEY = 'tile-trio-progress-v1';

const DEFAULTS: Progress = {
  currentLevel: 1,
  unlockedLevel: 1,
  bestScores: {},
  sound: true,
  vibration: true,
};

/** Per-device progress in localStorage; no accounts, no network. */
export function loadProgress(): Progress {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { ...DEFAULTS };
    const parsed = JSON.parse(raw) as Partial<Progress>;
    return {
      currentLevel: Math.max(1, parsed.currentLevel ?? 1),
      unlockedLevel: Math.max(1, parsed.unlockedLevel ?? 1),
      bestScores: parsed.bestScores ?? {},
      sound: parsed.sound ?? true,
      vibration: parsed.vibration ?? true,
    };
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
