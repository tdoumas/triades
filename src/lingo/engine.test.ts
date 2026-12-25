import { describe, expect, it } from 'vitest';
import {
  GREEK_LETTERS,
  LINGO_TIME_LIMIT_SECONDS,
  emptyLingoStats,
  evaluateGuess,
  formatCountdown,
  hardModeViolation,
  isLingoVariant,
  isTimeUp,
  keyboardStates,
  lingoStars,
  lingoVariantInfo,
  lingoStarsWithHints,
  migrateLingoStatsEntry,
  nextHintPosition,
  normalizeGreek,
  patternFromString,
  patternToString,
  recordLingoResult,
  remainingSeconds,
  sanitizeLingoStats,
} from './engine';

describe('normalizeGreek', () => {
  it('uppercases and strips tonos and dialytika', () => {
    expect(normalizeGreek('γάτα')).toBe('ΓΑΤΑ');
    expect(normalizeGreek('ΆΈΉΊΌΎΏ')).toBe('ΑΕΗΙΟΥΩ');
    expect(normalizeGreek('καΐκι')).toBe('ΚΑΙΚΙ');
  });

  it('maps final sigma to sigma and drops non-Greek input', () => {
    expect(normalizeGreek('λόγος')).toBe('ΛΟΓΟΣ');
    expect(normalizeGreek('a1 γάτα!')).toBe('ΓΑΤΑ');
  });
});

describe('evaluateGuess', () => {
  it('marks exact, elsewhere and absent letters', () => {
    expect(patternToString(evaluateGuess('ΓΑΤΑ', 'ΓΑΤΑ'))).toBe('GGGG');
    expect(patternToString(evaluateGuess('ΑΓΑΤ', 'ΓΑΤΑ'))).toBe('YYYY');
    expect(patternToString(evaluateGuess('ΜΠΛΕ', 'ΓΑΤΑ'))).toBe('XXXX');
  });

  it('handles duplicate letters: extra copies go gray', () => {
    // Answer has one Α; guess has three.
    expect(patternToString(evaluateGuess('ΑΑΑΑ', 'ΓΑΤΑ'))).toBe('XGXG');
    // Answer ΜΑΜΑ has two Μ and two Α.
    expect(patternToString(evaluateGuess('ΜΜΜΜ', 'ΜΑΜΑ'))).toBe('GXGX');
    expect(patternToString(evaluateGuess('ΑΜΑΜ', 'ΜΑΜΑ'))).toBe('YYYY');
  });

  it('greens consume copies before yellows are assigned', () => {
    // Answer ΑΒΓΑ: guess ΑΑΑΑ -> greens at 1 and 4, middle copies gray.
    expect(patternToString(evaluateGuess('ΑΑΑΑ', 'ΑΒΓΑ'))).toBe('GXXG');
    // Answer ΚΑΛΑ, guess ΑΛΑΚ: all letters present, none in place.
    expect(patternToString(evaluateGuess('ΑΛΑΚ', 'ΚΑΛΑ'))).toBe('YYYY');
  });

  it('round-trips through the G/Y/X string form', () => {
    const pattern = evaluateGuess('ΣΠΙΤΙ', 'ΠΙΣΤΑ');
    expect(patternFromString(patternToString(pattern))).toEqual(pattern);
  });
});

describe('keyboardStates', () => {
  it('keeps the best known state per letter and never downgrades', () => {
    const states = keyboardStates([
      { guess: 'ΓΑΤΑ', pattern: evaluateGuess('ΓΑΤΑ', 'ΓΑΤΟΣ'.slice(0, 4)) },
      { guess: 'ΜΑΜΑ', pattern: ['gray', 'yellow', 'gray', 'gray'] },
    ]);
    expect(states.get('Γ')).toBe('green');
    // Α was green in the first guess, yellow/gray later: stays green.
    expect(states.get('Α')).toBe('green');
    expect(states.get('Μ')).toBe('gray');
    expect(states.has('Ω')).toBe(false);
  });

  it('covers exactly the 24 Greek letters', () => {
    expect(GREEK_LETTERS).toHaveLength(24);
    expect(new Set(GREEK_LETTERS).size).toBe(24);
  });
});

