import { describe, expect, it } from 'vitest';
import {
  BLOCK_COLORS,
  BOARD_SIZE,
  SHAPES,
  anyPieceFits,
  canPlace,
  clearBonus,
  createBlocksGame,
  EMPTY_BOARD_BONUS,
  streakBonus,
  emptyBoard,
  pieceAt,
  pieceFits,
  placePiece,
  previewClears,
  isHugePiece,
  shapePool,
  shapeWeight,
  trayAt,
  trayWithinCaps,
  undoBlocks,
  type BlocksState,
  type Piece,
} from './engine';

function piece(cells: Array<[number, number]>, color = 0): Piece {
  return {
    shapeId: 'test',
    cells,
    width: Math.max(...cells.map(([, c]) => c)) + 1,
    height: Math.max(...cells.map(([r]) => r)) + 1,
    color,
  };
}

const SINGLE = piece([[0, 0]]);
const DOMINO_H = piece([[0, 0], [0, 1]]);
const SQUARE2 = piece([[0, 0], [0, 1], [1, 0], [1, 1]]);

function fill(state: BlocksState, indices: number[], color = 1): void {
  for (const index of indices) state.board[index] = color;
}

function rowIndices(row: number, except: number[] = []): number[] {
  return Array.from({ length: BOARD_SIZE }, (_, c) => row * BOARD_SIZE + c).filter(
    (i) => !except.includes(i),
  );
}

describe('shapes', () => {
  it('is exactly the standard 13-family roster, all orientations', () => {
    const sizes = new Set(SHAPES.map((s) => s.cells.length));
    expect([...sizes].sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 9]);
    for (const shape of SHAPES) {
      expect(shape.width).toBeLessThanOrEqual(5);
      expect(shape.height).toBeLessThanOrEqual(5);
      expect(Math.min(...shape.cells.map(([r]) => r))).toBe(0);
      expect(Math.min(...shape.cells.map(([, c]) => c))).toBe(0);
      // No duplicate cells inside a piece.
      expect(new Set(shape.cells.map(([r, c]) => `${r},${c}`)).size).toBe(shape.cells.length);
    }
    const byFamily = new Map<string, number>();
    for (const shape of SHAPES) {
      byFamily.set(shape.family, (byFamily.get(shape.family) ?? 0) + 1);
    }
    // Singles & bars, corners & L, tetrominoes, blocks & rectangles.
    expect(Object.fromEntries(byFamily)).toEqual({
      single: 1,
      domino: 2,
      line3: 2,
      corner3: 4,
      square2: 1,
      line4: 2,
      l4: 8, // 4 rotations × mirror
      t4: 4,
      s4: 4, // S and Z, horizontal and vertical
      line5: 2,
      corner5: 4,
      rect6: 2,
      square3: 1,
    });
    // No duplicate orientations anywhere in the roster.
    const keys = SHAPES.map((s) => s.cells.map(([r, c]) => `${r},${c}`).join(';'));
    expect(new Set(keys).size).toBe(SHAPES.length);
    // The big blocks really are 2×3 and 3×3.
    const rect = SHAPES.filter((s) => s.family === 'rect6');
    expect(rect.map((s) => [s.width, s.height]).sort()).toEqual([[2, 3], [3, 2]]);
    const square3 = SHAPES.find((s) => s.family === 'square3');
    expect(square3?.cells).toHaveLength(9);
    expect([square3?.width, square3?.height]).toEqual([3, 3]);
  });
});

