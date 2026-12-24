import { mulberry32, shuffleInPlace, type Rng } from './rng';
import { SYMBOLS } from './symbols';

/**
 * Core game logic, fully separated from DOM/UI so the same code can be
 * reused unchanged inside a Capacitor Android wrapper later.
 *
 * Board geometry: tiles occupy a 2x2 footprint on a 14x18 unit board
 * (7 x 9 tile slots). Layers are offset by 1 unit, so an upper tile
 * partially covers up to four tiles below it.
 */
export const BOARD_W = 14;
export const BOARD_H = 18;
export const TILE_SIZE = 2;
export const TRAY_CAPACITY = 7;

export interface Tile {
  id: number;
  symbol: number;
  x: number;
  y: number;
  layer: number;
}

export interface Boosters {
  undo: number;
  shuffle: number;
  hint: number;
}

export type GameStatus = 'playing' | 'clearing' | 'won' | 'lost';

interface Snapshot {
  board: Tile[];
  tray: Tile[];
  score: number;
  moves: number;
  boosters: Boosters;
}

export interface GameState {
  level: number;
  board: Tile[];
  tray: Tile[];
  score: number;
  moves: number;
  status: GameStatus;
  clearingIds: number[];
  boosters: Boosters;
  history: Snapshot[];
}

export interface LevelConfig {
  level: number;
  tileCount: number;
  symbolVariety: number;
  layers: number;
  boosters: Boosters;
}

export function levelConfig(level: number): LevelConfig {
  const l = Math.max(1, Math.floor(level));
  const tileCount = Math.min(36 + (l - 1) * 12, 108);
  const symbolVariety = Math.min(8 + (l - 1) * 2, SYMBOLS.length);
  const layers = Math.min(3 + Math.floor((l - 1) / 2), 6);
  return {
    level: l,
    tileCount,
    symbolVariety,
    layers,
    boosters: { undo: 3, shuffle: 2, hint: 3 },
  };
}

function overlaps(a: Tile, b: Tile): boolean {
  return Math.abs(a.x - b.x) < TILE_SIZE && Math.abs(a.y - b.y) < TILE_SIZE;
}

/** A tile is free when no remaining tile on a higher layer covers it. */
export function isFree(tile: Tile, board: Tile[]): boolean {
  return !board.some((other) => other.layer > tile.layer && overlaps(tile, other));
}

export function freeTiles(board: Tile[]): Tile[] {
  return board.filter((tile) => isFree(tile, board));
}

/**
 * Simulates picking `sequence` of symbols into a tray that already holds
 * `initialTray` symbols. Returns true if the tray never fills up without
 * a triple clearing. Used to guarantee every generated level is solvable.
 */
export function isValidPickSequence(sequence: number[], initialTray: number[] = []): boolean {
  const counts = new Map<number, number>();
  let traySize = 0;
  for (const symbol of initialTray) {
    counts.set(symbol, (counts.get(symbol) ?? 0) + 1);
    traySize++;
  }
  for (const symbol of sequence) {
    const next = (counts.get(symbol) ?? 0) + 1;
    traySize++;
    if (next === 3) {
      counts.set(symbol, 0);
      traySize -= 3;
    } else {
      counts.set(symbol, next);
    }
    if (traySize >= TRAY_CAPACITY) return false;
  }
  return traySize === 0;
}

/**
 * Arranges a multiset of symbols (counts must complete triples together
 * with the initial tray) into a pick sequence that never overflows the
 * tray. Starts from a trivially safe grouping, then disperses symbols
 * with random swaps that keep the sequence valid — so a solution always
 * exists, but it is not obvious.
 */
