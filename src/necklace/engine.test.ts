import { describe, expect, it } from 'vitest';
import {
  MAX_LEVEL,
  NECKLACE_SIZE,
  RARE_GEMS,
  categoryStruggle,
  defaultNecklaceState,
  dropMarble,
  generateMission,
  generateRound,
  mergeNecklaceState,
  nextGem,
  normalizeNecklaceState,
  recordCategoryResult,
  roundPlan,
  surpriseMarble,
  type MissionSlot,
  type NecklaceState,
} from './engine';

/** Deterministic RNG for generation sweeps. */
function seeded(seed: number): () => number {
  let value = seed >>> 0;
  return () => {
    value = (value * 1664525 + 1013904223) >>> 0;
    return value / 4294967296;
  };
}

function stateAtLevel(level: number): NecklaceState {
  const state = defaultNecklaceState();
  for (const category of Object.values(state.categories)) category.level = level;
  return state;
}

describe('mission generation', () => {
  const slots: MissionSlot[] = ['addition', 'subtraction', 'multiplication', 'logic', 'mixed'];

  it('always offers a valid correct option with distinct distractors', () => {
    for (const level of [1, 2, 3, 4, 5]) {
      const state = stateAtLevel(level);
      for (const slot of slots) {
        const rng = seeded(level * 1000 + slot.length * 77);
        for (let i = 0; i < 300; i++) {
          const mission = generateMission(slot, state, rng);
          expect(mission.options.length).toBeGreaterThanOrEqual(2);
          expect(mission.correctIndex).toBeGreaterThanOrEqual(0);
          expect(mission.correctIndex).toBeLessThan(mission.options.length);
          const values = mission.options
            .map((option) => option.value)
            .filter((value) => value !== null);
          expect(new Set(values).size).toBe(values.length);
          for (const value of values) {
            expect(value).toBeGreaterThanOrEqual(0);
            expect(value).toBeLessThanOrEqual(100);
          }
          expect(mission.prompt.length).toBeGreaterThan(0);
          expect(mission.spoken.length).toBeGreaterThan(0);
          expect(mission.hint.length).toBeGreaterThan(0);
          expect(mission.step.length).toBeGreaterThan(0);
        }
      }
    }
  });

  it('addition and subtraction stay within 100 and are arithmetically right', () => {
    for (const level of [1, 2, 3, 4, 5]) {
      const rng = seeded(500 + level);
      const state = stateAtLevel(level);
      for (let i = 0; i < 300; i++) {
        const add = generateMission('addition', state, rng);
        if (add.visual.type === 'operation') {
          expect(add.visual.a + add.visual.b).toBeLessThanOrEqual(100);
          expect(add.options[add.correctIndex]?.value).toBe(add.visual.a + add.visual.b);
        }
        const sub = generateMission('subtraction', state, rng);
        if (sub.visual.type === 'operation') {
          expect(sub.visual.a).toBeLessThanOrEqual(100);
          expect(sub.visual.b).toBeLessThan(sub.visual.a);
          expect(sub.options[sub.correctIndex]?.value).toBe(sub.visual.a - sub.visual.b);
        }
      }
    }
  });

  it('multiplication starts with 2/5/10 visual groups, then 3/4', () => {
    const rng = seeded(42);
    for (let i = 0; i < 200; i++) {
      const mission = generateMission('multiplication', stateAtLevel(1), rng);
      expect(mission.visual.type).toBe('array');
      if (mission.visual.type === 'array') {
        expect([2, 5, 10]).toContain(mission.visual.cols);
        expect(mission.visual.bare).toBe(false);
        expect(mission.options[mission.correctIndex]?.value).toBe(
          mission.visual.rows * mission.visual.cols,
        );
      }
    }
    for (let i = 0; i < 200; i++) {
      const mission = generateMission('multiplication', stateAtLevel(3), rng);
      if (mission.visual.type === 'array') {
        expect([3, 4]).toContain(mission.visual.cols);
      }
    }
  });

  it('pattern missions continue the repeating unit (not colour alone)', () => {
    const rng = seeded(7);
    let checked = 0;
    for (let i = 0; i < 400 && checked < 60; i++) {
      const mission = generateMission('logic', stateAtLevel(3), rng);
      if (mission.kind !== 'pattern' || mission.visual.type !== 'pattern') continue;
      checked++;
      const items = mission.visual.items;
      const correct = mission.options[mission.correctIndex]?.item;
      expect(correct).not.toBeNull();
      // Unit length 3 at level 3: item i equals item i-3, answer equals items[shown-3].
      expect(correct).toEqual(items[items.length - 3]);
      const keys = mission.options.map(
        (option) => `${option.item?.color}-${option.item?.shape}-${option.item?.size}`,
      );
      expect(new Set(keys).size).toBe(keys.length);
    }
    expect(checked).toBeGreaterThan(20);
  });

  it('odd-one-out has exactly one different item, at the correct index', () => {
    const rng = seeded(11);
    let checked = 0;
    for (let i = 0; i < 400 && checked < 60; i++) {
      const mission = generateMission('logic', stateAtLevel(4), rng);
      if (mission.kind !== 'odd-one' || mission.visual.type !== 'odd') continue;
      checked++;
      const key = (item: (typeof mission.visual.items)[number]) =>
        `${item.color}-${item.shape}-${item.size}`;
      const keys = mission.visual.items.map(key);
      const oddKey = keys[mission.correctIndex];
      expect(keys.filter((entry) => entry === oddKey)).toHaveLength(1);
    }
    expect(checked).toBeGreaterThan(20);
  });

  it('round plans follow the recipe and the parent focus', () => {
    const count = (plan: MissionSlot[], slot: MissionSlot) =>
      plan.filter((entry) => entry === slot).length;
    const mixed = roundPlan('mixed', seeded(1));
    expect(mixed).toHaveLength(5);
    expect(count(mixed, 'addition')).toBe(1);
    expect(count(mixed, 'subtraction')).toBe(1);
    expect(count(mixed, 'multiplication')).toBe(1);
    expect(count(mixed, 'logic')).toBe(1);
    expect(count(mixed, 'mixed')).toBe(1);
    expect(count(roundPlan('multiplication', seeded(2)), 'multiplication')).toBe(3);
    expect(count(roundPlan('logic', seeded(3)), 'logic')).toBe(3);
    const addsub = roundPlan('addsub', seeded(4));
    expect(count(addsub, 'addition') + count(addsub, 'subtraction')).toBe(3);
    const round = generateRound(defaultNecklaceState(), seeded(5));
    expect(round).toHaveLength(5);
  });

  it('surprise marbles favour purple/pink/turquoise', () => {
    const rng = seeded(99);
    let main = 0;
    for (let i = 0; i < 2000; i++) {
      const marble = surpriseMarble(rng);
      if (['purple', 'pink', 'turquoise'].includes(marble)) main++;
    }
    expect(main / 2000).toBeGreaterThan(0.6);
    expect(main / 2000).toBeLessThan(0.76);
  });
});

