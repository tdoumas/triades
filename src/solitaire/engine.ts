import { mulberry32 } from '../game/rng';

/**
 * «🃏 Πασιέντζα» (Klondike) engine — pure logic, no DOM.
 *
 * 7 tableau columns, 4 foundations (Ace→King by suit), stock + waste.
 * Difficulties: 🟢 kids draw-1 with unlimited undo/hints and
 * guaranteed-solvable deals, 🟡 family draw-1, 🔴 hard draw-3.
 *
 * Guaranteed-solvable kids deals are built by reverse construction:
 * starting from the won position (full foundations) we apply random
 * reverse moves (foundation→tableau, foundation→waste, waste→stock,
 * flip a tableau top face-down, tableau→waste and sequence moves with
 * the forward landing constraint checked) until the exact deal layout
 * remains (columns of 1..7 cards, only the top face-up, 24 in stock).
 * Every reverse step inverts a legal forward move, so replaying the
 * steps backwards is a winning line — the generator records it and
 * the tests replay it through the public move API.
 */

export type SolitaireDifficulty = 'kids' | 'family' | 'hard';

export interface SolitaireDifficultyConfig {
  id: SolitaireDifficulty;
  icon: string;
  label: string;
  note: string;
  drawCount: 1 | 3;
  /** Undo budget; -1 = unlimited. */
  undos: number;
}

export const SOLITAIRE_DIFFICULTIES: SolitaireDifficultyConfig[] = [
  {
    id: 'kids',
    icon: '🟢',
    label: 'Παιδιά',
    note: '1 φύλλο, απεριόριστη αναίρεση και βοήθεια — και κάθε παρτίδα λύνεται σίγουρα!',
    drawCount: 1,
    undos: -1,
  },
  {
    id: 'family',
    icon: '🟡',
    label: 'Οικογενειακό',
    note: '1 φύλλο από την τράπουλα, 10 αναίρεσεις.',
    drawCount: 1,
    undos: 10,
  },
  {
    id: 'hard',
    icon: '🔴',
    label: 'Δύσκολο',
    note: '3 φύλλα από την τράπουλα, 5 αναίρεσεις. Για έμπειρους!',
    drawCount: 3,
    undos: 5,
  },
];

export function isSolitaireDifficulty(value: unknown): value is SolitaireDifficulty {
  return value === 'kids' || value === 'family' || value === 'hard';
}

export function solitaireDifficultyConfig(
  difficulty: SolitaireDifficulty,
): SolitaireDifficultyConfig {
  return (
    SOLITAIRE_DIFFICULTIES.find((d) => d.id === difficulty) ??
    (SOLITAIRE_DIFFICULTIES[1] as SolitaireDifficultyConfig)
  );
}

/** Suits: 0 ♠ spades, 1 ♥ hearts, 2 ♦ diamonds, 3 ♣ clubs. */
export const SUIT_SYMBOLS = ['♠', '♥', '♦', '♣'] as const;
export const RANK_LABELS = [
  'A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K',
] as const;

export interface Card {
  /** 0..51, suit = id / 13, rank = id % 13 + 1. */
  id: number;
  suit: number;
  /** 1 (Ace) .. 13 (King). */
  rank: number;
  faceUp: boolean;
}

export function makeCard(id: number, faceUp: boolean): Card {
  return { id, suit: Math.floor(id / 13), rank: (id % 13) + 1, faceUp };
}

export function isRed(card: Card): boolean {
  return card.suit === 1 || card.suit === 2;
}

export type PileRef =
  | { kind: 'waste' }
  | { kind: 'foundation'; index: number }
  | { kind: 'tableau'; index: number };

export interface SolitaireState {
  difficulty: SolitaireDifficulty;
  seed: number;
  /** Face-down draw pile; top = last element. */
  stock: Card[];
  /** Face-up drawn cards; only the top is playable. */
  waste: Card[];
  /** One pile per suit (index = suit), Ace→King. */
  foundations: Card[][];
  /** 7 columns, bottom→top. */
  tableau: Card[][];
  score: number;
  moves: number;
  redeals: number;
  undosLeft: number;
  status: 'playing' | 'won';
  /** Serialized snapshots for undo (without their own history). */
  history: string[];
}

