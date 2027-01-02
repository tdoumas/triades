import { describe, expect, it } from 'vitest';
import {
  ActiveTimer,
  buildReport,
  closedCaseIds,
  defaultDetectiveState,
  emptyStageStat,
  mergeDetectiveState,
  normalizeDetectiveState,
  rankFor,
  type CaseAttempt,
  type DetectiveState,
} from './engine';
import { evaluateExpression } from './detectiveGame';

function attempt(id: string, caseId: string, finishedAt: number): CaseAttempt {
  const stages = {
    unknown: { ...emptyStageStat(), done: 3, firstTry: 3 },
    data: { ...emptyStageStat(), done: 3, firstTry: 2, mistakes: 1 },
    plan: { ...emptyStageStat(), done: 3, firstTry: 1, mistakes: 2, hints: 2 },
    solve: { ...emptyStageStat(), done: 3, firstTry: 3 },
    check: { ...emptyStageStat(), done: 3, firstTry: 2, hints: 1 },
  };
  return {
    id,
    caseId,
    finishedAt,
    activeMs: 420_000,
    totalMs: 600_000,
    hints: 3,
    mistakes: [
      {
        caseId,
        clueId: 'c1',
        stage: 'plan',
        category: 'equation',
        chosen: '2□ = 27',
        at: finishedAt,
      },
    ],
    stages,
    categories: { equation: { ...emptyStageStat(), done: 3, firstTry: 1, mistakes: 2, hints: 2 } },
    cluesSolved: ['c1', 'c2', 'c3'],
  };
}

describe('detective state', () => {
  it('defaults safely for missing/corrupt state', () => {
    expect(normalizeDetectiveState(undefined)).toEqual(defaultDetectiveState());
    expect(normalizeDetectiveState('junk')).toEqual(defaultDetectiveState());
    expect(normalizeDetectiveState({ history: 'nope', avatar: 42 }).history).toEqual([]);
  });

  it('keeps valid history and drops malformed attempts', () => {
    const state = normalizeDetectiveState({
      history: [attempt('a1', 'case-1', 100), { id: 5 }, null],
      avatar: { name: '  Δοκιμή  ', hair: 'bun', hairColor: '#000000' },
    });
    expect(state.history).toHaveLength(1);
    expect(state.avatar.name).toBe('Δοκιμή');
    expect(state.avatar.hair).toBe('bun');
    // Unknown colour falls back to a palette colour.
    expect(state.avatar.hairColor).not.toBe('#000000');
  });

  it('merge is idempotent, order-independent and never loses attempts', () => {
    const a: DetectiveState = {
      ...defaultDetectiveState(),
      history: [attempt('a1', 'case-1', 100)],
      avatar: { ...defaultDetectiveState().avatar, name: 'Α', updatedAt: 10 },
    };
    const b: DetectiveState = {
      ...defaultDetectiveState(),
      history: [attempt('a1', 'case-1', 100), attempt('a2', 'case-2', 200)],
      avatar: { ...defaultDetectiveState().avatar, name: 'Β', updatedAt: 20 },
      musicOn: false,
      musicUpdatedAt: 30,
    };
    const ab = mergeDetectiveState(a, b);
    const ba = mergeDetectiveState(b, a);
    expect(ab.history.map((h) => h.id)).toEqual(['a1', 'a2']);
    expect(ba.history.map((h) => h.id)).toEqual(['a1', 'a2']);
    expect(ab.avatar.name).toBe('Β');
    expect(ab.musicOn).toBe(false);
    expect(mergeDetectiveState(ab, ab).history).toHaveLength(2);
    expect(closedCaseIds(ab)).toEqual(['case-1', 'case-2']);
  });

  it('rank rises with distinct closed cases', () => {
    expect(rankFor(0).title).toContain('Βοηθός');
    expect(rankFor(1).title).toBe('Ντετέκτιβ');
    expect(rankFor(6).title).toContain('Θρύλος');
    expect(rankFor(99).title).toContain('Θρύλος');
  });

  it('report aggregates stages, categories, mistakes and median time', () => {
    const state: DetectiveState = {
      ...defaultDetectiveState(),
      history: [attempt('a1', 'case-1', 100), attempt('a2', 'case-1', 200)],
    };
    const report = buildReport(state);
    expect(report.closedCases).toBe(1);
    expect(report.attempts).toBe(2);
    expect(report.stages.plan.done).toBe(6);
    expect(report.stages.plan.firstTry).toBe(2);
    expect(report.categories[0]?.category).toBe('equation');
    expect(report.commonMistakes[0]?.count).toBe(2);
    expect(report.medianActiveMs).toBe(420_000);
    expect(report.totalHints).toBe(6);
  });
});

describe('invisible active time', () => {
  it('excludes hidden time and gaps over 60 seconds', () => {
    let now = 0;
    const timer = new ActiveTimer(() => now);
    timer.start();
    now = 30_000;
    timer.interact(); // +30s
    now = 30_000 + 180_000; // 3 minutes silent thinking / away
    timer.interact(); // only 60s of the gap counts
    timer.setHidden(true);
    now += 300_000; // hidden: excluded entirely
    timer.setHidden(false);
    now += 20_000;
    const result = timer.finish(); // +20s
    expect(result.activeMs).toBe(30_000 + 60_000 + 20_000);
    expect(result.totalMs).toBe(530_000);
    expect(result.interactions).toBe(2);
  });

  it('finish without start is zero', () => {
    expect(new ActiveTimer(() => 0).finish().activeMs).toBe(0);
  });
});

describe('calculator evaluator', () => {
  it('respects operator precedence and Greek symbols', () => {
    expect(evaluateExpression('2+3×4')).toBe(14);
    expect(evaluateExpression('20÷4−1,5')).toBe(3.5);
    expect(evaluateExpression('7×8')).toBe(56);
  });
  it('rejects junk and division by zero', () => {
    expect(evaluateExpression('alert(1)')).toBeNull();
    expect(evaluateExpression('5÷0')).toBeNull();
    expect(evaluateExpression('')).toBeNull();
    expect(evaluateExpression('3++4')).toBeNull();
  });
});