describe('adaptive difficulty', () => {
  it('rises after three first-try successes, falls after three helped', () => {
    let state = defaultNecklaceState();
    for (let i = 0; i < 3; i++) {
      state = recordCategoryResult(state, 'addition', false, 1000 + i);
    }
    expect(state.categories.addition.level).toBe(2);
    expect(state.categories.addition.firstTry).toBe(3);
    for (let i = 0; i < 3; i++) {
      state = recordCategoryResult(state, 'addition', true, 2000 + i);
    }
    expect(state.categories.addition.level).toBe(1);
    expect(state.categories.addition.assisted).toBe(3);
    // Never below level 1, never above max.
    for (let i = 0; i < 6; i++) {
      state = recordCategoryResult(state, 'addition', true, 3000 + i);
    }
    expect(state.categories.addition.level).toBe(1);
    for (let i = 0; i < 30; i++) {
      state = recordCategoryResult(state, 'addition', false, 4000 + i);
    }
    expect(state.categories.addition.level).toBe(MAX_LEVEL);
    expect(state.totalMissions).toBe(42);
  });

  it('mixed results keep the level; struggle flag reflects recent help', () => {
    let state = stateAtLevel(3);
    state = recordCategoryResult(state, 'logic', false, 1);
    state = recordCategoryResult(state, 'logic', true, 2);
    state = recordCategoryResult(state, 'logic', false, 3);
    expect(state.categories.logic.level).toBe(3);
    expect(categoryStruggle(state.categories.logic)).toBe('steady');
    expect(categoryStruggle(defaultNecklaceState().categories.logic)).toBe('new');
    state = recordCategoryResult(state, 'logic', true, 4);
    state = recordCategoryResult(state, 'logic', true, 5);
    state = recordCategoryResult(state, 'logic', true, 6);
    // Three helped in a row dropped the level and reset the window.
    expect(state.categories.logic.level).toBe(2);
  });
});

