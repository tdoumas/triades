/**
 * «🧱 Μπλοκάκια» — original block puzzle engine (pure, unit-tested).
 *
 * 9×9 board split into 3×3 boxes. The tray holds 3 polyomino pieces
 * (1–5 cells: lines, corners, L, T, S/Z, squares, plus…); place them
 * all and 3 fresh ones arrive. A completely filled row, column or 3×3
 * box clears — several can clear at once. The game ends when none of
 * the tray pieces fits anywhere.
 *
 * Scoring: 1 point per placed cell; each cleared unit (row/column/box)
 * is worth 10, simultaneous extra units add +10 each, and consecutive
 * clearing placements multiply the clear points by the streak
 * (×1, ×2, … capped at ×5). A placement without a clear resets the
 * streak.
 *
 * Pieces are a deterministic function of (seed, difficulty, index), so
 * every battle player receives the identical sequence in the identical
 * order no matter how fast they play, and solo games are reproducible
 * from their seed.
 */

export type BlocksDifficulty = 'kids' | 'family' | 'hard';

export const BLOCKS_DIFFICULTIES: Array<{
  id: BlocksDifficulty;
  icon: string;
  label: string;
  note: string;
}> = [
  {
    id: 'kids',
    icon: '🟢',
    label: 'Παιδιά',
    note: 'Μικρά, εύκολα κομμάτια και 3 αναίρεσεις ↩️!',
  },
  {
    id: 'family',
    icon: '🟡',
    label: 'Οικογενειακό',
    note: 'Όλα τα κομμάτια, από 1 έως 5 τετράγωνα.',
  },
  {
    id: 'hard',
    icon: '🔴',
    label: 'Δύσκολο',
    note: 'Μεγάλα και δύσκολα κομμάτια πιο συχνά!',
  },
];

export function isBlocksDifficulty(value: unknown): value is BlocksDifficulty {
  return value === 'kids' || value === 'family' || value === 'hard';
}

export function blocksDifficultyConfig(id: BlocksDifficulty) {
  return BLOCKS_DIFFICULTIES.find((d) => d.id === id) ?? BLOCKS_DIFFICULTIES[1]!;
}

export const BOARD_SIZE = 9;
export const TRAY_SIZE = 3;
export const KIDS_UNDOS = 3;

/**
 * Piece colours (index stored on the board). Deliberately only eight,
 * widely separated hues with varied lightness — no near-duplicate
 * orange/amber, pink/magenta, blue/indigo or green/teal/lime pairs —
 * so neighbouring pieces stay easy to tell apart on the dark board,
 * in the tray, and for colour-vision differences as far as possible.
 */
export const BLOCK_COLORS = [
  '#0066ff', // vivid blue
  '#ff7a00', // orange
  '#a855f7', // light purple
  '#58cc02', // bright green
  '#ff2e88', // hot pink
  '#ffe600', // yellow
  '#00a6c8', // teal-cyan
  '#e03131', // red
] as const;

/** Glossy jewel gradient per colour (same index as BLOCK_COLORS). */
export const BLOCK_GRADIENTS = [
  'linear-gradient(145deg,#7db8ff 0%,#1a7bff 45%,#0050d8 100%)',
  'linear-gradient(145deg,#ffc46b 0%,#ff8a1e 45%,#e85d04 100%)',
  'linear-gradient(145deg,#d3a6ff 0%,#a855f7 45%,#7b2cbf 100%)',
  'linear-gradient(145deg,#a7e85c 0%,#58cc02 45%,#37910a 100%)',
  'linear-gradient(145deg,#ff8fb8 0%,#ff2e88 45%,#c9185e 100%)',
  'linear-gradient(145deg,#fff3a0 0%,#ffe600 45%,#e0b400 100%)',
  'linear-gradient(145deg,#6fe3f7 0%,#00a6c8 45%,#00708c 100%)',
  'linear-gradient(145deg,#ff9a8a 0%,#f03e3e 45%,#b91c1c 100%)',
] as const;

