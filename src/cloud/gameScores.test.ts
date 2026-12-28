import { describe, expect, it } from 'vitest';
import {
  GAME_SCORE_GAMES,
  difficultyLabel,
  gameScoreMeta,
  lingoWordPoints,
  normalizeGameLeaderboardRow,
  sortGameLeaderboard,
  type GameLeaderboardRow,
} from './gameScores';
import { enqueueItem, parseQueue, type QueuedItem } from './queue';

describe('per-game leaderboard meta', () => {
  it('covers all eight games with a score meaning', () => {
    expect(GAME_SCORE_GAMES.map((meta) => meta.game)).toEqual([
      'triades',
      'spot',
      'draw',
      'arrows',
      'quiz',
      'lingo',
      'blocks',
      'solitaire',
    ]);
    for (const meta of GAME_SCORE_GAMES) {
      expect(meta.name.length).toBeGreaterThan(0);
      expect(meta.scoreLabel.length).toBeGreaterThan(0);
      expect(gameScoreMeta(meta.game)).toBe(meta);
    }
  });

  it('labels difficulties in Greek', () => {
    expect(difficultyLabel('kids')).toContain('Παιδιά');
    expect(difficultyLabel('kids5')).toContain('Παιδιά 5');
    expect(difficultyLabel('battle')).toBe('Μάχη');
    expect(difficultyLabel(null)).toBe('');
  });
});

describe('lingo word points', () => {
  it('rewards fewer attempts and penalizes hints', () => {
    expect(lingoWordPoints(true, 1, 6)).toBeGreaterThan(lingoWordPoints(true, 3, 6));
    expect(lingoWordPoints(true, 3, 6)).toBeGreaterThan(lingoWordPoints(true, 6, 6));
    expect(lingoWordPoints(true, 3, 10, 2)).toBeLessThan(lingoWordPoints(true, 3, 10, 0));
    expect(lingoWordPoints(false, 10, 10)).toBe(10);
    expect(lingoWordPoints(true, 10, 10, 2)).toBeGreaterThanOrEqual(20);
  });
});

describe('game leaderboard rows', () => {
  it('normalizes RPC rows', () => {
    const row = normalizeGameLeaderboardRow({
      profile_id: 'p1',
      display_name: '  Άννα ',
      avatar: '🦊',
      role: 'child',
      best_score: '1234',
      best_difficulty: 'kids',
      plays: 5,
      wins: 2,
    });
    expect(row).toEqual({
      profileId: 'p1',
      displayName: 'Άννα',
      avatar: '🦊',
      role: 'child',
      bestScore: 1234,
      bestDifficulty: 'kids',
      plays: 5,
      wins: 2,
    });
    expect(normalizeGameLeaderboardRow(null).bestScore).toBe(0);
    expect(normalizeGameLeaderboardRow({}).bestDifficulty).toBeNull();
  });

  it('sorts by best score, then wins, then plays', () => {
    const base: GameLeaderboardRow = {
      profileId: '',
      displayName: '',
      avatar: '⭐',
      role: 'child',
      bestScore: 0,
      bestDifficulty: null,
      plays: 0,
      wins: 0,
    };
    const rows = [
      { ...base, profileId: 'a', displayName: 'Α', bestScore: 100, wins: 1, plays: 9 },
      { ...base, profileId: 'b', displayName: 'Β', bestScore: 100, wins: 3, plays: 4 },
      { ...base, profileId: 'c', displayName: 'Γ', bestScore: 250, wins: 0, plays: 1 },
      { ...base, profileId: 'd', displayName: 'Δ' },
    ];
    expect(sortGameLeaderboard(rows).map((row) => row.profileId)).toEqual([
      'c',
      'b',
      'a',
      'd',
    ]);
  });
});

describe('game score sync queue', () => {
  const item = (id: string): QueuedItem => ({
    kind: 'gameScore',
    profileId: 'p1',
    familyId: 'f1',
    queuedAt: 1,
    event: {
      game: 'quiz',
      difficulty: 'kids',
      score: 900,
      won: true,
      clientEventId: id,
    },
  });

  it('deduplicates by client event id', () => {
    let queue: QueuedItem[] = [];
    queue = enqueueItem(queue, item('battle:quiz:b1:p1'));
    queue = enqueueItem(queue, item('battle:quiz:b1:p1'));
    queue = enqueueItem(queue, item('other'));
    expect(queue).toHaveLength(2);
  });

  it('parses persisted game scores and drops malformed ones', () => {
    const raw = JSON.stringify([
      item('ok'),
      { kind: 'gameScore', profileId: 'p1', familyId: 'f1', queuedAt: 1, event: { game: 'chess', difficulty: 'kids', score: 1, won: false, clientEventId: 'bad' } },
      { kind: 'gameScore', profileId: 'p1', familyId: 'f1', event: {} },
    ]);
    const parsed = parseQueue(raw);
    expect(parsed).toHaveLength(1);
    expect(parsed[0]?.kind).toBe('gameScore');
  });
});
