import { describe, expect, it } from 'vitest';
import { mulberry32 } from './rng';
import {
  arrangeSymbols,
  createLevel,
  findHint,
  freeTiles,
  isFree,
  isValidPickSequence,
  levelConfig,
  resolveClear,
  selectTile,
  shuffleBoard,
  undo,
  type GameState,
  type Tile,
} from './engine';

function symbolCounts(tiles: Tile[]): Map<number, number> {
  const counts = new Map<number, number>();
  for (const tile of tiles) counts.set(tile.symbol, (counts.get(tile.symbol) ?? 0) + 1);
  return counts;
}

describe('level generation', () => {
  it('creates the configured tile count with symbol counts in multiples of three', () => {
    for (let level = 1; level <= 12; level++) {
      const state = createLevel(level);
      expect(state.board.length).toBe(levelConfig(level).tileCount);
      expect(state.board.length % 3).toBe(0);
      for (const count of symbolCounts(state.board).values()) {
        expect(count % 3).toBe(0);
      }
      expect(symbolCounts(state.board).size).toBeLessThanOrEqual(levelConfig(level).symbolVariety);
    }
  });

  it('is deterministic for the same level', () => {
    const a = createLevel(4);
    const b = createLevel(4);
    expect(a.board).toEqual(b.board);
  });

  it('increases difficulty with level', () => {
    expect(levelConfig(5).tileCount).toBeGreaterThan(levelConfig(1).tileCount);
    expect(levelConfig(5).symbolVariety).toBeGreaterThan(levelConfig(1).symbolVariety);
    expect(levelConfig(5).layers).toBeGreaterThan(levelConfig(1).layers);
  });

  it('always has free tiles available at the start', () => {
    for (let level = 1; level <= 10; level++) {
      expect(freeTiles(createLevel(level).board).length).toBeGreaterThan(0);
    }
  });
});

describe('free tile detection', () => {
  const base: Tile = { id: 1, symbol: 0, x: 0, y: 0, layer: 0 };

  it('a tile covered by a higher overlapping tile is not free', () => {
    const cover: Tile = { id: 2, symbol: 1, x: 1, y: 1, layer: 1 };
    expect(isFree(base, [base, cover])).toBe(false);
    expect(isFree(cover, [base, cover])).toBe(true);
  });

  it('tiles that only touch at the edge do not cover each other', () => {
    const neighbour: Tile = { id: 2, symbol: 1, x: 2, y: 0, layer: 1 };
    expect(isFree(base, [base, neighbour])).toBe(true);
  });

  it('same-layer tiles never cover each other', () => {
    const same: Tile = { id: 2, symbol: 1, x: 0, y: 0, layer: 0 };
    expect(isFree(base, [base, same])).toBe(true);
  });
});

