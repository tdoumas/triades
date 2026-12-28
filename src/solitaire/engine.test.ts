import { describe, expect, it } from 'vitest';
import {
  autoFinishStep,
  autoToFoundation,
  canAutoFinish,
  canPlaceOnFoundation,
  canPlaceOnTableau,
  createSolitaireGame,
  drawStock,
  findHint,
  foundationCount,
  generateSolvableDeal,
  isMovableSequence,
  isStuck,
  makeCard,
  tryMove,
  undoSolitaire,
  type SolitaireState,
} from './engine';

// Card ids: suit * 13 + rank - 1. Suits 0 ♠, 1 ♥, 2 ♦, 3 ♣.
const card = (suit: number, rank: number, faceUp = true) =>
  makeCard(suit * 13 + rank - 1, faceUp);

function bareState(): SolitaireState {
  return createSolitaireGame('family', 1);
}

describe('deal', () => {
  it('deals 1..7 tableau columns, top face-up, 24 stock, all 52 unique', () => {
    for (const difficulty of ['kids', 'family', 'hard'] as const) {
      const state = createSolitaireGame(difficulty, 42);
      expect(state.tableau.map((c) => c.length)).toEqual([1, 2, 3, 4, 5, 6, 7]);
      for (const col of state.tableau) {
        col.forEach((c, i) => expect(c.faceUp).toBe(i === col.length - 1));
      }
      expect(state.stock).toHaveLength(24);
      expect(state.stock.every((c) => !c.faceUp)).toBe(true);
      const ids = [
        ...state.stock.map((c) => c.id),
        ...state.tableau.flat().map((c) => c.id),
      ];
      expect(new Set(ids).size).toBe(52);
    }
  });

  it('is deterministic per seed+difficulty (battle fairness)', () => {
    const a = createSolitaireGame('hard', 777);
    const b = createSolitaireGame('hard', 777);
    expect(a.tableau.flat().map((c) => c.id)).toEqual(b.tableau.flat().map((c) => c.id));
    expect(a.stock.map((c) => c.id)).toEqual(b.stock.map((c) => c.id));
    const k1 = createSolitaireGame('kids', 777);
    const k2 = createSolitaireGame('kids', 777);
    expect(k1.stock.map((c) => c.id)).toEqual(k2.stock.map((c) => c.id));
  });
});

describe('guaranteed-solvable kids deals', () => {
  it('recorded solution replays to a win through the public API', () => {
    for (const seed of [1, 2, 3, 42, 12345, 999999, 20261228]) {
      const deal = generateSolvableDeal(seed);
      expect(deal.solution.length).toBeGreaterThan(40);
      const state = createSolitaireGame('kids', seed);
      // The dealt layout is exactly the generated one.
      expect(state.tableau.map((col) => col.map((c) => c.id))).toEqual(deal.tableau);
      expect(state.stock.map((c) => c.id)).toEqual(deal.stock);
      for (const move of deal.solution) {
        if (move.type === 'draw') {
          expect(drawStock(state), `draw seed ${seed}`).toBe(true);
        } else {
          const cardIndex =
            move.from.kind === 'waste' ? state.waste.length - 1 : move.cardIndex;
          expect(
            tryMove(state, move.from, cardIndex, move.to),
            `move ${JSON.stringify(move)} seed ${seed}`,
          ).toBe(true);
        }
      }
      expect(state.status).toBe('won');
      expect(foundationCount(state)).toBe(52);
    }
  });

  it('generates varied deals quickly for many seeds', () => {
    const signatures = new Set<string>();
    for (let seed = 1; seed <= 60; seed++) {
      const deal = generateSolvableDeal(seed * 131);
      signatures.add(deal.stock.join(','));
      expect(deal.tableau.map((c) => c.length)).toEqual([1, 2, 3, 4, 5, 6, 7]);
      expect(deal.stock).toHaveLength(24);
    }
    expect(signatures.size).toBeGreaterThan(55);
  });
});

