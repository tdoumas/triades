import { describe, expect, it } from 'vitest';
import {
  AVATAR_ACCESSORIES,
  AVATAR_HAIR,
  AVATAR_HAIR_COLORS,
  AVATAR_OUTFITS,
  AVATAR_SKINS,
  DETECTIVE_CASE_VIEWS,
  DETECTIVE_STAGES,
  defaultCurrent,
  defaultDetectiveState,
  emptyStageStat,
  mergeDetectiveState,
  type CaseAttempt,
  type DetectiveState,
} from './detective/engine';
import {
  CLASPS,
  FAIRY_OUTFITS,
  MARBLES,
  NECKLACE_CATEGORIES,
  NECKLACE_THEMES,
  PETS,
  PET_ACCESSORIES,
  RARE_GEMS,
  defaultNecklaceState,
  mergeNecklaceState,
  type MarbleId,
  type NecklaceFocus,
  type NecklaceState,
} from './necklace/engine';

/**
 * Seeded property-style checks for the two solo-game merges that claim
 * order-independence. Generators deliberately reuse a tiny pool of ids
 * and timestamps so same-id / same-timestamp ties — the cases where
 * argument order used to leak into the result — happen constantly.
 */
function seeded(seed: number): () => number {
  let value = seed >>> 0;
  return () => {
    value = (value * 1664525 + 1013904223) >>> 0;
    return value / 4294967296;
  };
}

type Rng = () => number;

function pick<T>(rng: Rng, pool: readonly T[]): T {
  return pool[Math.floor(rng() * pool.length)] as T;
}

function int(rng: Rng, maxExclusive: number): number {
  return Math.floor(rng() * maxExclusive);
}

const TIMES = [0, 10, 20, 30] as const;

// ------------------------------------------------------------- detective

function randomAttempt(rng: Rng): CaseAttempt {
  const stages = {
    unknown: { ...emptyStageStat(), done: int(rng, 4), firstTry: int(rng, 3) },
    data: { ...emptyStageStat(), done: int(rng, 4), firstTry: int(rng, 3) },
    plan: { ...emptyStageStat(), done: int(rng, 4), firstTry: int(rng, 3) },
    solve: { ...emptyStageStat(), done: int(rng, 4), firstTry: int(rng, 3) },
    check: { ...emptyStageStat(), done: int(rng, 4), firstTry: int(rng, 3) },
  };
  return {
    id: pick(rng, ['a1', 'a2', 'a3']),
    caseId: pick(rng, ['case-1', 'case-2']),
    finishedAt: pick(rng, TIMES),
    activeMs: int(rng, 5) * 1000,
    totalMs: int(rng, 5) * 1000,
    hints: int(rng, 4),
    mistakes: [],
    stages,
    categories: {},
    cluesSolved: ['c1'],
  };
}

function randomDetectiveState(rng: Rng): DetectiveState {
  const state = defaultDetectiveState();
  state.avatar = {
    name: pick(rng, ['', 'Α', 'Β']),
    hair: pick(rng, AVATAR_HAIR).id,
    hairColor: pick(rng, AVATAR_HAIR_COLORS),
    skin: pick(rng, AVATAR_SKINS),
    outfit: pick(rng, AVATAR_OUTFITS),
    accessory: pick(rng, AVATAR_ACCESSORIES).id,
    updatedAt: pick(rng, TIMES),
  };
  state.musicOn = rng() < 0.5;
  state.musicUpdatedAt = pick(rng, TIMES);
  state.history = Array.from({ length: int(rng, 4) }, () => randomAttempt(rng));
  if (rng() < 0.7) {
    const current = defaultCurrent(
      pick(rng, ['case-1', 'case-2', 'case-3']),
      int(rng, 4),
      pick(rng, TIMES),
    );
    current.view = pick(rng, DETECTIVE_CASE_VIEWS);
    current.stage = pick(rng, DETECTIVE_STAGES);
    current.input = pick(rng, ['', '12', '7']);
    current.attemptHints = int(rng, 3);
    current.activeMs = int(rng, 5) * 1000;
    state.current = current;
    state.currentUpdatedAt = current.updatedAt;
  } else {
    state.current = null;
    state.currentUpdatedAt = pick(rng, TIMES);
  }
  return state;
}

// -------------------------------------------------------------- necklace

const MARBLE_IDS = Object.keys(MARBLES) as MarbleId[];

function randomMarbles(rng: Rng, max: number): MarbleId[] {
  return Array.from({ length: int(rng, max + 1) }, () => pick(rng, MARBLE_IDS));
}

