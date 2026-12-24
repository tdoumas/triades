import { describe, expect, it } from 'vitest';
import { defaultProgress, normalizeProgress, type Progress } from '../storage';
import {
  battleOutcome,
  battleProgressRatio,
  battleShareUrl,
  cloudRowToProgress,
  countdownSeconds,
  escapeHtml,
  isValidPin,
  leaderboardTotals,
  medalForRank,
  mergeProgress,
  normalizeBattle,
  normalizeBattlePlayer,
  normalizeCode,
  normalizeLeaderboardRow,
  normalizeProfile,
  normalizeRank,
  opponentsOf,
  progressToCloudRow,
  rankPlayers,
  sortLeaderboard,
} from './helpers';
import {
  claimGuestProgress,
  guestProgressClaimed,
  loadGuestSnapshot,
  loadProfileSnapshot,
  saveGuestSnapshot,
  saveProfileSnapshot,
} from './localProgress';
import { enqueueItem, flushQueue, parseQueue, SyncQueueStore, type QueuedItem } from './queue';

function progress(partial: Partial<Progress>): Progress {
  return { ...defaultProgress(), ...partial };
}

describe('code normalization and validation', () => {
  it('trims, removes spaces and uppercases codes, keeping hyphens', () => {
    expect(normalizeCode('  ab c-12 ')).toBe('ABC-12');
    expect(normalizeCode('xyz789')).toBe('XYZ789');
    expect(normalizeCode(null)).toBe('');
  });

  it('validates PIN lengths', () => {
    expect(isValidPin('123456', 6)).toBe(true);
    expect(isValidPin('1234', 6)).toBe(false);
    expect(isValidPin('1234', 4)).toBe(true);
    expect(isValidPin('12a4', 4)).toBe(false);
  });

  it('escapes user-controlled names and avatars', () => {
    expect(escapeHtml('<img src=x onerror="a">')).toBe(
      '&lt;img src=x onerror=&quot;a&quot;&gt;',
    );
    expect(escapeHtml("o'clock & co")).toBe('o&#39;clock &amp; co');
  });

  it('builds share urls with the battle code', () => {
    expect(battleShareUrl('https://example.com/triades/', ' ab c ')).toBe(
      'https://example.com/triades/?battle=ABC',
    );
    expect(battleShareUrl('https://example.com/?x=1', 'K7')).toBe(
      'https://example.com/?x=1&battle=K7',
    );
  });
});

describe('progress merge', () => {
  const local = progress({
    currentLevel: 5,
    unlockedLevel: 6,
    bestScores: { '1': 900, '2': 500 },
    bestTimesMs: { '1': 120000, '2': 90000 },
    theme: 'forest',
    sound: false,
    vibration: true,
  });
  const cloud = progress({
    currentLevel: 3,
    unlockedLevel: 8,
    bestScores: { '1': 700, '3': 1100 },
    bestTimesMs: { '1': 100000, '3': 80000 },
    theme: 'wizard',
    sound: true,
    vibration: false,
  });

  it('takes max levels/scores, min times, cloud settings on first login', () => {
    const merged = mergeProgress(local, cloud, 'cloud');
    expect(merged.unlockedLevel).toBe(8);
    expect(merged.currentLevel).toBe(5);
    expect(merged.bestScores).toEqual({ '1': 900, '2': 500, '3': 1100 });
    expect(merged.bestTimesMs).toEqual({ '1': 100000, '2': 90000, '3': 80000 });
    expect(merged.theme).toBe('wizard');
    expect(merged.sound).toBe(true);
    expect(merged.vibration).toBe(false);
  });

  it('lets device settings win during later syncs', () => {
    const merged = mergeProgress(local, cloud, 'local');
    expect(merged.theme).toBe('forest');
    expect(merged.sound).toBe(false);
    expect(merged.unlockedLevel).toBe(8);
  });

  it('caps current level at the merged unlocked level', () => {
    const merged = mergeProgress(
      progress({ currentLevel: 20, unlockedLevel: 20 }),
      progress({ currentLevel: 2, unlockedLevel: 3 }),
    );
    expect(merged.currentLevel).toBe(20);
    const capped = mergeProgress(
      progress({ currentLevel: 9, unlockedLevel: 4 }),
      progress({ currentLevel: 1, unlockedLevel: 2 }),
    );
    expect(capped.currentLevel).toBe(4);
  });

  it('returns local progress unchanged when no cloud copy exists', () => {
    expect(mergeProgress(local, null)).toEqual(local);
  });

  it('round-trips through the cloud row shape', () => {
    const row = progressToCloudRow('p1', 'f1', local);
    expect(row.profile_id).toBe('p1');
    expect(row.best_times_ms).toEqual(local.bestTimesMs);
    expect(cloudRowToProgress(row)).toEqual(local);
    expect(cloudRowToProgress(null)).toBeNull();
  });

  it('migrates stored progress without best times', () => {
    const migrated = normalizeProgress({
      currentLevel: 2,
      unlockedLevel: 3,
      bestScores: { '1': 800 },
      sound: true,
      vibration: true,
      theme: 'classic',
    });
    expect(migrated.bestTimesMs).toEqual({});
    expect(
      normalizeProgress({ bestTimesMs: { '1': 5000, '2': -3, '3': 'x' } }).bestTimesMs,
    ).toEqual({ '1': 5000 });
  });
});

