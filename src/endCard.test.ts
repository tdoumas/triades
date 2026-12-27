import { describe, expect, it } from 'vitest';
import {
  arrowsStars,
  blocksStars,
  endCardHtml,
  quizStars,
  spotStars,
  tilesStars,
} from './endCard';

describe('arrowsStars', () => {
  it('maps drops remaining to stars', () => {
    expect(arrowsStars(3)).toBe(3);
    expect(arrowsStars(2)).toBe(2);
    expect(arrowsStars(1)).toBe(1);
    expect(arrowsStars(0)).toBe(0);
  });
});

describe('spotStars', () => {
  it('rewards flawless rounds', () => {
    expect(spotStars(0, 0)).toBe(3);
    expect(spotStars(1, 0)).toBe(2);
    expect(spotStars(0, 2)).toBe(2);
    expect(spotStars(2, 1)).toBe(1);
    expect(spotStars(9, 0)).toBe(1);
  });
});

describe('quizStars', () => {
  it('uses correct-answer ratio', () => {
    expect(quizStars(10, 10)).toBe(3);
    expect(quizStars(9, 10)).toBe(3);
    expect(quizStars(7, 10)).toBe(2);
    expect(quizStars(5, 10)).toBe(1);
    expect(quizStars(4, 10)).toBe(0);
    expect(quizStars(0, 0)).toBe(0);
  });
});

describe('tilesStars', () => {
  it('rewards unused boosters', () => {
    expect(tilesStars(0, 8)).toBe(3);
    expect(tilesStars(4, 8)).toBe(2);
    expect(tilesStars(5, 8)).toBe(1);
    expect(tilesStars(8, 8)).toBe(1);
  });
});

describe('blocksStars', () => {
  it('uses gentler thresholds for kids', () => {
    expect(blocksStars(149, 'kids')).toBe(0);
    expect(blocksStars(150, 'kids')).toBe(1);
    expect(blocksStars(350, 'kids')).toBe(2);
    expect(blocksStars(600, 'kids')).toBe(3);
    expect(blocksStars(249, 'family')).toBe(0);
    expect(blocksStars(550, 'hard')).toBe(2);
    expect(blocksStars(950, 'hard')).toBe(3);
  });
});

describe('endCardHtml', () => {
  it('renders title, stars, stats, record and buttons', () => {
    const html = endCardHtml({
      title: '🎉 Μπράβο!',
      stars: 2,
      stats: ['Σκορ <strong>100</strong>'],
      record: '🏆 Νέο ρεκόρ!',
      buttons: [
        { label: '▶️ Επόμενο', actionAttr: 'data-x-action="next"', primary: true },
        { label: '🏠 Αρχική', actionAttr: 'data-x-action="home"' },
      ],
    });
    expect(html).toContain('endcard-backdrop');
    expect(html).toContain('🎉 Μπράβο!');
    expect(html).toContain('2 από 3 αστέρια');
    expect(html).toContain('🏆 Νέο ρεκόρ!');
    expect(html).toContain('data-x-action="next"');
    expect(html).toContain('endcard-btn primary');
  });

  it('omits the star row when stars are undefined', () => {
    const html = endCardHtml({
      title: '💪 Κόντεψες!',
      buttons: [{ label: '↻ Ξανά', actionAttr: 'data-x-action="retry"', primary: true }],
    });
    expect(html).not.toContain('endcard-stars');
  });
});
