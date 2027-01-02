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

describe('necklace state in progress', () => {
  it('defaults safely for progress saved before the game existed', () => {
    const progress = normalizeProgress({ currentLevel: 3, unlockedLevel: 5 });
    expect(progress.necklace.current.marbles).toEqual([]);
    expect(progress.necklace.completed).toEqual([]);
    expect(progress.necklace.focus).toBe('mixed');
  });

  it('keeps a stored half-finished necklace', () => {
    const progress = normalizeProgress({
      necklace: {
        current: { id: 'n1', marbles: ['purple', 'pink', 'turquoise'], startedAt: 5 },
        completed: [],
        focus: 'logic',
        focusUpdatedAt: 10,
      },
    });
    expect(progress.necklace.current.marbles).toHaveLength(3);
    expect(progress.necklace.focus).toBe('logic');
  });
});

describe('detective state in progress', () => {
  it('defaults safely for progress saved before the game existed', () => {
    const progress = normalizeProgress({ currentLevel: 3, unlockedLevel: 5 });
    expect(progress.detective.history).toEqual([]);
    expect(progress.detective.current).toBeNull();
    expect(progress.detective.musicOn).toBe(true);
  });

  it('keeps stored detective progress', () => {
    const progress = normalizeProgress({
      detective: {
        avatar: { name: 'Δοκιμή', hair: 'bun', updatedAt: 5 },
        musicOn: false,
        musicUpdatedAt: 9,
        current: { caseId: 'case-1', clueIndex: 2, updatedAt: 7 },
        history: [],
      },
    });
    expect(progress.detective.avatar.name).toBe('Δοκιμή');
    expect(progress.detective.musicOn).toBe(false);
    expect(progress.detective.current?.clueIndex).toBe(2);
  });
});
