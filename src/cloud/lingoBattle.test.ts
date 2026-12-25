import { describe, expect, it } from 'vitest';
import {
  lingoShareUrl,
  normalizeLingoGuess,
  normalizeLingoState,
  rankLingoPlayers,
} from './lingoBattle';
import type { LingoPlayer } from './types';

function statePayload(status: string, extra: Record<string, unknown> = {}) {
  return {
    battle: {
      id: 'battle-1',
      family_id: 'family-1',
      host_profile_id: 'profile-1',
      code: 'ABC234',
      difficulty: 'kids',
      word_length: 4,
      max_attempts: 8,
      status,
      starts_at: '2026-12-25T10:00:00Z',
      finished_at: null,
      winner_profile_id: null,
      expires_at: '2026-12-25T10:30:00Z',
      created_at: '2026-12-25T09:59:00Z',
    },
    players: [
      {
        battle_id: 'battle-1',
        profile_id: 'profile-2',
        slot: 2,
        is_host: false,
        ready: true,
        status: 'playing',
        attempts_used: 3,
        solved: false,
        finished_at: null,
        rank: null,
      },
      {
        battle_id: 'battle-1',
        profile_id: 'profile-1',
        slot: 1,
        is_host: true,
        ready: true,
        status: 'playing',
        attempts_used: 2,
        solved: false,
        finished_at: null,
        rank: null,
      },
    ],
    my_guesses: [
      { guess: 'ΓΑΤΑ', pattern: 'GXYX' },
      { guess: 'ΩΩΩΩ', pattern: 'BAD!' },
    ],
    category_emoji: '🐾',
    ...extra,
  };
}

describe('normalizeLingoState', () => {
  it('normalizes battle, players sorted by slot, and own guesses', () => {
    const state = normalizeLingoState(statePayload('playing'));
    expect(state.battle.difficulty).toBe('kids');
    expect(state.battle.wordLength).toBe(4);
    expect(state.battle.maxAttempts).toBe(8);
    expect(state.battle.createdBy).toBe('profile-1');
    expect(state.players.map((player) => player.slot)).toEqual([1, 2]);
    expect(state.players[0]?.attemptsUsed).toBe(2);
    // The malformed guess row is dropped.
    expect(state.myGuesses).toEqual([{ guess: 'ΓΑΤΑ', pattern: 'GXYX' }]);
    expect(state.categoryEmoji).toBe('🐾');
  });

  it('never exposes the word before the battle is finished', () => {
    const playing = normalizeLingoState(
      statePayload('playing', { word: 'ΓΑΤΑ' }),
    );
    expect(playing.word).toBeNull();
    const finished = normalizeLingoState(
      statePayload('finished', { word: 'ΓΑΤΑ' }),
    );
    expect(finished.word).toBe('ΓΑΤΑ');
  });

  it('defaults to classic, no hard mode, no clock, no first letter', () => {
    const state = normalizeLingoState(statePayload('playing', { first_letter: 'Γ' }));
    expect(state.battle.variant).toBe('classic');
    expect(state.battle.hardMode).toBe(false);
    expect(state.battle.timeLimitSeconds).toBeNull();
    // A first letter must never be trusted in classic.
    expect(state.firstLetter).toBeNull();
  });

  it('normalizes variant, hard mode, clock and given first letter', () => {
    const payload = statePayload('playing', { first_letter: 'Γ' });
    Object.assign(payload.battle, {
      variant: 'first-timed',
      hard_mode: true,
      time_limit_seconds: 120,
    });
    const state = normalizeLingoState(payload);
    expect(state.battle.variant).toBe('first-timed');
    expect(state.battle.hardMode).toBe(true);
    expect(state.battle.timeLimitSeconds).toBe(120);
    expect(state.firstLetter).toBe('Γ');
  });

  it('falls back to the variant clock and rejects bad first letters', () => {
    const payload = statePayload('playing', { first_letter: 'ΓΑ' });
    Object.assign(payload.battle, { variant: 'first-timed' });
    const state = normalizeLingoState(payload);
    expect(state.battle.timeLimitSeconds).toBe(120);
    expect(state.firstLetter).toBeNull();

    const relaxed = statePayload('playing', { first_letter: 'Μ' });
    Object.assign(relaxed.battle, {
      variant: 'first',
      time_limit_seconds: 120,
    });
    const relaxedState = normalizeLingoState(relaxed);
    expect(relaxedState.battle.variant).toBe('first');
    expect(relaxedState.battle.timeLimitSeconds).toBeNull();
    expect(relaxedState.firstLetter).toBe('Μ');
  });

  it('falls back to family defaults for unknown difficulty', () => {
    const payload = statePayload('waiting');
    payload.battle.difficulty = 'extreme';
    payload.battle.word_length = 0;
    payload.battle.max_attempts = 0;
    const state = normalizeLingoState(payload);
    expect(state.battle.difficulty).toBe('family');
    expect(state.battle.wordLength).toBe(5);
    expect(state.battle.maxAttempts).toBe(6);
  });
});

