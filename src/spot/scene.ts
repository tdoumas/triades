import { mulberry32, shuffleInPlace } from '../game/rng';
import {
  SPOT_ILLUSTRATIONS,
  type SpotIllustration,
  type SpotSlotDef,
  type SpotSlotType,
} from './illustrations';

/**
 * Spot-the-difference scene generation.
 *
 * Scenes are hand-drawn SVG illustrations (see illustrations.ts), each
 * with >=14 difference slots. Generation is deterministic from
 * (seed, round, difficulty): pick a scene, then a seeded selection of
 * 5/8/12 slots whose tap centres are well separated. Panel A renders the
 * illustration with no slot active; panel B renders it with exactly the
 * selected slots switched to their B variant, so the pictures differ only
 * at those slots. Battle players share the seed, so they see identical
 * pictures and difference index i always means the same slot for everyone
 * (the server only ever sees indices 0..count-1).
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
 * on a 344px-wide panel this is a ~38px radius.
 */
export const SPOT_HIT_RADIUS = 11;

export type SpotDifferenceType = SpotSlotType;

export interface SpotDifference {
  index: number;
  /** Illustration slot this difference switches (stable per scene). */
  slotId: string;
  type: SpotDifferenceType;
  /** Anchor point in panel A (percentages of panel width/height). */
  xA: number;
  yA: number;
  /** Anchor point in panel B (differs from A only for "moved"). */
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
  /** Inline SVG illustration for panel A (no slot active). */
  svgA: string;
  /** Inline SVG illustration for panel B (selected slots active). */
  svgB: string;
  differences: SpotDifference[];
}

export { SPOT_ILLUSTRATIONS };
export type { SpotIllustration, SpotSlotDef };

/** Panels are 4:3, so 1% of height is 0.75% of width physically. */
const ASPECT_Y = 0.75;

/** viewBox (400×300) point -> panel percentages. */
function toPercent(x: number, y: number): { x: number; y: number } {
  return { x: Math.round((x / 4) * 100) / 100, y: Math.round((y / 3) * 100) / 100 };
}

/** Distance in panel-width percentage units, correcting y for 4:3 aspect.
 * In viewBox units this is simply hypot(dx, dy) / 4. */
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

/** Anchor points (panel percentages, both panels) a slot occupies. */
function slotAnchors(slot: SpotSlotDef): Array<{ x: number; y: number }> {
  const a = toPercent(slot.x, slot.y);
  if (slot.xB === undefined && slot.yB === undefined) return [a];
  return [a, toPercent(slot.xB ?? slot.x, slot.yB ?? slot.y)];
}

/**
 * Pick `count` slots with well-separated tap centres. Random greedy
 * attempts are scored by the minimum pairwise anchor distance (a "moved"
 * slot counts both its anchors, also against other slots); the best
 * attempt wins. Deterministic for a given rng stream.
 */
function selectSlots(
  slots: readonly SpotSlotDef[],
  count: number,
  rng: () => number,
): SpotSlotDef[] {
  const anchorsOf = new Map(slots.map((s) => [s.id, slotAnchors(s)]));
  let best: SpotSlotDef[] | null = null;
  let bestScore = -Infinity;
  // Separation (panel-width %) that is "as good as it gets" per count:
  // 5 differences can spread far apart, 12 must pack tighter.
  const target = count <= 5 ? 21 : count <= 8 ? 16 : 12.5;

  for (let attempt = 0; attempt < 800; attempt++) {
    const order = shuffleInPlace([...slots], rng);
    const picked: SpotSlotDef[] = [];
    const pickedAnchors: Array<{ x: number; y: number }> = [];
    // Greedy pass with a shrinking separation floor, so we always reach
    // `count` even on a crowded scene.
    for (const floor of [target, target * 0.8, target * 0.62, 0]) {
      for (const candidate of order) {
        if (picked.length >= count) break;
        if (picked.includes(candidate)) continue;
        const anchors = anchorsOf.get(candidate.id) as Array<{ x: number; y: number }>;
        const clear = anchors.every((anchor) =>
          pickedAnchors.every(
            (other) => scaledDistance(anchor.x, anchor.y, other.x, other.y) >= floor,
          ),
        );
        if (clear) {
          picked.push(candidate);
          pickedAnchors.push(...anchors);
        }
      }
      if (picked.length >= count) break;
    }
    if (picked.length < count) continue;

    let minPair = Infinity;
    let cappedSum = 0;
    for (let i = 0; i < pickedAnchors.length; i++) {
      for (let j = i + 1; j < pickedAnchors.length; j++) {
        const a = pickedAnchors[i] as { x: number; y: number };
        const b = pickedAnchors[j] as { x: number; y: number };
        // Anchors of the same moved slot are far apart by design; they
        // still count, which only rewards roomy selections.
        const d = scaledDistance(a.x, a.y, b.x, b.y);
        if (d < minPair) minPair = d;
        cappedSum += Math.min(d, 30);
      }
    }
    const score = minPair * 1000 + cappedSum;
    if (score > bestScore) {
      best = picked;
      bestScore = score;
      if (minPair >= target) break;
    }
  }

  // Practically unreachable: scenes hold >=14 slots for at most 12 picks.
  return best ?? [...slots].slice(0, count);
}

export function createSpotScene(
  seed: number,
  round: number,
  difficulty: SpotDifficulty = 'kids',
): SpotScene {
  const config = spotDifficultyConfig(difficulty);
  const difficultySalt =
    difficulty === 'kids' ? 0 : difficulty === 'family' ? 0x51ab3 : 0x9e377;
  const rng = mulberry32(mixSeed(seed, round) ^ difficultySalt);

  const illustration = SPOT_ILLUSTRATIONS[
    Math.floor(rng() * SPOT_ILLUSTRATIONS.length)
  ] as SpotIllustration;

  const selected = selectSlots(illustration.slots, config.differences, rng);
  const activeIds = new Set(selected.map((s) => s.id));

  // Shuffle so an index never reveals the slot type or position order.
  const differences: SpotDifference[] = shuffleInPlace([...selected], rng).map(
    (slotDef, index) => {
      const a = toPercent(slotDef.x, slotDef.y);
      const b = toPercent(slotDef.xB ?? slotDef.x, slotDef.yB ?? slotDef.y);
      return {
        index,
        slotId: slotDef.id,
        type: slotDef.type,
        xA: a.x,
        yA: a.y,
        xB: b.x,
        yB: b.y,
      };
    },
  );

  return {
    seed,
    difficulty,
    differenceCount: differences.length,
    hitRadius: config.hitRadius,
    themeId: illustration.id,
    themeLabel: illustration.label,
    themeIcon: illustration.icon,
    svgA: illustration.render(() => false, `spot-${illustration.id}-a`),
    svgB: illustration.render((id) => activeIds.has(id), `spot-${illustration.id}-b`),
    differences,
  };
}

/**
 * Which difference did a tap at (x, y) percentages on the given panel hit?
 * Returns the index of the nearest not-yet-found difference within
 * the scene's hit radius (smaller on harder difficulties), or null. Distances correct for the
 * 4:3 panel aspect (dy scaled by 0.75) so the tap target is a circle on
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
