import { describe, expect, it } from 'vitest';
import {
  ARROWS_HEARTS,
  arrowBends,
  arrowsLevelParams,
  blockingArrows,
  createArrowsLevel,
  freeArrows,
  headCell,
  hintArrowId,
  isArrowFree,
  laneCells,
  solveOrder,
  tapArrow,
  undoArrows,
  type Arrow,
} from './engine';

describe('arrowsLevelParams', () => {
  it('starts moderate on a 10x10, grows to dense 24x24 shape mazes', () => {
    const first = arrowsLevelParams(1);
    expect(first.size).toBe(10);
    expect(first.shape).toBeNull();
    expect(first.targetFill).toBeLessThan(0.55);
    const last = arrowsLevelParams(30);
    expect(last.size).toBe(24);
    expect(last.shape).not.toBeNull();
    expect(last.targetFill).toBeGreaterThanOrEqual(0.9);
    expect(last.maxLength).toBe(30);
    let previousSize = 0;
    for (let level = 1; level <= 30; level++) {
      const params = arrowsLevelParams(level);
      expect(params.size).toBeGreaterThanOrEqual(previousSize);
      expect(params.size).toBeGreaterThanOrEqual(10);
      expect(params.size).toBeLessThanOrEqual(24);
      expect(params.count).toBeGreaterThanOrEqual(4);
      expect(params.targetCells).toBeLessThanOrEqual(params.mask.length);
      previousSize = params.size;
    }
  });

  it('clamps out-of-range levels', () => {
    expect(arrowsLevelParams(0).level).toBe(1);
    expect(arrowsLevelParams(999).level).toBe(100);
  });
});