describe('necklace completion and collection', () => {
  it('completes at 10 marbles with the next rare gem, then restarts', () => {
    let state = defaultNecklaceState();
    let completed = null;
    for (let i = 0; i < NECKLACE_SIZE; i++) {
      const result = dropMarble(state, 'purple', 100 + i, 'necklace-2');
      state = result.state;
      completed = result.completedNecklace;
    }
    expect(completed).not.toBeNull();
    expect(completed?.marbles).toHaveLength(NECKLACE_SIZE);
    expect(completed?.gemId).toBe(RARE_GEMS[0]?.id);
    expect(state.completed).toHaveLength(1);
    expect(state.current.marbles).toHaveLength(0);
    expect(state.current.id).toBe('necklace-2');
    expect(nextGem(state.completed.length).id).toBe(RARE_GEMS[1]?.id);
    expect(nextGem(0).id).not.toBe(nextGem(1).id);
  });
});

describe('state normalization and merge', () => {
  it('defaults safely for missing or corrupt state', () => {
    expect(normalizeNecklaceState(null)).toEqual(defaultNecklaceState());
    expect(normalizeNecklaceState('junk')).toEqual(defaultNecklaceState());
    const partial = normalizeNecklaceState({
      current: { id: 'x', marbles: ['purple', 'bogus', 'pink'] },
      focus: 'nonsense',
      categories: { addition: { level: 99, firstTry: 4 } },
    });
    expect(partial.current.marbles).toEqual(['purple', 'pink']);
    expect(partial.focus).toBe('mixed');
    expect(partial.categories.addition.level).toBe(MAX_LEVEL);
    expect(partial.categories.addition.firstTry).toBe(4);
    expect(partial.categories.logic.level).toBe(1);
  });

  it('merge unions completed necklaces and keeps furthest current progress', () => {
    let a = defaultNecklaceState();
    for (let i = 0; i < NECKLACE_SIZE; i++) {
      a = dropMarble(a, 'pink', 100 + i, 'necklace-a2').state;
    }
    a = dropMarble(a, 'purple', 200, 'unused').state;
    a = dropMarble(a, 'purple', 201, 'unused').state;
    let b = defaultNecklaceState();
    b.current = { id: 'necklace-start', marbles: ['turquoise', 'turquoise', 'turquoise'], startedAt: 0, clasp: 'gold', theme: 'classic' };
    b = recordCategoryResult(b, 'logic', false, 500);
    const merged = mergeNecklaceState(a, b);
    expect(merged.completed).toHaveLength(1);
    // a's current (2 marbles on the new necklace) vs b's stale start (3 on
    // the already-completed necklace): completed id is excluded, a wins.
    expect(merged.current.id).toBe('necklace-a2');
    expect(merged.current.marbles).toHaveLength(2);
    expect(merged.categories.logic.firstTry).toBe(1);
    // Idempotent and order-independent.
    expect(mergeNecklaceState(merged, merged)).toEqual(merged);
    expect(mergeNecklaceState(b, a)).toEqual(merged);
  });

  it('merge keeps the longer string for the same necklace and latest focus', () => {
    const a = defaultNecklaceState();
    a.current.marbles = ['purple', 'pink'];
    a.focus = 'mixed';
    a.focusUpdatedAt = 100;
    const b = defaultNecklaceState();
    b.current.marbles = ['purple', 'pink', 'turquoise', 'gold'];
    b.focus = 'multiplication';
    b.focusUpdatedAt = 200;
    const merged = mergeNecklaceState(a, b);
    expect(merged.current.marbles).toHaveLength(4);
    expect(merged.focus).toBe('multiplication');
    expect(mergeNecklaceState(b, a).focus).toBe('multiplication');
    // Stats counters take the max, never double-count on re-merge.
    const c = recordCategoryResult(defaultNecklaceState(), 'addition', false, 1);
    const mergedStats = mergeNecklaceState(c, c);
    expect(mergedStats.categories.addition.firstTry).toBe(1);
    expect(mergedStats.totalMissions).toBe(1);
  });
});