export function arrangeSymbols(
  counts: Map<number, number>,
  initialTray: number[],
  rng: Rng,
): number[] {
  const remaining = new Map(counts);
  const sequence: number[] = [];

  // First complete any partial triples already sitting in the tray.
  const trayCounts = new Map<number, number>();
  for (const symbol of initialTray) trayCounts.set(symbol, (trayCounts.get(symbol) ?? 0) + 1);
  for (const [symbol, inTray] of trayCounts) {
    if (inTray % 3 !== 0) {
      const needed = 3 - (inTray % 3);
      for (let i = 0; i < needed; i++) sequence.push(symbol);
      remaining.set(symbol, (remaining.get(symbol) ?? 0) - needed);
    }
  }
  for (const [symbol, count] of remaining) {
    for (let i = 0; i < count; i++) sequence.push(symbol);
  }

  const attempts = sequence.length * 90;
  for (let i = 0; i < attempts && sequence.length > 1; i++) {
    const a = Math.floor(rng() * sequence.length);
    const b = Math.floor(rng() * sequence.length);
    if (a === b || sequence[a] === sequence[b]) continue;
    const tmp = sequence[a] as number;
    sequence[a] = sequence[b] as number;
    sequence[b] = tmp;
    if (!isValidPickSequence(sequence, initialTray)) {
      sequence[b] = sequence[a] as number;
      sequence[a] = tmp;
    }
  }
  return sequence;
}

/** A random order in which tiles can legally be removed (free tiles first). */
function removalOrder(tiles: Tile[], rng: Rng): Tile[] {
  const remaining = [...tiles];
  const order: Tile[] = [];
  while (remaining.length > 0) {
    const free = freeTiles(remaining);
    const pick = free[Math.floor(rng() * free.length)] as Tile;
    order.push(pick);
    remaining.splice(remaining.indexOf(pick), 1);
  }
  return order;
}

type ShapeName = 'full' | 'diamond' | 'cross' | 'ring' | 'columns';
const SHAPES: ShapeName[] = ['full', 'diamond', 'cross', 'ring', 'columns'];

/** Lower score = more central to the shape; used to pick positions per layer. */
function shapeScore(shape: ShapeName, col: number, row: number): number {
  const cx = 3; // 7 columns: 0..6
  const cy = 4; // 9 rows: 0..8
  const dx = Math.abs(col - cx) / 3;
  const dy = Math.abs(row - cy) / 4;
  switch (shape) {
    case 'diamond':
      return dx + dy;
    case 'cross':
      return Math.min(dx, dy) + Math.max(dx, dy) * 0.25;
    case 'ring':
      return Math.abs(Math.max(dx, dy) - 0.85);
    case 'columns':
      return col % 2 === 0 ? dy * 0.4 : 0.9 + dy * 0.4;
    case 'full':
    default:
      return Math.max(dx, dy);
  }
}

const LAYER_OFFSETS: Array<[number, number]> = [
  [0, 0],
  [1, 1],
  [1, 0],
  [0, 1],
  [1, 1],
  [0, 0],
];

function generatePositions(config: LevelConfig, rng: Rng): Array<Omit<Tile, 'symbol'>> {
  const shape = SHAPES[(config.level - 1) % SHAPES.length] as ShapeName;

  // Distribute tiles across layers, fewer on top.
  const weights = Array.from({ length: config.layers }, (_, i) => 1 / (1 + i * 0.55));
  const perLayer = Array.from({ length: config.layers }, () => 3);
  let remaining = config.tileCount - perLayer.reduce((a, b) => a + b, 0);
  while (remaining-- > 0) {
    let best = 0;
    let bestRatio = -Infinity;
    for (let i = 0; i < config.layers; i++) {
      const ratio = (weights[i] as number) / ((perLayer[i] as number) + 1);
      if (ratio > bestRatio) {
        bestRatio = ratio;
        best = i;
      }
    }
    perLayer[best] = (perLayer[best] as number) + 1;
  }

  const tiles: Array<Omit<Tile, 'symbol'>> = [];
  let id = 0;
  for (let layer = 0; layer < config.layers; layer++) {
    const [ox, oy] = LAYER_OFFSETS[layer % LAYER_OFFSETS.length] as [number, number];
    const candidates: Array<{ x: number; y: number; score: number }> = [];
    for (let col = 0; col < 7; col++) {
      for (let row = 0; row < 9; row++) {
        const x = col * TILE_SIZE + ox;
        const y = row * TILE_SIZE + oy;
        if (x + TILE_SIZE > BOARD_W || y + TILE_SIZE > BOARD_H) continue;
        candidates.push({ x, y, score: shapeScore(shape, col, row) + rng() * 0.55 });
      }
    }
    candidates.sort((a, b) => a.score - b.score);
    const take = Math.min(perLayer[layer] as number, candidates.length);
    for (let i = 0; i < take; i++) {
      const c = candidates[i] as { x: number; y: number };
      tiles.push({ id: id++, x: c.x, y: c.y, layer });
    }
  }
  return tiles;
}