describe('createArrowsLevel', () => {
  it('is deterministic for the same level and seed', () => {
    const a = createArrowsLevel(12, 424242);
    const b = createArrowsLevel(12, 424242);
    expect(a.arrows).toEqual(b.arrows);
    expect(a.total).toBe(arrowsLevelParams(12).count);
  });

  it('generates guaranteed-solvable multi-cell boards across levels and seeds', () => {
    for (const level of [1, 2, 3, 4, 5, 9, 13, 17, 21, 25, 30]) {
      for (const seed of [1, 7, 12345, 987654321, 2147483646]) {
        const state = createArrowsLevel(level, seed);
        const params = arrowsLevelParams(level);
        expect(state.arrows).toHaveLength(params.count);
        expect(state.total).toBe(params.count);
        const cells = new Set<string>();
        for (const arrow of state.arrows) {
          expect(arrow.cells.length).toBeGreaterThanOrEqual(2);
          expect(arrow.cells.length).toBeLessThanOrEqual(params.maxLength);
          expect(arrowBends(arrow)).toBeLessThanOrEqual(arrow.cells.length);
          // Path is contiguous and the head segment points along dir.
          for (let i = 1; i < arrow.cells.length; i++) {
            const [ax, ay] = arrow.cells[i - 1] as [number, number];
            const [bx, by] = arrow.cells[i] as [number, number];
            expect(Math.abs(bx - ax) + Math.abs(by - ay)).toBe(1);
          }
          const [hx, hy] = headCell(arrow);
          const [px, py] = arrow.cells[arrow.cells.length - 2] as [number, number];
          const step = `${hx - px},${hy - py}`;
          expect(step).toBe(
            { up: '0,-1', down: '0,1', left: '-1,0', right: '1,0' }[arrow.dir],
          );
          const maskKeys = new Set(state.mask.map(([mx, my]) => `${mx},${my}`));
          for (const [x, y] of arrow.cells) {
            expect(maskKeys.has(`${x},${y}`)).toBe(true);
            expect(x).toBeGreaterThanOrEqual(0);
            expect(x).toBeLessThan(state.size);
            expect(y).toBeGreaterThanOrEqual(0);
            expect(y).toBeLessThan(state.size);
            const key = `${x},${y}`;
            expect(cells.has(key)).toBe(false);
            cells.add(key);
          }
        }
        const order = solveOrder(state.arrows, state.size);
        expect(order).not.toBeNull();
        expect(order).toHaveLength(state.total);
      }
    }
  });

  it('higher levels use bent arrows', () => {
    let bent = 0;
    for (const seed of [1, 2, 3, 4, 5]) {
      const state = createArrowsLevel(30, seed);
      bent += state.arrows.filter((arrow) => arrowBends(arrow) > 0).length;
    }
    expect(bent).toBeGreaterThan(0);
  });

  it('shape boards from level 3 with at least 17 distinct shapes', () => {
    const shapes = new Set<string>();
    for (let level = 3; level <= 30; level++) {
      const params = arrowsLevelParams(level);
      expect(params.shape).not.toBeNull();
      shapes.add(params.shape?.id as string);
      // Mask is a proper silhouette, not the whole grid.
      expect(params.mask.length).toBeLessThan(params.size * params.size);
      expect(params.mask.length).toBeGreaterThanOrEqual(40);
    }
    expect(shapes.size).toBeGreaterThanOrEqual(17);
    expect(shapes.has('trophy')).toBe(true);
    expect(shapes.has('anchor')).toBe(true);
    expect(shapes.has('dog')).toBe(true);
    for (let level = 1; level <= 2; level++) {
      expect(arrowsLevelParams(level).shape).toBeNull();
    }
  });

  it('fills the silhouette densely at higher levels, fast', () => {
    for (const level of [10, 15, 20, 25, 30]) {
      const params = arrowsLevelParams(level);
      for (const seed of [1, 42, 777]) {
        const started = performance.now();
        const state = createArrowsLevel(level, seed);
        const elapsed = performance.now() - started;
        const filled = state.arrows.reduce((sum, a) => sum + a.cells.length, 0);
        const fill = filled / params.mask.length;
        // Target is 88–93%; allow a few points of generation slack.
        expect(fill).toBeGreaterThanOrEqual(params.targetFill - 0.05);
        expect(fill).toBeGreaterThanOrEqual(0.85);
        expect(elapsed).toBeLessThan(1000);
        const avgLength = filled / state.arrows.length;
        expect(avgLength).toBeGreaterThanOrEqual(8);
      }
    }
  });

  it('every shape fills and solves at the top level size', () => {
    // Levels 14–30 cycle through all 17 shapes on 19×19–24×24 grids.
    for (let level = 14; level <= 30; level++) {
      const params = arrowsLevelParams(level);
      const state = createArrowsLevel(level, 2024);
      const filled = state.arrows.reduce((sum, a) => sum + a.cells.length, 0);
      expect(state.arrows).toHaveLength(params.count);
      expect(filled / params.mask.length).toBeGreaterThanOrEqual(0.82);
      expect(solveOrder(state.arrows, state.size)).toHaveLength(state.total);
    }
  });

  it('every level generates its full arrow count, solvable, per seed', () => {
    for (let level = 1; level <= 30; level++) {
      for (const seed of [3, 777]) {
        const state = createArrowsLevel(level, seed);
        expect(state.arrows).toHaveLength(arrowsLevelParams(level).count);
        expect(solveOrder(state.arrows, state.size)).toHaveLength(state.total);
      }
    }
  });
});