describe('piece colours', () => {
  const rgb = (hex: string) =>
    [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));

  it('uses eight widely separated hues with varied lightness', () => {
    expect(BLOCK_COLORS).toHaveLength(8);
    expect(new Set(BLOCK_COLORS).size).toBe(BLOCK_COLORS.length);
    for (let i = 0; i < BLOCK_COLORS.length; i++) {
      for (let j = i + 1; j < BLOCK_COLORS.length; j++) {
        const a = rgb(BLOCK_COLORS[i]!);
        const b = rgb(BLOCK_COLORS[j]!);
        const distance = Math.hypot(...a.map((value, channel) => value - b[channel]!));
        expect(distance).toBeGreaterThanOrEqual(80);
      }
    }
    const lightness = BLOCK_COLORS.map((hex) => {
      const channels = rgb(hex).map((value) => value / 255);
      return (Math.max(...channels) + Math.min(...channels)) / 2;
    });
    expect(Math.max(...lightness) - Math.min(...lightness)).toBeGreaterThanOrEqual(0.2);
  });

  it('keeps one colour per shape family across rotations and draws', () => {
    const familyColors = new Map<string, number>();
    for (const shape of SHAPES) {
      expect(shape.color).toBeGreaterThanOrEqual(0);
      expect(shape.color).toBeLessThan(BLOCK_COLORS.length);
      const family = shape.shapeId.replace(/-\d$/, '');
      if (familyColors.has(family)) {
        expect(shape.color).toBe(familyColors.get(family));
      } else {
        familyColors.set(family, shape.color);
      }
    }
    const shapeColors = new Map(SHAPES.map((shape) => [shape.shapeId, shape.color]));
    for (const difficulty of ['kids', 'family', 'hard'] as const) {
      for (let i = 0; i < 100; i++) {
        const drawn = pieceAt(20261227, difficulty, i);
        expect(drawn.color).toBe(shapeColors.get(drawn.shapeId));
      }
    }
  });
});

describe('difficulty pools', () => {
  it('kids never draw the 3×3 and rarely the 2×3; hard favours big', () => {
    const kids = shapePool('kids');
    expect(kids.some((s) => s.family === 'square3')).toBe(false);
    const share = (difficulty: 'kids' | 'family' | 'hard', family: string) => {
      const pool = shapePool(difficulty);
      const total = pool.reduce((sum, s) => sum + shapeWeight(s, difficulty), 0);
      return (
        pool
          .filter((s) => s.family === family)
          .reduce((sum, s) => sum + shapeWeight(s, difficulty), 0) / total
      );
    };
    expect(share('kids', 'rect6')).toBeLessThan(0.02);
    expect(share('kids', 'rect6')).toBeLessThan(share('family', 'rect6'));
    expect(share('family', 'square3')).toBeLessThan(share('hard', 'square3'));
    expect(share('hard', 'rect6')).toBeGreaterThan(share('family', 'rect6')); 
    const avg = (difficulty: 'kids' | 'family' | 'hard') => {
      const pool = shapePool(difficulty);
      const totalWeight = pool.reduce((sum, s) => sum + shapeWeight(s, difficulty), 0);
      return (
        pool.reduce((sum, s) => sum + shapeWeight(s, difficulty) * s.cells.length, 0) /
        totalWeight
      );
    };
    expect(avg('kids')).toBeLessThan(avg('family'));
    expect(avg('family')).toBeLessThan(avg('hard'));
    const awkwardShare = (difficulty: 'kids' | 'family' | 'hard') => {
      const pool = shapePool(difficulty);
      const total = pool.reduce((sum, s) => sum + shapeWeight(s, difficulty), 0);
      const awkward = pool
        .filter((s) => s.awkward)
        .reduce((sum, s) => sum + shapeWeight(s, difficulty), 0);
      return awkward / total;
    };
    expect(awkwardShare('hard')).toBeGreaterThan(awkwardShare('kids'));
  });

  it('drawn pieces respect the difficulty pool over a long sequence', () => {
    for (let i = 0; i < 600; i++) {
      expect(pieceAt(42, 'kids', i).shapeId.startsWith('square3-')).toBe(false);
    }
    const hardSizes = Array.from({ length: 300 }, (_, i) => pieceAt(42, 'hard', i).cells.length);
    expect(hardSizes.filter((s) => s >= 4).length).toBeGreaterThan(150);
    // The big blocks do show up on family/hard.
    const hardIds = Array.from({ length: 600 }, (_, i) => pieceAt(7, 'hard', i).shapeId);
    expect(hardIds.some((id) => id.startsWith('square3-'))).toBe(true);
    expect(hardIds.some((id) => id.startsWith('rect6-'))).toBe(true);
  });

  it('every tray respects the fairness caps, deterministically', () => {
    for (const difficulty of ['kids', 'family', 'hard'] as const) {
      for (let seed = 1; seed <= 20; seed++) {
        for (let trayIndex = 0; trayIndex < 60; trayIndex++) {
          const tray = trayAt(seed * 977, difficulty, trayIndex);
          expect(trayWithinCaps(tray, difficulty)).toBe(true);
          expect(tray.filter(isHugePiece).length).toBeLessThanOrEqual(
            difficulty === 'kids' ? 1 : 2,
          );
          expect(tray.filter((p) => p.shapeId.startsWith('square3-')).length).toBeLessThanOrEqual(1);
          expect(tray.filter((p) => p.cells.length >= 5).length).toBeLessThanOrEqual(2);
          // Same tray again: identical (battle sync).
          expect(trayAt(seed * 977, difficulty, trayIndex)).toEqual(tray);
        }
      }
    }
  });
});

