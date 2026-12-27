import { mulberry32, shuffleInPlace } from '../game/rng';

/**
 * Spot-the-difference scene generation.
 *
 * Design notes (youngest player is 7 and does not read quickly, so every
 * difference must be big and obvious):
 * - Three difficulties: 🟢 kids 5 differences (one of each type),
 *   🟡 family 8 and 🔴 hard 12 (types repeat; see SPOT_TYPE_PLANS).
 *   Harder levels use a denser grid with more props so 12 differences
 *   still sit on clearly separated objects.
 * - Objects sit on a jittered grid in distinct cells, so nothing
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

export type SpotDifficulty = 'kids' | 'family' | 'hard';

export interface SpotDifficultyConfig {
  id: SpotDifficulty;
  label: string;
  icon: string;
  /** Differences per scene/round. */
  differences: number;
  /** Tap radius in panel-width percentage units (see SPOT_HIT_RADIUS). */
  hitRadius: number;
}

export const SPOT_DIFFICULTIES: readonly SpotDifficultyConfig[] = [
  { id: 'kids', label: 'Παιδιά', icon: '🟢', differences: 5, hitRadius: 11 },
  { id: 'family', label: 'Οικογενειακό', icon: '🟡', differences: 8, hitRadius: 9.5 },
  { id: 'hard', label: 'Δύσκολο', icon: '🔴', differences: 12, hitRadius: 8.5 },
];

export function spotDifficultyConfig(id: SpotDifficulty): SpotDifficultyConfig {
  return SPOT_DIFFICULTIES.find((d) => d.id === id) ?? (SPOT_DIFFICULTIES[0] as SpotDifficultyConfig);
}

/** Difficulty for a stored/server difference count (unknown -> kids). */
export function spotDifficultyForCount(count: number): SpotDifficulty {
  return SPOT_DIFFICULTIES.find((d) => d.differences === count)?.id ?? 'kids';
}

export function isSpotDifficulty(value: unknown): value is SpotDifficulty {
  return value === 'kids' || value === 'family' || value === 'hard';
}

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
  difficulty: SpotDifficulty;
  /** differences.length, denormalized for progress UI. */
  differenceCount: number;
  hitRadius: number;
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
  /** Distinct, visually well-separated emoji. Pools hold 38 entries so a
   * full hard scene (28 objects) still has unused emoji for every
   * "changed"/"extra". The first 26/27 entries are the original pool;
   * kids scenes shuffle only those, keeping old seeds identical. */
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
          '🍋', '🍊', '🥦', '🍆', '🌼', '🌺', '🦗', '🐜', '🐿️', '🍍', '🥑', '🥝',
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
          '🦞', '🐡', '🪼', '🐢', '🧃', '🥤', '🏐', '🎣', '🛟', '🦜', '🌅', '🏝️',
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
          '🌋', '🌈', '🎇', '💫', '✨', '🧭', '🪨', '🧪', '🔬', '🧬', '🦠', '✈️',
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
          '🦃', '🦢', '🫏', '🐂', '🍅', '🥔', '🧅', '🥒', '🫑', '🍞', '🍳', '🏡',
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
          '⛸️', '🎿', '🏒', '🥌', '🧥', '🦭', '🐺', '🦊', '🍫', '🥧', '🎅',
    ],
  },
];

/**
 * Objects in panel A for a round. Kids rounds 1/2/3 (the battle rounds)
 * get 15/17/19 objects, capping at 20 so the 6x4 grid always keeps at
 * least 4 empty cells for "moved"/"extra" destinations. Family/hard use
 * denser grids with more props (see SPOT_GRIDS) so their extra
 * differences still land on separated objects with empty cells to spare.
 */
export function spotObjectCount(round: number, difficulty: SpotDifficulty = 'kids'): number {
  const r = Number.isFinite(round) ? Math.max(1, Math.floor(round)) : 1;
  if (difficulty === 'family') return Math.min(24, 19 + 2 * r);
  if (difficulty === 'hard') return Math.min(28, 24 + r);
  return Math.min(20, 13 + 2 * r);
}

