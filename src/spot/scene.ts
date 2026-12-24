import { mulberry32, shuffleInPlace } from '../game/rng';

/**
 * Spot-the-difference scene generation.
 *
 * Design notes (youngest player is 7 and does not read quickly, so every
 * difference must be big and obvious):
 * - Exactly {@link SPOT_DIFFERENCES} differences, one of each type.
 * - Objects sit on a jittered 6x4 grid in distinct cells, so nothing
 *   overlaps and every object is clearly separated from its neighbours.
 * - Every emoji is unique within a panel. A "changed" or "extra" emoji is
 *   therefore never a copy of something already on screen, which keeps the
 *   change unambiguous.
 * - Panel A holds `spotObjectCount(round)` objects. Panel B holds the same
 *   number: "missing" removes one object and "extra" adds one, so the two
 *   cancel out. Object ids are stable between panels for the same object;
 *   the extra object gets a fresh id that does not exist in panel A.
 * - Generation is fully deterministic from (seed, round) via mulberry32,
 *   so battle players who share a seed see the identical scene.
 */

export const SPOT_DIFFERENCES = 5;

/**
 * Tap radius for {@link hitDifference}, in panel-width percentage units
 * (after aspect correction). Deliberately generous for small fingers:
 * on a 360px-wide panel this is a ~40px radius.
 */
export const SPOT_HIT_RADIUS = 11;

export type SpotDifferenceType = 'missing' | 'changed' | 'size' | 'moved' | 'extra';

export interface SpotObject {
  id: number;
  emoji: string;
  /** Center position, percentage of panel width (0-100). */
  x: number;
  /** Center position, percentage of panel height (0-100). */
  y: number;
  /** Font size in cqw-ish units (percentage of panel width), ~9-13. */
  size: number;
}

export interface SpotDifference {
  index: number;
  type: SpotDifferenceType;
  /** Anchor point in panel A (percentages). For "extra" this is the ghost
   * spot where the object appears in panel B, so it can be circled in A. */
  xA: number;
  yA: number;
  /** Anchor point in panel B (percentages). For "missing" this is the
   * ghost spot where the object was in panel A. */
  xB: number;
  yB: number;
}

export interface SpotScene {
  seed: number;
  themeId: string;
  themeLabel: string;
  themeIcon: string;
  objectsA: SpotObject[];
  objectsB: SpotObject[];
  differences: SpotDifference[];
}

export interface SpotTheme {
  id: string;
  label: string;
  icon: string;
  /** Distinct, visually well-separated emoji. Pools hold 26 entries so a
   * full 20-object scene still has unused emoji for "changed"/"extra". */
  pool: readonly string[];
}

export const SPOT_THEMES: readonly SpotTheme[] = [
  {
    id: 'garden',
    label: 'Κήπος',
    icon: '🌻',
    pool: [
      '🌻', '🌷', '🍄', '🌳', '🦋', '🐝', '🐞', '🐌', '🍓', '🍎', '🥕', '🌽',
      '🎃', '🪴', '🐸', '🐢', '🦔', '🐰', '🌿', '🍀', '🌹', '🐛', '🍇', '🍐',
      '🌲', '🦉',
    ],
  },
  {
    id: 'beach',
    label: 'Παραλία',
    icon: '🏖️',
    pool: [
      '🏖️', '🦭', '🌊', '🐚', '🦀', '🐙', '🐠', '🐬', '🦈', '🍦', '🍉', '🥥',
      '🍍', '🕶️', '👒', '🩴', '🪁', '⛵', '🚤', '⚓', '🦩', '🐳', '☀️', '🌴',
      '🦐', '🦑',
    ],
  },
  {
    id: 'space',
    label: 'Διάστημα',
    icon: '🚀',
    pool: [
      '🚀', '🛸', '🪐', '🌍', '🌙', '⭐', '☀️', '☄️', '👽', '🤖', '🛰️', '🔭',
      '🌌', '🌠', '🧑‍🚀', '📡', '👾', '⚡', '🔥', '❄️', '💎', '🔮', '🧲', '🎈',
      '🐶', '🐱',
    ],
  },
  {
    id: 'farm',
    label: 'Φάρμα',
    icon: '🚜',
    pool: [
      '🚜', '🐄', '🐷', '🐔', '🐴', '🐑', '🐐', '🦆', '🐶', '🐱', '🐰', '🌽',
      '🥕', '🎃', '🍎', '🍐', '🌻', '🌳', '🌾', '🥚', '🧀', '🥛', '🍯', '🐝',
      '🦋', '🍓',
    ],
  },
  {
    id: 'winter',
    label: 'Χειμώνας',
    icon: '⛄',
    pool: [
      '⛄', '❄️', '🥽', '⛷️', '🏂', '🛷', '🧣', '🧤', '🎩', '🐧', '🦌', '🐻‍❄️',
      '🌲', '🔥', '☕', '🍪', '🎄', '🎁', '⭐', '🌙', '🦉', '🐰', '🕯️', '🧦',
      '👢', '🌨️', '🧊',
    ],
  },
];

