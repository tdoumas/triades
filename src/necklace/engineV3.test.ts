import { describe, expect, it } from 'vitest';
import {
  CHAPTERS,
  applySurpriseReward,
  chapterProgress,
  defaultNecklaceState,
  generateMission,
  mergeNecklaceState,
  normalizeNecklaceState,
  recordCategoryResult,
  recordMiniGame,
  stardustTotal,
  surpriseRewards,
  type Mission,
  type MissionSlot,
  type NecklaceState,
} from './engine';

function seeded(seed: number): () => number {
  let value = seed >>> 0;
  return () => {
    value = (value * 1664525 + 1013904223) >>> 0;
    return value / 4294967296;
  };
}

function stateWithLevels(add: number, sub: number, mul = 7, logic = 7): NecklaceState {
  const state = defaultNecklaceState();
  state.categories.addition.level = add;
  state.categories.subtraction.level = sub;
  state.categories.multiplication.level = mul;
  state.categories.logic.level = logic;
  return state;
}

/** The real progress shape at v3 approval: 15 necklaces, 123 stardust. */
function veteranState(): NecklaceState {
  const state = stateWithLevels(7, 3, 7, 7);
  state.completed = Array.from({ length: 15 }, (_, i) => ({
    id: `necklace-${i}`,
    marbles: Array.from({ length: 10 }, () => 'purple' as const),
    gemId: 'ruby-heart',
    completedAt: 1000 + i,
    name: '',
    clasp: 'gold',
    theme: 'classic',
    updatedAt: 1000 + i,
  }));
  state.categories.addition.firstTry = 40;
  state.categories.subtraction.firstTry = 24;
  state.categories.multiplication.firstTry = 26;
  state.categories.logic.firstTry = 33;
  state.totalMissions = 150;
  state.roundsPlayed = 30;
  return state;
}

function collect(slot: MissionSlot, state: NecklaceState, kind: string, tries = 4000): Mission[] {
  const rng = seeded(slot.length * 104729 + kind.length * 31);
  const found: Mission[] = [];
  for (let i = 0; i < tries && found.length < 60; i++) {
    const mission = generateMission(slot, state, rng);
    if (mission.kind === kind) found.push(mission);
  }
  return found;
}

describe('v3 two-stage two-step missions', () => {
  it('always carry a mandatory first-stage scaffold with the intermediate result', () => {
    const missions = [
      ...collect('addition', stateWithLevels(7, 7), 'two-step'),
      ...collect('subtraction', stateWithLevels(7, 7), 'two-step'),
    ];
    expect(missions.length).toBeGreaterThan(10);
    for (const mission of missions) {
      expect(mission.scaffoldMode).toBe('first');
      expect(mission.scaffold).toBeDefined();
      const scaffold = mission.scaffold as NonNullable<Mission['scaffold']>;
      const mid = Number(scaffold.options[scaffold.correctIndex]?.label);
      // Scratchpad shows the completed first operation ending in mid.
      expect(scaffold.scratchpad.endsWith(`= ${mid}`)).toBe(true);
      // Final stage continues from the intermediate in a jar visual.
      expect(mission.visual.type).toBe('jar');
      if (mission.visual.type === 'jar') {
        expect(mission.visual.total).toBe(mid);
        const answer = Number(mission.options[mission.correctIndex]?.label);
        expect(answer).toBe(
          mission.visual.op === '+'
            ? mid + mission.visual.delta
            : mid - mission.visual.delta,
        );
      }
      // Scaffold options are distinct and contain the answer once.
      const labels = scaffold.options.map((o) => o.label);
      expect(new Set(labels).size).toBe(labels.length);
    }
  });

  it('difficulty is gated by the weaker of addition/subtraction', () => {
    // Addition 7 but subtraction 3: numbers stay small, no borrowing.
    const weak = collect('addition', stateWithLevels(7, 3), 'two-step');
    expect(weak.length).toBeGreaterThan(5);
    for (const mission of weak) {
      const scaffold = mission.scaffold as NonNullable<Mission['scaffold']>;
      const nums = scaffold.prompt.match(/\d+/g)?.map(Number) ?? [];
      const [a, b] = nums as [number, number];
      expect(a).toBeLessThanOrEqual(38);
      expect(b).toBeLessThanOrEqual(16);
      const mid = Number(scaffold.options[scaffold.correctIndex]?.label);
      if (mission.visual.type === 'jar' && mission.visual.op === '−') {
        // No borrowing in the subtraction stage while subtraction is weak.
        expect(mid % 10).toBeGreaterThanOrEqual(mission.visual.delta % 10);
      }
      if (scaffold.prompt.includes('−')) {
        expect(a % 10).toBeGreaterThanOrEqual(b % 10);
      }
    }
    // Both strong: bigger numbers do appear.
    const strong = collect('addition', stateWithLevels(7, 7), 'two-step');
    const maxA = Math.max(
      ...strong.map((m) => Number((m.scaffold?.prompt.match(/\d+/) ?? ['0'])[0])),
    );
    expect(maxA).toBeGreaterThan(38);
  });
});