describe('lingoStars', () => {
  it('rewards solving in the first third of attempts', () => {
    expect(lingoStars(1, 6, true)).toBe(3);
    expect(lingoStars(2, 6, true)).toBe(3);
    expect(lingoStars(3, 6, true)).toBe(2);
    expect(lingoStars(4, 6, true)).toBe(2);
    expect(lingoStars(5, 6, true)).toBe(1);
    expect(lingoStars(6, 6, true)).toBe(1);
    expect(lingoStars(2, 8, true)).toBe(3);
    expect(lingoStars(8, 8, true)).toBe(1);
  });

  it('gives no stars when unsolved', () => {
    expect(lingoStars(6, 6, false)).toBe(0);
    expect(lingoStars(0, 6, true)).toBe(0);
  });
});

describe('solo stats', () => {
  it('records wins, streaks and the guess distribution', () => {
    let stats = emptyLingoStats(6);
    stats = recordLingoResult(stats, true, 3);
    stats = recordLingoResult(stats, true, 1);
    stats = recordLingoResult(stats, false, 6);
    stats = recordLingoResult(stats, true, 3);
    expect(stats.played).toBe(4);
    expect(stats.won).toBe(3);
    expect(stats.streak).toBe(1);
    expect(stats.bestStreak).toBe(2);
    expect(stats.distribution).toEqual([1, 0, 2, 0, 0, 0]);
  });

  it('sanitizes stored garbage', () => {
    expect(sanitizeLingoStats(null, 8)).toEqual(emptyLingoStats(8));
    expect(sanitizeLingoStats('nope', 6)).toEqual(emptyLingoStats(6));
    const cleaned = sanitizeLingoStats(
      { played: 3.6, won: -2, streak: 'x', bestStreak: 2, distribution: [1, 'a'] },
      6,
    );
    expect(cleaned.played).toBe(4);
    expect(cleaned.won).toBe(0);
    expect(cleaned.streak).toBe(0);
    expect(cleaned.bestStreak).toBe(2);
    expect(cleaned.distribution).toEqual([1, 0, 0, 0, 0, 0]);
  });
});

describe('variants', () => {
  it('classic has no first letter and no clock', () => {
    const info = lingoVariantInfo('classic');
    expect(info.firstLetter).toBe(false);
    expect(info.timeLimitSeconds).toBeNull();
  });

  it('first-timed gives the letter with a 2:00 clock', () => {
    const info = lingoVariantInfo('first-timed');
    expect(info.firstLetter).toBe(true);
    expect(info.timeLimitSeconds).toBe(120);
    expect(LINGO_TIME_LIMIT_SECONDS).toBe(120);
  });

  it('first gives the letter without a clock', () => {
    const info = lingoVariantInfo('first');
    expect(info.firstLetter).toBe(true);
    expect(info.timeLimitSeconds).toBeNull();
  });

  it('validates variant ids', () => {
    expect(isLingoVariant('classic')).toBe(true);
    expect(isLingoVariant('first-timed')).toBe(true);
    expect(isLingoVariant('first')).toBe(true);
    expect(isLingoVariant('timed')).toBe(false);
    expect(isLingoVariant(null)).toBe(false);
  });
});

describe('timer helpers', () => {
  it('counts remaining whole seconds, clamped at zero', () => {
    expect(remainingSeconds(120_000, 0)).toBe(120);
    expect(remainingSeconds(120_000, 119_500)).toBe(1);
    expect(remainingSeconds(120_000, 120_000)).toBe(0);
    expect(remainingSeconds(120_000, 200_000)).toBe(0);
  });

  it('expires exactly at the deadline', () => {
    expect(isTimeUp(120_000, 119_999)).toBe(false);
    expect(isTimeUp(120_000, 120_000)).toBe(true);
    expect(isTimeUp(120_000, 120_001)).toBe(true);
  });

  it('formats m:ss', () => {
    expect(formatCountdown(120)).toBe('2:00');
    expect(formatCountdown(65)).toBe('1:05');
    expect(formatCountdown(9)).toBe('0:09');
    expect(formatCountdown(0)).toBe('0:00');
    expect(formatCountdown(-5)).toBe('0:00');
  });
});