export interface Piece {
  /** Stable shape id, e.g. `l4-1` (family + orientation). */
  shapeId: string;
  /** Cells as [row, col] offsets, normalised so min row/col are 0. */
  cells: Array<[number, number]>;
  width: number;
  height: number;
  /** Index into BLOCK_COLORS. */
  color: number;
}

interface ShapeFamily {
  id: string;
  cells: Array<[number, number]>;
  /** Fixed BLOCK_COLORS index: every rotation/draw of a family matches. */
  color: number;
  /** Awkward shapes (S/Z, plus, U, W…) weigh more on hard. */
  awkward?: boolean;
}

const FAMILIES: ShapeFamily[] = [
  { id: 'single', cells: [[0, 0]], color: 5 },
  { id: 'domino', cells: [[0, 0], [0, 1]], color: 0 },
  { id: 'line3', cells: [[0, 0], [0, 1], [0, 2]], color: 1 },
  { id: 'corner3', cells: [[0, 0], [1, 0], [1, 1]], color: 2 },
  { id: 'square2', cells: [[0, 0], [0, 1], [1, 0], [1, 1]], color: 3 },
  { id: 'line4', cells: [[0, 0], [0, 1], [0, 2], [0, 3]], color: 4 },
  { id: 'l4', cells: [[0, 0], [1, 0], [2, 0], [2, 1]], color: 6 },
  { id: 't4', cells: [[0, 0], [0, 1], [0, 2], [1, 1]], color: 7 },
  { id: 's4', cells: [[0, 1], [0, 2], [1, 0], [1, 1]], color: 5, awkward: true },
  { id: 'line5', cells: [[0, 0], [0, 1], [0, 2], [0, 3], [0, 4]], color: 0, awkward: true },
  { id: 'l5', cells: [[0, 0], [1, 0], [2, 0], [3, 0], [3, 1]], color: 1 },
  { id: 'p5', cells: [[0, 0], [0, 1], [1, 0], [1, 1], [2, 0]], color: 2 },
  { id: 't5', cells: [[0, 0], [0, 1], [0, 2], [1, 1], [2, 1]], color: 3, awkward: true },
  { id: 'u5', cells: [[0, 0], [0, 2], [1, 0], [1, 1], [1, 2]], color: 4, awkward: true },
  { id: 'v5', cells: [[0, 0], [1, 0], [2, 0], [2, 1], [2, 2]], color: 6, awkward: true },
  { id: 'w5', cells: [[0, 0], [1, 0], [1, 1], [2, 1], [2, 2]], color: 7, awkward: true },
  { id: 'plus5', cells: [[0, 1], [1, 0], [1, 1], [1, 2], [2, 1]], color: 5, awkward: true },
];

function normalize(cells: Array<[number, number]>): Array<[number, number]> {
  const minRow = Math.min(...cells.map(([r]) => r));
  const minCol = Math.min(...cells.map(([, c]) => c));
  return cells
    .map(([r, c]): [number, number] => [r - minRow, c - minCol])
    .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
}

function shapeKey(cells: Array<[number, number]>): string {
  return cells.map(([r, c]) => `${r},${c}`).join(';');
}

interface Shape extends Piece {
  awkward: boolean;
}

/** Every distinct rotation of every family, colour fixed per shape. */
export const SHAPES: Shape[] = (() => {
  const shapes: Shape[] = [];
  for (const family of FAMILIES) {
    const seen = new Set<string>();
    let cells = normalize(family.cells);
    for (let rotation = 0; rotation < 4; rotation++) {
      const key = shapeKey(cells);
      if (!seen.has(key)) {
        seen.add(key);
        shapes.push({
          shapeId: `${family.id}-${rotation}`,
          cells,
          width: Math.max(...cells.map(([, c]) => c)) + 1,
          height: Math.max(...cells.map(([r]) => r)) + 1,
          color: family.color,
          awkward: family.awkward === true,
        });
      }
      // Rotate 90° clockwise: (r, c) -> (c, -r).
      cells = normalize(cells.map(([r, c]): [number, number] => [c, -r]));
    }
  }
  return shapes;
})();

