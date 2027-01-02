import { describe, expect, it } from 'vitest';
import {
  ActiveTimer,
  buildReport,
  closedCaseIds,
  defaultCurrent,
  defaultDetectiveState,
  emptyStageStat,
  mergeDetectiveState,
  normalizeCurrent,
  normalizeDetectiveState,
  rankFor,
  type CaseAttempt,
  type DetectiveCurrent,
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

describe('autosaved half-finished case', () => {
  function richCurrent(): DetectiveCurrent {
    const current = defaultCurrent('case-3', 2, 123_456);
    current.view = 'clue';
    current.stage = 'plan';
    current.dataSelected = ['d1', 'd3'];
    current.input = '12,5';
    current.planDone = false;
    current.combined = true;
    current.hintLevel = 2;
    current.stageMistakes = 1;
    current.stageHints = 2;
    current.attemptStages.unknown = { done: 3, firstTry: 2, mistakes: 1, hints: 0 };
    current.attemptStages.data = { done: 3, firstTry: 3, mistakes: 0, hints: 0 };
    current.attemptCategories = {
      equation: { done: 2, firstTry: 1, mistakes: 1, hints: 2 },
    };
    current.attemptMistakes = [
      {
        caseId: 'case-3',
        clueId: 'c2',
        stage: 'plan',
        category: 'equation',
        chosen: '2□ = 27',
        at: 999,
      },
    ];
    current.attemptHints = 2;
    current.cluesSolved = ['c1', 'c2'];
    current.conclusionSel = { who: 'kara', where: 'stage' };
    current.evidenceSel = ['ev1', 'ev4'];
    current.scratch = { c3: { note: 'σκέψη', drawing: 'data:image/png;base64,AAAA' } };
    current.activeMs = 240_000;
    current.totalMs = 300_000;
    return current;
  }

  it('round-trips stage, selections, stats, scratch and time whole', () => {
    const current = richCurrent();
    const restored = normalizeDetectiveState({
      ...defaultDetectiveState(),
      current: JSON.parse(JSON.stringify(current)) as unknown,
    }).current;
    expect(restored).toEqual(current);
  });

  it('upgrades the old {caseId, clueIndex} save safely', () => {
    const restored = normalizeCurrent({ caseId: 'case-2', clueIndex: 3, updatedAt: 42 });
    expect(restored).toMatchObject({
      caseId: 'case-2',
      clueIndex: 3,
      updatedAt: 42,
      view: 'intro',
      stage: 'unknown',
      dataSelected: [],
      input: '',
      attemptHints: 0,
      cluesSolved: [],
      activeMs: 0,
    });
    expect(normalizeCurrent(null)).toBeNull();
    expect(normalizeCurrent({ clueIndex: 2 })).toBeNull();
    expect(normalizeCurrent('junk')).toBeNull();
  });

  it('caps and sanitizes corrupt autosave fields', () => {
    const restored = normalizeCurrent({
      caseId: 'case-1',
      clueIndex: 99,
      view: 'nope',
      stage: 'nope',
      hintLevel: 99,
      input: '123456789012345',
      dataSelected: ['a', 'a', 5, 'b'],
      scratch: {
        c1: { note: 'x'.repeat(900), drawing: 'javascript:alert(1)' },
        c2: { note: '', drawing: `data:image/png;base64,${'A'.repeat(500_000)}` },
      },
    });
    expect(restored?.clueIndex).toBe(11);
    expect(restored?.view).toBe('intro');
    expect(restored?.stage).toBe('unknown');
    expect(restored?.hintLevel).toBe(3);
    expect(restored?.input).toHaveLength(12);
    expect(restored?.dataSelected).toEqual(['a', 'b']);
    expect(restored?.scratch.c1?.note).toHaveLength(500);
    expect(restored?.scratch.c1?.drawing).toBe('');
    expect(restored?.scratch.c2).toBeUndefined();
  });

  it('merge keeps the most recently autosaved case, furthest on ties', () => {
    const older: DetectiveState = {
      ...defaultDetectiveState(),
      current: { ...richCurrent(), updatedAt: 100, clueIndex: 1 },
    };
    const newer: DetectiveState = {
      ...defaultDetectiveState(),
      current: { ...richCurrent(), updatedAt: 200, clueIndex: 2 },
    };
    expect(mergeDetectiveState(older, newer).current?.clueIndex).toBe(2);
    expect(mergeDetectiveState(newer, older).current?.clueIndex).toBe(2);
    const tieFurther: DetectiveState = {
      ...defaultDetectiveState(),
      current: { ...richCurrent(), updatedAt: 200, clueIndex: 3, stage: 'solve' },
    };
    expect(mergeDetectiveState(newer, tieFurther).current?.clueIndex).toBe(3);
    // A case closed later on another device (current cleared with a
    // newer timestamp) must not resurrect from the stale autosave.
    const finished: DetectiveState = {
      ...defaultDetectiveState(),
      current: null,
      currentUpdatedAt: 300,
    };
    expect(mergeDetectiveState(newer, finished).current).toBeNull();
    expect(mergeDetectiveState(finished, newer).current).toBeNull();
    // But a genuinely newer autosave after that close wins again.
    const reopened: DetectiveState = {
      ...defaultDetectiveState(),
      current: { ...richCurrent(), updatedAt: 400 },
      currentUpdatedAt: 400,
    };
    expect(mergeDetectiveState(finished, reopened).current?.caseId).toBe('case-3');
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


  it('snapshot, pause and resume keep accumulated time across exits', () => {
    let now = 0;
    const timer = new ActiveTimer(() => now);
    timer.start(120_000, 180_000); // resumed autosaved attempt
    now += 30_000;
    timer.interact();
    expect(timer.snapshot().activeMs).toBe(150_000);
    expect(timer.snapshot().totalMs).toBe(210_000);
    timer.pause(); // back / exit
    now += 600_000; // away: counts for nothing
    expect(timer.snapshot().activeMs).toBe(150_000);
    expect(timer.snapshot().totalMs).toBe(210_000);
    timer.resume();
    now += 10_000;
    const result = timer.finish();
    expect(result.activeMs).toBe(160_000);
    expect(result.totalMs).toBe(220_000);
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
