import { describe, expect, it } from 'vitest';
import {
  blocksShareUrl,
  normalizeBlocksBattle,
  normalizeBlocksState,
  rankBlocksPlayers,
} from './blocksBattle';
import type { BlocksPlayer } from './types';

describe('normalizeBlocksBattle', () => {
  it('accepts the RPC payload with the revealed seed', () => {
    const battle = normalizeBlocksBattle({
      id: 'b1',
      family_id: 'f1',
      code: 'k7x2p9',
      difficulty: 'hard',
      seed: 424242,
      status: 'countdown',
      created_by: 'p1',
      starts_at: '2026-12-27T10:00:00Z',
      winner_profile_id: null,
    });
    expect(battle.code).toBe('K7X2P9');
    expect(battle.difficulty).toBe('hard');
    expect(battle.seed).toBe(424242);
    expect(battle.status).toBe('countdown');
  });

  it('keeps the seed secret (null) while waiting and falls back safely', () => {
    const battle = normalizeBlocksBattle({
      id: 'b1',
      status: 'waiting',
      difficulty: 'weird',
      seed: null,
    });
    expect(battle.seed).toBeNull();
    expect(battle.difficulty).toBe('family');
    expect(normalizeBlocksBattle({ id: 'b1', status: 'nope' }).status).toBe('waiting');
  });
});

describe('normalizeBlocksState', () => {
  it('maps and slot-sorts players with score progress', () => {
    const state = normalizeBlocksState({
      battle: { id: 'b1', code: 'ABC234', difficulty: 'kids', seed: 7, status: 'playing' },
      players: [
        {
          battle_id: 'b1', profile_id: 'p2', slot: 2, ready: true, status: 'playing',
          score: 120, moves: 9, units_cleared: 2, rank: null,
        },
        {
          battle_id: 'b1', profile_id: 'p1', slot: 1, is_host: true, ready: true,
          status: 'finished', score: 340, moves: 21, units_cleared: 6,
          elapsed_ms: 180000, rank: 1,
        },
      ],
    });
    expect(state.players.map((player) => player.profileId)).toEqual(['p1', 'p2']);
    expect(state.players[0]?.isHost).toBe(true);
    expect(state.players[0]?.score).toBe(340);
    expect(state.players[0]?.elapsedMs).toBe(180000);
    expect(state.players[1]?.unitsCleared).toBe(2);
  });
});

describe('rankBlocksPlayers', () => {
  const player = (partial: Partial<BlocksPlayer>): BlocksPlayer => ({
    battleId: 'b1',
    profileId: 'p',
    slot: 1,
    isHost: false,
    ready: false,
    status: 'playing',
    score: 0,
    moves: 0,
    unitsCleared: 0,
    elapsedMs: null,
    finishedAt: null,
    rank: null,
    ...partial,
  });

  it('live ordering is score descending; server rank (shared on ties) wins', () => {
    const live = rankBlocksPlayers([
      player({ profileId: 'a', slot: 1, score: 100, moves: 10 }),
      player({ profileId: 'b', slot: 2, score: 250, moves: 12 }),
      player({ profileId: 'c', slot: 3, score: 100, moves: 8 }),
    ]);
    expect(live.map((p) => p.profileId)).toEqual(['b', 'c', 'a']);

    const final = rankBlocksPlayers([
      player({ profileId: 'a', slot: 1, score: 300, rank: 1, status: 'finished' }),
      player({ profileId: 'b', slot: 2, score: 300, rank: 1, status: 'finished' }),
      player({ profileId: 'c', slot: 3, score: 120, rank: 3, status: 'left' }),
    ]);
    expect(final.map((p) => p.profileId)).toEqual(['a', 'b', 'c']);
    expect(final[0]?.rank).toBe(1);
    expect(final[1]?.rank).toBe(1);
  });
});

describe('blocksShareUrl', () => {
  it('carries the code in ?blocks=', () => {
    expect(blocksShareUrl('https://example.com/game/', 'k7x2p9')).toBe(
      'https://example.com/game/?blocks=K7X2P9',
    );
  });
});
