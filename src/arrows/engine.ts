import { mulberry32, type Rng } from '../game/rng';
import { shapeForLevel, shapeMaskCells, type ArrowsShape } from './shapes';

export type { ArrowsShape } from './shapes';
export { ARROWS_SHAPES, shapeForLevel, shapeMaskCells } from './shapes';

/**
 * «🏹 Βέλη» — original arrow-escape puzzle.
 *
 * Each arrow is a path of 2–7 cells (straight or with bends) ending
 * in an arrowhead pointing ↑↓←→. Tapping an arrow whose head lane to
 * the grid edge is clear of other arrows slides the whole arrow out in
 * the head direction and opens lanes; tapping a blocked arrow costs a
 * heart (3 per level). Clear the board to win.
 *
 * Generation is by reverse placement, which guarantees solvability:
 * arrows are placed one by one, each new arrow's head lane must avoid
 * every already-placed arrow. Removing the arrows in the exact reverse
 * placement order therefore always works (each arrow's lane is clear of
 * the arrows that remain at its turn), and because removing a free
 * arrow only ever opens lanes, any greedy free-arrow order also clears
 * the board.
 */

export type ArrowDir = 'up' | 'down' | 'left' | 'right';

/** One grid cell, [x, y] with (0, 0) at the top-left. */
export type Cell = [number, number];

export interface Arrow {
  id: number;
  /** Path cells from tail to head; the head is the last cell. */
  cells: Cell[];
  /** Direction the arrowhead points (the last segment's direction). */
  dir: ArrowDir;
}

export const ARROW_GLYPH: Record<ArrowDir, string> = {
  up: '⬆️',
  down: '⬇️',
  left: '⬅️',
  right: '➡️',
};

/** Plain glyphs (no emoji presentation) render crisper in the grid. */
export const ARROW_CHAR: Record<ArrowDir, string> = {
  up: '↑',
  down: '↓',
  left: '←',
  right: '→',
};

export const ARROW_DIR_LABEL: Record<ArrowDir, string> = {
  up: 'πάνω',
  down: 'κάτω',
  left: 'αριστερά',
  right: 'δεξιά',
};

export const ARROW_DELTA: Record<ArrowDir, Cell> = {
  up: [0, -1],
  down: [0, 1],
  left: [-1, 0],
  right: [1, 0],
};

const DIRS: ArrowDir[] = ['up', 'down', 'left', 'right'];
const OPPOSITE: Record<ArrowDir, ArrowDir> = {
  up: 'down',
  down: 'up',
  left: 'right',
  right: 'left',
};
const TURNS: Record<ArrowDir, ArrowDir[]> = {
  up: ['left', 'right'],
  down: ['left', 'right'],
  left: ['up', 'down'],
  right: ['up', 'down'],
};

export const ARROWS_MAX_LEVEL = 30;
export const ARROWS_HEARTS = 3;

export interface ArrowsLevelParams {
  level: number;
  /** Grid is size × size. */
  size: number;
  /** Number of arrows on the board. */
  count: number;
  /** Shortest / longest arrow path, in cells. */
  minLength: number;
  maxLength: number;
  /** Silhouette shape for this level, or null for a plain board. */
  shape: ArrowsShape | null;
  /** Cells arrows may occupy (the shape mask, or the whole grid). */
  mask: Cell[];
}

/**
 * Level curve: a sparse 7×7 to start (gentle for a 7-year-old), plain
 * boards for the first levels, then silhouette shape boards on grids
 * growing to 14×14 with longer, thinner arrows filling the shape.
 */
export function arrowsLevelParams(level: number): ArrowsLevelParams {
  const clamped = Math.min(
    ARROWS_MAX_LEVEL,
    Math.max(1, Math.round(level) || 1),
  );
  const t = (clamped - 1) / (ARROWS_MAX_LEVEL - 1);
  const size = 7 + Math.round(t * 7);
  const shape = shapeForLevel(clamped);
  const mask = shapeMaskCells(shape, size);
  // Solid silhouettes (ball, house) get slightly sparser fill than
  // open ones (rocket, moon), whose lanes escape the mask easily.
  const solidity = mask.length / (size * size);
  const coverage = (0.55 + 0.13 * t) * (1.18 - solidity * 0.3);
  const averageLength = 2.5 + 2.1 * t;
  const count = shape
    ? Math.max(4, Math.round((mask.length * coverage) / averageLength))
    : 6 + 2 * (clamped - 1);
  return {
    level: clamped,
    size,
    count,
    minLength: 2,
    maxLength: 3 + Math.round(4 * t),
    shape,
    mask,
  };
}

