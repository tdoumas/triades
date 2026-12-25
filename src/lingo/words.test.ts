import { describe, expect, it } from 'vitest';
import {
  KIDS_EASY_ANSWERS,
  KIDS_EASY_INDICES,
  LINGO_DIFFICULTIES,
  isAllowedGuess,
  kidsWordScore,
  lingoAllowed,
  lingoAnswers,
  lingoKidsCategory,
  pickLingoWord,
  type LingoDifficulty,
} from './words';
import { dictionaryWords } from './dictionary';
import { KIDS_FREQUENCY_RANK } from './kids-frequency';
import { KIDS_ANSWERS, KIDS_EXTRA } from './words-kids';
import { FAMILY_ANSWERS, FAMILY_EXTRA } from './words-family';
import { HARD_ANSWERS, HARD_EXTRA } from './words-hard';

const POOLS: Record<
  LingoDifficulty,
  { answers: readonly string[]; extra: readonly string[]; min: number }
> = {
  kids: {
    answers: KIDS_ANSWERS.map(([word]) => word),
    extra: KIDS_EXTRA,
    min: 150,
  },
  family: { answers: FAMILY_ANSWERS, extra: FAMILY_EXTRA, min: 300 },
  hard: { answers: HARD_ANSWERS, extra: HARD_EXTRA, min: 250 },
};

describe('word lists', () => {
  for (const info of LINGO_DIFFICULTIES) {
    const pool = POOLS[info.id];

    it(`${info.id}: enough answers of the right length`, () => {
      expect(pool.answers.length).toBeGreaterThanOrEqual(pool.min);
      if (info.id !== 'kids') {
        expect(lingoAnswers(info.id)).toEqual(pool.answers);
      }
      for (const word of [...pool.answers, ...pool.extra]) {
        expect(word).toMatch(/^[Α-Ω]+$/);
        expect([...word]).toHaveLength(info.wordLength);
      }
    });

    it(`${info.id}: no duplicates and extra disjoint from answers`, () => {
      expect(new Set(pool.answers).size).toBe(pool.answers.length);
      expect(new Set(pool.extra).size).toBe(pool.extra.length);
      const answers = new Set(pool.answers);
      expect(pool.extra.filter((word) => answers.has(word))).toEqual([]);
    });

    it(`${info.id}: allowed guesses include the Greek dictionary`, () => {
      const dictionary = dictionaryWords(info.wordLength as 4 | 5 | 6);
      expect(dictionary.length).toBeGreaterThan(2500);
      const allowed = lingoAllowed(info.id);
      for (const word of dictionary) expect(allowed.has(word)).toBe(true);
      for (const word of [...pool.answers, ...pool.extra]) {
        expect(allowed.has(word)).toBe(true);
      }
      expect(allowed.size).toBeGreaterThanOrEqual(dictionary.length);
    });
  }

  it('kids answers all carry a category emoji', () => {
    for (const [word, emoji] of KIDS_ANSWERS) {
      expect(emoji.length).toBeGreaterThan(0);
      expect(lingoKidsCategory(word)).toBe(emoji);
    }
    expect(lingoKidsCategory('ΩΩΩΩ')).toBeNull();
  });

  it('kids answers are the easy subset chosen by the rubric', () => {
    expect(KIDS_EASY_ANSWERS.length).toBe(64);
    expect(lingoAnswers('kids')).toEqual(
      KIDS_EASY_ANSWERS.map(([word]) => word),
    );
    // Indices stay in original append-only order.
    expect([...KIDS_EASY_INDICES]).toEqual(
      [...KIDS_EASY_INDICES].sort((a, b) => a - b),
    );
    const easy = new Set(lingoAnswers('kids'));
    // Concrete + frequent + transparent: in.
    for (const word of ['ΓΑΤΑ', 'ΜΗΛΟ', 'ΝΕΡΟ', 'ΧΕΡΙ', 'ΚΟΤΑ']) {
      expect(easy.has(word)).toBe(true);
    }
    // Abstract / rare / opaque: out of rotation, still guessable.
    for (const word of ['ΨΥΧΗ', 'ΦΥΣΗ', 'ΘΗΚΗ', 'ΣΙΓΗ', 'ΧΟΛΗ']) {
      expect(easy.has(word)).toBe(false);
      expect(isAllowedGuess('kids', word)).toBe(true);
    }
    // No abstract 💭 word in the rotation.
    for (const [, emoji] of KIDS_EASY_ANSWERS) {
      expect(emoji).not.toBe('💭');
    }
    expect(lingoDifficultyAttempts()).toBe(10);
  });

  it('rubric scores match the documented examples', () => {
    const scoreOf = (word: string) => {
      const index = KIDS_ANSWERS.findIndex(([candidate]) => candidate === word);
      const entry = KIDS_ANSWERS[index]!;
      return kidsWordScore(word, entry[1], KIDS_FREQUENCY_RANK[index] ?? -1);
    };
    expect(scoreOf('ΓΑΤΑ')).toBe(6);
    expect(scoreOf('ΜΗΛΟ')).toBe(5);
    expect(scoreOf('ΤΣΑΙ')).toBe(4);
    expect(scoreOf('ΣΙΓΗ')).toBe(0);
    expect(scoreOf('ΨΥΧΗ')).toBeLessThan(4);
  });

  it('accepts real dictionary words that are not curated', () => {
    // Common Greek words absent from the curated lists.
    expect(isAllowedGuess('kids', 'ΣΠΙΤ')).toBe(false); // not a word
    expect(isAllowedGuess('kids', 'ΚΑΦΕ')).toBe(true);
    expect(isAllowedGuess('family', 'ΠΑΙΔΙ')).toBe(true);
    expect(isAllowedGuess('family', 'ΑΓΟΡΙ')).toBe(true);
    expect(isAllowedGuess('hard', 'ΜΑΘΗΤΗ')).toBe(true);
  });

  it('validates guesses against the allowed list', () => {
    const [first] = FAMILY_ANSWERS;
    expect(isAllowedGuess('family', first!)).toBe(true);
    expect(isAllowedGuess('family', 'ΩΩΩΩΩ')).toBe(false);
    expect(isAllowedGuess('kids', first!)).toBe(false);
  });

  it('picks words without immediate repeats', () => {
    const avoid = FAMILY_ANSWERS[0]!;
    for (let i = 0; i < 50; i += 1) {
      expect(pickLingoWord('family', avoid)).not.toBe(avoid);
    }
    expect(FAMILY_ANSWERS).toContain(pickLingoWord('family', null, () => 0));
  });
});


function lingoDifficultyAttempts(): number {
  return LINGO_DIFFICULTIES.find((info) => info.id === 'kids')!.maxAttempts;
}