describe('hardModeViolation', () => {
  const history = [
    // Answer ΓΑΤΑ: Γ green, Α yellow (second Α gray: only one more copy
    // is consumed by the green... pattern computed by evaluateGuess).
    { guess: 'ΓΜΑΜ', pattern: evaluateGuess('ΓΜΑΜ', 'ΓΑΤΑ') },
  ];

  it('allows guesses that use every revealed hint', () => {
    expect(hardModeViolation('ΓΑΤΑ', history)).toBeNull();
    expect(hardModeViolation('ΓΑΛΑ', history)).toBeNull();
  });

  it('rejects moving a green letter, naming letter and position', () => {
    expect(hardModeViolation('ΑΓΑΤ', history)).toBe(
      'Πρέπει να χρησιμοποιήσεις το γράμμα Γ στη θέση 1',
    );
  });

  it('rejects dropping a yellow letter', () => {
    expect(hardModeViolation('ΓΜΜΜ', history)).toBe(
      'Πρέπει να χρησιμοποιήσεις το γράμμα Α',
    );
  });

  it('requires as many copies as revealed in one guess', () => {
    // ΜΑΜΑ vs answer ΑΜΑΜ: both Μ and both Α revealed yellow.
    const dupHistory = [{ guess: 'ΜΑΜΑ', pattern: evaluateGuess('ΜΑΜΑ', 'ΑΜΑΜ') }];
    expect(hardModeViolation('ΑΜΑΜ', dupHistory)).toBeNull();
    expect(hardModeViolation('ΑΜΓΜ', dupHistory)).toBe(
      'Πρέπει να χρησιμοποιήσεις το γράμμα Α 2 φορές',
    );
  });

  it('uses the maximum revealed copies across guesses, not the sum', () => {
    const twoGuesses = [
      { guess: 'ΑΜΑΜ', pattern: ['yellow', 'gray', 'yellow', 'gray'] as const },
      { guess: 'ΜΑΜΓ', pattern: ['gray', 'yellow', 'gray', 'gray'] as const },
    ];
    // First guess reveals two Α, second reveals one: max (2) required,
    // not the sum (3).
    expect(hardModeViolation('ΓΑΤΑ', twoGuesses)).toBeNull();
    expect(hardModeViolation('ΓΑΓΜ', twoGuesses)).toBe(
      'Πρέπει να χρησιμοποιήσεις το γράμμα Α 2 φορές',
    );
  });

  it('allows anything with no history', () => {
    expect(hardModeViolation('ΓΑΤΑ', [])).toBeNull();
  });
});

describe('migrateLingoStatsEntry', () => {
  it('counts old flat stats as classic', () => {
    const old = {
      played: 5,
      won: 3,
      streak: 2,
      bestStreak: 3,
      distribution: [0, 1, 2, 0, 0, 0],
    };
    const migrated = migrateLingoStatsEntry(old, 6);
    expect(migrated.classic?.played).toBe(5);
    expect(migrated.classic?.won).toBe(3);
    expect(migrated['first-timed']).toBeUndefined();
    expect(migrated.first).toBeUndefined();
  });

  it('keeps nested per-variant stats', () => {
    const nested = {
      classic: { played: 2, won: 1, streak: 1, bestStreak: 1, distribution: [] },
      'first-timed': { played: 4, won: 4, streak: 4, bestStreak: 4, distribution: [4] },
      bogus: { played: 99 },
    };
    const migrated = migrateLingoStatsEntry(nested, 6);
    expect(migrated.classic?.played).toBe(2);
    expect(migrated['first-timed']?.played).toBe(4);
    expect(migrated.first).toBeUndefined();
  });

  it('returns empty for garbage', () => {
    expect(migrateLingoStatsEntry(null, 6)).toEqual({});
    expect(migrateLingoStatsEntry('nope', 6)).toEqual({});
    expect(migrateLingoStatsEntry({}, 6)).toEqual({});
  });
});

describe('kids hint', () => {
  it('reveals the leftmost unknown position', () => {
    expect(nextHintPosition(4, [], [], false)).toBe(0);
    expect(nextHintPosition(4, [], [0], false)).toBe(1);
    expect(nextHintPosition(4, [], [], true)).toBe(1);
    expect(
      nextHintPosition(
        4,
        [{ guess: 'ΓΑΤΑ', pattern: ['green', 'gray', 'green', 'gray'] }],
        [],
        false,
      ),
    ).toBe(1);
    expect(
      nextHintPosition(
        4,
        [{ guess: 'ΓΑΤΑ', pattern: ['green', 'green', 'green', 'green'] }],
        [],
        false,
      ),
    ).toBeNull();
  });

  it('each hint costs a star, minimum one', () => {
    expect(lingoStarsWithHints(2, 10, true, 0)).toBe(3);
    expect(lingoStarsWithHints(2, 10, true, 1)).toBe(2);
    expect(lingoStarsWithHints(2, 10, true, 2)).toBe(1);
    expect(lingoStarsWithHints(9, 10, true, 2)).toBe(1);
    expect(lingoStarsWithHints(10, 10, false, 1)).toBe(0);
  });
});
