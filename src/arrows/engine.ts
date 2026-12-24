import { mulberry32, type Rng } from '../game/rng';

/**
 * «🏹 Βέλη» — original arrow-escape puzzle.
 *
 * A grid of arrows (↑↓←→). Tapping an arrow whose straight path to the
 * grid edge is clear slides it out and opens lanes; tapping a blocked
 * arrow costs a heart (3 per level). Clear the board to win.
 *
 * Generation is by reverse placement, which guarantees solvability:
 * arrows are placed one by one, each new arrow's path to the edge must
 * avoid every already-placed arrow. Removing the arrows in the exact
 * reverse placement order therefore always works (each arrow's path is
 * clear of the arrows that remain at its turn), and because removing a
 * free arrow only ever opens lanes, any greedy free-arrow order also
 * clears the board.
 */

export type ArrowDir = 'up' | 'down' | 'left' | 'right';

export interface Arrow {
  id: number;
  x: number;
  y: number;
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

const DIRS: ArrowDir[] = ['up', 'down', 'left', 'right'];
const DELTA: Record<ArrowDir, [number, number]> = {
  up: [0, -1],
  down: [0, 1],
  left: [-1, 0],
  right: [1, 0],
};

export const ARROWS_MAX_LEVEL = 30;
export const ARROWS_HEARTS = 3;

export interface ArrowsLevelParams {
  level: number;
  /** Grid is size × size. */
  size: number;
  /** Number of arrows on the board. */
  count: number;
}

/**
 * Level curve: starts at a sparse 5×5 (9 arrows, gentle for a
 * 7-year-old) and grows to a dense 9×9 (66 arrows) by level 30.
 */
export function arrowsLevelParams(level: number): ArrowsLevelParams {
  const clamped = Math.min(
    ARROWS_MAX_LEVEL,
    Math.max(1, Math.round(level) || 1),
  );
  const size = Math.min(9, 5 + Math.floor((clamped - 1) / 4));
  const density = Math.min(0.82, 0.36 + (clamped - 1) * 0.018);
  const count = Math.round(size * size * density);
  return { level: clamped, size, count };
}

/** Cells between the arrow and the edge, in its direction. */
export function pathCells(
  arrow: Pick<Arrow, 'x' | 'y' | 'dir'>,
  size: number,
): Array<[number, number]> {
  const [dx, dy] = DELTA[arrow.dir];
  const cells: Array<[number, number]> = [];
  let x = arrow.x + dx;
  let y = arrow.y + dy;
  while (x >= 0 && x < size && y >= 0 && y < size) {
    cells.push([x, y]);
    x += dx;
    y += dy;
  }
  return cells;
}

/** True when no other arrow stands in this arrow's lane to the edge. */
export function isArrowFree(arrow: Arrow, arrows: Arrow[], size: number): boolean {
  const occupied = new Set(
    arrows.filter((other) => other.id !== arrow.id).map((other) => `${other.x},${other.y}`),
  );
  return pathCells(arrow, size).every(([x, y]) => !occupied.has(`${x},${y}`));
}

export function freeArrows(arrows: Arrow[], size: number): Arrow[] {
  const occupied = new Set(arrows.map((arrow) => `${arrow.x},${arrow.y}`));
  return arrows.filter((arrow) =>
    pathCells(arrow, size).every(([x, y]) => !occupied.has(`${x},${y}`)),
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

function generateBoard(size: number, count: number, rng: Rng): Arrow[] {
  for (let attempt = 0; attempt < 200; attempt++) {
    const placed: Arrow[] = [];
    const occupied = new Set<string>();
    let stuck = false;
    for (let i = 0; i < count; i++) {
      // Sample candidates whose lane avoids every placed arrow (the
      // reverse-placement rule) and keep the most interesting one:
      // prefer arrows that block already-placed arrows, so the player
      // must think about order instead of tapping anything.
      let best: { arrow: Arrow; score: number } | null = null;
      for (let sample = 0; sample < 60; sample++) {
        const x = Math.floor(rng() * size);
        const y = Math.floor(rng() * size);
        if (occupied.has(`${x},${y}`)) continue;
        const dir = DIRS[Math.floor(rng() * DIRS.length)] as ArrowDir;
        const candidate: Arrow = { id: i, x, y, dir };
        const lane = pathCells(candidate, size);
        if (lane.some(([cx, cy]) => occupied.has(`${cx},${cy}`))) continue;
        let blocks = 0;
        for (const other of placed) {
          if (
            pathCells(other, size).some(([cx, cy]) => cx === x && cy === y)
          ) {
            blocks += 1;
          }
        }
        const score = blocks * 2 + lane.length * 0.3 + rng() * 2;
        if (!best || score > best.score) best = { arrow: candidate, score };
      }
      if (!best) {
        stuck = true;
        break;
      }
      placed.push(best.arrow);
      occupied.add(`${best.arrow.x},${best.arrow.y}`);
    }
    if (!stuck && placed.length === count) return placed;
  }
  // Extremely defensive fallback: a sparse board is always placeable.
  // (Not reached in tests; keeps the game playable no matter what.)
  const fallback: Arrow[] = [];
  for (let y = 0; y < size && fallback.length < count; y++) {
    for (let x = 0; x < size && fallback.length < count; x++) {
      if ((x + y) % 2 === 0) {
        fallback.push({ id: fallback.length, x, y, dir: 'up' });
      }
    }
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
  const arrows = generateBoard(params.size, params.count, rng);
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
    let blocks = 0;
    for (const other of state.arrows) {
      if (other.id === candidate.id) continue;
      if (
        pathCells(other, state.size).some(
          ([x, y]) => x === candidate.x && y === candidate.y,
        )
      ) {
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