export function createLevel(level: number, seedOverride?: number): GameState {
  const config = levelConfig(level);
  const rng = mulberry32(seedOverride ?? (0x9e3779b9 ^ (config.level * 2654435761)));

  const positions = generatePositions(config, rng);
  const tiles: Tile[] = positions.map((p) => ({ ...p, symbol: 0 }));

  // Symbol counts: always multiples of three, spread over the variety.
  const triples = tiles.length / 3;
  const symbolPool = shuffleInPlace(
    Array.from({ length: SYMBOLS.length }, (_, i) => i),
    rng,
  ).slice(0, Math.min(config.symbolVariety, triples));
  const counts = new Map<number, number>();
  for (const symbol of symbolPool) counts.set(symbol, 3);
  let extraTriples = triples - symbolPool.length;
  while (extraTriples-- > 0) {
    const symbol = symbolPool[Math.floor(rng() * symbolPool.length)] as number;
    counts.set(symbol, (counts.get(symbol) ?? 0) + 3);
  }

  // Assign symbols along a legal removal order with a tray-safe sequence,
  // which guarantees the level can be solved.
  const order = removalOrder(tiles, rng);
  const sequence = arrangeSymbols(counts, [], rng);
  order.forEach((tile, i) => {
    tile.symbol = sequence[i] as number;
  });

  return {
    level: config.level,
    board: tiles,
    tray: [],
    score: 0,
    moves: 0,
    status: 'playing',
    clearingIds: [],
    boosters: { ...config.boosters },
    history: [],
  };
}

function snapshot(state: GameState): Snapshot {
  return {
    board: state.board,
    tray: state.tray,
    score: state.score,
    moves: state.moves,
    boosters: state.boosters,
  };
}

export type SelectEvent =
  | { type: 'picked'; tile: Tile }
  | { type: 'match'; tile: Tile; symbol: number }
  | { type: 'lost'; tile: Tile }
  | { type: 'ignored' };

export function selectTile(
  state: GameState,
  tileId: number,
): { state: GameState; event: SelectEvent } {
  if (state.status !== 'playing') return { state, event: { type: 'ignored' } };
  const tile = state.board.find((t) => t.id === tileId);
  if (!tile || !isFree(tile, state.board)) return { state, event: { type: 'ignored' } };

  const board = state.board.filter((t) => t.id !== tileId);
  // Insert next to identical symbols so pairs/triples stay grouped.
  const tray = [...state.tray];
  let insertAt = tray.length;
  for (let i = tray.length - 1; i >= 0; i--) {
    if ((tray[i] as Tile).symbol === tile.symbol) {
      insertAt = i + 1;
      break;
    }
  }
  tray.splice(insertAt, 0, tile);

  const sameCount = tray.filter((t) => t.symbol === tile.symbol).length;
  const base: GameState = {
    ...state,
    board,
    tray,
    moves: state.moves + 1,
    score: state.score + 10,
    history: [...state.history.slice(-99), snapshot(state)],
  };

  if (sameCount === 3) {
    return {
      state: {
        ...base,
        status: 'clearing',
        clearingIds: tray.filter((t) => t.symbol === tile.symbol).map((t) => t.id),
        score: base.score + 90,
      },
      event: { type: 'match', tile, symbol: tile.symbol },
    };
  }
  if (tray.length >= TRAY_CAPACITY || board.length === 0) {
    return { state: { ...base, status: 'lost' }, event: { type: 'lost', tile } };
  }
  return { state: base, event: { type: 'picked', tile } };
}

