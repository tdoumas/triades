import { describe, expect, it } from 'vitest';
import {
  drawShareUrl,
  normalizeDrawState,
  normalizeStrokeEvent,
  replayStrokes,
} from './drawBattle';

describe('normalizeDrawState', () => {
  it('keeps combo null for guessers and parses options/my guesses', () => {
    const state = normalizeDrawState({
      battle: {
        id: 'b1',
        family_id: 'f1',
        code: 'K7X2P9',
        status: 'playing',
        rounds_total: 3,
        current_round: 2,
      },
      players: [
        { profile_id: 'p2', slot: 2, status: 'playing', score: 20 },
        { profile_id: 'p1', slot: 1, status: 'playing', score: 10, is_host: true },
      ],
      round: {
        round: 2,
        drawer_profile_id: 'p1',
        status: 'playing',
        starts_at: '2026-12-24T18:00:00Z',
        ends_at: '2026-12-24T18:01:30Z',
        options: {
          who: ['who_01', 'who_02', 'who_03', 'who_04'],
          where: ['where_01', 'where_02', 'where_03', 'where_04'],
          what: ['what_01', 'what_02', 'what_03', 'what_04'],
        },
        combo: null,
        my_guesses: { who: 'who_02' },
      },
      reveal: null,
    });
    expect(state.players.map((p) => p.profileId)).toEqual(['p1', 'p2']);
    expect(state.round?.combo).toBeNull();
    expect(state.round?.options.who).toHaveLength(4);
    expect(state.round?.myGuesses).toEqual({ who: 'who_02' });
    expect(state.reveal).toBeNull();
    expect(state.battle.difficulty).toBe('easy');
  });

  it('parses reveal combo and guesses', () => {
    const state = normalizeDrawState({
      battle: { id: 'b1', code: 'K7X2P9', status: 'finished' },
      players: [],
      round: null,
      reveal: {
        round: 3,
        drawer_profile_id: 'p1',
        combo: { who: 'who_01', where: 'where_02', what: 'what_03' },
        guesses: { p2: { who: 'who_01', what: 'what_09' } },
      },
    });
    expect(state.reveal?.combo.who).toBe('who_01');
    expect(state.reveal?.guesses.p2?.what).toBe('what_09');
  });
});

describe('stroke events', () => {
  it('normalizes and clamps stroke points', () => {
    const event = normalizeStrokeEvent({
      t: 'stroke',
      id: 's1',
      color: 'red',
      width: 999,
      points: [[-5, 50], [1200, 60], ['x', 1]],
    });
    expect(event).toEqual({
      t: 'stroke',
      id: 's1',
      color: '#222222',
      width: 60,
      points: [[0, 50], [1000, 60]],
    });
    expect(normalizeStrokeEvent({ t: 'nope' })).toBeNull();
    expect(normalizeStrokeEvent({ t: 'stroke', points: [] })).toBeNull();
  });

  it('replay honours undo and clear', () => {
    const a = { t: 'stroke' as const, id: 'a', color: '#111111', width: 8, points: [[1, 1]] as Array<[number, number]> };
    const b = { t: 'stroke' as const, id: 'b', color: '#222222', width: 8, points: [[2, 2]] as Array<[number, number]> };
    expect(replayStrokes([a, b, { t: 'undo' }]).map((s) => s.id)).toEqual(['a']);
    expect(replayStrokes([a, { t: 'clear' }, b]).map((s) => s.id)).toEqual(['b']);
  });
});

describe('drawShareUrl', () => {
  it('adds ?draw=CODE', () => {
    expect(drawShareUrl('https://example.com/triades/', 'k7x2p9')).toBe(
      'https://example.com/triades/?draw=K7X2P9',
    );
  });
});
