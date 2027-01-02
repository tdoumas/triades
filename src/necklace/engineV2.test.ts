import { describe, expect, it } from 'vitest';
import {
  MAX_LEVEL,
  STARDUST_MILESTONES,
  collectionFrameClass,
  defaultNecklaceState,
  generateMission,
  generateRound,
  medianDurationSeconds,
  mergeNecklaceState,
  nextMilestone,
  normalizeNecklaceState,
  recordCategoryResult,
  recordRoundSignatures,
  stardustTotal,
  unlockedMilestones,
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

function stateAtLevel(level: number): NecklaceState {
  const state = defaultNecklaceState();
  for (const category of Object.values(state.categories)) category.level = level;
  return state;
}

const SLOTS: MissionSlot[] = ['addition', 'subtraction', 'multiplication', 'logic', 'mixed'];

function correctValue(mission: Mission): number | null {
  return mission.options[mission.correctIndex]?.value ?? null;
}

describe('v2 generation sweeps', () => {
  it('levels 1-7 always offer valid, distinct options', () => {
    for (let level = 1; level <= MAX_LEVEL; level++) {
      for (const slot of SLOTS) {
        const rng = seeded(level * 7919 + slot.length * 131);
        for (let i = 0; i < 400; i++) {
          const mission = generateMission(slot, stateAtLevel(level), rng);
          expect(mission.options.length).toBeGreaterThanOrEqual(2);
          expect(mission.correctIndex).toBeGreaterThanOrEqual(0);
          expect(mission.correctIndex).toBeLessThan(mission.options.length);
          const labels = mission.options.map((o) =>
            o.item ? `${o.item.color}-${o.item.shape}-${o.item.size}` : o.label,
          );
          // Odd-one-out options intentionally repeat the same item.
          if (mission.kind !== 'odd-one') {
            expect(new Set(labels).size).toBe(labels.length);
          }
          for (const option of mission.options) {
            if (option.value !== null) {
              expect(option.value).toBeGreaterThanOrEqual(0);
              expect(option.value).toBeLessThanOrEqual(100);
            }
          }
          expect(mission.signature).toContain(mission.kind);
          expect(mission.hint.length).toBeGreaterThan(0);
          expect(mission.step.length).toBeGreaterThan(0);
          expect(mission.spoken.length).toBeGreaterThan(0);
        }
      }
    }
  });

  it('new kinds appear at levels 5-7 across slots', () => {
    const kinds = new Set<string>();
    for (const level of [5, 6, 7]) {
      for (const slot of SLOTS) {
        const rng = seeded(level * 104729 + slot.length);
        for (let i = 0; i < 600; i++) {
          kinds.add(generateMission(slot, stateAtLevel(level), rng).kind);
        }
      }
    }
    for (const kind of [
      'missing-position', 'true-false', 'place-value', 'number-line', 'coins',
      'two-step', 'pairs-100', 'doubles', 'sharing', 'multiples',
      'growing-pattern', 'matrix', 'order-numbers', 'balance', 'odd-rule', 'memory',
    ]) {
      expect(kinds.has(kind), `kind ${kind}`).toBe(true);
    }
  });

  it('new arithmetic kinds are arithmetically correct', () => {
    const checked = new Set<string>();
    for (const level of [5, 6, 7]) {
      for (const slot of SLOTS) {
        const rng = seeded(level * 31337 + slot.length * 17);
        for (let i = 0; i < 800; i++) {
          const m = generateMission(slot, stateAtLevel(level), rng);
          const v = m.visual;
          const answer = correctValue(m);
          if (m.kind === 'missing-position' && v.type === 'equation' && answer !== null) {
            const filled = v.text.replace('?', String(answer)).replace('−', '-');
            const [lhs, rhs] = filled.split('=').map((part) => part.trim());
            const nums = (lhs as string).match(/\d+/g)?.map(Number) ?? [];
            const value = (lhs as string).includes('+')
              ? (nums[0] as number) + (nums[1] as number)
              : (nums[0] as number) - (nums[1] as number);
            expect(value).toBe(Number(rhs));
            checked.add(m.kind);
          } else if (m.kind === 'true-false' && v.type === 'equation') {
            const nums = v.text.match(/\d+/g)?.map(Number) ?? [];
            const truth = v.text.includes('+')
              ? (nums[0] as number) + (nums[1] as number)
              : (nums[0] as number) - (nums[1] as number);
            expect(answer).toBe(truth === nums[2] ? 1 : 0);
            checked.add(m.kind);
          } else if (m.kind === 'number-line' && v.type === 'number-line') {
            expect(answer).toBe(v.start + v.jump);
            expect(answer).toBeGreaterThanOrEqual(0);
            expect(answer).toBeLessThanOrEqual(100);
            checked.add(m.kind);
          } else if (m.kind === 'coins' && v.type === 'coins') {
            const expected =
              v.paid !== null
                ? v.paid - (v.coins[0] as number)
                : v.coins.reduce((sum, coin) => sum + coin, 0);
            expect(answer).toBe(expected);
            checked.add(m.kind);
          } else if (m.kind === 'two-step' && v.type === 'jar' && m.scaffold) {
            // v3: stage 1 (scaffold) is the intermediate result, the
            // final prompt continues from it.
            const mid = Number(m.scaffold.options[m.scaffold.correctIndex]?.label);
            const value = v.op === '+' ? mid + v.delta : mid - v.delta;
            expect(v.total).toBe(mid);
            expect(answer).toBe(value);
            checked.add(m.kind);
          } else if (m.kind === 'pairs-100') {
            const label = m.options[m.correctIndex]?.label ?? '';
            const nums = label.match(/\d+/g)?.map(Number) ?? [];
            expect((nums[0] as number) + (nums[1] as number)).toBe(100);
            for (const option of m.options) {
              if (option.label === label) continue;
              const other = option.label.match(/\d+/g)?.map(Number) ?? [];
              expect((other[0] as number) + (other[1] as number)).not.toBe(100);
            }
            checked.add(m.kind);
          } else if (m.kind === 'sharing' && v.type === 'sharing') {
            expect(answer).not.toBeNull();
            expect(v.groups * (answer as number)).toBe(v.total);
            checked.add(m.kind);
          } else if (m.kind === 'place-value' && v.type === 'place-value') {
            expect([Math.floor(v.n / 10), v.n % 10, v.n]).toContain(answer);
            checked.add(m.kind);
          } else if (m.kind === 'doubles' && v.type === 'operation') {
            expect(Math.abs(v.a - v.b)).toBeLessThanOrEqual(1);
            expect(answer).toBe(v.a + v.b);
            checked.add(m.kind);
          }
        }
      }
    }
    expect(checked.size).toBe(9);
  });

  it('new logic kinds follow their rule', () => {
    const checked = new Set<string>();
    for (const level of [5, 6, 7]) {
      const rng = seeded(level * 65599);
      for (let i = 0; i < 1500; i++) {
        const m = generateMission('logic', stateAtLevel(level), rng);
        const v = m.visual;
        if (m.kind === 'growing-pattern' && v.type === 'growing') {
          const diff = (v.groups[1] as number) - (v.groups[0] as number);
          expect((v.groups[2] as number) - (v.groups[1] as number)).toBe(diff);
          expect(correctValue(m)).toBe((v.groups[2] as number) + diff);
          checked.add(m.kind);
        } else if (m.kind === 'matrix' && v.type === 'matrix') {
          const size = v.size;
          const correct = m.options[m.correctIndex]?.item;
          // Shape matches the last row, colour matches the last column.
          const rowShape = v.cells[(size - 1) * size]?.shape;
          const colColor = v.cells[size - 1]?.color;
          expect(correct?.shape).toBe(rowShape);
          expect(correct?.color).toBe(colColor);
          checked.add(m.kind);
        } else if (m.kind === 'order-numbers' && v.type === 'order') {
          const label = m.options[m.correctIndex]?.label ?? '';
          const nums = label.match(/\d+/g)?.map(Number) ?? [];
          expect([...nums].sort((x, y) => x - y)).toEqual([...v.values].sort((x, y) => x - y));
          const ascending = label.includes('<');
          expect(nums).toEqual([...nums].sort((x, y) => (ascending ? x - y : y - x)));
          checked.add(m.kind);
        } else if (m.kind === 'balance' && v.type === 'balance') {
          const label = m.options[m.correctIndex]?.label ?? '';
          const expected =
            v.left === v.right ? 'Ίσα' : v.left > v.right ? 'Αριστερά' : 'Δεξιά';
          expect(label).toBe(expected);
          checked.add(m.kind);
        } else if (m.kind === 'odd-rule' && v.type === 'odd-numbers') {
          const odd = v.values[m.correctIndex] as number;
          const rest = v.values.filter((_, index) => index !== m.correctIndex);
          const rules = [
            (n: number) => n % 2 === 0,
            (n: number) => n % 2 === 1,
            (n: number) => n > 50,
            (n: number) => n < 50,
          ];
          expect(rules.some((rule) => rest.every(rule) && !rule(odd))).toBe(true);
          checked.add(m.kind);
        } else if (m.kind === 'memory' && v.type === 'memory') {
          const key = (item: { color: string; shape: string }) => `${item.color}-${item.shape}`;
          const seen = new Set(v.items.map(key));
          const correct = m.options[m.correctIndex]?.item;
          expect(correct).not.toBeNull();
          expect(seen.has(key(correct as { color: string; shape: string }))).toBe(true);
          for (const option of m.options) {
            if (option.item && option !== m.options[m.correctIndex]) {
              expect(seen.has(key(option.item))).toBe(false);
            }
          }
          checked.add(m.kind);
        } else if (m.kind === 'symmetry' && v.type === 'symmetry') {
          const missingAt = v.right.findIndex((item) => item === null);
          expect(missingAt).toBeGreaterThanOrEqual(0);
          const mirror = [...v.left].reverse()[missingAt];
          expect(m.options[m.correctIndex]?.item).toEqual(mirror);
          checked.add(m.kind);
        }
      }
    }
    expect(checked.size).toBe(7);
  });

  it('tables 6-9 arrive visually at levels 6-7', () => {
    const seen6 = new Set<number>();
    const rng6 = seeded(606);
    for (let i = 0; i < 600; i++) {
      const m = generateMission('multiplication', stateAtLevel(6), rng6);
      if (m.visual.type === 'array') {
        seen6.add(m.visual.cols);
        if (m.visual.cols >= 6) expect(m.visual.bare).toBe(false);
        expect(m.visual.cols).toBeLessThanOrEqual(7);
      }
    }
    expect(seen6.has(6)).toBe(true);
    expect(seen6.has(7)).toBe(true);
    const seen7 = new Set<number>();
    const rng7 = seeded(707);
    for (let i = 0; i < 800; i++) {
      const m = generateMission('multiplication', stateAtLevel(7), rng7);
      if (m.visual.type === 'array') {
        seen7.add(m.visual.cols);
        if (m.visual.cols >= 8) expect(m.visual.bare).toBe(false);
      }
    }
    expect(seen7.has(8)).toBe(true);
    expect(seen7.has(9)).toBe(true);
  });
});

describe('anti-repetition', () => {
  it('avoids recent signatures and same kind twice in a row', () => {
    let state = stateAtLevel(6);
    const rng = seeded(2027);
    let previousKinds: string[] = [];
    for (let round = 0; round < 12; round++) {
      const missions = generateRound(state, rng);
      const sigs = missions.map((m) => m.signature);
      expect(new Set(sigs).size).toBe(sigs.length);
      for (const sig of sigs) {
        expect(state.recentSignatures.some((entry) => entry.sig === sig)).toBe(false);
      }
      for (let i = 1; i < missions.length; i++) {
        expect(missions[i]?.kind).not.toBe(missions[i - 1]?.kind);
      }
      if (previousKinds.length) {
        expect(missions[0]?.kind).not.toBe(previousKinds[previousKinds.length - 1]);
      }
      previousKinds = missions.map((m) => m.kind);
      state = recordRoundSignatures(state, missions, 10_000 + round * 100);
      expect(state.recentSignatures.length).toBeLessThanOrEqual(30);
    }
  });

  it('signatures merge as a bounded union', () => {
    const a = recordRoundSignatures(stateAtLevel(5), generateRound(stateAtLevel(5), seeded(1)), 1000);
    const b = recordRoundSignatures(stateAtLevel(5), generateRound(stateAtLevel(5), seeded(2)), 2000);
    const merged = mergeNecklaceState(a, b);
    expect(merged.recentSignatures.length).toBe(10);
    expect(mergeNecklaceState(b, a).recentSignatures).toEqual(merged.recentSignatures);
    expect(mergeNecklaceState(merged, merged).recentSignatures).toEqual(merged.recentSignatures);
  });
});

describe('stardust', () => {
  it('earns on first-try only, never subtracts, unlocks milestones', () => {
    let state = defaultNecklaceState();
    expect(stardustTotal(state)).toBe(0);
    state = recordCategoryResult(state, 'addition', false, 1);
    state = recordCategoryResult(state, 'logic', true, 2);
    expect(stardustTotal(state)).toBe(1);
    // Retroactive: pre-v2 first-try counters already count.
    const legacy = normalizeNecklaceState({
      categories: {
        addition: { level: 5, firstTry: 19, assisted: 5 },
        subtraction: { level: 4, firstTry: 13, assisted: 3 },
        multiplication: { level: 5, firstTry: 13, assisted: 1 },
        logic: { level: 5, firstTry: 15, assisted: 1 },
      },
      roundsPlayed: 10,
      totalMissions: 70,
    });
    expect(stardustTotal(legacy)).toBe(60);
    expect(unlockedMilestones(60).map((m) => m.at)).toEqual([25, 60]);
    expect(nextMilestone(60)?.at).toBe(120);
    expect(collectionFrameClass(60)).toBe('nk-frame-turquoise');
    expect(collectionFrameClass(0)).toBe('');
    expect(STARDUST_MILESTONES.length).toBeGreaterThanOrEqual(4);
    // Merge never takes stardust away.
    const merged = mergeNecklaceState(legacy, defaultNecklaceState());
    expect(stardustTotal(merged)).toBe(60);
    expect(stardustTotal(mergeNecklaceState(merged, merged))).toBe(60);
  });
});

describe('invisible response time', () => {
  it('records plausible durations, filters absurd ones, median for parent', () => {
    let state = defaultNecklaceState();
    state = recordCategoryResult(state, 'addition', false, 1000, 4000);
    state = recordCategoryResult(state, 'addition', false, 2000, 6000);
    state = recordCategoryResult(state, 'addition', true, 3000, 5000);
    state = recordCategoryResult(state, 'addition', false, 4000, 999_999);
    state = recordCategoryResult(state, 'addition', false, 5000, 50);
    expect(state.categories.addition.durations).toHaveLength(3);
    expect(medianDurationSeconds(state.categories.addition)).toBe(5);
    expect(medianDurationSeconds(state.categories.logic)).toBeNull();
    const other = recordCategoryResult(defaultNecklaceState(), 'addition', false, 6000, 9000);
    const merged = mergeNecklaceState(state, other);
    expect(merged.categories.addition.durations).toHaveLength(4);
    expect(mergeNecklaceState(other, state).categories.addition.durations).toEqual(
      merged.categories.addition.durations,
    );
  });
});

describe('rounds counter and old state', () => {
  it('reconciles the pre-v2 undercount once, then stays exact', () => {
    const legacy = normalizeNecklaceState({ roundsPlayed: 10, totalMissions: 70 });
    expect(legacy.roundsPlayed).toBe(14);
    expect(legacy.roundsReconciled).toBe(true);
    // After reconciliation, partial-round missions must not inflate it.
    const later = normalizeNecklaceState({
      roundsPlayed: 14,
      totalMissions: 73,
      roundsReconciled: true,
    });
    expect(later.roundsPlayed).toBe(14);
  });

  it('old level-5 state without v2 fields normalizes safely', () => {
    const old = normalizeNecklaceState({
      version: 1,
      current: { id: 'n1', marbles: ['purple', 'pink'], startedAt: 5, clasp: 'gold', theme: 'classic' },
      completed: [
        { id: 'n0', marbles: Array(10).fill('pink'), gemId: 'rose-heart', completedAt: 9 },
      ],
      focus: 'mixed',
      categories: { addition: { level: 5, firstTry: 19, assisted: 5, recent: [] } },
      roundsPlayed: 2,
      totalMissions: 12,
    });
    expect(old.categories.addition.level).toBe(5);
    expect(old.categories.addition.durations).toEqual([]);
    expect(old.recentSignatures).toEqual([]);
    expect(old.completed).toHaveLength(1);
    expect(old.current.marbles).toHaveLength(2);
  });

  it('levels rise 5→6→7 and fall back with helped streaks', () => {
    let state = stateAtLevel(5);
    for (let i = 0; i < 3; i++) state = recordCategoryResult(state, 'logic', false, 100 + i);
    expect(state.categories.logic.level).toBe(6);
    for (let i = 0; i < 3; i++) state = recordCategoryResult(state, 'logic', false, 200 + i);
    expect(state.categories.logic.level).toBe(7);
    for (let i = 0; i < 3; i++) state = recordCategoryResult(state, 'logic', false, 300 + i);
    expect(state.categories.logic.level).toBe(MAX_LEVEL);
    for (let i = 0; i < 3; i++) state = recordCategoryResult(state, 'logic', true, 400 + i);
    expect(state.categories.logic.level).toBe(6);
  });
});