/** The arrowhead cell. */
export function headCell(arrow: Arrow): Cell {
  return arrow.cells[arrow.cells.length - 1] as Cell;
}

function cellKey([x, y]: Cell): string {
  return `${x},${y}`;
}

/** Cells between the arrowhead and the edge, in the head direction. */
export function laneCells(arrow: Arrow, size: number): Cell[] {
  const [dx, dy] = ARROW_DELTA[arrow.dir];
  const [hx, hy] = headCell(arrow);
  const cells: Cell[] = [];
  let x = hx + dx;
  let y = hy + dy;
  while (x >= 0 && x < size && y >= 0 && y < size) {
    cells.push([x, y]);
    x += dx;
    y += dy;
  }
  return cells;
}

/** Other arrows standing in this arrow's head lane. */
export function blockingArrows(arrow: Arrow, arrows: Arrow[], size: number): Arrow[] {
  const lane = new Set(laneCells(arrow, size).map(cellKey));
  if (lane.size === 0) return [];
  return arrows.filter(
    (other) =>
      other.id !== arrow.id && other.cells.some((cell) => lane.has(cellKey(cell))),
  );
}

/** True when no other arrow stands in this arrow's lane to the edge. */
export function isArrowFree(arrow: Arrow, arrows: Arrow[], size: number): boolean {
  return blockingArrows(arrow, arrows, size).length === 0;
}

export function freeArrows(arrows: Arrow[], size: number): Arrow[] {
  const owner = new Map<string, number>();
  for (const arrow of arrows) {
    for (const cell of arrow.cells) owner.set(cellKey(cell), arrow.id);
  }
  return arrows.filter((arrow) =>
    laneCells(arrow, size).every((cell) => {
      const id = owner.get(cellKey(cell));
      return id === undefined || id === arrow.id;
    }),
  );
}

/**
 * A removal order that clears the board, or null when the board is not
 * solvable. Greedy is complete here: removing a free arrow can only
 * open lanes, never block one.
 */
export function solveOrder(arrows: Arrow[], size: number): number[] | null {
  let remaining = [...arrows];
  const order: number[] = [];
  while (remaining.length > 0) {
    const free = freeArrows(remaining, size);
    if (free.length === 0) return null;
    const next = free[0] as Arrow;
    order.push(next.id);
    remaining = remaining.filter((arrow) => arrow.id !== next.id);
  }
  return order;
}

/** Number of direction changes along an arrow's path. */
export function arrowBends(arrow: Arrow): number {
  let bends = 0;
  for (let i = 2; i < arrow.cells.length; i++) {
    const [ax, ay] = arrow.cells[i - 2] as Cell;
    const [bx, by] = arrow.cells[i - 1] as Cell;
    const [cx, cy] = arrow.cells[i] as Cell;
    if (bx - ax !== cx - bx || by - ay !== cy - by) bends += 1;
  }
  return bends;
}

/**
 * Grows one candidate path backwards from a random head. The first step
 * back is opposite the head direction (so the head segment points the
 * way the arrow flies); later steps may turn, at most twice.
 */
interface BoardMask {
  cells: Cell[];
  set: Set<string>;
  /** Mask cells touching the outside (short exit lanes). */
  boundary: Cell[];
}

function buildMask(params: ArrowsLevelParams): BoardMask {
  const set = new Set(params.mask.map(cellKey));
  const boundary = params.mask.filter(([x, y]) =>
    DIRS.some((dir) => {
      const [dx, dy] = ARROW_DELTA[dir];
      return !set.has(cellKey([x + dx, y + dy]));
    }),
  );
  return { cells: params.mask, set, boundary };
}

