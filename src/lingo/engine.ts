/**
 * «🔤 Lingo» pure game logic: letter normalization, guess scoring
 * (with correct duplicate-letter handling), keyboard state, stars
 * and solo statistics. No DOM, so it is unit-testable; the server
 * mirrors evaluateGuess() in SQL (lingo_pattern) for battles.
 */

import { lingoStars } from '../endCard';

export type LetterState = 'green' | 'yellow' | 'gray';

/** The 24 Greek letters, in keyboard rows. */
export const GREEK_KEYBOARD_ROWS: readonly (readonly string[])[] = [
  ['Ε', 'Ρ', 'Τ', 'Υ', 'Θ', 'Ι', 'Ο', 'Π'],
  ['Α', 'Σ', 'Δ', 'Φ', 'Γ', 'Η', 'Ξ', 'Κ', 'Λ'],
  ['Ζ', 'Χ', 'Ψ', 'Ω', 'Β', 'Ν', 'Μ'],
];

export const GREEK_LETTERS: readonly string[] = GREEK_KEYBOARD_ROWS.flat();

const TONOS_MAP: Record<string, string> = {
  Ά: 'Α',
  Έ: 'Ε',
  Ή: 'Η',
  Ί: 'Ι',
  Ό: 'Ο',
  Ύ: 'Υ',
  Ώ: 'Ω',
  Ϊ: 'Ι',
  Ϋ: 'Υ',
  ΐ: 'Ι',
  ΰ: 'Υ',
};

/**
 * Uppercase, strip tonos/dialytika, final sigma becomes Σ.
 * Anything that is not a Greek letter is dropped.
 */
export function normalizeGreek(input: string): string {
  let out = '';
  for (const char of input.toUpperCase()) {
    const mapped = TONOS_MAP[char] ?? char;
    if (mapped === 'ς' || mapped === 'Σ') {
      out += 'Σ';
    } else if (GREEK_LETTERS.includes(mapped)) {
      out += mapped;
    }
  }
  return out;
}

/**
 * Score a guess against the answer. Two passes so duplicates are
 * handled correctly: greens consume answer letters first, then a
 * yellow is only given while an unconsumed copy remains.
 */
export function evaluateGuess(guess: string, answer: string): LetterState[] {
  const result: LetterState[] = Array.from(
    { length: guess.length },
    () => 'gray' as LetterState,
  );
  const remaining = new Map<string, number>();
  for (let i = 0; i < answer.length; i += 1) {
    const letter = answer[i] as string;
    if (guess[i] === letter) {
      result[i] = 'green';
    } else {
      remaining.set(letter, (remaining.get(letter) ?? 0) + 1);
    }
  }
  for (let i = 0; i < guess.length; i += 1) {
    if (result[i] === 'green') continue;
    const letter = guess[i] as string;
    const count = remaining.get(letter) ?? 0;
    if (count > 0) {
      result[i] = 'yellow';
      remaining.set(letter, count - 1);
    }
  }
  return result;
}

/** Compact pattern string ('G'/'Y'/'X'), as stored by the server. */
export function patternToString(pattern: readonly LetterState[]): string {
  return pattern
    .map((state) => (state === 'green' ? 'G' : state === 'yellow' ? 'Y' : 'X'))
    .join('');
}

export function patternFromString(pattern: string): LetterState[] {
  return [...pattern].map((char) =>
    char === 'G' ? 'green' : char === 'Y' ? 'yellow' : 'gray',
  );
}

const STATE_RANK: Record<LetterState, number> = { gray: 1, yellow: 2, green: 3 };

/**
 * Best-known state per letter across all guesses, for keyboard
 * coloring: green beats yellow beats gray, and a letter that was
 * ever green/yellow never falls back to gray because of a duplicate.
 */
export function keyboardStates(
  guesses: readonly { guess: string; pattern: readonly LetterState[] }[],
): Map<string, LetterState> {
  const states = new Map<string, LetterState>();
  for (const { guess, pattern } of guesses) {
    for (let i = 0; i < guess.length; i += 1) {
      const letter = guess[i] as string;
      const state = pattern[i] as LetterState;
      const previous = states.get(letter);
      if (!previous || STATE_RANK[state] > STATE_RANK[previous]) {
        states.set(letter, state);
      }
    }
  }
  return states;
}

export { lingoStars };

// --- Variants -----------------------------------------------------------

/**
 * How a game is played, on top of the difficulty:
 * - classic: no help, no clock (the original game);
 * - first-timed: the first letter is given/locked, 2:00 total clock;
 * - first: the first letter is given/locked, no clock (relaxed/kids).
 */
export type LingoVariant = 'classic' | 'first-timed' | 'first';

