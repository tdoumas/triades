/**
 * Pure zoom/pan math for the draw canvas.
 *
 * Board coordinates are fractions of the square canvas (0..1, matching the
 * normalized 0–1000 stroke space divided by 1000). A view maps board to
 * screen fractions: screen = board * scale + t. Zoom is local to the
 * drawer; strokes are always stored/broadcast in board coordinates.
 */

export interface CanvasView {
  scale: number;
  tx: number;
  ty: number;
}

export const MIN_ZOOM = 1;
export const MAX_ZOOM = 4;

export const IDENTITY_VIEW: CanvasView = { scale: 1, tx: 0, ty: 0 };

export function clampView(view: CanvasView): CanvasView {
  const scale = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, view.scale));
  // Keep the board covering the canvas: t in [1 - scale, 0].
  const lo = 1 - scale;
  return {
    scale,
    tx: Math.min(0, Math.max(lo, view.tx)),
    ty: Math.min(0, Math.max(lo, view.ty)),
  };
}

/** Screen fraction -> board fraction (may fall outside 0..1; caller clamps). */
export function screenToBoard(
  view: CanvasView,
  sx: number,
  sy: number,
): [number, number] {
  return [(sx - view.tx) / view.scale, (sy - view.ty) / view.scale];
}

/** Zoom by `factor` keeping the board point under the focal screen
 * fraction stationary (pinch midpoint / button zoom around centre). */
export function zoomAt(
  view: CanvasView,
  focalX: number,
  focalY: number,
  factor: number,
): CanvasView {
  const scale = Math.min(
    MAX_ZOOM,
    Math.max(MIN_ZOOM, view.scale * factor),
  );
  const [bx, by] = screenToBoard(view, focalX, focalY);
  return clampView({
    scale,
    tx: focalX - bx * scale,
    ty: focalY - by * scale,
  });
}

/** Pan by a screen-fraction delta (two-finger drag). */
export function panBy(
  view: CanvasView,
  dx: number,
  dy: number,
): CanvasView {
  return clampView({ scale: view.scale, tx: view.tx + dx, ty: view.ty + dy });
}
