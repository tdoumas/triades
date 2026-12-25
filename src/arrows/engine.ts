import { mulberry32, type Rng } from '../game/rng';
import { shapeForLevel, shapeMaskCells, type ArrowsShape } from './shapes';

export type { ArrowsShape } from './shapes';
export { ARROWS_SHAPES, shapeForLevel, shapeMaskCells } from './shapes';

/**
 * «🏹 Βέλη» — original arrow-escape puzzle.
 *
 * The board is a dense maze of long, winding arrows (like a labyrinth
 * line drawing) that together fill a silhouette shape almost
 * completely. Each arrow is a path of cells ending in an arrowhead
 * pointing ↑↓←→. Tapping an arrow whose head lane to the grid edge is
 * clear of other arrows makes it slither out head-first and opens
 * lanes; tapping a blocked arrow costs a drop (3 per level). Clear
 * the board to win.
 *
 * Generation is by reverse placement, which guarantees solvability:
 * arrows are placed one by one, each new arrow's head lane must avoid
 * every already-placed arrow. Removing the arrows in the exact reverse
 * placement order therefore always works, and because removing a free
 * arrow only ever opens lanes, any greedy free-arrow order also clears
 * the board. Deep (early-placed) arrows fill the shape's interior;
 * later arrows hug the boundary with outward heads, so dense boards
 * stay placeable at 85–95% fill.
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
/** Direction indices used by the generator: 0 up, 1 down, 2 left, 3 right. */
const DIR_DX = [0, 0, -1, 1];
const DIR_DY = [-1, 1, 0, 0];

export const ARROWS_MAX_LEVEL = 100;
/** Battles stay at levels 1–30 (server constraint). */
export const ARROWS_BATTLE_MAX_LEVEL = 30;
export const ARROWS_HEARTS = 3;

export interface ArrowsLevelParams {
  level: number;
  /** Grid is size × size. */
  size: number;
  /** Number of arrows on the board (fixed per level, seed-independent:
   * battles report it to the server before the seeded board exists). */
  count: number;
  /** Shortest / longest arrow path, in cells. */
  minLength: number;
  maxLength: number;
  /** Fraction of mask cells the arrows should cover (0–1). */
  targetFill: number;
  /** Cells the arrows should cover in total. */
  targetCells: number;
  /** Silhouette shape for this level, or null for a plain board. */
  shape: ArrowsShape | null;
  /** Cells arrows may occupy (the shape mask, or the whole grid). */
  mask: Cell[];
}

/** Piecewise-linear level curve through [level, value] anchor points. */
function curve(level: number, points: Array<[number, number]>): number {
  if (level <= (points[0] as [number, number])[0]) {
    return (points[0] as [number, number])[1];
  }
  for (let i = 1; i < points.length; i++) {
    const [x1, y1] = points[i] as [number, number];
    if (level <= x1) {
      const [x0, y0] = points[i - 1] as [number, number];
      return y0 + ((y1 - y0) * (level - x0)) / (x1 - x0);
    }
  }
  return (points[points.length - 1] as [number, number])[1];
}

/**
 * Level curve: a moderate 10×10 plain board to start (gentle for a
 * 7-year-old), shapes from level 3, then grids growing to 24×24 with
 * long winding arrows filling 85–95% of the silhouette — a dense
 * labyrinth like a line drawing.
 */
