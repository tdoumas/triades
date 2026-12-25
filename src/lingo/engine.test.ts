import { describe, expect, it } from 'vitest';
import {
  GREEK_LETTERS,
  emptyLingoStats,
  evaluateGuess,
  keyboardStates,
  lingoStars,
  normalizeGreek,
  patternFromString,
  patternToString,
  recordLingoResult,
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
