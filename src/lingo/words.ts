import { FAMILY_ANSWERS, FAMILY_EXTRA } from './words-family';
import { HARD_ANSWERS, HARD_EXTRA } from './words-hard';
import { KIDS_ANSWERS, KIDS_EXTRA } from './words-kids';

/**
 * «🔤 Lingo» word pools and difficulty configuration.
 *
 * The answer pools are mirrored server-side by index for battles
 * (scripts/generate-lingo-sql.mjs regenerates the SQL arrays from
 * these files), so word order must stay stable: append, never
 * reorder.
 */

export type LingoDifficulty = 'kids' | 'family' | 'hard';

export interface LingoDifficultyInfo {
  id: LingoDifficulty;
  icon: string;
  label: string;
  wordLength: number;
  maxAttempts: number;
}

export const LINGO_DIFFICULTIES: readonly LingoDifficultyInfo[] = [
  { id: 'kids', icon: '🟢', label: 'Παιδιά', wordLength: 4, maxAttempts: 8 },
  { id: 'family', icon: '🟡', label: 'Οικογενειακό', wordLength: 5, maxAttempts: 6 },
  { id: 'hard', icon: '🔴', label: 'Δύσκολο', wordLength: 6, maxAttempts: 6 },
];

export function isLingoDifficulty(value: unknown): value is LingoDifficulty {
  return value === 'kids' || value === 'family' || value === 'hard';
}

export function lingoDifficultyInfo(
  difficulty: LingoDifficulty,
): LingoDifficultyInfo {
  return (
    LINGO_DIFFICULTIES.find((entry) => entry.id === difficulty) ??
    (LINGO_DIFFICULTIES[1] as LingoDifficultyInfo)
  );
}

export function lingoDifficultyLabel(difficulty: LingoDifficulty): string {
  const info = lingoDifficultyInfo(difficulty);
  return `${info.icon} ${info.label}`;
}

/** Answer words per difficulty, in mirrored (server) order. */
export function lingoAnswers(difficulty: LingoDifficulty): readonly string[] {
  if (difficulty === 'kids') return KIDS_ANSWERS.map(([word]) => word);
  if (difficulty === 'hard') return HARD_ANSWERS;
  return FAMILY_ANSWERS;
}

/** Category emoji hint for a kids answer (null for other levels). */
export function lingoKidsCategory(word: string): string | null {
  const entry = KIDS_ANSWERS.find(([candidate]) => candidate === word);
  return entry ? entry[1] : null;
}

const allowedCache = new Map<LingoDifficulty, ReadonlySet<string>>();

/** Every accepted guess: answers plus the extra list. */
export function lingoAllowed(difficulty: LingoDifficulty): ReadonlySet<string> {
  const cached = allowedCache.get(difficulty);
  if (cached) return cached;
  const extra =
    difficulty === 'kids'
      ? KIDS_EXTRA
      : difficulty === 'hard'
        ? HARD_EXTRA
        : FAMILY_EXTRA;
  const set = new Set<string>([...lingoAnswers(difficulty), ...extra]);
  allowedCache.set(difficulty, set);
  return set;
}

export function isAllowedGuess(
  difficulty: LingoDifficulty,
  guess: string,
): boolean {
  return lingoAllowed(difficulty).has(guess);
}

/** Random answer, avoiding an immediate repeat of `avoid`. */
export function pickLingoWord(
  difficulty: LingoDifficulty,
  avoid: string | null,
  random: () => number = Math.random,
): string {
  const pool = lingoAnswers(difficulty);
  let word = pool[Math.floor(random() * pool.length)] as string;
  let guard = 0;
  while (pool.length > 1 && word === avoid && guard < 20) {
    word = pool[Math.floor(random() * pool.length)] as string;
    guard += 1;
  }
  return word;
}
