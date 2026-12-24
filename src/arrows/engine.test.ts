import { describe, expect, it } from 'vitest';
import {
  ARROWS_HEARTS,
  arrowsLevelParams,
  createArrowsLevel,
  freeArrows,
  hintArrowId,
  isArrowFree,
  solveOrder,
  tapArrow,
  undoArrows,
  type Arrow,
} from './engine';

describe('arrowsLevelParams', () => {
  it('starts small and sparse, grows to a dense 9x9', () => {
    expect(arrowsLevelParams(1)).toEqual({ level: 1, size: 5, count: 9 });
    expect(arrowsLevelParams(30).size).toBe(9);
    expect(arrowsLevelParams(30).count).toBe(66);
    let previous = 0;
    for (let level = 1; level <= 30; level++) {
      const params = arrowsLevelParams(level);
      expect(params.count).toBeGreaterThanOrEqual(previous);
      expect(params.count).toBeLessThanOrEqual(params.size * params.size);
      previous = params.count;
    }
  });

  it('clamps out-of-range levels', () => {
    expect(arrowsLevelParams(0).level).toBe(1);
    expect(arrowsLevelParams(999).level).toBe(30);
  });
});

describe('createArrowsLevel', () => {
  it('is deterministic for the same level and seed', () => {
    const a = createArrowsLevel(12, 424242);
    const b = createArrowsLevel(12, 424242);
    expect(a.arrows).toEqual(b.arrows);
    expect(a.total).toBe(arrowsLevelParams(12).count);
  });

  it('generates guaranteed-solvable boards across levels and seeds', () => {
    for (const level of [1, 2, 5, 9, 13, 17, 21, 25, 30]) {
      for (const seed of [1, 7, 12345, 987654321, 2147483646]) {
        const state = createArrowsLevel(level, seed);
        expect(state.arrows).toHaveLength(state.total);
        const cells = new Set(state.arrows.map((arrow) => `${arrow.x},${arrow.y}`));
        expect(cells.size).toBe(state.total);
        const order = solveOrder(state.arrows, state.size);
        expect(order).not.toBeNull();
        expect(order).toHaveLength(state.total);
      }
    }
  });
});

describe('free/blocked logic', () => {
  const board: Arrow[] = [
    { id: 0, x: 0, y: 0, dir: 'right' },
    { id: 1, x: 2, y: 0, dir: 'up' },
    { id: 2, x: 4, y: 4, dir: 'down' },
  ];

  it('an arrow with a clear lane is free, a blocked one is not', () => {
    expect(isArrowFree(board[0] as Arrow, board, 5)).toBe(false);
    expect(isArrowFree(board[1] as Arrow, board, 5)).toBe(true);
    expect(isArrowFree(board[2] as Arrow, board, 5)).toBe(true);
    expect(freeArrows(board, 5).map((arrow) => arrow.id)).toEqual([1, 2]);
  });

  it('solveOrder returns null for an unsolvable cycle', () => {
    const cycle: Arrow[] = [
      { id: 0, x: 0, y: 0, dir: 'right' },
      { id: 1, x: 1, y: 0, dir: 'left' },
    ];
    expect(solveOrder(cycle, 5)).toBeNull();
  });
});

describe('tapArrow / hearts / win / fail', () => {
  it('free tap escapes, blocked tap costs a heart, clearing wins', () => {
    const state = createArrowsLevel(1, 99);
    const order = solveOrder(state.arrows, state.size) as number[];
    // A blocked tap first (if the board has a blocked arrow).
    const blocked = state.arrows.find(
      (arrow) => !isArrowFree(arrow, state.arrows, state.size),
    );
    if (blocked) {
      expect(tapArrow(state, blocked.id)).toBe('blocked');
      expect(state.hearts).toBe(ARROWS_HEARTS - 1);
    }
    for (const id of order) {
      expect(tapArrow(state, id)).toBe('escaped');
    }
    expect(state.status).toBe('won');
    expect(state.arrows).toHaveLength(0);
    expect(tapArrow(state, order[0] as number)).toBe('ignored');
  });

  it('losing all hearts fails the level', () => {
    const state = createArrowsLevel(10, 7);
    const blocked = state.arrows.find(
      (arrow) => !isArrowFree(arrow, state.arrows, state.size),
    ) as Arrow;
    for (let i = 0; i < ARROWS_HEARTS; i++) {
      expect(tapArrow(state, blocked.id)).toBe('blocked');
    }
    expect(state.hearts).toBe(0);
    expect(state.status).toBe('failed');
  });

  it('undo restores escapes and hearts', () => {
    const state = createArrowsLevel(5, 3);
    const free = freeArrows(state.arrows, state.size)[0] as Arrow;
    expect(tapArrow(state, free.id)).toBe('escaped');
    expect(state.arrows).toHaveLength(state.total - 1);
    expect(undoArrows(state)).toBe(true);
    expect(state.arrows).toHaveLength(state.total);
    const blocked = state.arrows.find(
      (arrow) => !isArrowFree(arrow, state.arrows, state.size),
    );
    if (blocked) {
      tapArrow(state, blocked.id);
      expect(state.hearts).toBe(ARROWS_HEARTS - 1);
      expect(undoArrows(state)).toBe(true);
      expect(state.hearts).toBe(ARROWS_HEARTS);
    }
    expect(undoArrows(state)).toBe(false);
  });

  it('hint points at a free arrow', () => {
    const state = createArrowsLevel(15, 2024);
    const hint = hintArrowId(state);
    expect(hint).not.toBeNull();
    const arrow = state.arrows.find((candidate) => candidate.id === hint) as Arrow;
    expect(isArrowFree(arrow, state.arrows, state.size)).toBe(true);
  });
});