function sampleCandidate(
  id: number,
  size: number,
  length: number,
  occupied: Set<string>,
  mask: BoardMask,
  rng: Rng,
): Arrow | null {
  // Bias heads toward the shape boundary: their lanes leave the mask
  // quickly, which keeps dense boards placeable under reverse placement.
  const pool =
    rng() < 0.75 && mask.boundary.length > 0 ? mask.boundary : mask.cells;
  const head = pool[Math.floor(rng() * pool.length)] as Cell;
  if (occupied.has(cellKey(head))) return null;
  // Heads on the boundary usually point outward (next cell outside the
  // mask): a lane crossing only empty cells keeps dense boards
  // placeable, and those arrows peel off first.
  const outward = DIRS.filter((dir) => {
    const [dx, dy] = ARROW_DELTA[dir];
    return !mask.set.has(cellKey([head[0] + dx, head[1] + dy]));
  });
  const dir =
    outward.length > 0 && rng() < 0.85
      ? (outward[Math.floor(rng() * outward.length)] as ArrowDir)
      : (DIRS[Math.floor(rng() * DIRS.length)] as ArrowDir);
  const cells: Cell[] = [head];
  const own = new Set([cellKey(head)]);
  let stepDir = OPPOSITE[dir];
  let bends = 0;
  const maxBends = length >= 6 ? 3 : 2;
  while (cells.length < length) {
    const [cx, cy] = cells[cells.length - 1] as Cell;
    const options: ArrowDir[] = [stepDir];
    // The first step back must stay opposite the head direction so the
    // head segment points the way the arrow flies.
    if (cells.length > 1 && bends < maxBends) options.push(...TURNS[stepDir]);
    // Prefer going straight so bends stay readable.
    const ordered =
      rng() < 0.6 ? options : [...options].sort(() => rng() - 0.5);
    let advanced = false;
    for (const option of ordered) {
      const [dx, dy] = ARROW_DELTA[option];
      const next: Cell = [cx + dx, cy + dy];
      if (next[0] < 0 || next[0] >= size || next[1] < 0 || next[1] >= size) continue;
      if (!mask.set.has(cellKey(next))) continue;
      if (own.has(cellKey(next)) || occupied.has(cellKey(next))) continue;
      if (option !== stepDir) bends += 1;
      stepDir = option;
      cells.push(next);
      own.add(cellKey(next));
      advanced = true;
      break;
    }
    if (!advanced) return null;
  }
  cells.reverse(); // tail → head
  return { id, cells, dir };
}

function generateBoard(params: ArrowsLevelParams, rng: Rng): Arrow[] {
  const { size, count, minLength, maxLength } = params;
  const mask = buildMask(params);
  // Reverse placement with backtracking: if a slot cannot be filled,
  // un-place the previous arrow and resample instead of restarting the
  // whole board (dense shape masks need this to fill reliably/fast).
  let placed: Arrow[] = [];
  for (let attempt = 0; attempt < 12 && placed.length < count; attempt++) {
    placed = [];
    const occupied = new Set<string>();
    let steps = 0;
    while (placed.length < count && steps < count * 50) {
    steps += 1;
    const i = placed.length;
    // Lanes of placed arrows, computed once per slot for scoring.
    const placedLanes = placed.map(
      (other) => new Set(laneCells(other, size).map(cellKey)),
    );
    let best: { arrow: Arrow; score: number } | null = null;
    for (let sample = 0; sample < 160; sample++) {
      // Later sampling falls back to short arrows so dense boards fill.
      const length =
        sample < 100
          ? rng() < 0.35
            ? 2 + Math.floor(rng() * 2)
            : minLength + Math.floor(rng() * (maxLength - minLength + 1))
          : 2;
      const candidate = sampleCandidate(i, size, length, occupied, mask, rng);
      if (!candidate) continue;
      const lane = laneCells(candidate, size);
      const own = new Set(candidate.cells.map(cellKey));
      if (lane.some((cell) => occupied.has(cellKey(cell)) || own.has(cellKey(cell)))) {
        continue;
      }
      // Prefer arrows that block already-placed arrows, so the player
      // must think about order instead of tapping anything.
      let blocks = 0;
      for (const otherLane of placedLanes) {
        if (candidate.cells.some((cell) => otherLane.has(cellKey(cell)))) {
          blocks += 1;
        }
      }
      const score =
        blocks * 3 +
        candidate.cells.length * 0.6 +
        arrowBends(candidate) * 0.9 +
        lane.length * 0.05 +
        rng() * 2;
      if (!best || score > best.score) best = { arrow: candidate, score };
    }
      if (best) {
        placed.push(best.arrow);
        for (const cell of best.arrow.cells) occupied.add(cellKey(cell));
      } else if (placed.length > 0) {
        const removed = placed.pop() as Arrow;
        for (const cell of removed.cells) occupied.delete(cellKey(cell));
      } else {
        break;
      }
    }
  }
  if (placed.length === count) return placed;
  // Extremely defensive fallback: short arrows inside the mask, each
  // pointing up with a lane clear of the fallback arrows before it.
  // (Not reached in tests; keeps the game playable no matter what.)
  const fallback: Arrow[] = [];
  const used = new Set<string>();
  for (const [x, y] of params.mask) {
    if (fallback.length >= count) break;
    if (y === 0 || used.has(cellKey([x, y])) || used.has(cellKey([x, y - 1]))) {
      continue;
    }
    if (!mask.set.has(cellKey([x, y - 1]))) continue;
    const arrow: Arrow = {
      id: fallback.length,
      cells: [
        [x, y],
        [x, y - 1],
      ],
      dir: 'up',
    };
    if (!isArrowFree(arrow, fallback, size)) continue;
    fallback.push(arrow);
    used.add(cellKey([x, y]));
    used.add(cellKey([x, y - 1]));
  }
  return fallback;
}