function randomNecklaceState(rng: Rng): NecklaceState {
  const state = defaultNecklaceState();
  state.current = {
    id: pick(rng, ['necklace-start', 'n1', 'n2']),
    marbles: randomMarbles(rng, 6),
    startedAt: pick(rng, TIMES),
    clasp: pick(rng, CLASPS).id,
    theme: pick(rng, NECKLACE_THEMES).id,
  };
  state.completed = Array.from({ length: int(rng, 3) }, () => ({
    id: pick(rng, ['necklace-start', 'n1', 'n2', 'n3']),
    marbles: randomMarbles(rng, 4).concat('purple'),
    gemId: pick(rng, RARE_GEMS).id,
    completedAt: pick(rng, TIMES),
    name: pick(rng, ['', 'Α', 'Β']),
    clasp: pick(rng, CLASPS).id,
    theme: pick(rng, NECKLACE_THEMES).id,
    updatedAt: pick(rng, TIMES),
  }));
  state.focus = pick(rng, [
    'mixed',
    'addsub',
    'multiplication',
    'logic',
  ] as NecklaceFocus[]);
  state.focusUpdatedAt = pick(rng, TIMES);
  for (const category of NECKLACE_CATEGORIES) {
    state.categories[category] = {
      level: 1 + int(rng, 7),
      firstTry: int(rng, 6),
      assisted: int(rng, 6),
      recent: Array.from({ length: int(rng, 4) }, () => ({
        at: pick(rng, TIMES),
        helped: rng() < 0.5,
      })),
      durations: Array.from({ length: int(rng, 4) }, () => ({
        at: pick(rng, TIMES),
        ms: 1000 + int(rng, 5) * 1000,
      })),
    };
  }
  state.roundsPlayed = int(rng, 6);
  state.totalMissions = int(rng, 30);
  state.recentSignatures = Array.from({ length: int(rng, 4) }, () => ({
    sig: pick(rng, ['s1', 's2', 's3']),
    at: pick(rng, TIMES),
  }));
  state.kindStats = {
    plain: {
      firstTry: int(rng, 6),
      assisted: int(rng, 6),
      durations: Array.from({ length: int(rng, 4) }, () => ({
        at: pick(rng, TIMES),
        ms: 1000 + int(rng, 5) * 1000,
      })),
    },
  };
  state.world = {
    ...state.world,
    bonusStardust: int(rng, 50),
    goldenPending: int(rng, 3),
    goldenEarned: int(rng, 5),
    surpriseBoxesOpened: int(rng, 5),
    miniGamesPlayed: int(rng, 5),
    lastMiniRewardRound: int(rng, 5),
    outfit: pick(rng, FAIRY_OUTFITS).id,
    pet: pick(rng, PETS).id,
    petAccessory: pick(rng, PET_ACCESSORIES).id,
    clasp: pick(rng, CLASPS).id,
    theme: pick(rng, NECKLACE_THEMES).id,
    choicesUpdatedAt: pick(rng, TIMES),
    seenStories: ['story-a', 'story-b'].filter(() => rng() < 0.5),
  };
  return state;
}

describe('merge order-independence (seeded properties)', () => {
  it('detective merge is commutative and idempotent under ties', () => {
    const rng = seeded(20270102);
    for (let i = 0; i < 400; i++) {
      const a = randomDetectiveState(rng);
      const b = randomDetectiveState(rng);
      const ab = mergeDetectiveState(a, b);
      expect(mergeDetectiveState(b, a)).toEqual(ab);
      expect(mergeDetectiveState(ab, ab)).toEqual(ab);
      expect(mergeDetectiveState(ab, a)).toEqual(ab);
      expect(mergeDetectiveState(ab, b)).toEqual(ab);
    }
  });

  it('necklace merge is commutative and idempotent under ties', () => {
    const rng = seeded(20270103);
    for (let i = 0; i < 400; i++) {
      const a = randomNecklaceState(rng);
      const b = randomNecklaceState(rng);
      const ab = mergeNecklaceState(a, b);
      expect(mergeNecklaceState(b, a)).toEqual(ab);
      expect(mergeNecklaceState(ab, ab)).toEqual(ab);
      expect(mergeNecklaceState(ab, a)).toEqual(ab);
      expect(mergeNecklaceState(ab, b)).toEqual(ab);
    }
  });

  it('detective music tie at the same timestamp does not flip with order', () => {
    const on: DetectiveState = {
      ...defaultDetectiveState(),
      musicOn: true,
      musicUpdatedAt: 100,
    };
    const off: DetectiveState = {
      ...defaultDetectiveState(),
      musicOn: false,
      musicUpdatedAt: 100,
    };
    expect(mergeDetectiveState(on, off).musicOn).toBe(
      mergeDetectiveState(off, on).musicOn,
    );
  });
});