function emptyState(difficulty: SolitaireDifficulty, seed: number): SolitaireState {
  return {
    difficulty,
    seed,
    stock: [],
    waste: [],
    foundations: [[], [], [], []],
    tableau: [[], [], [], [], [], [], []],
    score: 0,
    moves: 0,
    redeals: 0,
    undosLeft: solitaireDifficultyConfig(difficulty).undos,
    status: 'playing',
    history: [],
  };
}

function shuffledDeck(seed: number): number[] {
  const rng = mulberry32((seed >>> 0) * 2654435761 + 97);
  const deck = Array.from({ length: 52 }, (_, i) => i);
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = deck[i] as number;
    deck[i] = deck[j] as number;
    deck[j] = tmp;
  }
  return deck;
}

function dealFromDeck(
  difficulty: SolitaireDifficulty,
  seed: number,
  deck: number[],
): SolitaireState {
  const state = emptyState(difficulty, seed);
  let pos = 0;
  for (let col = 0; col < 7; col++) {
    for (let k = 0; k <= col; k++) {
      state.tableau[col]?.push(makeCard(deck[pos++] as number, k === col));
    }
  }
  state.stock = deck.slice(pos).map((id) => makeCard(id, false));
  return state;
}

/** A forward move, as recorded by the solvable-deal generator. */
export type SolutionMove =
  | { type: 'draw' }
  | { type: 'move'; from: PileRef; cardIndex: number; to: PileRef };

interface ReverseStep {
  /** Inverse forward move, or null for flips (engine auto-flips). */
  inverse: SolutionMove | null;
}

/**
 * Reverse-construction solvable deal. Returns the deal plus a winning
 * line of forward moves (used by tests; the UI never shows it).
 */