export function arrowsLevelParams(level: number): ArrowsLevelParams {
  const clamped = Math.min(
    ARROWS_MAX_LEVEL,
    Math.max(1, Math.round(level) || 1),
  );
  const difficulty = Math.min(clamped, 30);
  const size = Math.round(
    curve(difficulty, [[1, 10], [3, 12], [5, 14], [10, 17], [15, 19], [20, 21], [25, 23], [30, 24]]),
  );
  const shape = shapeForLevel(clamped);
  const mask = shapeMaskCells(shape, size);
  const targetFill = curve(difficulty, [
    [1, 0.45], [2, 0.55], [3, 0.68], [5, 0.8], [8, 0.86],
    [12, 0.9], [20, 0.92], [30, 0.93],
  ]);
  const averageLength = curve(difficulty, [
    [1, 5], [3, 7], [5, 9], [10, 10.5], [20, 12], [30, 14],
  ]);
  const targetCells = Math.round(mask.length * targetFill);
  const count = Math.max(4, Math.round(targetCells / averageLength));
  return {
    level: clamped,
    size,
    count,
    minLength: 3,
    maxLength: Math.round(
      curve(clamped, [[1, 8], [5, 16], [10, 22], [30, 30]]),
    ),
    targetFill,
    targetCells,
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
 * Dense board generation by reverse placement (see header). All work
 * is on flat cell indices with typed arrays so a 24×24 board at ~93%
 * fill generates in a few tens of milliseconds.
 *
 * One placement = one long winding arrow: pick a head (deep inside
 * the shape for early arrows, on the boundary pointing outward for
 * late ones) whose lane avoids already-placed arrows, then grow the
 * body backwards through free mask cells with a space-filling random
 * walk (Warnsdorff-style: prefer cells with few free neighbours and
 * hug walls, never strand an isolated free cell). Several candidates
 * compete per slot and the whole board retries a few times, keeping
 * the fullest board with exactly `count` arrows.
 */
function generateBoard(params: ArrowsLevelParams, rng: Rng): Arrow[] {
  const { size, count, maxLength, targetCells } = params;
  const total = size * size;
  const inMask = new Uint8Array(total);
  const maskIdx: number[] = [];
  for (const [x, y] of params.mask) {
    inMask[y * size + x] = 1;
    maskIdx.push(y * size + x);
  }
  // Neighbour lists (flat, -1 padded) and depth-from-outside per cell.
  const neighbours = new Int16Array(total * 4).fill(-1);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const c = y * size + x;
      for (let d = 0; d < 4; d++) {
        const nx = x + (DIR_DX[d] as number);
        const ny = y + (DIR_DY[d] as number);
        if (nx >= 0 && ny >= 0 && nx < size && ny < size) {
          neighbours[c * 4 + d] = ny * size + nx;
        }
      }
    }
  }
  const depth = new Int16Array(total).fill(-1);
  const queue: number[] = [];
  for (let c = 0; c < total; c++) {
    if (!inMask[c]) {
      depth[c] = 0;
      queue.push(c);
    }
  }
  for (let h = 0; h < queue.length; h++) {
    const c = queue[h] as number;
    for (let d = 0; d < 4; d++) {
      const n = neighbours[c * 4 + d] as number;
      if (n >= 0 && depth[n] === -1) {
        depth[n] = (depth[c] as number) + 1;
        queue.push(n);
      }
    }
  }
  let maxDepth = 1;
  for (const c of maskIdx) {
    if ((depth[c] as number) < 1) depth[c] = 1;
    if ((depth[c] as number) > maxDepth) maxDepth = depth[c] as number;
  }

  const laneClear = (head: number, dir: number, occupied: Uint8Array): boolean => {
    let x = (head % size) + (DIR_DX[dir] as number);
    let y = Math.floor(head / size) + (DIR_DY[dir] as number);
    while (x >= 0 && y >= 0 && x < size && y < size) {
      if (occupied[y * size + x]) return false;
      x += DIR_DX[dir] as number;
      y += DIR_DY[dir] as number;
    }
    return true;
  };

  interface Candidate {
    /** Head-first cell indices. */
    path: number[];
    dir: number;
    score: number;
  }

  // Stamp arrays avoid clearing sets per candidate.
  const forbiddenStamp = new Int32Array(total);
  const ownStamp = new Int32Array(total);
  let stamp = 0;

  const growCandidate = (
    occupied: Uint8Array,
    desired: number,
    depthTarget: number,
    slot: number,
  ): Candidate | null => {
    // Head: sample free mask cells, preferring the target depth.
    let head = -1;
    let headScore = -Infinity;
    for (let s = 0; s < 40; s++) {
      const c = maskIdx[Math.floor(rng() * maskIdx.length)] as number;
      if (occupied[c]) continue;
      const score = -Math.abs((depth[c] as number) - depthTarget) * 2 + rng() * 3;
      if (score > headScore) {
        headScore = score;
        head = c;
      }
    }
    if (head < 0) return null;
    // Direction: lane must avoid placed arrows; prefer outward heads
    // (lane leaves the mask immediately) and a free cell behind.
    let dir = -1;
    let dirScore = -Infinity;
    for (let d = 0; d < 4; d++) {
      const behind = neighbours[head * 4 + (d ^ 1)] as number;
      if (behind < 0 || !inMask[behind] || occupied[behind]) continue;
      if (!laneClear(head, d, occupied)) continue;
      const ahead = neighbours[head * 4 + d] as number;
      const outward = ahead < 0 || !inMask[ahead] ? 1 : 0;
      const score = outward * 2 + rng();
      if (score > dirScore) {
        dirScore = score;
        dir = d;
      }
    }
    if (dir < 0) return null;
    stamp += 1;
    // The body may not cross its own lane (it would slither through
    // itself on exit), so lane cells are forbidden while growing.
    let lx = (head % size) + (DIR_DX[dir] as number);
    let ly = Math.floor(head / size) + (DIR_DY[dir] as number);
    while (lx >= 0 && ly >= 0 && lx < size && ly < size) {
      forbiddenStamp[ly * size + lx] = stamp;
      lx += DIR_DX[dir] as number;
      ly += DIR_DY[dir] as number;
    }
    const path: number[] = [head];
    ownStamp[head] = stamp;
    let cur = head;
    let stepDir = dir ^ 1; // first step back is opposite the head dir
    let bends = 0;
    while (path.length < desired) {
      let bestNext = -1;
      let bestDir = -1;
      let bestScore = -Infinity;
      for (let nd = 0; nd < 4; nd++) {
        if (path.length === 1 && nd !== stepDir) continue;
        if (path.length > 1 && nd === (stepDir ^ 1)) continue; // no U-turn
        const n = neighbours[cur * 4 + nd] as number;
        if (
          n < 0 || !inMask[n] || occupied[n] ||
          ownStamp[n] === stamp || forbiddenStamp[n] === stamp
        ) {
          continue;
        }
        let freeDegree = 0;
        let walls = 0;
        for (let d = 0; d < 4; d++) {
          const m = neighbours[n * 4 + d] as number;
          if (m < 0 || !inMask[m] || occupied[m]) walls += 1;
          else if (ownStamp[m] !== stamp && m !== cur) freeDegree += 1;
        }
        // Never strand a free cell with no way in: it could never be
        // filled by any later arrow.
        let isolates = 0;
        for (let d = 0; d < 4; d++) {
          const m = neighbours[n * 4 + d] as number;
          if (m < 0 || !inMask[m] || occupied[m] || ownStamp[m] === stamp) continue;
          let exits = 0;
          for (let e = 0; e < 4; e++) {
            const z = neighbours[m * 4 + e] as number;
            if (
              z >= 0 && z !== n && inMask[z] && !occupied[z] &&
              ownStamp[z] !== stamp
            ) {
              exits += 1;
            }
          }
          if (exits === 0) isolates += 1;
        }
        let score = -freeDegree * 1.6 + walls * 0.55 + rng() * 2.2;
        if (nd !== stepDir) score += 0.5; // maze-like bends
        // Preserve boundary cells for later heads early on.
        if ((depth[n] as number) <= 1 && slot < count * 0.6) score -= 0.8;
        score -= isolates * 6;
        if (freeDegree === 0 && path.length < desired - 1) score -= 8;
        if (score > bestScore) {
          bestScore = score;
          bestNext = n;
          bestDir = nd;
        }
      }
      if (bestNext < 0) break;
      if (bestDir !== stepDir && path.length > 1) bends += 1;
      path.push(bestNext);
      ownStamp[bestNext] = stamp;
      cur = bestNext;
      stepDir = bestDir;
    }
    if (path.length < 2) return null;
    const score =
      -Math.abs(path.length - desired) * 2 + path.length * 0.3 + bends * 0.15 + rng();
    return { path, dir, score };
  };

  let best: { arrows: Arrow[]; filled: number } | null = null;
  const maxAttempts = 40;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const occupied = new Uint8Array(total);
    const placed: Candidate[] = [];
    let filled = 0;
    let failed = false;
    for (let slot = 0; slot < count; slot++) {
      const remaining = count - slot;
      const need = targetCells - filled;
      let desired = Math.round(need / remaining);
      desired = Math.max(3, Math.min(maxLength, desired));
      desired = Math.max(
        2,
        Math.min(maxLength, Math.round(desired * (0.8 + rng() * 0.5))),
      );
      const depthTarget =
        maxDepth * (1 - slot / Math.max(1, count - 1)) + 1;
      let bestCandidate: Candidate | null = null;
      const candidates = size > 18 ? 16 : 22;
      for (let k = 0; k < candidates; k++) {
        const candidate = growCandidate(occupied, desired, depthTarget, slot);
        if (candidate && (!bestCandidate || candidate.score > bestCandidate.score)) {
          bestCandidate = candidate;
        }
        if (bestCandidate && bestCandidate.path.length >= desired && k >= 9) break;
      }
      if (!bestCandidate) {
        failed = true;
        break;
      }
      for (const c of bestCandidate.path) occupied[c] = 1;
      filled += bestCandidate.path.length;
      placed.push(bestCandidate);
    }
    if (failed || placed.length !== count) continue;
    if (!best || filled > best.filled) {
      best = {
        filled,
        arrows: placed.map((candidate, id) => ({
          id,
          // Stored tail → head; generation grew head-first.
          cells: [...candidate.path]
            .reverse()
            .map((c) => [c % size, Math.floor(c / size)] as Cell),
          dir: DIRS[candidate.dir] as ArrowDir,
        })),
      };
    }
    if (filled >= targetCells - 2) break;
  }
  if (best) return best.arrows;

  // Defensive fallback (not reached in tests): short upward arrows
  // inside the mask, each lane-clear of the fallback arrows before it,
  // so the game stays playable and solvable no matter what.
  const fallback: Arrow[] = [];
  const used = new Set<number>();
  for (const c of maskIdx) {
    if (fallback.length >= count) break;
    const x = c % size;
    const y = Math.floor(c / size);
    if (y === 0 || used.has(c) || used.has(c - size) || !inMask[c - size]) continue;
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
    used.add(c);
    used.add(c - size);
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