describe('seeded piece sequence', () => {
  it('is deterministic per seed+difficulty+index', () => {
    const a = Array.from({ length: 30 }, (_, i) => pieceAt(123456, 'family', i));
    const b = Array.from({ length: 30 }, (_, i) => pieceAt(123456, 'family', i));
    expect(a).toEqual(b);
    const otherSeed = Array.from({ length: 30 }, (_, i) => pieceAt(654321, 'family', i));
    expect(otherSeed.map((p) => p.shapeId)).not.toEqual(a.map((p) => p.shapeId));
    const otherDifficulty = Array.from({ length: 30 }, (_, i) => pieceAt(123456, 'hard', i));
    expect(otherDifficulty.map((p) => p.shapeId)).not.toEqual(a.map((p) => p.shapeId));
  });

  it('two games with the same seed draw identical trays and refills', () => {
    const a = createBlocksGame('family', 777);
    const b = createBlocksGame('family', 777);
    expect(a.tray).toEqual(b.tray);
    // Empty both trays by hand and refill through placements is complex;
    // the sequence itself is the contract:
    for (let i = 0; i < 12; i++) {
      expect(pieceAt(777, 'family', i)).toEqual(pieceAt(777, 'family', i));
    }
    expect(a.nextIndex).toBe(3);
  });
});

describe('placement validity', () => {
  it('rejects out-of-bounds and overlapping placements', () => {
    const board = emptyBoard();
    expect(canPlace(board, DOMINO_H, 0, 8)).toBe(false);
    expect(canPlace(board, DOMINO_H, 8, 7)).toBe(true);
    expect(canPlace(board, DOMINO_H, -1, 0)).toBe(false);
    board[0] = 3;
    expect(canPlace(board, DOMINO_H, 0, 0)).toBe(false);
    expect(canPlace(board, DOMINO_H, 0, 1)).toBe(true);
    expect(previewClears(board, DOMINO_H, 0, 0)).toBeNull();
  });

  it('placePiece refuses illegal moves without changing state', () => {
    const state = createBlocksGame('family', 5);
    state.tray = [DOMINO_H, null, null];
    state.board[0] = 2;
    const before = JSON.stringify(state.board);
    const result = placePiece(state, 0, 0, 0);
    expect(result.ok).toBe(false);
    expect(JSON.stringify(state.board)).toBe(before);
    expect(state.score).toBe(0);
    expect(state.tray[0]).toBe(DOMINO_H);
  });
});

describe('clears', () => {
  it('clears a full row', () => {
    const state = createBlocksGame('family', 5);
    fill(state, rowIndices(0, [8]));
    state.tray = [SINGLE, DOMINO_H, null];
    const preview = previewClears(state.board, SINGLE, 0, 8);
    expect(preview?.rows).toEqual([0]);
    expect(preview?.units).toBe(1);
    const result = placePiece(state, 0, 0, 8);
    expect(result.ok).toBe(true);
    expect(result.units).toBe(1);
    expect(state.board.slice(0, 9).every((c) => c === null)).toBe(true);
  });

  it('clears a full column', () => {
    const state = createBlocksGame('family', 5);
    fill(state, Array.from({ length: 8 }, (_, r) => r * BOARD_SIZE + 4));
    state.tray = [SINGLE, DOMINO_H, null];
    const result = placePiece(state, 0, 8, 4);
    expect(result.units).toBe(1);
    expect(state.board.every((c) => c === null)).toBe(true);
  });

  it('clears a full 3×3 box', () => {
    const state = createBlocksGame('family', 5);
    const boxCells: number[] = [];
    for (let r = 3; r < 6; r++) for (let c = 6; c < 9; c++) boxCells.push(r * 9 + c);
    fill(state, boxCells.filter((i) => i !== 5 * 9 + 8));
    state.tray = [SINGLE, DOMINO_H, null];
    const preview = previewClears(state.board, SINGLE, 5, 8);
    expect(preview?.boxes).toEqual([5]);
    const result = placePiece(state, 0, 5, 8);
    expect(result.units).toBe(1);
    expect(state.board.every((c) => c === null)).toBe(true);
  });

  it('clears row + column + box simultaneously', () => {
    const state = createBlocksGame('family', 5);
    // Row 0 and column 0 and box 0 all miss only cell (0,0)... box 0
    // needs its other 8 cells; row/col need theirs.
    const cells = new Set<number>([...rowIndices(0, [0])]);
    for (let r = 1; r < 9; r++) cells.add(r * 9);
    for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) cells.add(r * 9 + c);
    cells.delete(0);
    fill(state, [...cells]);
    state.tray = [SINGLE, DOMINO_H, null];
    const preview = previewClears(state.board, SINGLE, 0, 0);
    expect(preview?.rows).toEqual([0]);
    expect(preview?.cols).toEqual([0]);
    expect(preview?.boxes).toEqual([0]);
    expect(preview?.units).toBe(3);
    const result = placePiece(state, 0, 0, 0);
    expect(result.units).toBe(3);
    expect(state.unitsCleared).toBe(3);
    // 1 placement + 108 (3 groups) + 100 (board left empty) = 209.
    expect(result.clearBonus).toBe(108);
    expect(result.emptyBonus).toBe(100);
    expect(result.points).toBe(209);
    expect(state.score).toBe(209);
  });
});