export function generateSolvableDeal(seed: number): {
  tableau: number[][];
  stock: number[];
  solution: SolutionMove[];
} {
  const rng = mulberry32((seed >>> 0) * 2246822519 + 3266489917);
  const rankOf = (id: number) => (id % 13) + 1;
  const suitOf = (id: number) => Math.floor(id / 13);
  const redOf = (id: number) => suitOf(id) === 1 || suitOf(id) === 2;

  for (let attempt = 0; attempt < 200; attempt++) {
    // found[s] = cards still in foundation s (top rank = found[s]).
    const found = [13, 13, 13, 13];
    const tab: Array<Array<{ id: number; up: boolean }>> = [[], [], [], [], [], [], []];
    const waste: number[] = [];
    const stock: number[] = [];
    const target = [1, 2, 3, 4, 5, 6, 7];
    const steps: ReverseStep[] = [];
    const downCount = (c: number) => (tab[c] as Array<{ up: boolean }>).filter((x) => !x.up).length;

    // A column must end with target-1 face-down cards and a face-up
    // top. Flips and placements alternate (flip, bury, flip, bury…),
    // so the flips still needed must fit in the placements remaining.
    const feasible = (c: number, size: number, down: number, topUp: boolean): boolean => {
      const need = (target[c] as number) - 1 - down;
      if (need < 0) return false;
      const placements = (target[c] as number) - size;
      if (placements < 0) return false;
      if (placements === 0) return need === 0 && topUp;
      const maxFlips = topUp ? placements : placements - 1;
      return need <= maxFlips;
    };

    let ok = false;
    for (let step = 0; step < 600; step++) {
      const foundLeft = found.reduce((a, b) => a + b, 0);
      if (foundLeft === 0 && waste.length === 0) {
        ok =
          stock.length === 24 &&
          tab.every(
            (col, c) =>
              col.length === target[c] &&
              downCount(c) === (target[c] as number) - 1 &&
              (col[col.length - 1]?.up ?? false),
          );
        break;
      }
      const candidates: Array<{ w: number; run: () => void }> = [];
      const suitsAvail = [0, 1, 2, 3].filter((s) => (found[s] as number) > 0);

      // Flip tableau top face-down (inverse of the exposure flip).
      for (let c = 0; c < 7; c++) {
        const col = tab[c] as Array<{ id: number; up: boolean }>;
        const top = col[col.length - 1];
        if (top?.up && feasible(c, col.length, downCount(c) + 1, false)) {
          candidates.push({
            w: 3,
            run: () => {
              top.up = false;
              steps.push({ inverse: null });
            },
          });
        }
      }
      // Foundation → tableau (inverse: tableau top → foundation).
      for (const s of suitsAvail) {
        const card = s * 13 + (found[s] as number) - 1;
        for (let c = 0; c < 7; c++) {
          const col = tab[c] as Array<{ id: number; up: boolean }>;
          if (col.length >= (target[c] as number)) continue;
          if (!feasible(c, col.length + 1, downCount(c), true)) continue;
          candidates.push({
            w: 2,
            run: () => {
              found[s] = (found[s] as number) - 1;
              col.push({ id: card, up: true });
              steps.push({
                inverse: {
                  type: 'move',
                  from: { kind: 'tableau', index: c },
                  cardIndex: col.length - 1,
                  to: { kind: 'foundation', index: s },
                },
              });
            },
          });
        }
      }
      // Foundation → waste (inverse: waste top → foundation).
      if (stock.length + waste.length < 24) {
        for (const s of suitsAvail) {
          const card = s * 13 + (found[s] as number) - 1;
          candidates.push({
            w: 2,
            run: () => {
              found[s] = (found[s] as number) - 1;
              waste.push(card);
              steps.push({
                inverse: {
                  type: 'move',
                  from: { kind: 'waste' },
                  cardIndex: -1, // waste top at replay time
                  to: { kind: 'foundation', index: s },
                },
              });
            },
          });
        }
      }
      // Waste → stock (inverse: draw).
      if (waste.length > 0 && stock.length < 24) {
        candidates.push({
          w: 2,
          run: () => {
            stock.push(waste.pop() as number);
            steps.push({ inverse: { type: 'draw' } });
          },
        });
      }
      // Tableau top → waste (inverse: waste → tableau; the card below
      // must satisfy the forward landing rule).
      if (stock.length + waste.length < 24) {
        for (let c = 0; c < 7; c++) {
          const col = tab[c] as Array<{ id: number; up: boolean }>;
          const top = col[col.length - 1];
          if (!top?.up) continue;
          const below = col[col.length - 2];
          const landingOk = below
            ? below.up && rankOf(below.id) === rankOf(top.id) + 1 && redOf(below.id) !== redOf(top.id)
            : rankOf(top.id) === 13;
          if (!landingOk) continue;
          const newSize = col.length - 1;
          if (newSize > 0 && !feasible(c, newSize, downCount(c), col[newSize - 1]?.up ?? false)) {
            continue;
          }
          candidates.push({
            w: 1,
            run: () => {
              waste.push((col.pop() as { id: number }).id);
              steps.push({
                inverse: {
                  type: 'move',
                  from: { kind: 'waste' },
                  cardIndex: -1, // waste top at replay time; fixed below
                  to: { kind: 'tableau', index: c },
                },
              });
            },
          });
        }
      }
      // Tableau sequence → other column (inverse: sequence moves back;
      // the card below the sequence must satisfy the landing rule).
      for (let c = 0; c < 7; c++) {
        const col = tab[c] as Array<{ id: number; up: boolean }>;
        for (let k = 0; k < col.length; k++) {
          if (!col[k]?.up) continue;
          let seqOk = true;
          for (let m = k; m < col.length - 1; m++) {
            const a = col[m] as { id: number };
            const b = col[m + 1] as { id: number };
            if (rankOf(a.id) !== rankOf(b.id) + 1 || redOf(a.id) === redOf(b.id)) {
              seqOk = false;
              break;
            }
          }
          if (!seqOk) continue;
          const below = col[k - 1];
          const head = col[k] as { id: number };
          const landingOk = below
            ? below.up && rankOf(below.id) === rankOf(head.id) + 1 && redOf(below.id) !== redOf(head.id)
            : rankOf(head.id) === 13;
          if (!landingOk) continue;
          const seqLen = col.length - k;
          if (k > 0 && !feasible(c, k, downCount(c), col[k - 1]?.up ?? false)) continue;
          for (let j = 0; j < 7; j++) {
            if (j === c) continue;
            const dest = tab[j] as Array<{ id: number; up: boolean }>;
            if (dest.length + seqLen > (target[j] as number)) continue;
            if (!feasible(j, dest.length + seqLen, downCount(j), true)) continue;
            const destIndex = dest.length;
            candidates.push({
              w: 0.7,
              run: () => {
                const seq = col.splice(k);
                dest.push(...seq);
                steps.push({
                  inverse: {
                    type: 'move',
                    from: { kind: 'tableau', index: j },
                    cardIndex: destIndex,
                    to: { kind: 'tableau', index: c },
                  },
                });
              },
            });
          }
        }
      }

      if (candidates.length === 0) break;
      let total = 0;
      for (const cand of candidates) total += cand.w;
      let pick = rng() * total;
      for (const cand of candidates) {
        pick -= cand.w;
        if (pick <= 0) {
          cand.run();
          break;
        }
      }
    }

    if (ok) {
      const solution: SolutionMove[] = [];
      for (let i = steps.length - 1; i >= 0; i--) {
        const inverse = steps[i]?.inverse;
        if (inverse) solution.push(inverse);
      }
      return {
        tableau: tab.map((col) => col.map((x) => x.id)),
        stock: [...stock],
        solution,
      };
    }
  }
  // Extremely defensive fallback (never seen in testing): plain shuffle.
  const deck = shuffledDeck(seed);
  const tableau: number[][] = [];
  let pos = 0;
  for (let col = 0; col < 7; col++) {
    tableau.push(deck.slice(pos, pos + col + 1));
    pos += col + 1;
  }
  return { tableau, stock: deck.slice(pos), solution: [] };
}