describe('v3 anti-guessing scaffolds on hard kinds', () => {
  it('borrowing subtraction scaffolds by breaking a ten', () => {
    const missions = collect('subtraction', stateWithLevels(7, 5), 'subtraction')
      .filter((m) => m.scaffold?.visual.type === 'break-ten');
    expect(missions.length).toBeGreaterThan(0);
    for (const mission of missions) {
      expect(mission.scaffoldMode).toBe('on-wrong');
      const scaffold = mission.scaffold as NonNullable<Mission['scaffold']>;
      if (scaffold.visual.type === 'break-ten') {
        const answer = Number(scaffold.options[scaffold.correctIndex]?.label);
        const tensPart = Math.floor(scaffold.visual.a / 10) * 10 - 10;
        expect(tensPart + answer).toBe(scaffold.visual.a);
        expect(answer).toBeGreaterThanOrEqual(10);
      }
    }
  });

  it('missing-position, coins and true-false carry on-wrong scaffolds', () => {
    const state = stateWithLevels(7, 7);
    for (const [slot, kind] of [
      ['addition', 'missing-position'],
      ['subtraction', 'missing-position'],
      ['mixed', 'coins'],
      ['addition', 'true-false'],
    ] as Array<[MissionSlot, string]>) {
      const missions = collect(slot, state, kind);
      expect(missions.length, `${slot}/${kind}`).toBeGreaterThan(0);
      for (const mission of missions) {
        expect(mission.scaffoldMode).toBe('on-wrong');
        expect(mission.scaffold).toBeDefined();
        const scaffold = mission.scaffold as NonNullable<Mission['scaffold']>;
        expect(scaffold.correctIndex).toBeGreaterThanOrEqual(0);
        expect(scaffold.correctIndex).toBeLessThan(scaffold.options.length);
      }
    }
  });

  it('scaffold answers never simply repeat the final answer for coins change', () => {
    const missions = collect('mixed', stateWithLevels(7, 7), 'coins')
      .filter((m) => m.visual.type === 'coins' && m.visual.paid !== null);
    for (const mission of missions) {
      const scaffold = mission.scaffold as NonNullable<Mission['scaffold']>;
      const scaffoldAnswer = scaffold.options[scaffold.correctIndex]?.label;
      const finalAnswer = mission.options[mission.correctIndex]?.label;
      // Counting to the next ten is a sub-step, not the change itself
      // (it can coincide only when paid is exactly that next ten).
      if (mission.visual.type === 'coins' && mission.visual.paid !== null) {
        const price = mission.visual.coins[0] as number;
        const nextTen = Math.min(mission.visual.paid, Math.ceil((price + 1) / 10) * 10);
        if (nextTen < mission.visual.paid) expect(scaffoldAnswer).not.toBe(finalAnswer);
      }
    }
  });
});

describe('v3 world: chapters, surprise, mini-games', () => {
  it('existing 15 necklaces unlock chapters retroactively into the castle', () => {
    const progress = chapterProgress(15);
    expect(progress.chapter.id).toBe('castle');
    expect(progress.unlocked).toBe(4);
    expect(progress.inChapter).toBe(0);
    expect(progress.toNext).toBe(5);
    expect(chapterProgress(0).chapter.id).toBe('garden');
    expect(chapterProgress(4).inChapter).toBe(4);
    expect(chapterProgress(5).chapter.id).toBe('lake');
    expect(chapterProgress(10).chapter.id).toBe('workshop');
    expect(chapterProgress(99).chapter.id).toBe('castle');
    expect(CHAPTERS).toHaveLength(4);
  });

  it('surprise rewards rotate and only ever add', () => {
    expect(new Set(surpriseRewards(30)).size).toBe(3);
    const veteran = veteranState();
    expect(stardustTotal(veteran)).toBe(123);
    const withDust = applySurpriseReward(veteran, 'stardust');
    expect(stardustTotal(withDust)).toBe(128);
    expect(withDust.world.surpriseBoxesOpened).toBe(1);
    const withGolden = applySurpriseReward(veteran, 'golden');
    expect(withGolden.world.goldenPending).toBe(1);
    expect(stardustTotal(withGolden)).toBe(123);
    const withMini = applySurpriseReward(veteran, 'minigame');
    expect(stardustTotal(withMini)).toBe(123);
  });

  it('mini-game bonus pays once per round', () => {
    const veteran = veteranState();
    const once = recordMiniGame(veteran);
    expect(stardustTotal(once)).toBe(125);
    const twice = recordMiniGame(once);
    expect(stardustTotal(twice)).toBe(125);
    expect(twice.world.miniGamesPlayed).toBe(2);
    const nextRound = recordMiniGame({ ...twice, roundsPlayed: twice.roundsPlayed + 1 });
    expect(stardustTotal(nextRound)).toBe(127);
  });
});