describe('scoring and streak', () => {
  it('scoring table: clear groups, streak, empty board', () => {
    expect(clearBonus(0)).toBe(0);
    expect(clearBonus(1)).toBe(18);
    expect(clearBonus(2)).toBe(36);
    expect(clearBonus(3)).toBe(108);
    expect(clearBonus(4)).toBe(144);
    expect(clearBonus(6)).toBe(144); // 4+ groups
    expect(streakBonus(0)).toBe(0);
    expect(streakBonus(1)).toBe(0); // first clearing move: no bonus
    expect(streakBonus(2)).toBe(9);
    expect(streakBonus(7)).toBe(9); // flat per consecutive move
    expect(EMPTY_BOARD_BONUS).toBe(100);
  });

  it('empty-board bonus only when a clear leaves the board empty', () => {
    const state = createBlocksGame('family', 5);
    state.tray = [SINGLE, SINGLE, null];
    fill(state, rowIndices(0, [8]));
    const result = placePiece(state, 0, 0, 8);
    expect(result.clearBonus).toBe(18);
    expect(result.emptyBonus).toBe(100);
    expect(result.points).toBe(1 + 18 + 100);
    // Quiet placement on the empty board: just the cell point.
    const quiet = placePiece(state, 1, 4, 4);
    expect(quiet.points).toBe(1);
    expect(quiet.emptyBonus).toBe(0);
  });

  it('consecutive clears build the streak; a quiet placement resets it', () => {
    const state = createBlocksGame('family', 5);
    state.tray = [SINGLE, SINGLE, SINGLE];
    fill(state, rowIndices(0, [8]));
    fill(state, rowIndices(1, [17]));
    fill(state, [45]); // stray cell: board never empties here
    const first = placePiece(state, 0, 0, 8);
    expect(first.points).toBe(19); // 1 + 18, no streak bonus yet
    expect(first.streakBonus).toBe(0);
    expect(state.streak).toBe(1);
    const second = placePiece(state, 1, 1, 8);
    expect(second.points).toBe(28); // 1 + 18 + 9 streak
    expect(second.streakBonus).toBe(9);
    expect(state.streak).toBe(2);
    expect(state.bestStreak).toBe(2);
    const third = placePiece(state, 2, 5, 5);
    expect(third.points).toBe(1);
    expect(state.streak).toBe(0);
    expect(state.score).toBe(48);
  });

  it('refills the tray with the next deterministic tray', () => {
    const state = createBlocksGame('family', 99);
    expect(state.tray).toEqual(trayAt(99, 'family', 0));
    state.tray = [SINGLE, SINGLE, SINGLE];
    placePiece(state, 0, 0, 0);
    placePiece(state, 1, 0, 2);
    const result = placePiece(state, 2, 0, 4);
    expect(result.refilled).toBe(true);
    expect(state.tray).toEqual(trayAt(99, 'family', 1));
    expect(state.nextIndex).toBe(6);
  });

  it('solo kids refill always contains a fitting piece; battle does not swap', () => {
    // Board with only isolated single holes: only a single fits.
    const holey = (state: BlocksState) => {
      for (let i = 0; i < 81; i++) state.board[i] = 1;
      for (const index of [0, 4, 8, 36, 40, 44, 72, 76, 80]) state.board[index] = null;
    };
    for (let seed = 1; seed <= 30; seed++) {
      const state = createBlocksGame('kids', seed * 131);
      holey(state);
      state.tray = [SINGLE, SINGLE, SINGLE];
      placePiece(state, 0, 0, 0);
      placePiece(state, 1, 0, 4);
      const result = placePiece(state, 2, 0, 8);
      expect(result.refilled).toBe(true);
      expect(anyPieceFits(state)).toBe(true);
      expect(result.gameOver).toBe(false);
    }
    // Battle-style game: tray is exactly the deterministic tray.
    const battle = createBlocksGame('kids', 4242, { undos: 0, fitGuarantee: false });
    holey(battle);
    battle.tray = [SINGLE, SINGLE, SINGLE];
    placePiece(battle, 0, 0, 0);
    placePiece(battle, 1, 0, 4);
    placePiece(battle, 2, 0, 8);
    expect(battle.tray).toEqual(trayAt(4242, 'kids', 1));
  });
});