/**
 * Objects in panel A for a round. Rounds 1/2/3 (the battle rounds) get
 * 15/17/19 objects; later rounds cap at 20 so the 6x4 grid always keeps
 * at least 4 empty cells for the "moved" destination and the "extra"
 * object. Rounds below 1 are clamped to 1.
 */
export function spotObjectCount(round: number): number {
  const r = Number.isFinite(round) ? Math.max(1, Math.floor(round)) : 1;
  return Math.min(20, 13 + 2 * r);
}

// Grid geometry. 6 cols x 4 rows matches the ~4:3 panel: cells are
// 16.4% wide and 24.3% tall (= 18.2 width-units after aspect scaling),
// so jittered centres stay >= ~12 units apart in scaled distance.
const COLS = 6;
const ROWS = 4;
const COL_X0 = 9;
const COL_DX = 16.4;
const ROW_Y0 = 13.5;
const ROW_DY = 24.33;
const JITTER_X = 2.2;
const JITTER_Y = 3.0;

/** Panels are ~4:3, so 1% of height is 0.75% of width physically. */
const ASPECT_Y = 0.75;

/** Minimum scaled distance a "moved" object must travel. */
const MOVED_MIN_DISTANCE = 26;

interface Cell {
  x: number;
  y: number;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/** Distance in panel-width percentage units, correcting y for 4:3 aspect. */
function scaledDistance(ax: number, ay: number, bx: number, by: number): number {
  const dx = ax - bx;
  const dy = (ay - by) * ASPECT_Y;
  return Math.hypot(dx, dy);
}

function mixSeed(seed: number, round: number): number {
  const r = Number.isFinite(round) ? Math.max(1, Math.floor(round)) : 1;
  let h = (Math.trunc(seed) >>> 0) ^ Math.imul(r, 0x9e3779b9);
  h = Math.imul(h ^ (h >>> 16), 0x21f0aaad);
  h = Math.imul(h ^ (h >>> 15), 0x735a2d97);
  return (h ^ (h >>> 15)) >>> 0;
}

interface Selection {
  missing: SpotObject;
  changed: SpotObject;
  size: SpotObject;
  moved: SpotObject;
  movedDest: Cell;
  extraCell: Cell;
  score: number;
}

/**
 * Pick which objects carry the differences and where "moved"/"extra" land.
 * Random attempts are scored by how far apart the six difference anchor
 * points are (missing, changed, size, moved-from, moved-to, extra), so
 * differences do not crowd each other and taps stay unambiguous. The best
 * attempt wins; a greedy fallback guarantees a result for any seed.
 */
function selectDifferences(
  objects: SpotObject[],
  emptyCells: Cell[],
  rng: () => number,
): Selection {
  const scoreOf = (anchors: Cell[], movedDistance: number): number => {
    let minPair = Infinity;
    let cappedSum = 0;
    for (let i = 0; i < anchors.length; i++) {
      for (let j = i + 1; j < anchors.length; j++) {
        const a = anchors[i] as Cell;
        const b = anchors[j] as Cell;
        const d = scaledDistance(a.x, a.y, b.x, b.y);
        if (d < minPair) minPair = d;
        cappedSum += Math.min(d, 30);
      }
    }
    return minPair * 1000 + cappedSum + Math.min(movedDistance, 45) * 0.1;
  };

  let best: Selection | null = null;
  const indices = objects.map((_, i) => i);
  const emptyIndices = emptyCells.map((_, i) => i);

  for (let attempt = 0; attempt < 600; attempt++) {
    const order = shuffleInPlace([...indices], rng);
    const missing = objects[order[0] as number] as SpotObject;
    const changed = objects[order[1] as number] as SpotObject;
    const size = objects[order[2] as number] as SpotObject;
    const moved = objects[order[3] as number] as SpotObject;
    const emptyOrder = shuffleInPlace([...emptyIndices], rng);
    const movedDest = emptyCells[emptyOrder[0] as number] as Cell;
    const extraCell = emptyCells[emptyOrder[1] as number] as Cell;

    const movedDistance = scaledDistance(moved.x, moved.y, movedDest.x, movedDest.y);
    if (movedDistance < MOVED_MIN_DISTANCE) continue;

    const anchors = [missing, changed, size, moved, movedDest, extraCell];
    const score = scoreOf(anchors, movedDistance);
    if (best === null || score > best.score) {
      best = { missing, changed, size, moved, movedDest, extraCell, score };
      // Anchors this far apart are as good as it gets; stop early.
      if (score >= 23000) break;
    }
  }

  if (best !== null) return best;

  // Greedy fallback (practically unreachable): farthest moved pair first,
  // then each remaining target as far as possible from anchors so far.
  let moved = objects[0] as SpotObject;
  let movedDest = emptyCells[0] as Cell;
  let extraCell = emptyCells[1] as Cell;
  let farthest = -1;
  for (const obj of objects) {
    for (const cell of emptyCells) {
      const d = scaledDistance(obj.x, obj.y, cell.x, cell.y);
      if (d > farthest) {
        farthest = d;
        moved = obj;
        movedDest = cell;
      }
    }
  }
  for (const cell of emptyCells) {
    if (cell !== movedDest) {
      extraCell = cell;
      break;
    }
  }
  const anchors: Cell[] = [moved, movedDest, extraCell];
  const taken = new Set<number>([moved.id]);
  const pickFarthest = (): SpotObject => {
    let pick = objects.find((o) => !taken.has(o.id)) as SpotObject;
    let pickScore = -1;
    for (const obj of objects) {
      if (taken.has(obj.id)) continue;
      const nearest = Math.min(
        ...anchors.map((a) => scaledDistance(obj.x, obj.y, a.x, a.y)),
      );
      if (nearest > pickScore) {
        pickScore = nearest;
        pick = obj;
      }
    }
    taken.add(pick.id);
    anchors.push(pick);
    return pick;
  };
  const missing = pickFarthest();
  const changed = pickFarthest();
  const size = pickFarthest();
  return { missing, changed, size, moved, movedDest, extraCell, score: 0 };
}

export function createSpotScene(seed: number, round: number): SpotScene {
  const count = spotObjectCount(round);
  const rng = mulberry32(mixSeed(seed, round));

  const theme = SPOT_THEMES[Math.floor(rng() * SPOT_THEMES.length)] as SpotTheme;

  // Jittered position for every grid cell; occupied and empty alike, so
  // "moved"/"extra" destinations obey the same separation as panel A.
  const cells: Cell[] = [];
  for (let row = 0; row < ROWS; row++) {
    for (let col = 0; col < COLS; col++) {
      cells.push({
        x: round2(COL_X0 + col * COL_DX + (rng() * 2 - 1) * JITTER_X),
        y: round2(ROW_Y0 + row * ROW_DY + (rng() * 2 - 1) * JITTER_Y),
      });
    }
  }
  const shuffledCells = shuffleInPlace([...cells], rng);
  const occupiedCells = shuffledCells.slice(0, count);
  const emptyCells = shuffledCells.slice(count);

  const shuffledPool = shuffleInPlace([...theme.pool], rng);
  const usedEmoji = shuffledPool.slice(0, count);
  const unusedEmoji = shuffledPool.slice(count);

  const objectsA: SpotObject[] = occupiedCells.map((cell, i) => ({
    id: i,
    emoji: usedEmoji[i] as string,
    x: cell.x,
    y: cell.y,
    size: round2(9.2 + rng() * 2.0),
  }));

  const sel = selectDifferences(objectsA, emptyCells, rng);

  // "changed" and "extra" emoji come from the unused pool entries: never
  // present elsewhere in the scene, and different from each other.
  const changedEmoji = unusedEmoji[0] as string;
  const extraEmoji = unusedEmoji[1] as string;

  // "size": grow by 1.6x when the object is small enough and the bigger
  // glyph still fits inside the panel, otherwise shrink to 0.55x. Either
  // way the change is unmistakable next to 9.2-11.2 sized neighbours.
  const sizeTarget = sel.size;
  const enlarged = round2(sizeTarget.size * 1.6);
  const canEnlarge =
    sizeTarget.size <= 10.2 &&
    sizeTarget.x - enlarged / 2 >= 0.5 &&
    sizeTarget.x + enlarged / 2 <= 99.5 &&
    sizeTarget.y * ASPECT_Y - enlarged / 2 >= 0.5 &&
    (100 - sizeTarget.y) * ASPECT_Y - enlarged / 2 >= 0.5;
  const newSize = canEnlarge ? enlarged : round2(sizeTarget.size * 0.55);

  const objectsB: SpotObject[] = [];
  for (const obj of objectsA) {
    if (obj.id === sel.missing.id) continue;
    if (obj.id === sel.changed.id) {
      objectsB.push({ ...obj, emoji: changedEmoji });
    } else if (obj.id === sel.size.id) {
      objectsB.push({ ...obj, size: newSize });
    } else if (obj.id === sel.moved.id) {
      objectsB.push({ ...obj, x: sel.movedDest.x, y: sel.movedDest.y });
    } else {
      objectsB.push({ ...obj });
    }
  }
  const extraObject: SpotObject = {
    id: count,
    emoji: extraEmoji,
    x: sel.extraCell.x,
    y: sel.extraCell.y,
    size: round2(9.2 + rng() * 2.0),
  };
  objectsB.push(extraObject);

  const rawDifferences: Array<Omit<SpotDifference, 'index'>> = [
    {
      type: 'missing',
      xA: sel.missing.x,
      yA: sel.missing.y,
      xB: sel.missing.x,
      yB: sel.missing.y,
    },
    {
      type: 'changed',
      xA: sel.changed.x,
      yA: sel.changed.y,
      xB: sel.changed.x,
      yB: sel.changed.y,
    },
    {
      type: 'size',
      xA: sel.size.x,
      yA: sel.size.y,
      xB: sel.size.x,
      yB: sel.size.y,
    },
    {
      type: 'moved',
      xA: sel.moved.x,
      yA: sel.moved.y,
      xB: sel.movedDest.x,
      yB: sel.movedDest.y,
    },
    {
      type: 'extra',
      xA: extraObject.x,
      yA: extraObject.y,
      xB: extraObject.x,
      yB: extraObject.y,
    },
  ];
  // Shuffle so an index never reveals the difference type.
  const differences: SpotDifference[] = shuffleInPlace(rawDifferences, rng).map(
    (diff, index) => ({ ...diff, index }),
  );

  return {
    seed,
    themeId: theme.id,
    themeLabel: theme.label,
    themeIcon: theme.icon,
    objectsA,
    objectsB,
    differences,
  };
}

/**
 * Which difference did a tap at (x, y) percentages on the given panel hit?
 * Returns the index of the nearest not-yet-found difference within
 * {@link SPOT_HIT_RADIUS}, or null for a miss. Distances correct for the
 * ~4:3 panel aspect (dy scaled by 0.75) so the tap target is a circle on
 * screen, not an ellipse.
 */
export function hitDifference(
  scene: SpotScene,
  panel: 'A' | 'B',
  x: number,
  y: number,
  alreadyFound: ReadonlySet<number>,
): number | null {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  let bestIndex: number | null = null;
  let bestDistance = Infinity;
  for (const diff of scene.differences) {
    if (alreadyFound.has(diff.index)) continue;
    const anchorX = panel === 'A' ? diff.xA : diff.xB;
    const anchorY = panel === 'A' ? diff.yA : diff.yB;
    const distance = scaledDistance(x, y, anchorX, anchorY);
    if (distance <= SPOT_HIT_RADIUS && distance < bestDistance) {
      bestDistance = distance;
      bestIndex = diff.index;
    }
  }
  return bestIndex;
}

export interface SpotRankable {
  profileId: string;
  slot: number;
  score: number;
  status: string;
}

/**
 * Competition ranking ("1224" style, here 1,1,3): rank depends only on
 * score, so equal scores share a rank. Display order is score descending;
 * within a tied score, players who stayed come before players who left
 * (status 'left'), then slot order. Input is not mutated.
 */
export function rankSpotPlayers<T extends SpotRankable>(
  players: T[],
): Array<T & { rank: number }> {
  const ordered = players
    .map((player, order) => ({ player, order }))
    .sort((a, b) => {
      if (b.player.score !== a.player.score) return b.player.score - a.player.score;
      const aLeft = a.player.status === 'left' ? 1 : 0;
      const bLeft = b.player.status === 'left' ? 1 : 0;
      if (aLeft !== bLeft) return aLeft - bLeft;
      if (a.player.slot !== b.player.slot) return a.player.slot - b.player.slot;
      return a.order - b.order;
    });
  return ordered.map(({ player }) => ({
    ...player,
    rank: 1 + players.filter((p) => p.score > player.score).length,
  }));
}