describe('free/blocked logic with bends', () => {
  // Arrow 0 bends: tail (0,2) → (0,0) → head (1,0) pointing right.
  // Arrow 1 sits in its lane; arrow 2's body crosses arrow 1's lane.
  const board: Arrow[] = [
    { id: 0, cells: [[0, 2], [0, 1], [0, 0], [1, 0]], dir: 'right' },
    { id: 1, cells: [[3, 1], [3, 0]], dir: 'up' },
    { id: 2, cells: [[4, 4], [4, 3]], dir: 'up' },
  ];

  it('lane starts at the head and follows the head direction', () => {
    expect(laneCells(board[0] as Arrow, 5)).toEqual([
      [2, 0],
      [3, 0],
      [4, 0],
    ]);
    expect(laneCells(board[1] as Arrow, 5)).toEqual([]);
  });

  it('an arrow blocked by another arrow body is not free', () => {
    expect(isArrowFree(board[0] as Arrow, board, 5)).toBe(false);
    expect(blockingArrows(board[0] as Arrow, board, 5).map((a) => a.id)).toEqual([1]);
    expect(isArrowFree(board[1] as Arrow, board, 5)).toBe(true);
    expect(isArrowFree(board[2] as Arrow, board, 5)).toBe(true);
    expect(freeArrows(board, 5).map((arrow) => arrow.id)).toEqual([1, 2]);
  });

  it('own body in the lane does not block the arrow itself', () => {
    // U-shape: head (2,0) pointing right, own tail cell (4,0) in lane.
    const uShape: Arrow = {
      id: 0,
      cells: [[4, 0], [4, 1], [3, 1], [2, 1], [2, 0]],
      dir: 'right',
    };
    expect(arrowBends(uShape)).toBe(2);
    expect(isArrowFree(uShape, [uShape], 5)).toBe(true);
  });

  it('solveOrder returns null for an unsolvable cycle', () => {
    const cycle: Arrow[] = [
      { id: 0, cells: [[0, 1], [0, 0]], dir: 'right' },
      { id: 1, cells: [[2, 1], [2, 0]], dir: 'left' },
      // Fix head segments to match dirs:
    ];
    cycle[0] = { id: 0, cells: [[0, 0], [1, 0]], dir: 'right' };
    cycle[1] = { id: 1, cells: [[3, 0], [2, 0]], dir: 'left' };
    expect(solveOrder(cycle, 5)).toBeNull();
  });
});

describe('tapArrow / hearts / win / fail', () => {
  it('free tap escapes, blocked tap costs a heart, clearing wins', () => {
    const state = createArrowsLevel(10, 99);
    const order = solveOrder(state.arrows, state.size) as number[];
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
    const state = createArrowsLevel(15, 7);
    const blocked = state.arrows.find(
      (arrow) => !isArrowFree(arrow, state.arrows, state.size),
    ) as Arrow;
    expect(blocked).toBeDefined();
    for (let i = 0; i < ARROWS_HEARTS; i++) {
      expect(tapArrow(state, blocked.id)).toBe('blocked');
    }
    expect(state.hearts).toBe(0);
    expect(state.status).toBe('failed');
  });

  it('undo restores escapes and hearts', () => {
    const state = createArrowsLevel(8, 3);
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

  it('rapid sequential taps: a removed arrow stops blocking at once', () => {
    // Arrow 1 blocks arrow 0's lane; the instant 1 is tapped out
    // (its exit animation is still running in the UI), 0 is free.
    const state = createArrowsLevel(12, 5);
    state.arrows = [
      { id: 0, cells: [[0, 3], [0, 2]], dir: 'up' },
      { id: 1, cells: [[2, 1], [1, 1], [0, 1]], dir: 'left' },
      { id: 2, cells: [[4, 4], [4, 3]], dir: 'up' },
    ];
    state.total = 3;
    expect(isArrowFree(state.arrows[0] as Arrow, state.arrows, state.size)).toBe(false);
    expect(tapArrow(state, 1)).toBe('escaped');
    // No waiting for any animation: the next tap already works.
    expect(tapArrow(state, 0)).toBe('escaped');
    expect(tapArrow(state, 2)).toBe('escaped');
    expect(state.status).toBe('won');
    expect(state.moves).toBe(3);
  });

  it('hint points at a free arrow', () => {
    const state = createArrowsLevel(15, 2024);
    const hint = hintArrowId(state);
    expect(hint).not.toBeNull();
    const arrow = state.arrows.find((candidate) => candidate.id === hint) as Arrow;
    expect(isArrowFree(arrow, state.arrows, state.size)).toBe(true);
  });
});
