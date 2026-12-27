import { dictionaryWords } from './dictionary';
import { KIDS_FREQUENCY_RANK } from './kids-frequency';
import { KIDS5_FREQUENCY_RANK } from './kids5-frequency';
import { FAMILY_ANSWERS, FAMILY_EXTRA } from './words-family';
import { HARD_ANSWERS, HARD_EXTRA } from './words-hard';
import { KIDS_ANSWERS, KIDS_EXTRA } from './words-kids';
import { KIDS5_ANSWERS, KIDS5_EXTRA } from './words-kids5';

/**
 * «🔤 Lingo» word pools and difficulty configuration.
 *
 * Answer pools are curated and mirrored server-side by index for
 * battles (scripts/generate-lingo-sql.mjs regenerates the SQL from
 * these files), so word order must stay stable: append, never
 * reorder. Allowed guesses additionally include a real Greek
 * dictionary (src/lingo/dictionary.ts) so valid words are accepted.
 *
 * Kids answers use an "easy subset" of KIDS_ANSWERS, chosen by the
 * scoring rubric in kidsWordScore() below; the full list stays as
 * the append-only source so indices never shift.
 */

export type LingoDifficulty = 'kids' | 'kids5' | 'family' | 'hard';

export interface LingoDifficultyInfo {
  id: LingoDifficulty;
  icon: string;
  label: string;
  wordLength: number;
  maxAttempts: number;
}

export const LINGO_DIFFICULTIES: readonly LingoDifficultyInfo[] = [
  { id: 'kids', icon: '🟢', label: 'Παιδιά', wordLength: 4, maxAttempts: 10 },
  { id: 'kids5', icon: '🧒', label: 'Παιδιά 5', wordLength: 5, maxAttempts: 10 },
  { id: 'family', icon: '🟡', label: 'Οικογενειακό', wordLength: 5, maxAttempts: 6 },
  { id: 'hard', icon: '🔴', label: 'Δύσκολο', wordLength: 6, maxAttempts: 6 },
];

export function isLingoDifficulty(value: unknown): value is LingoDifficulty {
  return (
    value === 'kids' ||
    value === 'kids5' ||
    value === 'family' ||
    value === 'hard'
  );
}

/** Kids levels (4 and 5 letters) share hints/category/TTS rules. */
export function isKidsLingoDifficulty(
  difficulty: LingoDifficulty,
): boolean {
  return difficulty === 'kids' || difficulty === 'kids5';
}

export function lingoDifficultyInfo(
  difficulty: LingoDifficulty,
): LingoDifficultyInfo {
  return (
    LINGO_DIFFICULTIES.find((entry) => entry.id === difficulty) ??
    (LINGO_DIFFICULTIES[2] as LingoDifficultyInfo)
  );
}

export function lingoDifficultyLabel(difficulty: LingoDifficulty): string {
  const info = lingoDifficultyInfo(difficulty);
  return `${info.icon} ${info.label}`;
}

// --- Kids easy-subset rubric -------------------------------------------
//
// Which 4-letter words are actually easy for a 7-10-year-old?
// Each KIDS_ANSWERS word is scored; score >= KIDS_EASY_THRESHOLD
// enters the answer rotation (solo, battle and daily).
//
//   +3  concrete, imageable category (🐾 animals, 🍎 food,
//       🏠 home, 🌿 nature, 🙂 body/people, 👕 clothes)
//   +2  familiar activity category (🎨 play/school, 🚗 city)
//   +1  time/weather (☀️);  +0 abstract/other (💭)
//   +3/+2/+1  everyday frequency rank in the Greek top-50k
//       (FrequencyWords, CC BY-SA): rank < 2000 / < 6000 / < 15000
//   -1  per phonetically opaque digraph (ΟΥ ΕΙ ΟΙ ΑΙ ΥΙ ΜΠ ΝΤ ΓΚ
//       ΤΣ ΤΖ) — spelling a child cannot sound out letter by letter
//   -1  double consonant
//   -3  abstract concept hiding in a concrete category (denylist)
//
// Examples: ΓΑΤΑ 6 (animal, very frequent, transparent) and
// ΜΗΛΟ 5 are in; ΤΣΑΙ 4 (ΤΣ+ΑΙ digraphs, kept only via high
// frequency) is the edge; ΨΥΧΗ (abstract, denylisted), ΘΗΚΗ 1
// and ΣΙΓΗ 0 are out. Words below the threshold remain accepted
// guesses, they just never come up as the secret word.

export const KIDS_EASY_THRESHOLD = 4;

const KIDS_CATEGORY_POINTS: Record<string, number> = {
  '🐾': 3,
  '🍎': 3,
  '🏠': 3,
  '🌿': 3,
  '🙂': 3,
  '👕': 3,
  '🎨': 2,
  '🚗': 2,
  '☀️': 1,
  '💭': 0,
};

