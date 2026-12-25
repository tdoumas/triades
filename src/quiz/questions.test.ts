import { describe, expect, it } from 'vitest';
import {
  QUIZ_CATEGORIES,
  QUIZ_DIFFICULTIES,
  QUIZ_QUESTIONS,
  pickQuizQuestions,
  questionById,
  quizPoints,
  quizPool,
  quizSecondsPerQuestion,
  quizStreakBonus,
} from './questions';

describe('quiz question bank integrity', () => {
  it('has at least 10 questions per category and difficulty', () => {
    for (const category of QUIZ_CATEGORIES) {
      if (category.id === 'all') continue;
      for (const difficulty of QUIZ_DIFFICULTIES) {
        expect(
          quizPool(category.id, difficulty.id).length,
          `${category.id}/${difficulty.id}`,
        ).toBeGreaterThanOrEqual(10);
      }
    }
    expect(QUIZ_QUESTIONS.length).toBeGreaterThanOrEqual(210);
  });

  it('has unique ids in category-difficulty-nn form', () => {
    const ids = QUIZ_QUESTIONS.map((question) => question.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const question of QUIZ_QUESTIONS) {
      expect(question.id).toMatch(
        new RegExp(`^${question.category}-${question.difficulty}-\\d{2}$`),
      );
      expect(questionById(question.id)).toBe(question);
    }
  });

  it('every question has 4 distinct options and a valid correct index', () => {
    for (const question of QUIZ_QUESTIONS) {
      expect(question.options, question.id).toHaveLength(4);
      expect(new Set(question.options).size, question.id).toBe(4);
      expect(question.correct, question.id).toBeGreaterThanOrEqual(0);
      expect(question.correct, question.id).toBeLessThanOrEqual(3);
      expect(question.text.trim().length, question.id).toBeGreaterThan(3);
      expect(question.emoji.trim().length, question.id).toBeGreaterThan(0);
      for (const option of question.options) {
        expect(option.trim().length, question.id).toBeGreaterThan(0);
      }
    }
  });

  it('has no duplicate question texts within a pool', () => {
    for (const difficulty of QUIZ_DIFFICULTIES) {
      const texts = quizPool('all', difficulty.id).map((q) => q.text);
      expect(new Set(texts).size).toBe(texts.length);
    }
  });
});

describe('pickQuizQuestions', () => {
  it('is deterministic for the same seed and settings', () => {
    const a = pickQuizQuestions('all', 'family', 424242);
    const b = pickQuizQuestions('all', 'family', 424242);
    expect(a.map((pick) => pick.question.id)).toEqual(
      b.map((pick) => pick.question.id),
    );
    expect(a.map((pick) => pick.optionOrder)).toEqual(
      b.map((pick) => pick.optionOrder),
    );
  });

  it('picks 10 questions without repeats from the right pool', () => {
    for (const difficulty of QUIZ_DIFFICULTIES) {
      const picks = pickQuizQuestions('animals', difficulty.id, 12345);
      expect(picks).toHaveLength(10);
      expect(new Set(picks.map((pick) => pick.question.id)).size).toBe(10);
      for (const pick of picks) {
        expect(pick.question.category).toBe('animals');
        expect(pick.question.difficulty).toBe(difficulty.id);
      }
    }
    const all = pickQuizQuestions('all', 'kids', 999);
    expect(all).toHaveLength(10);
    expect(new Set(all.map((pick) => pick.question.id)).size).toBe(10);
    for (const pick of all) expect(pick.question.difficulty).toBe('kids');
  });

  it('shuffles options as a permutation pointing at the correct answer', () => {
    const picks = pickQuizQuestions('all', 'hard', 777);
    for (const pick of picks) {
      expect([...pick.optionOrder].sort()).toEqual([0, 1, 2, 3]);
      expect(pick.optionOrder[pick.correctDisplayIndex]).toBe(
        pick.question.correct,
      );
    }
  });

  it('different seeds usually give different matches', () => {
    const a = pickQuizQuestions('all', 'family', 1).map((p) => p.question.id);
    const b = pickQuizQuestions('all', 'family', 2).map((p) => p.question.id);
    expect(a).not.toEqual(b);
  });
});

describe('quiz scoring', () => {
  it('awards 100 base plus up to 100 speed bonus', () => {
    expect(quizPoints(true, 15000, 15000)).toBe(200);
    expect(quizPoints(true, 7500, 15000)).toBe(150);
    expect(quizPoints(true, 0, 15000)).toBe(100);
    expect(quizPoints(false, 15000, 15000)).toBe(0);
    expect(quizPoints(true, 99999, 15000)).toBe(200);
  });

  it('caps the streak bonus at 50', () => {
    expect(quizStreakBonus(0)).toBe(0);
    expect(quizStreakBonus(1)).toBe(10);
    expect(quizStreakBonus(5)).toBe(50);
    expect(quizStreakBonus(12)).toBe(50);
  });

  it('gives kids more time per question', () => {
    expect(quizSecondsPerQuestion('kids')).toBe(20);
    expect(quizSecondsPerQuestion('family')).toBe(15);
    expect(quizSecondsPerQuestion('hard')).toBe(15);
  });
});
