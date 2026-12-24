import { ARROW_DELTA, headCell, type Arrow } from './engine';

/**
 * «Φιδάκι» exit motion: a free arrow does not slide out rigidly — it
 * slithers. The head leads straight through its lane beyond the board
 * edge and every body segment follows the track formed by
 * [tail … head, exit point], so bends travel along the body and
 * straighten as the arrow leaves, like a little snake.
 *
 * Pure math only (grid-cell coordinates, cell centers at x+0.5), so the
 * track-window logic is unit-testable without a DOM.
 */

export type Pt = [number, number];

/** Arc length of the arrow body (tail center to head center). */
export function bodyLength(arrow: Arrow): number {
  return Math.max(0, arrow.cells.length - 1);
}

/**
 * Track polyline: tail center → … → head center → exit point far
 * enough beyond the edge that the tail can fully leave the board.
 */
export function buildExitTrack(arrow: Arrow, size: number): Pt[] {
  const points: Pt[] = arrow.cells.map(([x, y]) => [x + 0.5, y + 0.5]);
  const [hx, hy] = headCell(arrow);
  const [dx, dy] = ARROW_DELTA[arrow.dir];
  const lane =
    dx > 0 ? size - 1 - hx : dx < 0 ? hx : dy > 0 ? size - 1 - hy : hy;
  const exitDist = lane + bodyLength(arrow) + 1.6;
  points.push([hx + 0.5 + dx * exitDist, hy + 0.5 + dy * exitDist]);
  return points;
}

export function trackLength(track: Pt[]): number {
  let total = 0;
  for (let i = 1; i < track.length; i++) {
    const a = track[i - 1] as Pt;
    const b = track[i] as Pt;
    total += Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  return total;
}

/** Point at arc distance `s` along the track (clamped to the ends). */
export function pointAt(track: Pt[], s: number): Pt {
  let remaining = Math.max(0, s);
  for (let i = 1; i < track.length; i++) {
    const a = track[i - 1] as Pt;
    const b = track[i] as Pt;
    const seg = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (remaining <= seg) {
      const t = seg === 0 ? 0 : remaining / seg;
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    }
    remaining -= seg;
  }
  return track[track.length - 1] as Pt;
}

export interface SnakeWindow {
  /** Dense points from tail to head along the track. */
  points: Pt[];
  head: Pt;
  /** Unit direction the head currently points (axis-aligned). */
  headDir: Pt;
}

/**
 * The moving window of the track: body occupying arc
 * [travel, travel + bodyLen]. At travel 0 this is the resting arrow;
 * at travel = trackLength - bodyLen the tail has reached the exit
 * point and the whole arrow is off the board.
 */
export function snakeWindow(
  track: Pt[],
  bodyLen: number,
  travel: number,
  step = 0.08,
): SnakeWindow {
  const maxTravel = Math.max(0, trackLength(track) - bodyLen);
  const start = Math.min(Math.max(0, travel), maxTravel);
  const points: Pt[] = [];
  for (let s = 0; s < bodyLen; s += step) {
    points.push(pointAt(track, start + s));
  }
  const head = pointAt(track, start + bodyLen);
  points.push(head);
  const before = pointAt(track, start + Math.max(0, bodyLen - 0.25));
  const vx = head[0] - before[0];
  const vy = head[1] - before[1];
  const len = Math.hypot(vx, vy) || 1;
  return { points, head, headDir: [vx / len, vy / len] };
}

/** Exit duration scaled by how far the snake must travel: 650–850ms. */
export function exitDurationMs(track: Pt[], bodyLen: number): number {
  const travel = Math.max(0, trackLength(track) - bodyLen);
  return Math.round(Math.min(850, Math.max(650, 600 + travel * 28)));
}

/** Gentle start, accelerating exit (the snake darts out at the end). */
export function snakeEase(t: number): number {
  const x = Math.min(1, Math.max(0, t));
  return 0.25 * x + 0.75 * Math.pow(x, 2.2);
}
