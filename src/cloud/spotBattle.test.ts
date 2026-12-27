import { describe, expect, it } from 'vitest';
import {
  claimsForRound,
  normalizeSpotBattle,
  normalizeSpotState,
  spotShareUrl,
} from './spotBattle';

describe('normalizeSpotBattle', () => {
  it('accepts the snake_case table row', () => {
    const battle = normalizeSpotBattle({
      id: 'b1',
      family_id: 'f1',
      code: 'k7x2p9',
      seeds: [11, 22, 33],
      status: 'playing',
      current_round: 2,
      created_by: 'p1',
      starts_at: '2026-12-24T17:00:00Z',
      round_starts_at: '2026-12-24T17:01:00Z',
      winner_profile_id: null,
    });
    expect(battle.code).toBe('K7X2P9');
    expect(battle.seeds).toEqual([11, 22, 33]);
    expect(battle.currentRound).toBe(2);
    expect(battle.roundStartsAt).toBe('2026-12-24T17:01:00Z');
  });

  it('keeps a valid difference_count and defaults old rows to 5', () => {
    expect(normalizeSpotBattle({ id: 'b1', difference_count: 12 }).differenceCount).toBe(12);
    expect(normalizeSpotBattle({ id: 'b1', difference_count: 8 }).differenceCount).toBe(8);
    expect(normalizeSpotBattle({ id: 'b1' }).differenceCount).toBe(5);
    expect(normalizeSpotBattle({ id: 'b1', difference_count: 7 }).differenceCount).toBe(5);
  });

  it('falls back safely on unknown status and clamps the round', () => {
    const battle = normalizeSpotBattle({ id: 'b1', status: 'weird', current_round: 9 });
    expect(battle.status).toBe('waiting');
    expect(battle.currentRound).toBe(3);
    expect(battle.seeds).toEqual([]);
  });
});

describe('normalizeSpotState + claimsForRound', () => {
  it('maps players/claims and groups claims by round', () => {
    const state = normalizeSpotState({
      battle: { id: 'b1', code: 'ABC234', seeds: [1, 2, 3], status: 'playing', current_round: 2 },
      players: [
        { battle_id: 'b1', profile_id: 'p2', slot: 2, ready: true, status: 'playing', score: 3, rank: null },
        { battle_id: 'b1', profile_id: 'p1', slot: 1, is_host: true, ready: true, status: 'playing', score: 4, rank: null },
      ],
      claims: [
        { battle_id: 'b1', round: 1, difference_index: 0, profile_id: 'p1' },
        { battle_id: 'b1', round: 2, difference_index: 3, profile_id: 'p2' },
        { battle_id: 'b1', round: 2, difference_index: 1, profile_id: 'p1' },
      ],
    });
    expect(state.players.map((player) => player.profileId)).toEqual(['p1', 'p2']);
    expect(state.players[0]?.isHost).toBe(true);
    const round2 = claimsForRound(state.claims, 2);
    expect(round2.get(3)).toBe('p2');
    expect(round2.get(1)).toBe('p1');
    expect(round2.has(0)).toBe(false);
  });
});

describe('spotShareUrl', () => {
  it('adds the spot code parameter', () => {
    expect(spotShareUrl('https://example.com/triades/', 'k7x2p9')).toBe(
      'https://example.com/triades/?spot=K7X2P9',
    );
  });
});