const OPAQUE_DIGRAPHS = ['ΟΥ', 'ΕΙ', 'ΟΙ', 'ΑΙ', 'ΥΙ', 'ΜΠ', 'ΝΤ', 'ΓΚ', 'ΤΣ', 'ΤΖ'];

/** Abstract words that sit in concrete categories. */
const KIDS_ABSTRACT_DENYLIST = new Set(['ΦΥΣΗ', 'ΨΥΧΗ', 'ΦΩΝΗ', 'ΣΤΑΡ']);

/** Rubric score of one kids word (see rubric above). */
export function kidsWordScore(
  word: string,
  category: string,
  frequencyRank: number,
): number {
  let score = KIDS_CATEGORY_POINTS[category] ?? 0;
  if (frequencyRank >= 0) {
    score += frequencyRank < 2000 ? 3 : frequencyRank < 6000 ? 2 : frequencyRank < 15000 ? 1 : 0;
  }
  for (const digraph of OPAQUE_DIGRAPHS) {
    if (word.includes(digraph)) score -= 1;
  }
  if (/(.)\1/.test(word)) score -= 1;
  if (KIDS_ABSTRACT_DENYLIST.has(word)) score -= 3;
  return score;
}

/**
 * Indices into KIDS_ANSWERS that form the easy answer rotation,
 * in original (append-only) order. Mirrored server-side by
 * scripts/generate-lingo-sql.mjs using the same rubric.
 */
export const KIDS_EASY_INDICES: readonly number[] = KIDS_ANSWERS.flatMap(
  ([word, category], index) =>
    kidsWordScore(word, category, KIDS_FREQUENCY_RANK[index] ?? -1) >=
    KIDS_EASY_THRESHOLD
      ? [index]
      : [],
);

/** Easy kids answers with their category emoji, in pool order. */
export const KIDS_EASY_ANSWERS: ReadonlyArray<readonly [string, string]> =
  KIDS_EASY_INDICES.map(
    (index) => KIDS_ANSWERS[index] as readonly [string, string],
  );

/** Same rubric/threshold for the 5-letter kids level. */
export const KIDS5_EASY_INDICES: readonly number[] = KIDS5_ANSWERS.flatMap(
  ([word, category], index) =>
    kidsWordScore(word, category, KIDS5_FREQUENCY_RANK[index] ?? -1) >=
    KIDS_EASY_THRESHOLD
      ? [index]
      : [],
);

/** Easy 5-letter kids answers with category emoji, in pool order. */
export const KIDS5_EASY_ANSWERS: ReadonlyArray<readonly [string, string]> =
  KIDS5_EASY_INDICES.map(
    (index) => KIDS5_ANSWERS[index] as readonly [string, string],
  );

/** Answer words per difficulty, in mirrored (server) order. */
export function lingoAnswers(difficulty: LingoDifficulty): readonly string[] {
  if (difficulty === 'kids') return KIDS_EASY_ANSWERS.map(([word]) => word);
  if (difficulty === 'kids5') return KIDS5_EASY_ANSWERS.map(([word]) => word);
  if (difficulty === 'hard') return HARD_ANSWERS;
  return FAMILY_ANSWERS;
}

/** Category emoji hint for a kids answer (null for other levels). */
export function lingoKidsCategory(
  word: string,
  difficulty?: LingoDifficulty,
): string | null {
  const pool =
    difficulty === 'kids5'
      ? KIDS5_ANSWERS
      : difficulty === 'kids'
        ? KIDS_ANSWERS
        : [...KIDS_ANSWERS, ...KIDS5_ANSWERS];
  const entry = pool.find(([candidate]) => candidate === word);
  return entry ? entry[1] : null;
}

const allowedCache = new Map<LingoDifficulty, ReadonlySet<string>>();

/**
 * Every accepted guess: curated answers + extra list + the Greek
 * dictionary words of that length (src/lingo/dictionary.ts).
 */
export function lingoAllowed(difficulty: LingoDifficulty): ReadonlySet<string> {
  const cached = allowedCache.get(difficulty);
  if (cached) return cached;
  const info = lingoDifficultyInfo(difficulty);
  const extra =
    difficulty === 'kids'
      ? KIDS_EXTRA
      : difficulty === 'kids5'
        ? KIDS5_EXTRA
        : difficulty === 'hard'
          ? HARD_EXTRA
          : FAMILY_EXTRA;
  const set = new Set<string>([
    ...lingoAnswers(difficulty),
    ...(difficulty === 'kids'
      ? KIDS_ANSWERS.map(([word]) => word)
      : difficulty === 'kids5'
        ? KIDS5_ANSWERS.map(([word]) => word)
        : []),
    ...extra,
    ...dictionaryWords(info.wordLength as 4 | 5 | 6),
  ]);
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
