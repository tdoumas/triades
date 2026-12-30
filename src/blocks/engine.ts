/**
 * «🧱 Μπλοκάκια» — original block puzzle engine (pure, unit-tested).
 *
 * 9×9 board split into 3×3 boxes. The tray holds 3 polyomino pieces
 * from the standard block-puzzle roster (single, domino, 3/4/5 bars,
 * small corner, L, big corner, T, S/Z, 2×2 and 3×3 squares, 2×3
 * rectangle — every orientation is its own draw, pieces never rotate);
 * place them all and 3 fresh ones arrive. A completely filled row,
 * column or 3×3 box clears — several can clear at once. The game ends
 * when none of the tray pieces fits anywhere.
 *
 * Scoring (community-reported model): +1 per placed cell; a clear of
 * 1/2/3/4+ groups (rows/columns/boxes) adds +18/+36/+108/+144; each
 * consecutive clearing move after the first adds a +9 streak bonus
 * (a non-clearing placement resets the streak); leaving the board
 * completely empty adds +100.
 *
 * Pieces are a deterministic function of (seed, difficulty, index), so
 * every battle player receives the identical sequence in the identical
 * order no matter how fast they play, and solo games are reproducible
 * from their seed. Tray-level fairness caps (never three huge pieces at
 * once) are part of that deterministic function. Solo kids games add a
 * board-aware guarantee that at least one tray piece fits; battles skip
 * it so every player keeps the identical sequence.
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
    note: 'Όλα τα κομμάτια, από 1 έως 9 τετράγωνα.',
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
  /** Fixed BLOCK_COLORS index: every orientation/draw of a family matches. */
  color: number;
  /** Awkward shapes (S/Z, 5-bar) weigh a little less on easier levels. */
  awkward?: boolean;
}

/**
 * The standard block-puzzle roster: 13 families. Orientations are
 * generated below (rotations + mirror), so the L has its 8 orientations
 * and S/Z are the two mirror halves of `s4`. No extra odd shapes.
 */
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
  // Big 5-corner: arms of 3 + 3 sharing the corner cell.
  { id: 'corner5', cells: [[0, 0], [1, 0], [2, 0], [2, 1], [2, 2]], color: 6 },
  { id: 'rect6', cells: [[0, 0], [0, 1], [0, 2], [1, 0], [1, 1], [1, 2]], color: 2 },
  {
    id: 'square3',
    cells: [
      [0, 0], [0, 1], [0, 2],
      [1, 0], [1, 1], [1, 2],
      [2, 0], [2, 1], [2, 2],
    ],
    color: 7,
  },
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
  family: string;
  awkward: boolean;
}

/**
 * Every distinct orientation of every family (rotations of the shape
 * and of its mirror image, deduplicated), colour fixed per family.
 * Pieces never rotate in play: each orientation is its own draw.
 */
