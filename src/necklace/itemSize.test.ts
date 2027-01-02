import { describe, expect, it } from 'vitest';
import { patternItemHtml } from './necklaceGame';
import type { PatternItem } from './engine';

// Regression audit (2027-01-02 device screenshot): odd-one-out at level >= 4
// can differ only by SIZE, but a CSS rule clamped every .nk-item in the odd
// grid / answer buttons to 56px, so all 10 hearts rendered identical and
// the mission was unsolvable by looking. Size is gameplay information:
// big must render unmistakably bigger than small in every container.

// No @types/node in this project; load node:fs dynamically like other audits.
const { readFileSync } = (await import('node:fs' as string)) as {
  readFileSync: (path: URL, encoding: string) => string;
};
const css = readFileSync(new URL('../style.css', import.meta.url), 'utf8');
const v3css = readFileSync(new URL('./necklaceV3.css', import.meta.url), 'utf8');

/** All width declarations for an exact selector, as [minPx, maxPx] pairs. */
function widthsFor(selector: string): Array<[number, number]> {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const rule = new RegExp(`(?:^|[,}])\\s*${escaped}\\s*\\{([^}]*)\\}`, 'gm');
  const widths: Array<[number, number]> = [];
  for (const match of `${css}\n${v3css}`.matchAll(rule)) {
    const body = match[1] as string;
    const clamp = body.match(/width:\s*clamp\((\d+)px,[^,]+,\s*(\d+)px\)/);
    const px = body.match(/width:\s*(\d+)px/);
    if (clamp) widths.push([Number(clamp[1]), Number(clamp[2])]);
    else if (px) widths.push([Number(px[1]), Number(px[1])]);
  }
  return widths;
}

describe('necklace item size rendering', () => {
  it('patternItemHtml marks size distinctly in class, data and attributes', () => {
    const small: PatternItem = { color: 'turquoise', shape: 'heart', size: 'small' };
    const big: PatternItem = { ...small, size: 'big' };
    const smallHtml = patternItemHtml(small);
    const bigHtml = patternItemHtml(big);
    expect(smallHtml).toContain('nk-item-small');
    expect(smallHtml).toContain('data-size="small"');
    expect(bigHtml).toContain('nk-item-big');
    expect(bigHtml).toContain('data-size="big"');
    const attr = (html: string) => Number(html.match(/width="(\d+)"/)?.[1]);
    expect(attr(bigHtml)).toBeGreaterThanOrEqual(attr(smallHtml) * 1.4);
  });

  it('no CSS rule clamps all items in a container to one size', () => {
    // The original bug shape: a bare .nk-item width inside a container.
    for (const source of [css, v3css]) {
      expect(source).not.toMatch(/\.nk-(odd-btn|answer-item|pattern|symmetry|matrix-cell|memory) \.nk-item\s*\{[^}]*width/);
      expect(source).not.toMatch(/^\.nk-item\s*\{[^}]*width/m);
    }
  });

  it('big is unmistakably bigger than small where size carries meaning', () => {
    // Odd-one grid, pattern strip and pattern answer options are the
    // containers where the generator actually varies size today.
    for (const context of ['.nk-odd-btn', '.nk-pattern', '.nk-answer-item']) {
      const small = widthsFor(`${context} .nk-item-small`);
      const big = widthsFor(`${context} .nk-item-big`);
      expect(small.length, `${context} small rule`).toBeGreaterThan(0);
      expect(big.length, `${context} big rule`).toBeGreaterThan(0);
      // Every breakpoint: smallest big still >= 1.35x the largest small
      // at the same end of the clamp range.
      for (const [smallMin, smallMax] of small) {
        const matching = big.some(
          ([bigMin, bigMax]) => bigMin >= smallMin * 1.35 && bigMax >= smallMax * 1.35,
        );
        expect(matching, `${context} big vs small ${smallMin}-${smallMax}`).toBe(true);
      }
    }
  });

  it('big also renders bigger in symmetry, matrix and memory containers', () => {
    for (const context of ['.nk-symmetry', '.nk-matrix-cell', '.nk-memory']) {
      const small = widthsFor(`${context} .nk-item-small`);
      const big = widthsFor(`${context} .nk-item-big`);
      expect(small.length, `${context} small rule`).toBeGreaterThan(0);
      expect(big.length, `${context} big rule`).toBeGreaterThan(0);
      for (const [smallMin, smallMax] of small) {
        const matching = big.some(([bigMin, bigMax]) => bigMin > smallMin && bigMax > smallMax);
        expect(matching, `${context} big vs small ${smallMin}-${smallMax}`).toBe(true);
      }
    }
  });
});