/** Removes the matched triple after the UI has shown the clearing animation. */
export function resolveClear(state: GameState): GameState {
  if (state.status !== 'clearing') return state;
  const tray = state.tray.filter((t) => !state.clearingIds.includes(t.id));
  if (state.board.length === 0 && tray.length === 0) {
    return {
      ...state,
      tray,
      clearingIds: [],
      status: 'won',
      score: state.score + state.level * 50,
    };
  }
  if (state.board.length === 0) {
    return { ...state, tray, clearingIds: [], status: 'lost' };
  }
  return { ...state, tray, clearingIds: [], status: 'playing' };
}

export function undo(state: GameState): GameState {
  if (state.boosters.undo <= 0 || state.history.length === 0) return state;
  if (state.status === 'clearing' || state.status === 'won') return state;
  const previous = state.history[state.history.length - 1] as Snapshot;
  return {
    ...state,
    board: previous.board,
    tray: previous.tray,
    score: previous.score,
    moves: previous.moves,
    status: 'playing',
    clearingIds: [],
    boosters: { ...previous.boosters, undo: state.boosters.undo - 1 },
    history: state.history.slice(0, -1),
  };
}

/**
 * Reassigns symbols among the remaining board tiles. The reassignment is
 * built along a legal removal order with a tray-safe sequence (taking the
 * current tray into account), so shuffling can never make the level
 * unsolvable.
 */
export function shuffleBoard(state: GameState, seed: number): GameState {
  if (state.boosters.shuffle <= 0 || state.status !== 'playing' || state.board.length < 3) {
    return state;
  }
  const rng = mulberry32(seed);
  const counts = new Map<number, number>();
  for (const tile of state.board) counts.set(tile.symbol, (counts.get(tile.symbol) ?? 0) + 1);
  const order = removalOrder(state.board, rng);
  const sequence = arrangeSymbols(
    counts,
    state.tray.map((t) => t.symbol),
    rng,
  );
  const symbolById = new Map<number, number>();
  order.forEach((tile, i) => symbolById.set(tile.id, sequence[i] as number));
  return {
    ...state,
    board: state.board.map((tile) => ({ ...tile, symbol: symbolById.get(tile.id) as number })),
    boosters: { ...state.boosters, shuffle: state.boosters.shuffle - 1 },
    history: [...state.history.slice(-99), snapshot(state)],
  };
}

/** Best tile to pick next: completes a tray pair, else starts a pair, else any free tile. */
export function findHint(state: GameState): number | null {
  if (state.status !== 'playing') return null;
  const free = freeTiles(state.board);
  if (free.length === 0) return null;
  const trayCounts = new Map<number, number>();
  for (const tile of state.tray) trayCounts.set(tile.symbol, (trayCounts.get(tile.symbol) ?? 0) + 1);

  const completes = free.find((t) => trayCounts.get(t.symbol) === 2);
  if (completes) return completes.id;
  const extendsPair = free.find((t) => trayCounts.get(t.symbol) === 1);
  if (extendsPair) return extendsPair.id;
  const freeCounts = new Map<number, number>();
  for (const tile of free) freeCounts.set(tile.symbol, (freeCounts.get(tile.symbol) ?? 0) + 1);
  const pair = free.find((t) => (freeCounts.get(t.symbol) ?? 0) >= 2);
  return (pair ?? free[0] as Tile).id;
}

export function useHint(state: GameState): { state: GameState; tileId: number | null } {
  if (state.boosters.hint <= 0) return { state, tileId: null };
  const tileId = findHint(state);
  if (tileId === null) return { state, tileId: null };
  return {
    state: { ...state, boosters: { ...state.boosters, hint: state.boosters.hint - 1 } },
    tileId,
  };
}