describe('tray matching, win and lose', () => {
  function tinyState(): GameState {
    const board: Tile[] = [
      { id: 1, symbol: 0, x: 0, y: 0, layer: 0 },
      { id: 2, symbol: 0, x: 4, y: 0, layer: 0 },
      { id: 3, symbol: 0, x: 8, y: 0, layer: 0 },
    ];
    return {
      level: 1,
      board,
      tray: [],
      score: 0,
      moves: 0,
      status: 'playing',
      clearingIds: [],
      boosters: { undo: 3, shuffle: 2, hint: 3 },
      history: [],
    };
  }

  it('three identical tiles clear and win the level', () => {
    let state = tinyState();
    state = selectTile(state, 1).state;
    state = selectTile(state, 2).state;
    const result = selectTile(state, 3);
    expect(result.event.type).toBe('match');
    expect(result.state.status).toBe('clearing');
    state = resolveClear(result.state);
    expect(state.tray).toHaveLength(0);
    expect(state.board).toHaveLength(0);
    expect(state.status).toBe('won');
    expect(state.score).toBeGreaterThan(0);
  });

  it('loses when the tray fills without a match', () => {
    const board: Tile[] = Array.from({ length: 9 }, (_, i) => ({
      id: i + 1,
      symbol: i % 7, // seven distinct symbols first: no triple possible
      x: (i % 3) * 4,
      y: Math.floor(i / 3) * 4,
      layer: 0,
    }));
    let state: GameState = { ...tinyState(), board };
    for (let id = 1; id <= 7; id++) state = selectTile(state, id).state;
    expect(state.tray).toHaveLength(7);
    expect(state.status).toBe('lost');
  });

  it('clears a triple completed while other tiles sit in the tray', () => {
    const board: Tile[] = [
      { id: 10, symbol: 0, x: 0, y: 0, layer: 0 },
      { id: 11, symbol: 3, x: 4, y: 0, layer: 0 },
    ];
    const tray: Tile[] = [
      { id: 1, symbol: 0, x: 0, y: 4, layer: 0 },
      { id: 2, symbol: 0, x: 4, y: 4, layer: 0 },
      { id: 3, symbol: 1, x: 8, y: 4, layer: 0 },
      { id: 4, symbol: 2, x: 12, y: 4, layer: 0 },
    ];
    const result = selectTile({ ...tinyState(), board, tray }, 10);
    expect(result.event.type).toBe('match');
    expect(result.state.clearingIds).toHaveLength(3);
    const resolved = resolveClear(result.state);
    expect(resolved.tray.map((tile) => tile.symbol)).toEqual([1, 2]);
    expect(resolved.status).toBe('playing');
  });

  it('never lets a fourth identical tile sit in the tray', () => {
    // Rapid successive picks of the same symbol: the third pick must
    // trigger clearing (blocking further picks until resolved), so the
    // tray can never display 4 of a kind.
    const board: Tile[] = Array.from({ length: 6 }, (_, i) => ({
      id: i + 1,
      symbol: 0,
      x: i * 4,
      y: 0,
      layer: 0,
    }));
    let state: GameState = { ...tinyState(), board };
    state = selectTile(state, 1).state;
    state = selectTile(state, 2).state;
    const third = selectTile(state, 3);
    expect(third.event.type).toBe('match');
    expect(third.state.tray.filter((tile) => tile.symbol === 0)).toHaveLength(3);
    // A pick attempted during the clearing animation is ignored, not queued.
    const duringClearing = selectTile(third.state, 4);
    expect(duringClearing.event.type).toBe('ignored');
    state = resolveClear(third.state);
    expect(state.tray).toHaveLength(0);
    // The next three picks form a fresh triple and clear again.
    state = selectTile(state, 4).state;
    state = selectTile(state, 5).state;
    const sixth = selectTile(state, 6);
    expect(sixth.event.type).toBe('match');
    expect(resolveClear(sixth.state).status).toBe('won');
  });

  it('ignores covered tiles', () => {
    const state = tinyState();
    state.board.push({ id: 4, symbol: 1, x: 1, y: 1, layer: 1 });
    const result = selectTile(state, 4 - 3); // tile 1 is covered by tile 4
    expect(result.event.type).toBe('ignored');
    expect(result.state.tray).toHaveLength(0);
  });

  it('undo restores the previous state and consumes a booster', () => {
    let state = tinyState();
    state = selectTile(state, 1).state;
    expect(state.tray).toHaveLength(1);
    state = undo(state);
    expect(state.tray).toHaveLength(0);
    expect(state.board).toHaveLength(3);
    expect(state.boosters.undo).toBe(2);
    expect(state.status).toBe('playing');
  });
});

describe('pick sequence validation', () => {
  it('accepts grouped triples and rejects tray overflow', () => {
    expect(isValidPickSequence([0, 0, 0, 1, 1, 1])).toBe(true);
    expect(isValidPickSequence([0, 1, 2, 3, 4, 5, 6])).toBe(false);
    expect(isValidPickSequence([0, 0], [0])).toBe(true);
  });
});

describe('solvability guarantee', () => {
  it('arranged symbol sequences never overflow the tray', () => {
    for (let seed = 1; seed <= 25; seed++) {
      const counts = new Map<number, number>();
      for (let symbol = 0; symbol < 14; symbol++) counts.set(symbol, 6);
      const sequence = arrangeSymbols(counts, [], mulberry32(seed));
      expect(sequence).toHaveLength(84);
      expect(isValidPickSequence(sequence)).toBe(true);
    }
  });

  it('arrangement also works with partial triples already in the tray', () => {
    const counts = new Map<number, number>([
      [0, 5],
      [1, 4],
      [2, 6],
      [3, 3],
    ]);
    const sequence = arrangeSymbols(counts, [0, 1, 1], mulberry32(7));
    expect(isValidPickSequence(sequence, [0, 1, 1])).toBe(true);
  });
});

describe('boosters', () => {
  it('shuffle preserves symbol counts and consumes a booster', () => {
    const state = createLevel(3);
    const before = symbolCounts(state.board);
    const shuffled = shuffleBoard(state, 12345);
    expect(symbolCounts(shuffled.board)).toEqual(before);
    expect(shuffled.boosters.shuffle).toBe(state.boosters.shuffle - 1);
    expect(shuffled.board.map((t) => [t.x, t.y, t.layer])).toEqual(
      state.board.map((t) => [t.x, t.y, t.layer]),
    );
  });

  it('hint returns a free tile', () => {
    const state = createLevel(2);
    const hint = findHint(state);
    expect(hint).not.toBeNull();
    const tile = state.board.find((t) => t.id === hint) as Tile;
    expect(isFree(tile, state.board)).toBe(true);
  });
});
