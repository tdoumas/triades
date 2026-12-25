/**
 * «🔤 Lingo» pure game logic: letter normalization, guess scoring
 * (with correct duplicate-letter handling), keyboard state, stars
 * and solo statistics. No DOM, so it is unit-testable; the server
 * mirrors evaluateGuess() in SQL (lingo_pattern) for battles.
 */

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

export { lingoStars } from '../endCard';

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