/**
 * Relative draw weight of a shape per difficulty. Kids get mostly
 * small friendly pieces (never 5 cells); hard gets big and awkward
 * pieces much more often and almost no singles.
 */
export function shapeWeight(shape: Piece & { awkward?: boolean }, difficulty: BlocksDifficulty): number {
  const size = shape.cells.length;
  const awkward = shape.awkward === true;
  switch (difficulty) {
    case 'kids':
      if (size >= 5) return 0;
      if (awkward) return size <= 3 ? 2 : 1;
      return size === 1 ? 6 : size === 2 ? 8 : size === 3 ? 8 : 3;
    case 'family':
      if (awkward) return size >= 5 ? 2 : 3;
      return size === 1 ? 3 : size === 2 ? 5 : size === 3 ? 6 : size === 4 ? 5 : 3;
    case 'hard':
      if (awkward) return size >= 5 ? 7 : 6;
      return size === 1 ? 1 : size === 2 ? 2 : size === 3 ? 4 : size === 4 ? 6 : 6;
  }
}

/** Shapes that can appear at a difficulty (weight > 0). */
export function shapePool(difficulty: BlocksDifficulty): Shape[] {
  return SHAPES.filter((shape) => shapeWeight(shape, difficulty) > 0);
}

// ------------------------------------------------------------- seeded RNG