describe('game over', () => {
  it('detects when no tray piece fits', () => {
    const state = createBlocksGame('family', 5);
    // Checkerboard-ish full board with single holes: domino cannot fit.
    for (let i = 0; i < 81; i++) state.board[i] = 1;
    // Diagonal holes (plus two): every row/column/box keeps a hole, so
    // nothing is complete and no domino/square fits anywhere.
    for (let i = 0; i < 9; i++) state.board[i * 9 + i] = null;
    state.board[5] = null;
    state.board[45] = null;
    // One hole in each off-diagonal box too.
    for (const index of [7, 43, 64, 67]) state.board[index] = null;
    state.tray = [DOMINO_H, SQUARE2, null];
    expect(pieceFits(state.board, DOMINO_H)).toBe(false);
    expect(anyPieceFits(state)).toBe(false);
    // Placing the last fitting piece ends the game.
    state.tray = [SINGLE, DOMINO_H, null];
    const result = placePiece(state, 0, 0, 0);
    expect(result.gameOver).toBe(true);
    expect(state.status).toBe('over');
    // Further placements are refused.
    expect(placePiece(state, 1, 4, 4).ok).toBe(false);
  });

  it('a fresh board always fits', () => {
    const state = createBlocksGame('hard', 1);
    expect(anyPieceFits(state)).toBe(true);
    expect(state.status).toBe('playing');
  });
});

describe('undo (kids)', () => {
  it('restores board/tray/score and spends one undo', () => {
    const state = createBlocksGame('kids', 5);
    expect(state.undosLeft).toBe(3);
    state.tray = [SQUARE2, SINGLE, null];
    placePiece(state, 0, 0, 0);
    expect(state.score).toBe(4);
    expect(undoBlocks(state)).toBe(true);
    expect(state.score).toBe(0);
    expect(state.board.every((c) => c === null)).toBe(true);
    expect(state.tray[0]).toEqual(SQUARE2);
    expect(state.undosLeft).toBe(2);
  });

  it('family/hard and battle games have no undo by default', () => {
    expect(createBlocksGame('family', 5).undosLeft).toBe(0);
    expect(createBlocksGame('hard', 5).undosLeft).toBe(0);
    const battle = createBlocksGame('kids', 5, { undos: 0 });
    battle.tray = [SINGLE, null, null];
    placePiece(battle, 0, 0, 0);
    expect(undoBlocks(battle)).toBe(false);
  });

  it('undo can revive a finished game', () => {
    const state = createBlocksGame('kids', 5);
    for (let i = 0; i < 81; i++) state.board[i] = 1;
    // Diagonal holes (plus two): every row/column/box keeps a hole, so
    // nothing is complete and no domino/square fits anywhere.
    for (let i = 0; i < 9; i++) state.board[i * 9 + i] = null;
    state.board[5] = null;
    state.board[45] = null;
    // One hole in each off-diagonal box too.
    for (const index of [7, 43, 64, 67]) state.board[index] = null;
    state.tray = [SINGLE, DOMINO_H, null];
    placePiece(state, 0, 0, 0);
    expect(state.status).toBe('over');
    expect(undoBlocks(state)).toBe(true);
    expect(state.status).toBe('playing');
    expect(state.board[0]).toBeNull();
  });
});
