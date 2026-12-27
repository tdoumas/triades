import { describe, expect, it } from 'vitest';
import { pickNearestArrow } from './arrowsGame';
import type { Arrow } from './engine';

/**
 * The board stretches vertically up to 1.35× (preserveAspectRatio=
 * "none"), so tap picking ranks by rendered-pixel distance, not grid
 * distance. These tests pin that behaviour.
 */

// Horizontal line along row 0 (y = 0.5) and vertical line down column 2.
const horizontal: Arrow = { id: 1, cells: [[0, 0], [1, 0], [2, 0]], dir: 'right' };
const vertical: Arrow = { id: 2, cells: [[2, 1], [2, 2], [2, 3]], dir: 'down' };
const arrows = [horizontal, vertical];

describe('pickNearestArrow', () => {
  it('square board: nearest line wins, far taps miss', () => {
    expect(pickNearestArrow(arrows, 1.5, 0.6, 14, 14)).toBe(1);
    expect(pickNearestArrow(arrows, 2.4, 2.5, 14, 14)).toBe(2);
    expect(pickNearestArrow(arrows, 0.5, 4.5, 14, 14)).toBeNull();
  });

  it('stretched board: ranking follows rendered pixels', () => {
    // Tap at grid (2.9, 1.6): grid distance to the horizontal line is
    // 1.1 cells, to the vertical line 0.4 cells — but with cellH =
    // 1.35 × cellW the rendered gaps are 1.1×18.9 ≈ 20.8px vs
    // 0.4×14 = 5.6px, so the vertical line still wins.
    expect(pickNearestArrow(arrows, 2.9, 1.6, 14, 18.9)).toBe(2);
    // Tap just below the horizontal line, midway between two rows:
    // 0.5 grid cells below it must still count (threshold scales with
    // the taller cell), where a square-cell threshold would reject.
    expect(pickNearestArrow(arrows, 0.5, 1.0, 14, 18.9)).toBe(1);
    // A tap clearly in empty space still misses when stretched.
    expect(pickNearestArrow(arrows, 0.5, 4.5, 14, 18.9)).toBeNull();
  });

  it('exact tap on a line always picks it, any stretch', () => {
    for (const cellH of [14, 16.8, 18.9]) {
      expect(pickNearestArrow(arrows, 1.5, 0.5, 14, cellH)).toBe(1);
      expect(pickNearestArrow(arrows, 2.5, 2.5, 14, cellH)).toBe(2);
    }
  });
});