describe('normalizeLingoGuess', () => {
  it('rejects bad patterns and length mismatches', () => {
    expect(normalizeLingoGuess({ guess: 'ΓΑΤΑ', pattern: 'GGGG' })).toEqual({
      guess: 'ΓΑΤΑ',
      pattern: 'GGGG',
    });
    expect(normalizeLingoGuess({ guess: 'ΓΑΤΑ', pattern: 'GGG' })).toBeNull();
    expect(normalizeLingoGuess({ guess: 'ΓΑΤΑ', pattern: 'GGGA' })).toBeNull();
    expect(normalizeLingoGuess(null)).toBeNull();
  });
});

function player(partial: Partial<LingoPlayer>): LingoPlayer {
  return {
    battleId: 'battle-1',
    profileId: 'profile-x',
    slot: 1,
    isHost: false,
    ready: true,
    status: 'finished',
    attemptsUsed: 6,
    hintsUsed: 0,
    solved: false,
    finishedAt: null,
    rank: null,
    ...partial,
  };
}

describe('rankLingoPlayers', () => {
  it('orders solved by attempts then finish time, left last', () => {
    const ranked = rankLingoPlayers([
      player({ profileId: 'left', slot: 4, status: 'left', solved: true, attemptsUsed: 1 }),
      player({ profileId: 'exhausted', slot: 3, attemptsUsed: 6 }),
      player({
        profileId: 'slow',
        slot: 2,
        solved: true,
        attemptsUsed: 3,
        finishedAt: '2026-12-25T10:02:00Z',
      }),
      player({
        profileId: 'fast',
        slot: 1,
        solved: true,
        attemptsUsed: 3,
        finishedAt: '2026-12-25T10:01:00Z',
      }),
      player({
        profileId: 'best',
        slot: 5,
        solved: true,
        attemptsUsed: 2,
        finishedAt: '2026-12-25T10:03:00Z',
      }),
    ]);
    expect(ranked.map((entry) => entry.profileId)).toEqual([
      'best',
      'fast',
      'slow',
      'exhausted',
      'left',
    ]);
  });

  it('prefers server ranks when present', () => {
    const ranked = rankLingoPlayers([
      player({ profileId: 'second', rank: 2, solved: true, attemptsUsed: 1 }),
      player({ profileId: 'first', rank: 1, solved: true, attemptsUsed: 5 }),
    ]);
    expect(ranked.map((entry) => entry.profileId)).toEqual(['first', 'second']);
  });
});

describe('lingoShareUrl', () => {
  it('builds an invite link with the lingo parameter', () => {
    expect(lingoShareUrl('https://example.com/triades/', 'ABC234')).toContain(
      'lingo=ABC234',
    );
  });
});