export function createSolitaireGame(
  difficulty: SolitaireDifficulty,
  seed: number,
): SolitaireState {
  if (difficulty === 'kids') {
    const deal = generateSolvableDeal(seed);
    const state = emptyState(difficulty, seed);
    state.tableau = deal.tableau.map((col) =>
      col.map((id, i) => makeCard(id, i === col.length - 1)),
    );
    state.stock = deal.stock.map((id) => makeCard(id, false));
    return state;
  }
  return dealFromDeck(difficulty, seed, shuffledDeck(seed));
}

// ------------------------------------------------------------ move rules

export function foundationCount(state: SolitaireState): number {
  return state.foundations.reduce((sum, pile) => sum + pile.length, 0);
}

export function canPlaceOnTableau(card: Card, column: Card[]): boolean {
  if (column.length === 0) return card.rank === 13;
  const top = column[column.length - 1] as Card;
  return top.faceUp && top.rank === card.rank + 1 && isRed(top) !== isRed(card);
}

export function canPlaceOnFoundation(card: Card, foundation: Card[]): boolean {
  if (foundation.length === 0) return card.rank === 1;
  const top = foundation[foundation.length - 1] as Card;
  return top.suit === card.suit && card.rank === top.rank + 1;
}

/** True when tableau[index..] is a face-up descending alternating run. */
export function isMovableSequence(column: Card[], index: number): boolean {
  if (index < 0 || index >= column.length) return false;
  if (!(column[index] as Card).faceUp) return false;
  for (let i = index; i < column.length - 1; i++) {
    const a = column[i] as Card;
    const b = column[i + 1] as Card;
    if (!b.faceUp || a.rank !== b.rank + 1 || isRed(a) === isRed(b)) return false;
  }
  return true;
}

function pileCards(state: SolitaireState, ref: PileRef): Card[] {
  if (ref.kind === 'waste') return state.waste;
  if (ref.kind === 'foundation') return state.foundations[ref.index] as Card[];
  return state.tableau[ref.index] as Card[];
}

function snapshot(state: SolitaireState): string {
  const { history: _history, ...rest } = state;
  return JSON.stringify(rest);
}

function pushHistory(state: SolitaireState): void {
  state.history.push(snapshot(state));
  if (state.history.length > 300) state.history.shift();
}

function checkWin(state: SolitaireState): void {
  if (foundationCount(state) === 52) state.status = 'won';
}

/**
 * Move card(s) between piles. cardIndex is the index of the first
 * moved card in the source pile (waste/foundation: must be the top).
 * Mutates state; returns false (no change) when illegal.
 */
