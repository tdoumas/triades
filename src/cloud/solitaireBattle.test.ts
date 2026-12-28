import { describe, expect, it } from 'vitest';
import {
  normalizeSolitaireBattle,
  normalizeSolitaireState,
  rankSolitairePlayers,
  solitaireShareUrl,
} from './solitaireBattle';
import type { SolitairePlayer } from './types';

describe('normalizeSolitaireBattle', () => {
  it('accepts the RPC payload with the revealed seed', () => {
    const battle = normalizeSolitaireBattle({
      id: 'b1',
      family_id: 'f1',
      code: 'k7x2p9',
      difficulty: 'kids',
      seed: 424242,
      status: 'countdown',
      created_by: 'p1',
      starts_at: '2026-12-28T20:00:00Z',
      winner_profile_id: null,
    });
    expect(battle.code).toBe('K7X2P9');
    expect(battle.difficulty).toBe('kids');
    expect(battle.seed).toBe(424242);
    expect(battle.status).toBe('countdown');
  });

  it('keeps the seed secret (null) while waiting and falls back safely', () => {
    const battle = normalizeSolitaireBattle({
      id: 'b1',
      status: 'waiting',
      difficulty: 'weird',
      seed: null,
    });
    expect(battle.seed).toBeNull();
    expect(battle.difficulty).toBe('family');
    expect(normalizeSolitaireBattle({ id: 'b1', status: 'nope' }).status).toBe('waiting');
  });
});

describe('normalizeSolitaireState', () => {
  it('maps and slot-sorts players with foundation progress', () => {
    const state = normalizeSolitaireState({
      battle: { id: 'b1', code: 'ABC234', difficulty: 'kids', seed: 7, status: 'playing' },
      players: [
        {
          battle_id: 'b1', profile_id: 'p2', slot: 2, ready: true, status: 'playing',
          score: 120, foundation_count: 9, moves: 31, won: false, rank: null,
        },
        {
          battle_id: 'b1', profile_id: 'p1', slot: 1, is_host: true, ready: true,
          status: 'finished', score: 640, foundation_count: 52, moves: 88, won: true,
          elapsed_ms: 240000, rank: 1,
        },
      ],
    });
    expect(state.players.map((player) => player.profileId)).toEqual(['p1', 'p2']);
    expect(state.players[0]?.isHost).toBe(true);
    expect(state.players[0]?.foundationCount).toBe(52);
    expect(state.players[0]?.won).toBe(true);
    expect(state.players[1]?.foundationCount).toBe(9);
  });

  it('clamps foundation count to 0..52', () => {
    const state = normalizeSolitaireState({
      battle: { id: 'b1' },
      players: [{ profile_id: 'p1', slot: 1, foundation_count: 99 }],
    });
    expect(state.players[0]?.foundationCount).toBe(52);
  });
});

function player(partial: Partial<SolitairePlayer>): SolitairePlayer {
  return {
    battleId: 'b1',
    profileId: 'p?',
    slot: 1,
    isHost: false,
    ready: true,
    status: 'playing',
    score: 0,
    foundationCount: 0,
    moves: 0,
    won: false,
    elapsedMs: null,
    finishedAt: null,
    rank: null,
    ...partial,
  };
}

describe('rankSolitairePlayers', () => {
  it('winner first, then foundation cards, then score; left sinks', () => {
    const ranked = rankSolitairePlayers([
      player({ profileId: 'a', slot: 1, foundationCount: 30, score: 500 }),
      player({ profileId: 'b', slot: 2, foundationCount: 52, score: 300, won: true, status: 'finished' }),
      player({ profileId: 'c', slot: 3, foundationCount: 30, score: 450 }),
      player({ profileId: 'd', slot: 4, foundationCount: 40, score: 900, status: 'left' }),
    ]);
    expect(ranked.map((p) => p.profileId)).toEqual(['b', 'a', 'c', 'd']);
  });

  it('server rank wins over live numbers', () => {
    const ranked = rankSolitairePlayers([
      player({ profileId: 'a', slot: 1, foundationCount: 10, rank: 2 }),
      player({ profileId: 'b', slot: 2, foundationCount: 5, rank: 1 }),
    ]);
    expect(ranked.map((p) => p.profileId)).toEqual(['b', 'a']);
  });
});

describe('solitaireShareUrl', () => {
  it('adds ?pasientza=CODE', () => {
    expect(solitaireShareUrl('https://example.com/triades/', 'k7x2p9')).toContain(
      'pasientza=K7X2P9',
    );
  });
});