describe('leaderboard helpers', () => {
  const rows = [
    normalizeLeaderboardRow({
      profile_id: 'a',
      display_name: 'Άννα',
      avatar: '🦊',
      role: 'child',
      total_score: 3000,
      unlocked_level: 5,
      best_times_ms: { '1': 60000 },
      battle_wins: 2,
      battle_losses: 1,
      battle_draws: 0,
    }),
    normalizeLeaderboardRow({
      profile_id: 'b',
      display_name: 'Μαρία',
      avatar: '🐼',
      role: 'parent',
      total_score: 3000,
      unlocked_level: 7,
      best_times_ms: {},
      battle_wins: 0,
      battle_losses: 0,
      battle_draws: 1,
    }),
    normalizeLeaderboardRow({
      profile_id: 'c',
      display_name: 'Νίκος',
      avatar: '🦉',
      role: 'child',
      total_score: 5000,
      unlocked_level: 4,
      best_times_ms: { '2': 45000 },
      battle_wins: 1,
      battle_losses: 2,
      battle_draws: 0,
    }),
  ];

  it('sorts by total score, then unlocked level', () => {
    expect(sortLeaderboard(rows).map((row) => row.profileId)).toEqual(['c', 'b', 'a']);
  });

  it('aggregates totals', () => {
    expect(leaderboardTotals(rows)).toEqual({
      profiles: 3,
      totalScore: 11000,
      battlesPlayed: 7,
    });
  });

  it('normalizes profiles from both camelCase and snake_case', () => {
    expect(
      normalizeProfile({ id: '1', familyId: 'f', displayName: 'Α', avatar: '⭐', role: 'parent' })
        .role,
    ).toBe('parent');
    const snake = normalizeProfile({
      id: '2',
      family_id: 'f',
      display_name: 'Β',
      avatar: '🦊',
      role: 'child',
      auth_user_id: 'u2',
    });
    expect(snake.familyId).toBe('f');
    expect(snake.authUserId).toBe('u2');
  });
});