describe('v3 per-kind stats and merge safety', () => {
  it('records first-try/helped/durations per kind', () => {
    let state = veteranState();
    state = recordCategoryResult(state, 'addition', false, 5000, 9000, 'two-step');
    state = recordCategoryResult(state, 'subtraction', true, 6000, 20000, 'two-step');
    state = recordCategoryResult(state, 'subtraction', true, 7000, 25000, 'subtraction');
    expect(state.kindStats['two-step']?.firstTry).toBe(1);
    expect(state.kindStats['two-step']?.assisted).toBe(1);
    expect(state.kindStats['two-step']?.durations).toHaveLength(2);
    expect(state.kindStats['subtraction']?.assisted).toBe(1);
    // Stardust only grew by the one true first-try.
    expect(stardustTotal(state)).toBe(124);
  });

  it('old v2 state normalizes with progress preserved', () => {
    const legacy = {
      version: 1,
      current: { id: 'necklace-x', marbles: ['pink', 'gold'], startedAt: 5 },
      completed: Array.from({ length: 15 }, (_, i) => ({
        id: `old-${i}`,
        marbles: Array.from({ length: 10 }, () => 'pink'),
        gemId: 'ruby-heart',
        completedAt: i,
      })),
      focus: 'mixed',
      focusUpdatedAt: 1,
      categories: {
        addition: { level: 7, firstTry: 40, assisted: 8, recent: [], durations: [] },
        subtraction: { level: 3, firstTry: 24, assisted: 12, recent: [], durations: [] },
        multiplication: { level: 7, firstTry: 26, assisted: 4, recent: [], durations: [] },
        logic: { level: 7, firstTry: 33, assisted: 3, recent: [], durations: [] },
      },
      roundsPlayed: 30,
      totalMissions: 150,
      roundsReconciled: true,
      recentSignatures: [],
    };
    const state = normalizeNecklaceState(legacy);
    expect(state.completed).toHaveLength(15);
    expect(state.current.marbles).toEqual(['pink', 'gold']);
    expect(stardustTotal(state)).toBe(123);
    expect(state.categories.subtraction.level).toBe(3);
    expect(state.kindStats).toEqual({});
    expect(state.world.outfit).toBe('violet');
    expect(chapterProgress(state.completed.length).chapter.id).toBe('castle');
  });

  it('merge is idempotent, order-independent and never lowers totals', () => {
    const a = applySurpriseReward(veteranState(), 'stardust');
    a.world.outfit = 'rose';
    a.world.choicesUpdatedAt = 9000;
    a.kindStats = { 'two-step': { firstTry: 3, assisted: 2, durations: [{ at: 1, ms: 9000 }] } };
    const b = veteranState();
    b.world.goldenPending = 1;
    b.world.choicesUpdatedAt = 1000;
    b.kindStats = { 'two-step': { firstTry: 2, assisted: 4, durations: [{ at: 2, ms: 12000 }] } };
    const ab = mergeNecklaceState(a, b);
    const ba = mergeNecklaceState(b, a);
    expect(stardustTotal(ab)).toBe(128);
    expect(ab.world.goldenPending).toBe(1);
    expect(ab.world.outfit).toBe('rose');
    expect(ab.kindStats['two-step']?.firstTry).toBe(3);
    expect(ab.kindStats['two-step']?.assisted).toBe(4);
    expect(ab.kindStats['two-step']?.durations).toHaveLength(2);
    expect(JSON.stringify(ab)).toBe(JSON.stringify(ba));
    const again = mergeNecklaceState(ab, ab);
    expect(stardustTotal(again)).toBe(128);
    expect(again.completed).toHaveLength(15);
  });

  it('completed necklace name/arrangement edits merge by updatedAt', () => {
    const a = veteranState();
    const b = veteranState();
    const edited = { ...(b.completed[0] as NecklaceState['completed'][number]) };
    edited.name = 'Κολιέ της Αυγής';
    edited.marbles = [...edited.marbles].reverse();
    edited.updatedAt = 99999;
    b.completed[0] = edited;
    const merged = mergeNecklaceState(a, b);
    expect(merged.completed.find((c) => c.id === edited.id)?.name).toBe('Κολιέ της Αυγής');
    expect(merged.completed).toHaveLength(15);
  });
});
