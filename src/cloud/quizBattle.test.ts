import { describe, expect, it } from 'vitest';
import {
  normalizeQuizBattle,
  normalizeQuizQuestion,
  normalizeQuizState,
  quizShareUrl,
  rankQuizPlayers,
} from './quizBattle';
import type { QuizPlayer } from './types';

describe('normalizeQuizBattle', () => {
  it('accepts the snake_case table row', () => {
    const battle = normalizeQuizBattle({
      id: 'b1',
      family_id: 'f1',
      code: 'k7x2p9',
      category: 'animals',
      difficulty: 'kids',
      status: 'playing',
      current_question: 3,
      questions_total: 10,
      created_by: 'p1',
      starts_at: '2026-12-25T12:00:00Z',
      winner_profile_id: null,
    });
    expect(battle.code).toBe('K7X2P9');
    expect(battle.category).toBe('animals');
    expect(battle.difficulty).toBe('kids');
    expect(battle.currentQuestion).toBe(3);
    expect(battle.status).toBe('playing');
  });

  it('falls back safely on unknown values', () => {
    const battle = normalizeQuizBattle({
      id: 'b1',
      status: 'weird',
      category: 'nope',
      difficulty: 'impossible',
      current_question: 99,
    });
    expect(battle.status).toBe('waiting');
    expect(battle.category).toBe('all');
    expect(battle.difficulty).toBe('family');
    expect(battle.currentQuestion).toBe(10);
  });
});

describe('normalizeQuizQuestion anti-leak', () => {
  const base = {
    question_no: 2,
    question_id: 'animals-kids-01',
    option_order: [2, 0, 3, 1],
    starts_at: '2026-12-25T12:00:00Z',
    ends_at: '2026-12-25T12:00:20Z',
    my_answer: 1,
    answered_count: 1,
  };

  it('never exposes the correct index or answers while answering', () => {
    const question = normalizeQuizQuestion({
      ...base,
      phase: 'answering',
      correct_display_index: 0,
      answers: [{ profile_id: 'p2', display_index: 0, correct: true, points: 190 }],
    });
    expect(question?.phase).toBe('answering');
    expect(question?.correctDisplayIndex).toBeNull();
    expect(question?.answers).toEqual([]);
    expect(question?.myAnswer).toBe(1);
    expect(question?.optionOrder).toEqual([2, 0, 3, 1]);
  });

  it('exposes correct index and answers during reveal', () => {
    const question = normalizeQuizQuestion({
      ...base,
      phase: 'reveal',
      correct_display_index: 0,
      reveal_until: '2026-12-25T12:00:24Z',
      answers: [
        { profile_id: 'p1', display_index: 1, correct: false, points: 0 },
        { profile_id: 'p2', display_index: 0, correct: true, points: 190 },
      ],
    });
    expect(question?.correctDisplayIndex).toBe(0);
    expect(question?.answers).toHaveLength(2);
    expect(question?.answers[1]?.points).toBe(190);
  });

  it('returns null for missing questions and fixes bad option orders', () => {
    expect(normalizeQuizQuestion(null)).toBeNull();
    expect(normalizeQuizQuestion({})).toBeNull();
    const question = normalizeQuizQuestion({
      ...base,
      phase: 'answering',
      option_order: [9, 9],
    });
    expect(question?.optionOrder).toEqual([0, 1, 2, 3]);
  });
});

describe('normalizeQuizState + ranking', () => {
  it('maps and slot-sorts players with scores', () => {
    const state = normalizeQuizState({
      battle: {
        id: 'b1',
        code: 'ABC234',
        category: 'all',
        difficulty: 'family',
        status: 'playing',
        current_question: 1,
        questions_total: 10,
      },
      players: [
        {
          battle_id: 'b1', profile_id: 'p2', slot: 2, ready: true,
          status: 'playing', score: 150, correct_count: 1, rank: null,
        },
        {
          battle_id: 'b1', profile_id: 'p1', slot: 1, is_host: true,
          ready: true, status: 'playing', score: 320, correct_count: 2,
          rank: null,
        },
      ],
      question: null,
    });
    expect(state.players.map((player) => player.profileId)).toEqual(['p1', 'p2']);
    expect(state.players[0]?.score).toBe(320);
    expect(state.question).toBeNull();
  });

  it('ranks by server rank, then score and correct count', () => {
    const player = (partial: Partial<QuizPlayer>): QuizPlayer => ({
      battleId: 'b1',
      profileId: 'p?',
      slot: 1,
      isHost: false,
      ready: true,
      status: 'playing',
      score: 0,
      correctCount: 0,
      rank: null,
      ...partial,
    });
    const ranked = rankQuizPlayers([
      player({ profileId: 'low', slot: 3, score: 100, correctCount: 1 }),
      player({ profileId: 'tie-b', slot: 2, score: 300, correctCount: 2 }),
      player({ profileId: 'tie-a', slot: 1, score: 300, correctCount: 3 }),
    ]);
    expect(ranked.map((p) => p.profileId)).toEqual(['tie-a', 'tie-b', 'low']);
    const finished = rankQuizPlayers([
      player({ profileId: 'second', slot: 1, score: 900, rank: 2 }),
      player({ profileId: 'first', slot: 2, score: 100, rank: 1 }),
    ]);
    expect(finished.map((p) => p.profileId)).toEqual(['first', 'second']);
  });

  it('builds share urls with ?quiz=CODE', () => {
    expect(quizShareUrl('https://example.com/triades/', 'k7x2p9')).toBe(
      'https://example.com/triades/?quiz=K7X2P9',
    );
  });
});