export function tryMove(
  state: SolitaireState,
  from: PileRef,
  cardIndex: number,
  to: PileRef,
): boolean {
  if (state.status !== 'playing') return false;
  if (to.kind === 'waste') return false;
  if (
    from.kind !== 'waste' &&
    from.kind === to.kind &&
    from.index === to.index
  ) {
    return false;
  }
  const source = pileCards(state, from);
  const dest = pileCards(state, to);
  if (cardIndex < 0 || cardIndex >= source.length) return false;
  const moving = source.slice(cardIndex);
  const head = moving[0] as Card;
  if (!head.faceUp) return false;

  if (from.kind !== 'tableau' && moving.length !== 1) return false;
  if (from.kind === 'tableau' && !isMovableSequence(source, cardIndex)) return false;

  if (to.kind === 'foundation') {
    if (moving.length !== 1) return false;
    if (to.index !== head.suit) return false;
    if (!canPlaceOnFoundation(head, dest)) return false;
  } else if (!canPlaceOnTableau(head, dest)) {
    return false;
  }

  pushHistory(state);
  source.splice(cardIndex);
  dest.push(...moving);
  state.moves++;

  // Score (classic-ish, floored at 0).
  if (to.kind === 'foundation') state.score += 10;
  else if (from.kind === 'waste') state.score += 5;
  else if (from.kind === 'foundation') state.score = Math.max(0, state.score - 15);

  // Flip newly exposed tableau card.
  if (from.kind === 'tableau' && source.length > 0) {
    const top = source[source.length - 1] as Card;
    if (!top.faceUp) {
      top.faceUp = true;
      state.score += 5;
    }
  }
  checkWin(state);
  return true;
}

/** Draw from stock to waste (1 or 3 by difficulty); recycle when empty. */
export function drawStock(state: SolitaireState): boolean {
  if (state.status !== 'playing') return false;
  if (state.stock.length === 0 && state.waste.length === 0) return false;
  pushHistory(state);
  if (state.stock.length === 0) {
    state.stock = state.waste.reverse().map((card) => ({ ...card, faceUp: false }));
    state.waste = [];
    state.redeals++;
    state.score = Math.max(0, state.score - (state.difficulty === 'hard' ? 5 : 20));
  } else {
    const count = Math.min(solitaireDifficultyConfig(state.difficulty).drawCount, state.stock.length);
    for (let i = 0; i < count; i++) {
      const card = state.stock.pop() as Card;
      card.faceUp = true;
      state.waste.push(card);
    }
  }
  state.moves++;
  return true;
}

/** Double-tap: send a single top card to its foundation if legal. */
export function autoToFoundation(
  state: SolitaireState,
  from: PileRef,
  cardIndex: number,
): boolean {
  const source = pileCards(state, from);
  if (cardIndex !== source.length - 1) return false;
  const card = source[cardIndex];
  if (!card?.faceUp) return false;
  return tryMove(state, from, cardIndex, { kind: 'foundation', index: card.suit });
}

export function undoSolitaire(state: SolitaireState): boolean {
  if (state.undosLeft === 0 || state.history.length === 0) return false;
  const snap = state.history.pop() as string;
  const restored = JSON.parse(snap) as Omit<SolitaireState, 'history'>;
  const history = state.history;
  const undosLeft = state.undosLeft > 0 ? state.undosLeft - 1 : state.undosLeft;
  Object.assign(state, restored, { history, undosLeft });
  return true;
}

// ------------------------------------------------------------------ hints

export type Hint =
  | { type: 'move'; from: PileRef; cardIndex: number; to: PileRef }
  | { type: 'draw' };

/**
 * Best next move: foundation plays, flips, waste plays, sequence
 * moves, then draw. Null when nothing (not even a draw) helps.
 */
