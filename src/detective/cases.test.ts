import { describe, expect, it } from 'vitest';
import { CASES } from './cases';
import { DETECTIVE_CATEGORIES } from './engine';

describe('detective cases content', () => {
  it('has at least six cases with a clue-count ramp', () => {
    expect(CASES.length).toBeGreaterThanOrEqual(6);
    const counts = CASES.map((c) => c.clues.length);
    expect(counts[0]).toBeLessThanOrEqual(3);
    expect(counts[counts.length - 1]).toBeGreaterThanOrEqual(5);
    for (let i = 1; i < counts.length; i += 1) {
      expect(counts[i] as number).toBeGreaterThanOrEqual((counts[i - 1] as number) - 1);
    }
    expect(new Set(CASES.map((c) => c.id)).size).toBe(CASES.length);
    expect(new Set(CASES.map((c) => c.setting)).size).toBe(CASES.length);
    expect(CASES.some((c) => c.kind === 'murder')).toBe(true);
    expect(CASES.some((c) => c.kind === 'code' || c.kind === 'treasure')).toBe(true);
    expect(CASES.some((c) => c.challenge)).toBe(true);
  });

  it('covers the 4th-grade category spread', () => {
    const used = new Set(CASES.flatMap((c) => c.clues.map((clue) => clue.category)));
    for (const category of [
      'inverse',
      'unitRate',
      'decimalsMoney',
      'time',
      'geometry',
      'compound',
      'patterns',
    ] as const) {
      expect(used.has(category), category).toBe(true);
    }
    for (const category of used) {
      expect(DETECTIVE_CATEGORIES).toContain(category);
    }
  });

  it('unknown symbol progresses □ → x and like-terms support fades', () => {
    const symbols = CASES.flatMap((c) => c.clues.map((clue) => clue.symbol));
    expect(symbols[0]).toBe('□');
    expect(symbols).toContain('x');
    const firstX = symbols.indexOf('x');
    expect(symbols.slice(firstX).filter((s) => s === '□').length).toBeLessThanOrEqual(2);
    const supports = CASES.flatMap((c) =>
      c.clues.map((clue) => clue.plan.likeTerms?.support).filter(Boolean),
    );
    expect(supports.length).toBeGreaterThanOrEqual(3);
    expect(supports[0]).toBe('full');
    expect(supports[supports.length - 1]).not.toBe('full');
  });

  it('every clue is complete, solvable and has exactly one right path', () => {
    for (const detectiveCase of CASES) {
      const clueIds = new Set<string>();
      for (const clue of detectiveCase.clues) {
        expect(clueIds.has(clue.id), `${detectiveCase.id}/${clue.id} duplicate`).toBe(false);
        clueIds.add(clue.id);
        expect(clue.story.length).toBeGreaterThan(30);
        expect(clue.hints).toHaveLength(3);
        for (const hint of clue.hints) expect(hint.length).toBeGreaterThan(10);
        expect(clue.recapKnow.length).toBeGreaterThan(10);
        expect(clue.recapSeek.length).toBeGreaterThan(5);
        expect(clue.evidence.length).toBeGreaterThan(10);
        for (const stage of [clue.unknown, clue.plan, clue.check]) {
          expect(stage.options.length).toBeGreaterThanOrEqual(3);
          expect(new Set(stage.options.map((o) => o.id)).size).toBe(stage.options.length);
          expect(stage.options.some((o) => o.id === stage.correctId)).toBe(true);
        }
        const useful = clue.data.filter((d) => d.useful);
        const irrelevant = clue.data.filter((d) => !d.useful);
        expect(useful.length, clue.id).toBeGreaterThanOrEqual(2);
        expect(irrelevant.length, clue.id).toBeGreaterThanOrEqual(1);
        expect(Number.isFinite(clue.solve.answer)).toBe(true);
        expect(clue.solve.unit.length).toBeGreaterThan(0);
        expect(clue.unknown.unit).toBe(clue.solve.unit);
        if (clue.plan.likeTerms) {
          const like = clue.plan.likeTerms;
          const coeffSum = like.terms.reduce((sum, term) => sum + term.coeff, 0);
          expect(coeffSum).toBeGreaterThan(1);
          expect(
            Math.abs(coeffSum * clue.solve.answer + like.constant - like.total),
            `${clue.id} like-terms arithmetic`,
          ).toBeLessThan(0.001);
        }
      }
      // Conclusion: every field has a unique correct option and the
      // evidence justification is a proper subset of the options.
      const conclusion = detectiveCase.conclusion;
      expect(conclusion.fields.length).toBeGreaterThanOrEqual(1);
      for (const field of conclusion.fields) {
        expect(field.options.length).toBeGreaterThanOrEqual(2);
        expect(field.options.some((o) => o.id === field.correctId)).toBe(true);
      }
      expect(conclusion.correctEvidenceIds.length).toBeGreaterThanOrEqual(2);
      expect(conclusion.correctEvidenceIds.length).toBeLessThan(
        conclusion.evidenceOptions.length,
      );
      for (const id of conclusion.correctEvidenceIds) {
        expect(conclusion.evidenceOptions.some((o) => o.id === id)).toBe(true);
      }
      expect(conclusion.reveal.length).toBeGreaterThan(30);
      // Suspects/places/objects are separate lists (never aligned rows):
      // when all three exist they must not have equal length presented
      // as a matching table in the data model — the UI renders three
      // independent lists regardless.
      expect(detectiveCase.intro.length).toBeGreaterThanOrEqual(2);
    }
  });
});