export type ArrowsStatus = 'playing' | 'won' | 'failed';

type HistoryEntry =
  | { type: 'remove'; arrow: Arrow }
  | { type: 'heart' };

export interface ArrowsState {
  level: number;
  seed: number;
  size: number;
  shape: ArrowsShape | null;
  mask: Cell[];
  total: number;
  arrows: Arrow[];
  hearts: number;
  moves: number;
  status: ArrowsStatus;
  history: HistoryEntry[];
}

/** Deterministic board for a level+seed: same board on every device. */
export function createArrowsLevel(level: number, seed: number): ArrowsState {
  const params = arrowsLevelParams(level);
  const normalizedSeed = (seed >>> 0) % 2147483647;
  const rng = mulberry32(normalizedSeed * 2654435761 + params.level * 97 + 13);
  const arrows = generateBoard(params, rng);
  return {
    level: params.level,
    seed: normalizedSeed,
    size: params.size,
    shape: params.shape,
    mask: params.mask,
    total: arrows.length,
    arrows,
    hearts: ARROWS_HEARTS,
    moves: 0,
    status: 'playing',
    history: [],
  };
}

export type TapResult = 'escaped' | 'blocked' | 'ignored';

/**
 * Applies one tap. Free arrow: it escapes. Blocked arrow: lose a heart;
 * losing the last heart fails the level. Mutates and returns the state
 * for convenience (callers re-render from it).
 */
export function tapArrow(state: ArrowsState, arrowId: number): TapResult {
  if (state.status !== 'playing') return 'ignored';
  const arrow = state.arrows.find((candidate) => candidate.id === arrowId);
  if (!arrow) return 'ignored';
  state.moves += 1;
  if (isArrowFree(arrow, state.arrows, state.size)) {
    state.arrows = state.arrows.filter((candidate) => candidate.id !== arrowId);
    state.history.push({ type: 'remove', arrow });
    if (state.arrows.length === 0) state.status = 'won';
    return 'escaped';
  }
  state.hearts = Math.max(0, state.hearts - 1);
  state.history.push({ type: 'heart' });
  if (state.hearts === 0) state.status = 'failed';
  return 'blocked';
}

/** Undoes the last tap (escape or heart loss). Solo only. */
export function undoArrows(state: ArrowsState): boolean {
  const entry = state.history.pop();
  if (!entry) return false;
  if (entry.type === 'remove') {
    state.arrows = [...state.arrows, entry.arrow].sort((a, b) => a.id - b.id);
  } else {
    state.hearts = Math.min(ARROWS_HEARTS, state.hearts + 1);
  }
  state.moves = Math.max(0, state.moves - 1);
  if (state.status !== 'playing') state.status = 'playing';
  return true;
}

/** A free arrow to highlight, preferring one that unblocks the most. */
export function hintArrowId(state: ArrowsState): number | null {
  const free = freeArrows(state.arrows, state.size);
  if (free.length === 0) return null;
  let best = free[0] as Arrow;
  let bestBlocks = -1;
  for (const candidate of free) {
    const own = new Set(candidate.cells.map(cellKey));
    let blocks = 0;
    for (const other of state.arrows) {
      if (other.id === candidate.id) continue;
      if (laneCells(other, state.size).some((cell) => own.has(cellKey(cell)))) {
        blocks += 1;
      }
    }
    if (blocks > bestBlocks) {
      bestBlocks = blocks;
      best = candidate;
    }
  }
  return best.id;
}
