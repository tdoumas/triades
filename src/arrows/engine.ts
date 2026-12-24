import { mulberry32, type Rng } from '../game/rng';

/**
 * «🏹 Βέλη» — original arrow-escape puzzle.
 *
 * Each arrow is a path of 2–6 cells (straight or with 1–2 bends) ending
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
}

/**
 * Level curve: starts with a few short arrows on a 5×5 (gentle for a
 * 7-year-old) and grows to long, bent arrows densely filling a 9×9.
 */
export function arrowsLevelParams(level: number): ArrowsLevelParams {
  const clamped = Math.min(
    ARROWS_MAX_LEVEL,
    Math.max(1, Math.round(level) || 1),
  );
  const t = (clamped - 1) / (ARROWS_MAX_LEVEL - 1);
  const size = Math.min(9, 5 + Math.floor((clamped - 1) / 4));
  const coverage = 0.42 + 0.36 * t;
  const averageLength = 2.3 + 2.1 * t;
  const count = Math.max(3, Math.round((size * size * coverage) / averageLength));
  return {
    level: clamped,
    size,
    count,
    minLength: clamped >= 20 ? 3 : 2,
    maxLength: 3 + Math.round(3 * t),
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
function sampleCandidate(
  id: number,
  size: number,
  length: number,
  occupied: Set<string>,
  rng: Rng,
): Arrow | null {
  // Bias heads toward the edges: their lanes are short, which keeps
  // dense boards placeable under the reverse-placement rule.
  const edgeBiased = rng() < 0.55;
  const pick = () =>
    edgeBiased && rng() < 0.7
      ? rng() < 0.5
        ? Math.floor(rng() * 2)
        : size - 1 - Math.floor(rng() * 2)
      : Math.floor(rng() * size);
  const head: Cell = [pick(), pick()];
  if (occupied.has(cellKey(head))) return null;
  // Heads on an edge usually point outward: a short/empty lane keeps
  // dense boards placeable, and those arrows peel off first.
  const outward: ArrowDir[] = [];
  if (head[1] === 0) outward.push('up');
  if (head[1] === size - 1) outward.push('down');
  if (head[0] === 0) outward.push('left');
  if (head[0] === size - 1) outward.push('right');
  const dir =
    outward.length > 0 && rng() < 0.72
      ? (outward[Math.floor(rng() * outward.length)] as ArrowDir)
      : (DIRS[Math.floor(rng() * DIRS.length)] as ArrowDir);
  const cells: Cell[] = [head];
  const own = new Set([cellKey(head)]);
  let stepDir = OPPOSITE[dir];
  let bends = 0;
  while (cells.length < length) {
    const [cx, cy] = cells[cells.length - 1] as Cell;
    const options: ArrowDir[] = [stepDir];
    // The first step back must stay opposite the head direction so the
    // head segment points the way the arrow flies.
    if (cells.length > 1 && bends < 2) options.push(...TURNS[stepDir]);
    // Prefer going straight so bends stay readable.
    const ordered =
      rng() < 0.6 ? options : [...options].sort(() => rng() - 0.5);
    let advanced = false;
    for (const option of ordered) {
      const [dx, dy] = ARROW_DELTA[option];
      const next: Cell = [cx + dx, cy + dy];
      if (next[0] < 0 || next[0] >= size || next[1] < 0 || next[1] >= size) continue;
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
  for (let attempt = 0; attempt < 160; attempt++) {
    const placed: Arrow[] = [];
    const occupied = new Set<string>();
    let stuck = false;
    for (let i = 0; i < count; i++) {
      // Sample candidates whose lane avoids every placed arrow (the
      // reverse-placement rule) and keep the most interesting one:
      // prefer arrows that block already-placed arrows, so the player
      // must think about order instead of tapping anything.
      let best: { arrow: Arrow; score: number } | null = null;
      for (let sample = 0; sample < 220; sample++) {
        // Second half of sampling falls back to short arrows so dense
        // boards still fill up.
        const length =
          sample < 130
            ? minLength + Math.floor(rng() * (maxLength - minLength + 1))
            : 2;
        const candidate = sampleCandidate(i, size, length, occupied, rng);
        if (!candidate) continue;
        const lane = laneCells(candidate, size);
        const own = new Set(candidate.cells.map(cellKey));
        if (lane.some((cell) => occupied.has(cellKey(cell)) || own.has(cellKey(cell)))) {
          continue;
        }
        let blocks = 0;
        for (const other of placed) {
          const otherLane = new Set(laneCells(other, size).map(cellKey));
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
      if (!best) {
        stuck = true;
        break;
      }
      placed.push(best.arrow);
      for (const cell of best.arrow.cells) occupied.add(cellKey(cell));
    }
    if (!stuck && placed.length === count) return placed;
  }
  // Extremely defensive fallback: short arrows along the top rows,
  // each pointing up with a clear lane. (Not reached in tests; keeps
  // the game playable no matter what.)
  const fallback: Arrow[] = [];
  for (let y = 0; y < size && fallback.length < count; y += 2) {
    for (let x = 0; x < size && fallback.length < count; x++) {
      if (y + 1 >= size) continue;
      fallback.push({
        id: fallback.length,
        cells: [
          [x, y + 1],
          [x, y],
        ],
        dir: 'up',
      });
    }
  }
  return fallback.slice(0, count);
}

export type ArrowsStatus = 'playing' | 'won' | 'failed';

type HistoryEntry =
  | { type: 'remove'; arrow: Arrow }
  | { type: 'heart' };

export interface ArrowsState {
  level: number;
  seed: number;
  size: number;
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
