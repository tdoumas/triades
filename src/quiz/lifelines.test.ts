import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../game/rng';
import {
  QUIZ_LIFELINES,
  audiencePercents,
  fiftyFiftyRemoved,
  lifelineUses,
  phoneHint,
} from './lifelines';
import { pickQuizQuestions } from './questions';

describe('quiz lifelines', () => {
  it('offers the four lifelines, generous for kids', () => {
    expect(QUIZ_LIFELINES.map((l) => l.id)).toEqual([
      'fifty',
      'swap',
      'audience',
      'phone',
    ]);
    expect(lifelineUses('kids')).toBe(2);
    expect(lifelineUses('family')).toBe(1);
    expect(lifelineUses('hard')).toBe(1);
  });

  it('50:50 removes exactly two wrong answers, never the correct one', () => {
    for (let seed = 1; seed <= 60; seed++) {
      const rng = mulberry32(seed);
      for (let correct = 0; correct < 4; correct++) {
        const removed = fiftyFiftyRemoved(correct, rng);
        expect(removed).toHaveLength(2);
        expect(new Set(removed).size).toBe(2);
        expect(removed).not.toContain(correct);
        for (const index of removed) {
          expect(index).toBeGreaterThanOrEqual(0);
          expect(index).toBeLessThanOrEqual(3);
        }
      }
    }
  });

  it('audience vote sums to 100 and the correct answer leads', () => {
    for (let seed = 1; seed <= 80; seed++) {
      const rng = mulberry32(seed * 13);
      const correct = seed % 4;
      const percents = audiencePercents(correct, new Set(), rng);
      expect(percents.reduce((a, b) => a + b, 0)).toBe(100);
      expect(percents[correct]).toBe(Math.max(...percents));
      expect(percents[correct]).toBeGreaterThanOrEqual(46);
      for (const percent of percents) expect(percent).toBeGreaterThan(0);
    }
  });

  it('audience vote respects 50:50 removals', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const rng = mulberry32(seed * 7);
      const correct = seed % 4;
      const removed = new Set(fiftyFiftyRemoved(correct, rng));
      const percents = audiencePercents(correct, removed, rng);
      expect(percents.reduce((a, b) => a + b, 0)).toBe(100);
      for (const index of removed) expect(percents[index]).toBe(0);
      expect(percents[correct]).toBeGreaterThan(50);
    }
  });

  it('phone hint mentions the first letter of the correct answer', () => {
    const picks = pickQuizQuestions('all', 'kids', 1234, 10);
    for (const pick of picks) {
      const hint = phoneHint(pick, 'kids', mulberry32(5));
      const correctText =
        pick.question.options[pick.optionOrder[pick.correctDisplayIndex] as number] ?? '';
      expect(hint).toContain(`«${correctText.trim().charAt(0).toUpperCase()}»`);
      expect(hint.length).toBeGreaterThan(10);
    }
  });
});