interface SpotGrid {
  cols: number;
  rows: number;
  x0: number;
  dx: number;
  y0: number;
  dy: number;
  jitterX: number;
  jitterY: number;
  /** Base emoji size range (cqw): [min, span]. Denser grid, smaller props. */
  sizeMin: number;
  sizeSpan: number;
  /** Minimum scaled distance a "moved" object must travel. */
  movedMinDistance: number;
}

const SPOT_GRIDS: Record<SpotDifficulty, SpotGrid> = {
  // 6x4 matches the ~4:3 panel: cells are 16.4% wide and 24.3% tall
  // (= 18.2 width-units after aspect scaling), so jittered centres stay
  // >= ~12 units apart in scaled distance.
  kids: {
    cols: 6, rows: 4, x0: 9, dx: 16.4, y0: 13.5, dy: 24.33,
    jitterX: 2.2, jitterY: 3.0, sizeMin: 9.2, sizeSpan: 2.0,
    movedMinDistance: 26,
  },
  family: {
    cols: 6, rows: 5, x0: 9, dx: 16.4, y0: 11, dy: 19.5,
    jitterX: 2.0, jitterY: 2.4, sizeMin: 8.6, sizeSpan: 1.8,
    movedMinDistance: 24,
  },
  hard: {
    cols: 7, rows: 5, x0: 8, dx: 14, y0: 11, dy: 19.5,
    jitterX: 1.8, jitterY: 2.4, sizeMin: 7.9, sizeSpan: 1.6,
    movedMinDistance: 22,
  },
};

/** Difference types per difficulty, in assignment order (shuffled later
 * so an index never reveals the type). */
const SPOT_TYPE_PLANS: Record<SpotDifficulty, readonly SpotDifferenceType[]> = {
  kids: ['missing', 'changed', 'size', 'moved', 'extra'],
  family: ['missing', 'changed', 'size', 'moved', 'extra', 'missing', 'changed', 'extra'],
  hard: [
    'missing', 'changed', 'size', 'moved', 'extra',
    'missing', 'changed', 'size', 'moved', 'extra',
    'missing', 'changed',
  ],
};

/** Panels are ~4:3, so 1% of height is 0.75% of width physically. */
const ASPECT_Y = 0.75;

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

/** One planned difference: the object it acts on (null for "extra") and
 * its destination cell (only for "moved"/"extra"). */
interface PlannedDifference {
  type: SpotDifferenceType;
  object: SpotObject | null;
  dest: Cell | null;
}

interface Selection {
  planned: PlannedDifference[];
  score: number;
}

/**
 * Pick which objects carry the differences and where "moved"/"extra" land.
 * Random attempts are scored by how far apart the difference anchor
 * points are (moved counts both its from and to anchors), so differences
 * do not crowd each other and taps stay unambiguous. The best attempt
 * wins; a deterministic fallback guarantees a result for any seed.
 * Kids assignment order/RNG use matches the original 5-difference code.
 */
function selectDifferences(
  objects: SpotObject[],
  emptyCells: Cell[],
  plan: readonly SpotDifferenceType[],
  movedMinDistance: number,
  rng: () => number,
): Selection {
  const scoreOf = (anchors: Cell[], movedDistance: number): { score: number; minPair: number } => {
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
    return {
      score: minPair * 1000 + cappedSum + Math.min(movedDistance, 45) * 0.1,
      minPair,
    };
  };

  const build = (order: number[], emptyOrder: number[]): PlannedDifference[] => {
    let objectCursor = 0;
    let destCursor = 0;
    return plan.map((type) => {
      if (type === 'extra') {
        return { type, object: null, dest: emptyCells[emptyOrder[destCursor++] as number] as Cell };
      }
      const object = objects[order[objectCursor++] as number] as SpotObject;
      const dest =
        type === 'moved'
          ? (emptyCells[emptyOrder[destCursor++] as number] as Cell)
          : null;
      return { type, object, dest };
    });
  };

  let best: Selection | null = null;
  const indices = objects.map((_, i) => i);
  const emptyIndices = emptyCells.map((_, i) => i);
  // Anchor separation that is "as good as it gets" per plan size.
  const minPairTarget = plan.length <= 5 ? 22.5 : plan.length <= 8 ? 17 : 14;

  for (let attempt = 0; attempt < 600; attempt++) {
    const order = shuffleInPlace([...indices], rng);
    const emptyOrder = shuffleInPlace([...emptyIndices], rng);
    const planned = build(order, emptyOrder);

    let movedDistance = Infinity;
    const anchors: Cell[] = [];
    for (const item of planned) {
      if (item.object) anchors.push(item.object);
      if (item.dest) anchors.push(item.dest);
      if (item.type === 'moved' && item.object && item.dest) {
        movedDistance = Math.min(
          movedDistance,
          scaledDistance(item.object.x, item.object.y, item.dest.x, item.dest.y),
        );
      }
    }
    if (movedDistance < movedMinDistance) continue;

    const { score, minPair } = scoreOf(anchors, movedDistance);
    if (best === null || score > best.score) {
      best = { planned, score };
      if (plan.length <= 5 ? score >= 23000 : minPair >= minPairTarget) break;
    }
  }

  if (best !== null) return best;
  // Deterministic fallback (practically unreachable).
  return { planned: build(indices, emptyIndices), score: 0 };
}

