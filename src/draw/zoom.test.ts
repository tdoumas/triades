import { describe, expect, it } from 'vitest';
import {
  IDENTITY_VIEW,
  MAX_ZOOM,
  clampView,
  panBy,
  screenToBoard,
  zoomAt,
} from './zoom';

describe('canvas zoom view', () => {
  it('identity maps screen to board unchanged', () => {
    expect(screenToBoard(IDENTITY_VIEW, 0.25, 0.75)).toEqual([0.25, 0.75]);
  });

  it('zoom keeps the focal board point stationary', () => {
    const view = zoomAt(IDENTITY_VIEW, 0.25, 0.5, 2);
    expect(view.scale).toBe(2);
    const [bx, by] = screenToBoard(view, 0.25, 0.5);
    expect(bx).toBeCloseTo(0.25);
    expect(by).toBeCloseTo(0.5);
  });

  it('clamps scale to 1..4 and keeps board covering canvas', () => {
    expect(zoomAt(IDENTITY_VIEW, 0.5, 0.5, 100).scale).toBe(MAX_ZOOM);
    expect(zoomAt(IDENTITY_VIEW, 0.5, 0.5, 0.01).scale).toBe(1);
    const panned = panBy({ scale: 2, tx: 0, ty: 0 }, 5, -5);
    expect(panned.tx).toBe(0);
    expect(panned.ty).toBe(-1);
    expect(clampView({ scale: 1, tx: -0.5, ty: 0.5 })).toEqual({
      scale: 1,
      tx: 0,
      ty: 0,
    });
  });

  it('stroke mapping round-trips through zoom and pan', () => {
    let view = zoomAt(IDENTITY_VIEW, 0.3, 0.7, 3);
    view = panBy(view, -0.1, 0.05);
    // Board point (0.4, 0.6) in normalized 0-1000 stroke space.
    const sx = 0.4 * view.scale + view.tx;
    const sy = 0.6 * view.scale + view.ty;
    const [bx, by] = screenToBoard(view, sx, sy);
    expect(Math.round(bx * 1000)).toBe(400);
    expect(Math.round(by * 1000)).toBe(600);
  });
});