export const SHAPES: Shape[] = (() => {
  const shapes: Shape[] = [];
  for (const family of FAMILIES) {
    const seen = new Set<string>();
    const starts = [
      normalize(family.cells),
      // Mirror image: (r, c) -> (r, -c). Gives the L its other four
      // orientations and turns S into Z; symmetric families dedupe.
      normalize(family.cells.map(([r, c]): [number, number] => [r, -c])),
    ];
    for (const start of starts) {
      let cells = start;
      for (let rotation = 0; rotation < 4; rotation++) {
        const key = shapeKey(cells);
        if (!seen.has(key)) {
          seen.add(key);
          shapes.push({
            shapeId: `${family.id}-${seen.size - 1}`,
            family: family.id,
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
  }
  return shapes;
})();

/**
 * Relative draw weight of one orientation per difficulty (families with
 * more orientations therefore appear more often, as in the standard
 * game). Kids get mostly small friendly pieces — never the 3×3 square,
 * the 2×3 rectangle only rarely; hard gets the big blocks and bars
 * more often and almost no singles, with per-tray caps (see trayAt)
 * keeping it fair.
 */
export function shapeWeight(
  shape: Piece & { awkward?: boolean; family?: string },
  difficulty: BlocksDifficulty,
): number {
  const size = shape.cells.length;
  const awkward = shape.awkward === true;
  switch (difficulty) {
    case 'kids':
      if (shape.family === 'square3') return 0;
      if (shape.family === 'rect6') return 1;
      if (awkward) return size >= 5 ? 1 : 2;
      return size === 1 ? 6 : size === 2 ? 8 : size === 3 ? 8 : size === 4 ? 3 : 1;
    case 'family':
      if (shape.family === 'square3') return 1;
      if (shape.family === 'rect6') return 2;
      if (awkward) return size >= 5 ? 2 : 3;
      return size === 1 ? 3 : size === 2 ? 5 : size === 3 ? 6 : size === 4 ? 5 : 3;
    case 'hard':
      if (shape.family === 'square3') return 3;
      if (shape.family === 'rect6') return 5;
      if (awkward) return size >= 5 ? 5 : 6;
      return size === 1 ? 1 : size === 2 ? 2 : size === 3 ? 4 : size === 4 ? 6 : 6;
  }
}

/** "Huge" pieces for the per-tray fairness caps: 5-bar, 2×3, 3×3. */
export function isHugePiece(piece: Piece): boolean {
  return piece.cells.length >= 6 || piece.shapeId.startsWith('line5-');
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
  return drawAt(seed, difficulty, index, 0);
}

function drawAt(
  seed: number,
  difficulty: BlocksDifficulty,
  index: number,
  salt: number,
): Piece {
  const rng = rngFrom(hash32(seed, DIFFICULTY_CODE[difficulty], index + 1 + salt * 7919));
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

/**
 * Per-tray fairness caps, checked on the 3 pieces together:
 * at most one 3×3 square, at most two huge pieces (5-bar/2×3/3×3 —
 * one for kids), and never three pieces of 5+ cells.
 */
export function trayWithinCaps(tray: Piece[], difficulty: BlocksDifficulty): boolean {
  const squares = tray.filter((p) => p.shapeId.startsWith('square3-')).length;
  const huge = tray.filter(isHugePiece).length;
  const big = tray.filter((p) => p.cells.length >= 5).length;
  return squares <= 1 && huge <= (difficulty === 'kids' ? 1 : 2) && big <= 2;
}

/**
 * The 3 pieces of tray number `trayIndex` (0-based): deterministic in
 * (seed, difficulty, trayIndex) so battle players stay in sync. Raw
 * draws that would break the fairness caps are redrawn with a salt —
 * still a pure function, so every player redraws identically.
 */
export function trayAt(
  seed: number,
  difficulty: BlocksDifficulty,
  trayIndex: number,
): [Piece, Piece, Piece] {
  const tray: Piece[] = [0, 1, 2].map((slot) =>
    pieceAt(seed, difficulty, trayIndex * TRAY_SIZE + slot),
  );
  for (let attempt = 1; attempt <= 24 && !trayWithinCaps(tray, difficulty); attempt++) {
    // Redraw the last slot that contributes to a cap violation.
    let slot = TRAY_SIZE - 1;
    for (let i = TRAY_SIZE - 1; i >= 0; i--) {
      const piece = tray[i] as Piece;
      if (isHugePiece(piece) || piece.cells.length >= 5) {
        slot = i;
        break;
      }
    }
    tray[slot] = drawAt(seed, difficulty, trayIndex * TRAY_SIZE + slot, attempt);
  }
  if (!trayWithinCaps(tray, difficulty)) {
    // Practically unreachable; a single always satisfies the caps.
    const single = SHAPES.find((s) => s.family === 'single') as Shape;
    tray[TRAY_SIZE - 1] = { ...single, cells: [...single.cells] };
  }
  return tray as [Piece, Piece, Piece];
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
  /**
   * Solo kids only: a refilled tray always contains a piece that fits
   * the current board. Off in battles (identical sequence for all).
   */
  fitGuarantee: boolean;
  history: BlocksSnapshot[];
}

export function emptyBoard(): Array<number | null> {
  return Array.from({ length: BOARD_SIZE * BOARD_SIZE }, () => null);
}

export function createBlocksGame(
  difficulty: BlocksDifficulty,
  seed: number,
  options: { undos?: number; fitGuarantee?: boolean } = {},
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
    fitGuarantee: options.fitGuarantee ?? difficulty === 'kids',
    history: [],
  };
  refillTray(state);
  return state;
}

function refillTray(state: BlocksState): void {
  const tray = trayAt(state.seed, state.difficulty, state.nextIndex / TRAY_SIZE);
  state.nextIndex += TRAY_SIZE;
  state.tray = [...tray];
  if (
    state.fitGuarantee &&
    !state.tray.some((piece) => piece !== null && pieceFits(state.board, piece))
  ) {
    // Swap the last slot for the largest small piece that fits, so a
    // kids game never ends on an unlucky tray. Deterministic given the
    // board; undo snapshots restore tray + nextIndex exactly.
    const candidates = shapePool(state.difficulty)
      .filter((shape) => shape.cells.length <= 4 && pieceFits(state.board, shape))
      .sort((a, b) => b.cells.length - a.cells.length || a.shapeId.localeCompare(b.shapeId));
    const pick = candidates[0];
    if (pick) {
      state.tray[TRAY_SIZE - 1] = {
        shapeId: pick.shapeId,
        cells: pick.cells.map(([r, c]): [number, number] => [r, c]),
        width: pick.width,
        height: pick.height,
        color: pick.color,
      };
    }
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

/** Bonus for clearing `units` groups (rows/columns/boxes) at once. */
export function clearBonus(units: number): number {
  if (units <= 0) return 0;
  if (units === 1) return 18;
  if (units === 2) return 36;
  if (units === 3) return 108;
  return 144;
}

/** +9 for each consecutive clearing move after the first. */
export function streakBonus(streak: number): number {
  return streak >= 2 ? 9 : 0;
}

/** Bonus for leaving the board completely empty after a clear. */
export const EMPTY_BOARD_BONUS = 100;

export interface PlaceResult {
  ok: boolean;
  /** Total points gained (placement + clear). */
  points: number;
  units: number;
  /** Board indices cleared (for the flash animation). */
  clearedCells: number[];
  streak: number;
  /** Score breakdown for the popup: clear / streak / empty-board. */
  clearBonus: number;
  streakBonus: number;
  emptyBonus: number;
  refilled: boolean;
  gameOver: boolean;
}

const FAILED: PlaceResult = {
  ok: false,
  points: 0,
  units: 0,
  clearedCells: [],
  streak: 0,
  clearBonus: 0,
  streakBonus: 0,
  emptyBonus: 0,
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

  let points = piece.cells.length; // +1 per placed cell
  let clear = 0;
  let streakPts = 0;
  let emptyPts = 0;
  if (preview.units > 0) {
    state.streak += 1;
    state.bestStreak = Math.max(state.bestStreak, state.streak);
    clear = clearBonus(preview.units);
    streakPts = streakBonus(state.streak);
    state.unitsCleared += preview.units;
    for (const index of preview.cells) state.board[index] = null;
    if (state.board.every((cell) => cell === null)) emptyPts = EMPTY_BOARD_BONUS;
    points += clear + streakPts + emptyPts;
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
    clearBonus: clear,
    streakBonus: streakPts,
    emptyBonus: emptyPts,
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