describe('battle helpers', () => {
  const battle = normalizeBattle({
    id: 'b1',
    family_id: 'f1',
    code: 'k7x2',
    level: 4,
    seed: 12345,
    status: 'finished',
    created_by: 'a',
    starts_at: '2026-12-24T10:00:00.000Z',
    winner_profile_id: null,
  });
  const playerA = normalizeBattlePlayer({
    battle_id: 'b1',
    profile_id: 'a',
    slot: 1,
    ready: true,
    status: 'finished',
    tiles_cleared: 48,
    tiles_remaining: 0,
    score: 1200,
    moves: 48,
    elapsed_ms: 90000,
  });
  const playerB = normalizeBattlePlayer({
    battle_id: 'b1',
    profile_id: 'b',
    slot: 2,
    ready: true,
    status: 'failed',
    tiles_cleared: 30,
    tiles_remaining: 18,
    score: 700,
    moves: 37,
    elapsed_ms: null,
  });

  it('normalizes battle and player rows', () => {
    expect(battle.code).toBe('K7X2');
    expect(battle.seed).toBe(12345);
    expect(playerA.elapsedMs).toBe(90000);
    expect(playerB.elapsedMs).toBeNull();
  });

  it('computes progress ratio and countdown', () => {
    expect(battleProgressRatio(playerA)).toBe(1);
    expect(battleProgressRatio(playerB)).toBeCloseTo(30 / 48);
    expect(battleProgressRatio(null)).toBe(0);
    expect(countdownSeconds(battle.startsAt, Date.parse('2026-12-24T09:59:57.000Z'))).toBe(3);
    expect(countdownSeconds(null, 0)).toBeNull();
  });

  it('derives win/loss/draw outcomes', () => {
    expect(battleOutcome(battle, [playerA, playerB], 'a')).toBe('win');
    expect(battleOutcome(battle, [playerA, playerB], 'b')).toBe('loss');
    const bothFailed = [
      { ...playerA, status: 'failed' as const },
      { ...playerB, status: 'failed' as const },
    ];
    expect(battleOutcome(battle, bothFailed, 'a')).toBe('draw');
    expect(
      battleOutcome({ ...battle, status: 'playing' }, [playerA, playerB], 'a'),
    ).toBe('pending');
    expect(
      battleOutcome({ ...battle, winnerProfileId: 'b' }, [playerA, playerB], 'a'),
    ).toBe('loss');
  });

  it('normalizes rank values', () => {
    expect(normalizeRank(1)).toBe(1);
    expect(normalizeRank('3')).toBe(3);
    expect(normalizeRank(0)).toBeNull();
    expect(normalizeRank(5)).toBeNull();
    expect(normalizeRank(2.5)).toBeNull();
    expect(normalizeRank(null)).toBeNull();
    expect(normalizeRank(undefined)).toBeNull();
    expect(normalizeBattlePlayer({ profile_id: 'x', rank: 2 }).rank).toBe(2);
    expect(normalizeBattlePlayer({ profile_id: 'x' }).rank).toBeNull();
    expect(medalForRank(1)).toBe('🥇');
    expect(medalForRank(4)).toBe('4️⃣');
    expect(medalForRank(null)).toBe('');
  });

  it('ranks multiplayer battles: finishers, then failed/left by progress', () => {
    const mk = (partial: Record<string, unknown>) =>
      normalizeBattlePlayer({
        battle_id: 'b1',
        ready: false,
        tiles_remaining: 0,
        score: 0,
        moves: 0,
        elapsed_ms: null,
        ...partial,
      });
    const players = [
      mk({ profile_id: 'd', slot: 4, status: 'left', tiles_cleared: 10, elapsed_ms: 30000 }),
      mk({ profile_id: 'b', slot: 2, status: 'finished', rank: 2, tiles_cleared: 48, elapsed_ms: 120000 }),
      mk({ profile_id: 'c', slot: 3, status: 'failed', tiles_cleared: 40, elapsed_ms: 80000 }),
      mk({ profile_id: 'a', slot: 1, status: 'finished', rank: 1, tiles_cleared: 48, elapsed_ms: 90000 }),
    ];
    expect(rankPlayers(players).map((player) => player.profileId)).toEqual([
      'a',
      'b',
      'c',
      'd',
    ]);
    expect(opponentsOf(players, 'a').map((player) => player.profileId)).toEqual([
      'b',
      'c',
      'd',
    ]);
    expect(battleOutcome(battle, players, 'a')).toBe('win');
    expect(battleOutcome(battle, players, 'c')).toBe('loss');
  });

  it('ranks without server ranks and treats no-finisher as draw', () => {
    const mk = (partial: Record<string, unknown>) =>
      normalizeBattlePlayer({
        battle_id: 'b1',
        ready: false,
        tiles_remaining: 0,
        score: 0,
        moves: 0,
        elapsed_ms: null,
        ...partial,
      });
    const players = [
      mk({ profile_id: 'a', slot: 1, status: 'failed', tiles_cleared: 20, elapsed_ms: 50000 }),
      mk({ profile_id: 'b', slot: 2, status: 'failed', tiles_cleared: 35, elapsed_ms: 70000 }),
      mk({ profile_id: 'c', slot: 3, status: 'playing', tiles_cleared: 44 }),
    ];
    expect(rankPlayers(players).map((player) => player.profileId)).toEqual([
      'b',
      'a',
      'c',
    ]);
    expect(battleOutcome(battle, players.slice(0, 2), 'a')).toBe('draw');
  });
});

