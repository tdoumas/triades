import { describe, expect, it } from 'vitest';

// No @types/node in this project; load node:fs dynamically for the audit.
const { readFileSync } = (await import('node:fs' as string)) as {
  readFileSync: (path: URL, encoding: string) => string;
};
const css = readFileSync(new URL('../style.css', import.meta.url), 'utf8');
const game = readFileSync(new URL('./arrowsGame.ts', import.meta.url), 'utf8');

/**
 * Regression audit for the «giant black oval» board bug: a winding
 * arrow polyline must never be fillable, and no arrows animation may
 * animate `fill`. The board SVG contains only mask/lane rects, body
 * polylines (fill="none") and head polygons — no circles/ellipses,
 * no thick transparent hit strokes, no infinite animations.
 */

function arrowsKeyframes(): Array<[string, string]> {
  const blocks: Array<[string, string]> = [];
  const re = /@keyframes\s+(arrows-[\w-]+)\s*\{((?:[^{}]|\{[^{}]*\})*)\}/g;
  for (const match of css.matchAll(re)) {
    blocks.push([match[1] as string, match[2] as string]);
  }
  return blocks;
}

describe('arrows render audit (giant oval regression)', () => {
  it('no arrows keyframe animates fill', () => {
    const blocks = arrowsKeyframes();
    expect(blocks.length).toBeGreaterThan(0);
    for (const [name, body] of blocks) {
      expect(body, `@keyframes ${name}`).not.toMatch(/\bfill\s*:/);
    }
  });

  it('body polyline is explicitly unfilled and there is no hit stroke', () => {
    expect(game).toContain('<polyline class="arrows-body" fill="none"');
    expect(game).not.toContain('arrows-hit');
    expect(css).not.toContain('.arrows-hit');
    expect(css).toMatch(/\.arrows-body\s*\{[^}]*fill:\s*none/);
  });

  it('board SVG has no circle/ellipse elements', () => {
    expect(game).not.toMatch(/<circle|<ellipse/);
  });

  it('no infinite animations in the arrows section', () => {
    const start = css.indexOf('«Βέλη» (arrow-escape)');
    const end = css.indexOf('«Κουίζ» (quiz)');
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    expect(css.slice(start, end)).not.toContain('infinite');
  });

  it('svg clips to the board and arrow focus draws no outline ring', () => {
    expect(css).toMatch(/\.arrows-svg\s*\{[^}]*overflow:\s*hidden/);
    expect(css).toMatch(/\.arrows-arrow:focus\s*\{[^}]*outline:\s*none/);
  });

  it('mode chips are gone (solo/battle lives on the game page)', () => {
    expect(game).not.toContain('modeChipsHtml');
    expect(css).not.toContain('mode-chip');
  });

  it('board stretches vertically up to 1.35× instead of staying square', () => {
    expect(game).toContain('preserveAspectRatio="none"');
    expect(css).toMatch(
      /\.arrows-board\s*\{[^}]*height:\s*min\(100cqh, calc\(min\(100cqw, 620px\) \* 1\.35\)\)/,
    );
  });

  it('level picker selects are explicitly light (readable number)', () => {
    expect(css).toMatch(
      /\.tiles-level-label select\s*\{[^}]*background:\s*#fff[^}]*color-scheme:\s*light/,
    );
  });
});