/** Integer hash (xmur-style finalizer) — stable across devices. */
function hash32(a: number, b: number, c: number): number {
  let h = (a >>> 0) ^ 0x9e3779b9;
  h = Math.imul(h ^ (b >>> 0), 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h ^ (c >>> 0), 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

const DIFFICULTY_CODE: Record<BlocksDifficulty, number> = {
  kids: 11,
  family: 23,
  hard: 37,
};

/** mulberry32 PRNG from a 32-bit seed. */
function rngFrom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * The piece at a position in the sequence: a pure function of
 * (seed, difficulty, index). Battle players all draw index 0, 1, 2, …
 * so they always hold the same pieces in the same order.
 */
export function pieceAt(seed: number, difficulty: BlocksDifficulty, index: number): Piece {
  const rng = rngFrom(hash32(seed, DIFFICULTY_CODE[difficulty], index + 1));
  const pool = shapePool(difficulty);
  const total = pool.reduce((sum, shape) => sum + shapeWeight(shape, difficulty), 0);
  let roll = rng() * total;
  let picked = pool[pool.length - 1] as Shape;
  for (const shape of pool) {
    roll -= shapeWeight(shape, difficulty);
    if (roll < 0) {
      picked = shape;
      break;
    }
  }
  // Colour is fixed per shape family (all rotations/draws match), so
  // players can learn pieces by colour as well as by shape.
  return {
    shapeId: picked.shapeId,
    cells: picked.cells.map(([r, c]): [number, number] => [r, c]),
    width: picked.width,
    height: picked.height,
    color: picked.color,
  };
}

// ------------------------------------------------------------------ state

export type BlocksStatus = 'playing' | 'over';

export interface BlocksSnapshot {
  board: Array<number | null>;
  tray: Array<Piece | null>;
  nextIndex: number;
  score: number;
  streak: number;
  moves: number;
  unitsCleared: number;
}

export interface BlocksState {
  difficulty: BlocksDifficulty;
  seed: number;
  /** 81 cells, colour index or null. Index = row * 9 + col. */
  board: Array<number | null>;
  tray: Array<Piece | null>;
  /** Sequence index of the next piece to draw. */
  nextIndex: number;
  score: number;
  /** Consecutive clearing placements (0 after a non-clearing one). */
  streak: number;
  bestStreak: number;
  moves: number;
  /** Total rows+columns+boxes cleared. */
  unitsCleared: number;
  status: BlocksStatus;
  undosLeft: number;
  history: BlocksSnapshot[];
}

export function emptyBoard(): Array<number | null> {
  return Array.from({ length: BOARD_SIZE * BOARD_SIZE }, () => null);
}

export function createBlocksGame(
  difficulty: BlocksDifficulty,
  seed: number,
  options: { undos?: number } = {},
): BlocksState {
  const state: BlocksState = {
    difficulty,
    seed,
    board: emptyBoard(),
    tray: [null, null, null],
    nextIndex: 0,
    score: 0,
    streak: 0,
    bestStreak: 0,
    moves: 0,
    unitsCleared: 0,
    status: 'playing',
    undosLeft: options.undos ?? (difficulty === 'kids' ? KIDS_UNDOS : 0),
    history: [],
  };
  refillTray(state);
  return state;
}

function refillTray(state: BlocksState): void {
  for (let i = 0; i < TRAY_SIZE; i++) {
    state.tray[i] = pieceAt(state.seed, state.difficulty, state.nextIndex);
    state.nextIndex += 1;
  }
}

// -------------------------------------------------------------- placement

export function canPlace(
  board: Array<number | null>,
  piece: Piece,
  row: number,
  col: number,
): boolean {
  for (const [dr, dc] of piece.cells) {
    const r = row + dr;
    const c = col + dc;
    if (r < 0 || r >= BOARD_SIZE || c < 0 || c >= BOARD_SIZE) return false;
    if (board[r * BOARD_SIZE + c] !== null) return false;
  }
  return true;
}

/** Any legal spot for this piece on the board? */
export function pieceFits(board: Array<number | null>, piece: Piece): boolean {
  for (let row = 0; row <= BOARD_SIZE - piece.height; row++) {
    for (let col = 0; col <= BOARD_SIZE - piece.width; col++) {
      if (canPlace(board, piece, row, col)) return true;
    }
  }
  return false;
}

export function anyPieceFits(state: BlocksState): boolean {
  return state.tray.some((piece) => piece !== null && pieceFits(state.board, piece));
}

export interface ClearPreview {
  rows: number[];
  cols: number[];
  boxes: number[];
  /** Board indices that would clear (union of the units). */
  cells: number[];
  units: number;
}

/**
 * What would clear if the piece were placed at (row, col)?
 * Null when the placement itself is illegal.
 */
export function previewClears(
  board: Array<number | null>,
  piece: Piece,
  row: number,
  col: number,
): ClearPreview | null {
  if (!canPlace(board, piece, row, col)) return null;
  const filled = board.map((cell) => cell !== null);
  for (const [dr, dc] of piece.cells) {
    filled[(row + dr) * BOARD_SIZE + (col + dc)] = true;
  }
  const rows: number[] = [];
  const cols: number[] = [];
  const boxes: number[] = [];
  for (let r = 0; r < BOARD_SIZE; r++) {
    if (Array.from({ length: BOARD_SIZE }, (_, c) => filled[r * BOARD_SIZE + c]).every(Boolean)) {
      rows.push(r);
    }
  }
  for (let c = 0; c < BOARD_SIZE; c++) {
    if (Array.from({ length: BOARD_SIZE }, (_, r) => filled[r * BOARD_SIZE + c]).every(Boolean)) {
      cols.push(c);
    }
  }
  for (let box = 0; box < 9; box++) {
    const boxRow = Math.floor(box / 3) * 3;
    const boxCol = (box % 3) * 3;
    let full = true;
    for (let dr = 0; dr < 3 && full; dr++) {
      for (let dc = 0; dc < 3; dc++) {
        if (!filled[(boxRow + dr) * BOARD_SIZE + (boxCol + dc)]) full = false;
      }
    }
    if (full) boxes.push(box);
  }
  const cells = new Set<number>();
  for (const r of rows) for (let c = 0; c < BOARD_SIZE; c++) cells.add(r * BOARD_SIZE + c);
  for (const c of cols) for (let r = 0; r < BOARD_SIZE; r++) cells.add(r * BOARD_SIZE + c);
  for (const box of boxes) {
    const boxRow = Math.floor(box / 3) * 3;
    const boxCol = (box % 3) * 3;
    for (let dr = 0; dr < 3; dr++) {
      for (let dc = 0; dc < 3; dc++) cells.add((boxRow + dr) * BOARD_SIZE + (boxCol + dc));
    }
  }
  return {
    rows,
    cols,
    boxes,
    cells: [...cells].sort((a, b) => a - b),
    units: rows.length + cols.length + boxes.length,
  };
}

/** Clear points for `units` simultaneous units at the given streak. */
export function clearPoints(units: number, streak: number): number {
  if (units <= 0) return 0;
  const base = 10 * units + 10 * (units - 1); // multi-clear bonus
  return base * Math.min(Math.max(streak, 1), 5); // streak multiplier
}

export interface PlaceResult {
  ok: boolean;
  /** Total points gained (placement + clear). */
  points: number;
  units: number;
  /** Board indices cleared (for the flash animation). */
  clearedCells: number[];
  streak: number;
  refilled: boolean;
  gameOver: boolean;
}

const FAILED: PlaceResult = {
  ok: false,
  points: 0,
  units: 0,
  clearedCells: [],
  streak: 0,
  refilled: false,
  gameOver: false,
};

/** Place tray piece `trayIndex` with its top-left at (row, col). */
export function placePiece(
  state: BlocksState,
  trayIndex: number,
  row: number,
  col: number,
): PlaceResult {
  if (state.status !== 'playing') return FAILED;
  const piece = state.tray[trayIndex];
  if (!piece) return FAILED;
  const preview = previewClears(state.board, piece, row, col);
  if (!preview) return FAILED;

  state.history.push({
    board: [...state.board],
    tray: state.tray.map((p) => (p ? { ...p, cells: [...p.cells] } : null)),
    nextIndex: state.nextIndex,
    score: state.score,
    streak: state.streak,
    moves: state.moves,
    unitsCleared: state.unitsCleared,
  });
  if (state.history.length > 12) state.history.shift();

  for (const [dr, dc] of piece.cells) {
    state.board[(row + dr) * BOARD_SIZE + (col + dc)] = piece.color;
  }
  state.tray[trayIndex] = null;
  state.moves += 1;

  let points = piece.cells.length;
  if (preview.units > 0) {
    state.streak += 1;
    state.bestStreak = Math.max(state.bestStreak, state.streak);
    points += clearPoints(preview.units, state.streak);
    state.unitsCleared += preview.units;
    for (const index of preview.cells) state.board[index] = null;
  } else {
    state.streak = 0;
  }
  state.score += points;

  let refilled = false;
  if (state.tray.every((p) => p === null)) {
    refillTray(state);
    refilled = true;
  }

  const gameOver = !anyPieceFits(state);
  if (gameOver) state.status = 'over';

  return {
    ok: true,
    points,
    units: preview.units,
    clearedCells: preview.cells,
    streak: state.streak,
    refilled,
    gameOver,
  };
}

/** Kids undo: restore the state before the last placement. */
export function undoBlocks(state: BlocksState): boolean {
  if (state.undosLeft <= 0) return false;
  const snapshot = state.history.pop();
  if (!snapshot) return false;
  state.board = snapshot.board;
  state.tray = snapshot.tray;
  state.nextIndex = snapshot.nextIndex;
  state.score = snapshot.score;
  state.streak = snapshot.streak;
  state.moves = snapshot.moves;
  state.unitsCleared = snapshot.unitsCleared;
  state.status = 'playing';
  state.undosLeft -= 1;
  return true;
}