describe('sync queue', () => {
  const scoreItem = (id: string): QueuedItem => ({
    kind: 'score',
    profileId: 'p1',
    familyId: 'f1',
    queuedAt: 1,
    event: { level: 1, score: 900, elapsedMs: 60000, moves: 36, clientEventId: id },
  });
  const progressItem = (level: number): QueuedItem => ({
    kind: 'progress',
    profileId: 'p1',
    familyId: 'f1',
    queuedAt: level,
    progress: progress({ currentLevel: level, unlockedLevel: level }),
  });

  it('deduplicates score events and coalesces progress per profile', () => {
    let queue: QueuedItem[] = [];
    queue = enqueueItem(queue, scoreItem('e1'));
    queue = enqueueItem(queue, scoreItem('e1'));
    queue = enqueueItem(queue, progressItem(2));
    queue = enqueueItem(queue, progressItem(3));
    expect(queue).toHaveLength(2);
    const kept = queue.find((item) => item.kind === 'progress');
    expect(kept?.kind === 'progress' && kept.progress.currentLevel).toBe(3);
  });

  it('parses persisted queues and drops malformed entries', () => {
    const raw = JSON.stringify([scoreItem('e2'), { kind: 'score' }, 'junk', progressItem(4)]);
    const parsed = parseQueue(raw);
    expect(parsed).toHaveLength(2);
    expect(parseQueue('not json')).toEqual([]);
    expect(parseQueue(null)).toEqual([]);
  });

  it('flushes only the given profile and keeps failures queued', async () => {
    const memory = new Map<string, string>();
    const store = new SyncQueueStore({
      getItem: (key) => memory.get(key) ?? null,
      setItem: (key, value) => void memory.set(key, value),
    });
    store.enqueue(scoreItem('ok'));
    store.enqueue(scoreItem('bad'));
    store.enqueue({ ...scoreItem('other'), profileId: 'p2' });
    const result = await flushQueue(store, 'p1', async (item) => {
      if (item.kind === 'score' && item.event.clientEventId === 'bad') {
        throw new Error('offline');
      }
    });
    expect(result).toEqual({ sent: 1, remaining: 1 });
    expect(store.list('p2')).toHaveLength(1);
    // Persisted state survives a reload.
    const reloaded = new SyncQueueStore({
      getItem: (key) => memory.get(key) ?? null,
      setItem: (key, value) => void memory.set(key, value),
    });
    expect(reloaded.size).toBe(2);
  });
});


describe('per-profile local snapshots', () => {
  it('keeps profiles separate and claims guest progress once', () => {
    const memory = new Map<string, string>();
    const storage = {
      getItem: (key: string) => memory.get(key) ?? null,
      setItem: (key: string, value: string) => void memory.set(key, value),
    };
    saveProfileSnapshot('a', progress({ unlockedLevel: 5, currentLevel: 5 }), storage);
    saveProfileSnapshot('b', progress({ unlockedLevel: 2, currentLevel: 2 }), storage);
    expect(loadProfileSnapshot('a', storage)?.unlockedLevel).toBe(5);
    expect(loadProfileSnapshot('b', storage)?.unlockedLevel).toBe(2);
    expect(loadProfileSnapshot('missing', storage)).toBeNull();

    saveGuestSnapshot(progress({ unlockedLevel: 7, currentLevel: 7 }), storage);
    expect(guestProgressClaimed(storage)).toBe(false);
    claimGuestProgress(storage);
    expect(guestProgressClaimed(storage)).toBe(true);
    expect(loadGuestSnapshot(storage).unlockedLevel).toBe(1);
  });
});
