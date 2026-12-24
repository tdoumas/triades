import { describe, expect, it } from 'vitest';
import {
  DRAW_CARDS,
  DRAW_CATEGORIES,
  cardById,
  comboFromSeed,
  scoreRound,
} from './cards';

describe('draw cards', () => {
  it('has enough original cards per category', () => {
    expect(DRAW_CARDS.who.length).toBeGreaterThanOrEqual(40);
    expect(DRAW_CARDS.where.length).toBeGreaterThanOrEqual(30);
    expect(DRAW_CARDS.what.length).toBeGreaterThanOrEqual(40);
  });

  it('ids, labels and emoji are unique within a category', () => {
    for (const category of DRAW_CATEGORIES) {
      const list = DRAW_CARDS[category];
      expect(new Set(list.map((c) => c.id)).size).toBe(list.length);
      expect(new Set(list.map((c) => c.label)).size).toBe(list.length);
      expect(new Set(list.map((c) => c.emoji)).size).toBe(list.length);
      for (const card of list) {
        expect(card.id).toMatch(new RegExp(`^${category}_\\d{2}$`));
        expect(card.label.length).toBeGreaterThan(0);
        expect(cardById(card.id)).toBe(card);
      }
    }
  });

  it('comboFromSeed is deterministic and options contain the answer once', () => {
    for (const seed of [0, 1, 42, 123456, 2147483647]) {
      const a = comboFromSeed(seed);
      const b = comboFromSeed(seed);
      expect(a).toEqual(b);
      for (const category of DRAW_CATEGORIES) {
        expect(a.options[category]).toHaveLength(4);
        expect(new Set(a.options[category]).size).toBe(4);
        expect(a.options[category]).toContain(a.combo[category]);
        for (const id of a.options[category]) {
          expect(cardById(id)).not.toBeNull();
          expect(id.startsWith(`${category}_`)).toBe(true);
        }
      }
    }
  });

  it('different seeds give varied combos and answer positions', () => {
    const combos = new Set<string>();
    const positions = new Set<number>();
    for (let seed = 0; seed < 200; seed += 1) {
      const { combo, options } = comboFromSeed(seed);
      combos.add(`${combo.who}|${combo.where}|${combo.what}`);
      positions.add(options.who.indexOf(combo.who));
    }
    expect(combos.size).toBeGreaterThan(150);
    expect(positions.size).toBe(4);
  });
});

describe('scoreRound', () => {
  const combo = { who: 'who_01', where: 'where_02', what: 'what_03' };

  it('guesser +10 per correct, drawer +5 per element guessed by anyone', () => {
    const points = scoreRound(
      combo,
      {
        drawer: { who: 'who_01', where: 'where_02', what: 'what_03' },
        a: { who: 'who_01', where: 'where_09', what: 'what_03' },
        b: { who: 'who_05', where: 'where_02' },
        c: {},
      },
      'drawer',
    );
    expect(points.a).toBe(20);
    expect(points.b).toBe(10);
    expect(points.c).toBe(0);
    // All three elements were guessed by someone: 3 * 5.
    expect(points.drawer).toBe(15);
  });

  it('drawer earns nothing when nobody guesses anything', () => {
    const points = scoreRound(combo, { a: { who: 'who_02' } }, 'drawer');
    expect(points).toEqual({ a: 0, drawer: 0 });
  });
});
