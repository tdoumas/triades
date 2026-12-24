import { describe, expect, it } from 'vitest';
import {
  arrowsShareUrl,
  normalizeArrowsBattle,
  normalizeArrowsState,
  rankArrowsPlayers,
} from './arrowsBattle';
import type { ArrowsPlayer } from './types';

describe('normalizeArrowsBattle', () => {
  it('accepts the snake_case table row', () => {
    const battle = normalizeArrowsBattle({
      id: 'b1',
      family_id: 'f1',
      code: 'k7x2p9',
      level: 12,
      seed: 424242,
      total_arrows: 39,
      status: 'playing',
      created_by: 'p1',
      starts_at: '2026-12-24T17:00:00Z',
      winner_profile_id: null,
    });
    expect(battle.code).toBe('K7X2P9');
    expect(battle.level).toBe(12);
    expect(battle.seed).toBe(424242);
    expect(battle.totalArrows).toBe(39);
    expect(battle.status).toBe('playing');
  });

  it('falls back safely on unknown status and clamps the level', () => {
    const battle = normalizeArrowsBattle({ id: 'b1', status: 'weird', level: 99 });
    expect(battle.status).toBe('waiting');
    expect(battle.level).toBe(30);
  });
});

describe('normalizeArrowsState', () => {
  it('maps and slot-sorts players with progress', () => {
    const state = normalizeArrowsState({
      battle: { id: 'b1', code: 'ABC234', level: 5, seed: 1, total_arrows: 16, status: 'playing' },
      players: [
        {
          battle_id: 'b1', profile_id: 'p2', slot: 2, ready: true, status: 'playing',
          arrows_cleared: 4, arrows_remaining: 12, hearts: 2, moves: 5, rank: null,
        },
        {
          battle_id: 'b1', profile_id: 'p1', slot: 1, is_host: true, ready: true,
          status: 'finished', arrows_cleared: 16, arrows_remaining: 0, hearts: 3,
          moves: 16, elapsed_ms: 42000, rank: 1,
        },
      ],
    });
    expect(state.players.map((player) => player.profileId)).toEqual(['p1', 'p2']);
    expect(state.players[0]?.isHost).toBe(true);
    expect(state.players[0]?.elapsedMs).toBe(42000);
    expect(state.players[1]?.arrowsRemaining).toBe(12);
    expect(state.players[1]?.hearts).toBe(2);
  });
});

describe('rankArrowsPlayers', () => {
  const player = (partial: Partial<ArrowsPlayer>): ArrowsPlayer => ({
    battleId: 'b1',
    profileId: 'p',
    slot: 1,
    isHost: false,
    ready: false,
    status: 'playing',
    arrowsCleared: 0,
    arrowsRemaining: 10,
    hearts: 3,
    moves: 0,
    elapsedMs: null,
    finishedAt: null,
    rank: null,
    ...partial,
  });

  it('finishers first by elapsed, then cleared/hearts; server rank wins', () => {
    const ranked = rankArrowsPlayers([
      player({ profileId: 'failed', slot: 4, status: 'failed', arrowsCleared: 9, hearts: 0 }),
      player({ profileId: 'slow', slot: 2, status: 'finished', arrowsCleared: 10, elapsedMs: 90000 }),
      player({ profileId: 'fast', slot: 3, status: 'finished', arrowsCleared: 10, elapsedMs: 60000 }),
      player({ profileId: 'left', slot: 1, status: 'left', arrowsCleared: 3 }),
    ]);
    expect(ranked.map((entry) => entry.profileId)).toEqual(['fast', 'slow', 'failed', 'left']);

    const byRank = rankArrowsPlayers([
      player({ profileId: 'b', slot: 2, rank: 2 }),
      player({ profileId: 'a', slot: 1, rank: 1 }),
    ]);
    expect(byRank.map((entry) => entry.profileId)).toEqual(['a', 'b']);
  });
});

describe('arrowsShareUrl', () => {
  it('adds the arrows code parameter', () => {
    expect(arrowsShareUrl('https://example.com/triades/', 'k7x2p9')).toBe(
      'https://example.com/triades/?arrows=K7X2P9',
    );
  });
});
