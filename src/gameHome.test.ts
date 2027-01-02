import { describe, expect, it } from 'vitest';
import {
  GAMES,
  arrowsRecordRows,
  blocksRecordRows,
  emptyBlocksBests,
  emptySpotBest,
  emptySpotBests,
  formatMs,
  lingoRecordRows,
  mergeSpotBest,
  quizRecordRows,
  spotRecordRows,
  tilesRecordRows,
  type LingoSummary,
} from './gameHome';

describe('game home metadata', () => {
  it('covers all ten games with help lines', () => {
    expect(Object.keys(GAMES).sort()).toEqual(
      ['arrows', 'blocks', 'detective', 'draw', 'lingo', 'necklace', 'quiz', 'solitaire', 'spot', 'tiles'].sort(),
    );
    for (const game of Object.values(GAMES)) {
      expect(game.help.length).toBeGreaterThanOrEqual(4);
      expect(game.help.length).toBeLessThanOrEqual(5);
      expect(game.cardClass).toBe(`home-card-${game.id}`);
      for (const line of game.help) {
        expect(line.icon.length).toBeGreaterThan(0);
        expect(line.text.length).toBeGreaterThan(10);
      }
    }
  });
});

describe('formatMs', () => {
  it('formats minutes:seconds', () => {
    expect(formatMs(0)).toBe('0:00');
    expect(formatMs(65_000)).toBe('1:05');
    expect(formatMs(600_000)).toBe('10:00');
  });
});

describe('tilesRecordRows', () => {
  it('shows dashes for a fresh player', () => {
    const rows = tilesRecordRows({
      currentLevel: 1,
      unlockedLevel: 1,
      bestScores: {},
      bestTimesMs: {},
    });
    expect(rows[0]?.value).toContain('1');
    expect(rows[1]?.value).toBe('—');
    expect(rows[2]?.value).toBe('—');
  });

  it('picks best score and fastest time with its level', () => {
    const rows = tilesRecordRows({
      currentLevel: 5,
      unlockedLevel: 7,
      bestScores: { '1': 300, '2': 900, '3': 0 },
      bestTimesMs: { '1': 120_000, '2': 45_000 },
    });
    expect(rows[0]?.value).toBe('5 (ξεκλείδωτο έως 7)');
    expect(rows[1]?.value).toBe('900');
    expect(rows[2]?.value).toBe('0:45 (επίπεδο 2)');
    expect(rows[3]?.value).toBe('2');
  });
});

describe('spot bests', () => {
  it('merges rounds keeping bests and perfect count', () => {
    let best = emptySpotBest();
    best = mergeSpotBest(best, { elapsedMs: 90_000, mistakes: 2 });
    best = mergeSpotBest(best, { elapsedMs: 60_000, mistakes: 0 });
    best = mergeSpotBest(best, { elapsedMs: 75_000, mistakes: 1 });
    expect(best).toEqual({
      bestTimeMs: 60_000,
      fewestMistakes: 0,
      perfectRounds: 1,
      rounds: 3,
    });
    const bests = emptySpotBests();
    bests.kids = best;
    const rows = spotRecordRows(bests);
    expect(rows[0]?.value).toBe('1:00 · 3 γύροι');
    expect(rows[1]?.value).toBe('—');
    expect(rows[3]?.value).toBe('1');
  });

  it('shows dashes before any round', () => {
    for (const row of spotRecordRows(emptySpotBests())) {
      expect(row.value).toBe('—');
    }
  });
});

describe('arrowsRecordRows', () => {
  it('summarizes unlocked level and fastest board', () => {
    const rows = arrowsRecordRows({
      currentLevel: 12,
      unlockedLevel: 15,
      bestTimesMs: { '1': 30_000, '2': 20_000, '3': 50_000 },
    });
    expect(rows[0]?.value).toBe('12 (ξεκλείδωτο έως 15)');
    expect(rows[1]?.value).toBe('3');
    expect(rows[2]?.value).toBe('0:20 (επίπεδο 2)');
  });
});

describe('quizRecordRows', () => {
  it('takes the max across categories per difficulty', () => {
    const rows = quizRecordRows({
      'animals-kids': 800,
      'all-kids': 950,
      'sports-family': 1200,
    });
    expect(rows.map((r) => r.value)).toEqual(['950', '1200', '—']);
  });
});

describe('lingoRecordRows', () => {
  it('shows per-difficulty stats and daily streak', () => {
    const summary: LingoSummary = {
      kids: { played: 10, won: 7, streak: 3, bestStreak: 5, dailyStreak: 2, dailyBestStreak: 4 },
      kids5: { played: 4, won: 3, streak: 1, bestStreak: 2, dailyStreak: 0, dailyBestStreak: 0 },
      family: { played: 0, won: 0, streak: 0, bestStreak: 0, dailyStreak: 0, dailyBestStreak: 0 },
      hard: { played: 2, won: 1, streak: 0, bestStreak: 1, dailyStreak: 0, dailyBestStreak: 0 },
    };
    const rows = lingoRecordRows(summary);
    expect(rows[0]?.value).toContain('7/10');
    expect(rows[1]?.value).toContain('3/4');
    expect(rows[2]?.value).toBe('—');
    expect(rows[4]?.value).toContain('σερί 2');
    expect(rows[4]?.value).toContain('καλύτερο 4');
  });
});

describe('blocksRecordRows', () => {
  it('shows best score and games per difficulty, dashes when fresh', () => {
    expect(blocksRecordRows(emptyBlocksBests()).map((r) => r.value)).toEqual([
      '—',
      '—',
      '—',
    ]);
    const bests = emptyBlocksBests();
    bests.kids = { bestScore: 420, games: 3 };
    bests.hard = { bestScore: 980, games: 1 };
    const rows = blocksRecordRows(bests);
    expect(rows[0]?.value).toBe('420 · 3 παιχνίδια');
    expect(rows[1]?.value).toBe('—');
    expect(rows[2]?.value).toBe('980 · 1 παιχνίδι');
  });
});