export function findHint(state: SolitaireState): Hint | null {
  if (state.status !== 'playing') return null;
  const wasteTop = state.waste[state.waste.length - 1];

  // 1) To foundation (waste + tableau tops).
  if (wasteTop && canPlaceOnFoundation(wasteTop, state.foundations[wasteTop.suit] as Card[])) {
    return {
      type: 'move',
      from: { kind: 'waste' },
      cardIndex: state.waste.length - 1,
      to: { kind: 'foundation', index: wasteTop.suit },
    };
  }
  for (let c = 0; c < 7; c++) {
    const col = state.tableau[c] as Card[];
    const top = col[col.length - 1];
    if (top?.faceUp && canPlaceOnFoundation(top, state.foundations[top.suit] as Card[])) {
      return {
        type: 'move',
        from: { kind: 'tableau', index: c },
        cardIndex: col.length - 1,
        to: { kind: 'foundation', index: top.suit },
      };
    }
  }
  // 2) Tableau move that flips a face-down card.
  // 3) Waste → tableau. 4) Other tableau moves. 5) King to empty.
  let wasteMove: Hint | null = null;
  let plainMove: Hint | null = null;
  let kingMove: Hint | null = null;
  if (wasteTop) {
    for (let c = 0; c < 7; c++) {
      if (canPlaceOnTableau(wasteTop, state.tableau[c] as Card[])) {
        wasteMove = {
          type: 'move',
          from: { kind: 'waste' },
          cardIndex: state.waste.length - 1,
          to: { kind: 'tableau', index: c },
        };
        break;
      }
    }
  }
  for (let c = 0; c < 7; c++) {
    const col = state.tableau[c] as Card[];
    for (let k = 0; k < col.length; k++) {
      if (!isMovableSequence(col, k)) continue;
      const head = col[k] as Card;
      const reveals = k > 0 && !(col[k - 1] as Card).faceUp;
      for (let j = 0; j < 7; j++) {
        if (j === c) continue;
        const dest = state.tableau[j] as Card[];
        if (!canPlaceOnTableau(head, dest)) continue;
        const hint: Hint = {
          type: 'move',
          from: { kind: 'tableau', index: c },
          cardIndex: k,
          to: { kind: 'tableau', index: j },
        };
        if (reveals) return hint;
        if (dest.length === 0) {
          if (k > 0 && !kingMove) kingMove = hint; // full-column King shuffle is pointless
        } else if (!plainMove) {
          plainMove = hint;
        }
      }
    }
  }
  if (wasteMove) return wasteMove;
  if (plainMove) return plainMove;
  if (kingMove) return kingMove;
  // 6) Draw / recycle.
  if (state.stock.length > 0 || state.waste.length > 0) return { type: 'draw' };
  return null;
}

/**
 * No useful move at all (optimistic about waste access after draws).
 * Used for the «κόλλησες» nudge; never ends the game by itself.
 */
export function isStuck(state: SolitaireState): boolean {
  if (state.status !== 'playing') return false;
  const hint = findHint(state);
  if (hint && hint.type === 'move') return false;
  // Only drawing left: stuck if no waste card (current or drawable)
  // can ever be played and no tableau move exists.
  const playable = (card: Card): boolean =>
    canPlaceOnFoundation(card, state.foundations[card.suit] as Card[]) ||
    state.tableau.some((col) => canPlaceOnTableau(card, col));
  const allWaste = [...state.waste, ...state.stock];
  if (allWaste.some(playable)) return false;
  // Foundation → tableau could unblock in theory; count it as a move.
  for (let s = 0; s < 4; s++) {
    const pile = state.foundations[s] as Card[];
    const top = pile[pile.length - 1];
    if (top && state.tableau.some((col) => canPlaceOnTableau(top, col))) return false;
  }
  return true;
}

/** All cards face-up and stock/waste empty: safe to auto-finish. */
export function canAutoFinish(state: SolitaireState): boolean {
  return (
    state.status === 'playing' &&
    state.stock.length === 0 &&
    state.waste.length === 0 &&
    state.tableau.every((col) => col.every((card) => card.faceUp)) &&
    foundationCount(state) < 52
  );
}

/** One auto-finish step: lowest available tableau top → foundation. */
export function autoFinishStep(state: SolitaireState): boolean {
  let best: { col: number; rank: number } | null = null;
  for (let c = 0; c < 7; c++) {
    const col = state.tableau[c] as Card[];
    const top = col[col.length - 1];
    if (
      top?.faceUp &&
      canPlaceOnFoundation(top, state.foundations[top.suit] as Card[]) &&
      (!best || top.rank < best.rank)
    ) {
      best = { col: c, rank: top.rank };
    }
  }
  if (!best) return false;
  const col = state.tableau[best.col] as Card[];
  return autoToFoundation(state, { kind: 'tableau', index: best.col }, col.length - 1);
}

/** Compact signature for render keys / tests. */
export function solitaireSignature(state: SolitaireState): string {
  const pile = (cards: Card[]) =>
    cards.map((c) => `${c.faceUp ? '' : '-'}${c.id}`).join(',');
  return [
    pile(state.stock),
    pile(state.waste),
    state.foundations.map(pile).join(';'),
    state.tableau.map(pile).join(';'),
    state.score,
    state.moves,
    state.status,
    state.undosLeft,
  ].join('|');
}