describe('placement rules', () => {
  it('tableau: descending alternating colors, King to empty', () => {
    expect(canPlaceOnTableau(card(1, 12), [card(0, 13)])).toBe(true); // Q♥ on K♠
    expect(canPlaceOnTableau(card(0, 12), [card(3, 13)])).toBe(false); // black on black
    expect(canPlaceOnTableau(card(1, 11), [card(0, 13)])).toBe(false); // wrong rank
    expect(canPlaceOnTableau(card(1, 13), [])).toBe(true);
    expect(canPlaceOnTableau(card(1, 12), [])).toBe(false);
    expect(canPlaceOnTableau(card(1, 12), [card(0, 13, false)])).toBe(false);
  });

  it('foundation: Ace first, then ascending same suit', () => {
    expect(canPlaceOnFoundation(card(2, 1), [])).toBe(true);
    expect(canPlaceOnFoundation(card(2, 2), [])).toBe(false);
    expect(canPlaceOnFoundation(card(2, 2), [card(2, 1)])).toBe(true);
    expect(canPlaceOnFoundation(card(1, 2), [card(2, 1)])).toBe(false);
  });

  it('movable sequences must be face-up descending alternating', () => {
    const col = [card(0, 13, false), card(1, 12), card(3, 11), card(2, 10)];
    expect(isMovableSequence(col, 1)).toBe(true);
    expect(isMovableSequence(col, 0)).toBe(false);
    expect(isMovableSequence([card(1, 12), card(2, 11)], 0)).toBe(false);
    expect(isMovableSequence([card(1, 12), card(3, 10)], 0)).toBe(false);
  });
});

describe('moves', () => {
  it('moves a sequence, flips the exposed card and scores', () => {
    const state = bareState();
    state.tableau = [
      [card(0, 5, false), card(1, 12), card(3, 11)],
      [card(3, 13)],
      [], [], [], [], [],
    ];
    state.stock = [];
    state.waste = [];
    expect(
      tryMove(state, { kind: 'tableau', index: 0 }, 1, { kind: 'tableau', index: 1 }),
    ).toBe(true);
    expect(state.tableau[0]).toHaveLength(1);
    expect(state.tableau[0]?.[0]?.faceUp).toBe(true);
    expect(state.tableau[1]?.map((c) => c.rank)).toEqual([13, 12, 11]);
    expect(state.score).toBe(5); // flip bonus
    expect(state.moves).toBe(1);
  });

  it('rejects illegal moves without changing state', () => {
    const state = bareState();
    state.tableau = [[card(1, 12)], [card(2, 13)], [], [], [], [], []];
    state.stock = [];
    state.waste = [card(0, 3)];
    const before = JSON.stringify(state.tableau);
    // Q♥ on K♦: same color.
    expect(tryMove(state, { kind: 'tableau', index: 0 }, 0, { kind: 'tableau', index: 1 })).toBe(false);
    // Waste 3♠ to foundation: not an Ace.
    expect(tryMove(state, { kind: 'waste' }, 0, { kind: 'foundation', index: 0 })).toBe(false);
    // Non-top waste card.
    state.waste = [card(0, 1), card(1, 5)];
    expect(tryMove(state, { kind: 'waste' }, 0, { kind: 'foundation', index: 0 })).toBe(false);
    expect(JSON.stringify(state.tableau)).toBe(before);
    expect(state.moves).toBe(0);
  });

  it('waste to foundation scores 10 and can win the game', () => {
    const state = bareState();
    state.foundations = [
      Array.from({ length: 13 }, (_, i) => card(0, i + 1)),
      Array.from({ length: 13 }, (_, i) => card(1, i + 1)),
      Array.from({ length: 13 }, (_, i) => card(2, i + 1)),
      Array.from({ length: 12 }, (_, i) => card(3, i + 1)),
    ];
    state.tableau = [[], [], [], [], [], [], []];
    state.stock = [];
    state.waste = [card(3, 13)];
    expect(autoToFoundation(state, { kind: 'waste' }, 0)).toBe(true);
    expect(state.status).toBe('won');
    expect(foundationCount(state)).toBe(52);
    expect(state.score).toBe(10);
  });

  it('foundation back to tableau costs points', () => {
    const state = bareState();
    state.foundations = [[card(0, 1)], [], [], []];
    state.tableau = [[card(1, 2)], [], [], [], [], [], []];
    state.stock = [];
    state.waste = [];
    state.score = 30;
    expect(
      tryMove(state, { kind: 'foundation', index: 0 }, 0, { kind: 'tableau', index: 0 }),
    ).toBe(true);
    expect(state.score).toBe(15);
  });
});