export interface LingoVariantInfo {
  id: LingoVariant;
  icon: string;
  label: string;
  /** Short explanation shown under the picker. */
  hint: string;
  firstLetter: boolean;
  /** Total countdown in seconds, or null for no clock. */
  timeLimitSeconds: number | null;
}

export const LINGO_TIME_LIMIT_SECONDS = 120;

export const LINGO_VARIANTS: readonly LingoVariantInfo[] = [
  {
    id: 'classic',
    icon: '🔤',
    label: 'Κλασικό',
    hint: 'Χωρίς βοήθεια, χωρίς χρόνο',
    firstLetter: false,
    timeLimitSeconds: null,
  },
  {
    id: 'first-timed',
    icon: '⏱️',
    label: 'Πρώτο γράμμα + χρόνος',
    hint: 'Το πρώτο γράμμα δίνεται, έχεις 2:00 συνολικά',
    firstLetter: true,
    timeLimitSeconds: LINGO_TIME_LIMIT_SECONDS,
  },
  {
    id: 'first',
    icon: '🔠',
    label: 'Πρώτο γράμμα',
    hint: 'Το πρώτο γράμμα δίνεται, χωρίς χρόνο',
    firstLetter: true,
    timeLimitSeconds: null,
  },
];

export function isLingoVariant(value: unknown): value is LingoVariant {
  return value === 'classic' || value === 'first-timed' || value === 'first';
}

export function lingoVariantInfo(variant: LingoVariant): LingoVariantInfo {
  return (
    LINGO_VARIANTS.find((entry) => entry.id === variant) ??
    (LINGO_VARIANTS[0] as LingoVariantInfo)
  );
}

export function lingoVariantLabel(variant: LingoVariant): string {
  const info = lingoVariantInfo(variant);
  return `${info.icon} ${info.label}`;
}

/** Whole seconds left until a deadline (never negative). */
export function remainingSeconds(deadlineMs: number, nowMs: number): number {
  return Math.max(0, Math.ceil((deadlineMs - nowMs) / 1000));
}

export function isTimeUp(deadlineMs: number, nowMs: number): boolean {
  return nowMs >= deadlineMs;
}