/** Original (pre-difficulty) pool sizes; kids shuffles only these so
 * scenes for existing seeds stay identical. */
const KIDS_POOL_SIZES: Record<string, number> = {
  garden: 26, beach: 26, space: 26, farm: 26, winter: 27,
};

export function createSpotScene(
  seed: number,
  round: number,
  difficulty: SpotDifficulty = 'kids',
): SpotScene {
  const grid = SPOT_GRIDS[difficulty];
  const plan = SPOT_TYPE_PLANS[difficulty];
  const count = spotObjectCount(round, difficulty);
  const difficultySalt =
    difficulty === 'kids' ? 0 : difficulty === 'family' ? 0x51ab3 : 0x9e377;
  const rng = mulberry32(mixSeed(seed, round) ^ difficultySalt);

  const theme = SPOT_THEMES[Math.floor(rng() * SPOT_THEMES.length)] as SpotTheme;

  // Jittered position for every grid cell; occupied and empty alike, so
  // "moved"/"extra" destinations obey the same separation as panel A.
  const cells: Cell[] = [];
  for (let row = 0; row < grid.rows; row++) {
    for (let col = 0; col < grid.cols; col++) {
      cells.push({
        x: round2(grid.x0 + col * grid.dx + (rng() * 2 - 1) * grid.jitterX),
        y: round2(grid.y0 + row * grid.dy + (rng() * 2 - 1) * grid.jitterY),
      });
    }
  }
  const shuffledCells = shuffleInPlace([...cells], rng);
  const occupiedCells = shuffledCells.slice(0, count);
  const emptyCells = shuffledCells.slice(count);

  const pool =
    difficulty === 'kids'
      ? theme.pool.slice(0, KIDS_POOL_SIZES[theme.id] ?? theme.pool.length)
      : theme.pool;
  const shuffledPool = shuffleInPlace([...pool], rng);
  const usedEmoji = shuffledPool.slice(0, count);
  const unusedEmoji = shuffledPool.slice(count);

  const objectsA: SpotObject[] = occupiedCells.map((cell, i) => ({
    id: i,
    emoji: usedEmoji[i] as string,
    x: cell.x,
    y: cell.y,
    size: round2(grid.sizeMin + rng() * grid.sizeSpan),
  }));

  const sel = selectDifferences(objectsA, emptyCells, plan, grid.movedMinDistance, rng);

  // "changed"/"extra" emoji come from the unused pool entries, in plan
  // order: never present elsewhere in the scene, all different.
  let unusedCursor = 0;
  const nextUnusedEmoji = (): string => unusedEmoji[unusedCursor++] as string;

  // "size": grow by 1.6x when the object is small enough and the bigger
  // glyph still fits inside the panel, otherwise shrink to 0.55x. Either
  // way the change is unmistakable next to same-sized neighbours.
  const resizedSize = (target: SpotObject): number => {
    const enlarged = round2(target.size * 1.6);
    const canEnlarge =
      target.size <= grid.sizeMin + 1.0 &&
      target.x - enlarged / 2 >= 0.5 &&
      target.x + enlarged / 2 <= 99.5 &&
      target.y * ASPECT_Y - enlarged / 2 >= 0.5 &&
      (100 - target.y) * ASPECT_Y - enlarged / 2 >= 0.5;
    return canEnlarge ? enlarged : round2(target.size * 0.55);
  };

  const missingIds = new Set<number>();
  const changedEmojiById = new Map<number, string>();
  const newSizeById = new Map<number, number>();
  const movedDestById = new Map<number, Cell>();
  const extraObjects: SpotObject[] = [];
  const rawDifferences: Array<Omit<SpotDifference, 'index'>> = [];

  for (const item of sel.planned) {
    const obj = item.object;
    switch (item.type) {
      case 'missing':
        missingIds.add((obj as SpotObject).id);
        rawDifferences.push({
          type: 'missing',
          xA: (obj as SpotObject).x, yA: (obj as SpotObject).y,
          xB: (obj as SpotObject).x, yB: (obj as SpotObject).y,
        });
        break;
      case 'changed':
        changedEmojiById.set((obj as SpotObject).id, nextUnusedEmoji());
        rawDifferences.push({
          type: 'changed',
          xA: (obj as SpotObject).x, yA: (obj as SpotObject).y,
          xB: (obj as SpotObject).x, yB: (obj as SpotObject).y,
        });
        break;
      case 'size':
        newSizeById.set((obj as SpotObject).id, resizedSize(obj as SpotObject));
        rawDifferences.push({
          type: 'size',
          xA: (obj as SpotObject).x, yA: (obj as SpotObject).y,
          xB: (obj as SpotObject).x, yB: (obj as SpotObject).y,
        });
        break;
      case 'moved': {
        const dest = item.dest as Cell;
        movedDestById.set((obj as SpotObject).id, dest);
        rawDifferences.push({
          type: 'moved',
          xA: (obj as SpotObject).x, yA: (obj as SpotObject).y,
          xB: dest.x, yB: dest.y,
        });
        break;
      }
      case 'extra': {
        const dest = item.dest as Cell;
        const extraObject: SpotObject = {
          id: count + extraObjects.length,
          emoji: nextUnusedEmoji(),
          x: dest.x,
          y: dest.y,
          size: round2(grid.sizeMin + rng() * grid.sizeSpan),
        };
        extraObjects.push(extraObject);
        rawDifferences.push({
          type: 'extra',
          xA: extraObject.x, yA: extraObject.y,
          xB: extraObject.x, yB: extraObject.y,
        });
        break;
      }
    }
  }

  const objectsB: SpotObject[] = [];
  for (const obj of objectsA) {
    if (missingIds.has(obj.id)) continue;
    const changedEmoji = changedEmojiById.get(obj.id);
    const newSize = newSizeById.get(obj.id);
    const movedDest = movedDestById.get(obj.id);
    if (changedEmoji !== undefined) objectsB.push({ ...obj, emoji: changedEmoji });
    else if (newSize !== undefined) objectsB.push({ ...obj, size: newSize });
    else if (movedDest) objectsB.push({ ...obj, x: movedDest.x, y: movedDest.y });
    else objectsB.push({ ...obj });
  }
  objectsB.push(...extraObjects);

  // Shuffle so an index never reveals the difference type.
  const differences: SpotDifference[] = shuffleInPlace(rawDifferences, rng).map(
    (diff, index) => ({ ...diff, index }),
  );

  return {
    seed,
    difficulty,
    differenceCount: differences.length,
    hitRadius: spotDifficultyConfig(difficulty).hitRadius,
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
 * the scene's hit radius (smaller on harder difficulties), or null. Distances correct for the
 * ~4:3 panel aspect (dy scaled by 0.75) so the tap target is a circle on
 * screen, not an ellipse.
 */
export function hitDifference(
  scene: SpotScene,
  panel: 'A' | 'B',
  x: number,
  y: number,
  alreadyFound: ReadonlySet<number>,
  radius: number = scene.hitRadius ?? SPOT_HIT_RADIUS,
): number | null {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  let bestIndex: number | null = null;
  let bestDistance = Infinity;
  for (const diff of scene.differences) {
    if (alreadyFound.has(diff.index)) continue;
    const anchorX = panel === 'A' ? diff.xA : diff.xB;
    const anchorY = panel === 'A' ? diff.yA : diff.yB;
    const distance = scaledDistance(x, y, anchorX, anchorY);
    if (distance <= radius && distance < bestDistance) {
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