describe('stock draw / recycle', () => {
  it('draw-1 and draw-3 by difficulty, recycle reverses waste', () => {
    const kids = createSolitaireGame('kids', 5);
    expect(drawStock(kids)).toBe(true);
    expect(kids.waste).toHaveLength(1);
    expect(kids.waste[0]?.faceUp).toBe(true);

    const hard = createSolitaireGame('hard', 5);
    expect(drawStock(hard)).toBe(true);
    expect(hard.waste).toHaveLength(3);

    const state = bareState();
    state.stock = [];
    state.waste = [card(0, 1), card(1, 2), card(2, 3)];
    state.score = 50;
    expect(drawStock(state)).toBe(true); // recycle
    expect(state.waste).toHaveLength(0);
    expect(state.stock.map((c) => c.id)).toEqual([card(2, 3).id, card(1, 2).id, card(0, 1).id]);
    expect(state.stock.every((c) => !c.faceUp)).toBe(true);
    expect(state.redeals).toBe(1);
    expect(state.score).toBe(30); // -20 recycle penalty (family)
    expect(drawStock(state)).toBe(true); // draws the original first card
    expect(state.waste[0]?.id).toBe(card(0, 1).id);
  });
});

describe('undo', () => {
  it('restores state and spends budget; kids unlimited', () => {
    const state = bareState();
    state.tableau = [[card(1, 1)], [], [], [], [], [], []];
    state.stock = [];
    state.waste = [];
    const undosBefore = state.undosLeft;
    expect(autoToFoundation(state, { kind: 'tableau', index: 0 }, 0)).toBe(true);
    expect(undoSolitaire(state)).toBe(true);
    expect(state.tableau[0]).toHaveLength(1);
    expect(state.foundations[1]).toHaveLength(0);
    expect(state.undosLeft).toBe(undosBefore - 1);
    expect(undoSolitaire(state)).toBe(false); // no more history

    const kids = createSolitaireGame('kids', 9);
    drawStock(kids);
    expect(undoSolitaire(kids)).toBe(true);
    expect(kids.undosLeft).toBe(-1);
  });
});

describe('hint / stuck / auto-finish', () => {
  it('hint prefers foundation, then flips, then draw', () => {
    const state = bareState();
    state.tableau = [[card(1, 1)], [], [], [], [], [], []];
    state.stock = [card(0, 7, false)];
    state.waste = [];
    expect(findHint(state)).toMatchObject({ type: 'move', to: { kind: 'foundation' } });

    state.tableau = [
      [card(0, 9, false), card(1, 12)],
      [card(3, 13)],
      [], [], [], [], [],
    ];
    expect(findHint(state)).toMatchObject({
      type: 'move',
      from: { kind: 'tableau', index: 0 },
      to: { kind: 'tableau', index: 1 },
    });

    state.tableau = [[card(1, 12)], [], [], [], [], [], []];
    expect(findHint(state)).toEqual({ type: 'draw' });
  });

  it('detects stuck when nothing can move', () => {
    const state = bareState();
    state.tableau = [[card(1, 12)], [card(2, 11)], [], [], [], [], []];
    state.stock = [];
    state.waste = [card(1, 5)];
    expect(isStuck(state)).toBe(true);
    state.waste = [card(0, 1)]; // ace playable
    expect(isStuck(state)).toBe(false);
  });

  it('auto-finish runs to a win', () => {
    const state = bareState();
    state.foundations = [
      Array.from({ length: 10 }, (_, i) => card(0, i + 1)),
      Array.from({ length: 10 }, (_, i) => card(1, i + 1)),
      Array.from({ length: 10 }, (_, i) => card(2, i + 1)),
      Array.from({ length: 10 }, (_, i) => card(3, i + 1)),
    ];
    state.tableau = [
      [card(0, 13), card(1, 12), card(3, 11)],
      [card(1, 13), card(3, 12), card(2, 11)],
      [card(2, 13), card(3, 13)],
      [card(0, 12), card(0, 11)],
      [card(1, 11)],
      [card(2, 12)],
      [],
    ];
    state.stock = [];
    state.waste = [];
    expect(canAutoFinish(state)).toBe(true);
    let guard = 0;
    while (autoFinishStep(state) && guard++ < 30) {
      // drain
    }
    expect(state.status).toBe('won');
  });
});
