import { describe, expect, it } from 'vitest';
import {
  LINGO_DIFFICULTIES,
  isAllowedGuess,
  lingoAllowed,
  lingoAnswers,
  lingoKidsCategory,
  pickLingoWord,
  type LingoDifficulty,
} from './words';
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
      expect(lingoAnswers(info.id)).toEqual(pool.answers);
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

    it(`${info.id}: allowed guesses are at least 1.5x the answers`, () => {
      expect(lingoAllowed(info.id).size).toBe(
        pool.answers.length + pool.extra.length,
      );
      expect(lingoAllowed(info.id).size).toBeGreaterThanOrEqual(
        pool.answers.length * 1.5,
      );
    });
  }

  it('kids answers all carry a category emoji', () => {
    for (const [word, emoji] of KIDS_ANSWERS) {
      expect(emoji.length).toBeGreaterThan(0);
      expect(lingoKidsCategory(word)).toBe(emoji);
    }
    expect(lingoKidsCategory('ΩΩΩΩ')).toBeNull();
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