/** 120 -> "2:00", 65 -> "1:05", 9 -> "0:09". */
export function formatCountdown(totalSeconds: number): string {
  const safe = Math.max(0, Math.round(totalSeconds));
  const minutes = Math.floor(safe / 60);
  const seconds = safe % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

// --- Hard mode (🔥 σκληρός κανόνας) -------------------------------------

/**
 * With hard mode on, every guess must use the hints already
 * revealed: green letters stay in their position and yellow (or
 * green) letters must appear at least as many times as the most
 * copies revealed in a single earlier guess. Returns a Greek
 * rejection message, or null when the guess is legal. The server
 * mirrors this in SQL (lingo_hard_mode_violation) for battles.
 */
export function hardModeViolation(
  guess: string,
  history: readonly { guess: string; pattern: readonly LetterState[] }[],
): string | null {
  for (const row of history) {
    for (let i = 0; i < row.guess.length; i += 1) {
      if (row.pattern[i] === 'green' && guess[i] !== row.guess[i]) {
        return `Πρέπει να χρησιμοποιήσεις το γράμμα ${row.guess[i]} στη θέση ${i + 1}`;
      }
    }
  }
  const required = new Map<string, number>();
  for (const row of history) {
    const revealed = new Map<string, number>();
    for (let i = 0; i < row.guess.length; i += 1) {
      if (row.pattern[i] === 'green' || row.pattern[i] === 'yellow') {
        const letter = row.guess[i] as string;
        revealed.set(letter, (revealed.get(letter) ?? 0) + 1);
      }
    }
    for (const [letter, count] of revealed) {
      required.set(letter, Math.max(required.get(letter) ?? 0, count));
    }
  }
  for (const [letter, count] of required) {
    const have = [...guess].filter((candidate) => candidate === letter).length;
    if (have < count) {
      return count > 1
        ? `Πρέπει να χρησιμοποιήσεις το γράμμα ${letter} ${count} φορές`
        : `Πρέπει να χρησιμοποιήσεις το γράμμα ${letter}`;
    }
  }
  return null;
}

// --- Solo statistics (local, per profile and difficulty) ---------------

export interface LingoStats {
  played: number;
  won: number;
  streak: number;
  bestStreak: number;
  /** Wins by attempts used: index 0 = solved in 1, etc. */
  distribution: number[];
}

export function emptyLingoStats(maxAttempts: number): LingoStats {
  return {
    played: 0,
    won: 0,
    streak: 0,
    bestStreak: 0,
    distribution: Array.from({ length: maxAttempts }, () => 0),
  };
}

/** Returns a new stats object with one finished game recorded. */
export function recordLingoResult(
  stats: LingoStats,
  solved: boolean,
  attemptsUsed: number,
): LingoStats {
  const distribution = [...stats.distribution];
  while (distribution.length < attemptsUsed) distribution.push(0);
  if (solved && attemptsUsed >= 1) {
    distribution[attemptsUsed - 1] =
      (distribution[attemptsUsed - 1] ?? 0) + 1;
  }
  const streak = solved ? stats.streak + 1 : 0;
  return {
    played: stats.played + 1,
    won: stats.won + (solved ? 1 : 0),
    streak,
    bestStreak: Math.max(stats.bestStreak, streak),
    distribution,
  };
}

/** Defensive parse of stored stats (localStorage may hold anything). */
export function sanitizeLingoStats(
  value: unknown,
  maxAttempts: number,
): LingoStats {
  const base = emptyLingoStats(maxAttempts);
  if (!value || typeof value !== 'object') return base;
  const record = value as Record<string, unknown>;
  const num = (key: string): number => {
    const raw = record[key];
    return typeof raw === 'number' && Number.isFinite(raw) && raw >= 0
      ? Math.round(raw)
      : 0;
  };
  const rawDistribution = Array.isArray(record.distribution)
    ? record.distribution
    : [];
  const distribution = base.distribution.map((_, index) => {
    const raw = rawDistribution[index];
    return typeof raw === 'number' && Number.isFinite(raw) && raw >= 0
      ? Math.round(raw)
      : 0;
  });
  return {
    played: num('played'),
    won: num('won'),
    streak: num('streak'),
    bestStreak: num('bestStreak'),
    distribution,
  };
}

/**
 * Stats are stored per difficulty AND variant. Older saves hold one
 * flat LingoStats per difficulty (played before variants existed);
 * those count as classic. Accepts either shape and returns the
 * nested per-variant record, sanitized.
 */
export function migrateLingoStatsEntry(
  value: unknown,
  maxAttempts: number,
): Partial<Record<LingoVariant, LingoStats>> {
  if (!value || typeof value !== 'object') return {};
  const record = value as Record<string, unknown>;
  if (typeof record.played === 'number') {
    return { classic: sanitizeLingoStats(record, maxAttempts) };
  }
  const out: Partial<Record<LingoVariant, LingoStats>> = {};
  for (const variant of LINGO_VARIANTS) {
    if (record[variant.id] !== undefined) {
      out[variant.id] = sanitizeLingoStats(record[variant.id], maxAttempts);
    }
  }
  return out;
}

/** Speak a word aloud in Greek (kids end-of-game 🔊). */
export function speakLingoWord(word: string): void {
  try {
    const synth = window.speechSynthesis;
    if (!synth) return;
    synth.cancel();
    const utterance = new SpeechSynthesisUtterance(word.toLowerCase());
    utterance.lang = 'el-GR';
    utterance.rate = 0.85;
    const voice = synth
      .getVoices()
      .find((candidate) => candidate.lang.toLowerCase().startsWith('el'));
    if (voice) utterance.voice = voice;
    synth.speak(utterance);
  } catch {
    // Speech is a nicety; never break the game over it.
  }
}

// --- Kids hint (💡) ------------------------------------------------------

/** Max hints per kids game (solo and battle). */
export const LINGO_MAX_HINTS = 2;

/**
 * Next position a hint should reveal: the leftmost letter that is
 * not already known green, not the given first letter and not
 * already hinted. Returns null when nothing is left to reveal.
 * The server mirrors this in use_lingo_hint() for battles.
 */
export function nextHintPosition(
  wordLength: number,
  guesses: readonly { guess: string; pattern: readonly LetterState[] }[],
  hintedPositions: readonly number[],
  firstLetterGiven: boolean,
): number | null {
  const known = new Set<number>(hintedPositions);
  if (firstLetterGiven) known.add(0);
  for (const row of guesses) {
    row.pattern.forEach((state, index) => {
      if (state === 'green') known.add(index);
    });
  }
  for (let index = 0; index < wordLength; index += 1) {
    if (!known.has(index)) return index;
  }
  return null;
}

/** Stars with the hint penalty: -1 star per hint, minimum 1. */
export function lingoStarsWithHints(
  attemptsUsed: number,
  maxAttempts: number,
  solved: boolean,
  hintsUsed: number,
): number {
  const stars = lingoStars(attemptsUsed, maxAttempts, solved);
  if (stars === 0) return 0;
  return Math.max(1, stars - hintsUsed);
}
