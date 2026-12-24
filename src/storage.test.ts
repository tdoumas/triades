import { describe, expect, it } from 'vitest';
import { normalizeProgress } from './storage';

describe('progress storage migration', () => {
  it('defaults existing progress without a theme to classic', () => {
    const progress = normalizeProgress({
      currentLevel: 4,
      unlockedLevel: 6,
      bestScores: { '3': 900 },
      sound: false,
      vibration: true,
    });

    expect(progress.theme).toBe('classic');
    expect(progress.currentLevel).toBe(4);
    expect(progress.unlockedLevel).toBe(6);
    expect(progress.bestScores).toEqual({ '3': 900 });
    expect(progress.sound).toBe(false);
  });

  it('keeps a valid stored theme', () => {
    expect(normalizeProgress({ theme: 'wizard' }).theme).toBe('wizard');
    expect(normalizeProgress({ theme: 'forest' }).theme).toBe('forest');
  });

  it('falls back safely for an invalid theme without losing progress', () => {
    const progress = normalizeProgress({
      currentLevel: 7,
      unlockedLevel: 8,
      bestScores: { '7': 1200 },
      theme: 'not-a-theme',
    });

    expect(progress.theme).toBe('classic');
    expect(progress.currentLevel).toBe(7);
    expect(progress.unlockedLevel).toBe(8);
    expect(progress.bestScores).toEqual({ '7': 1200 });
  });

  it('returns defaults for malformed stored values', () => {
    expect(normalizeProgress(null).theme).toBe('classic');
    expect(normalizeProgress('broken').currentLevel).toBe(1);
    expect(normalizeProgress([]).unlockedLevel).toBe(1);
  });
});
