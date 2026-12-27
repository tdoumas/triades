import { describe, expect, it } from 'vitest';
import {
  normalizeOpenBattle,
  openBattleGameLabel,
  openBattleInfoLabel,
  visibleOpenBattles,
  type OpenBattle,
} from './openBattles';

function battle(overrides: Partial<OpenBattle> = {}): OpenBattle {
  return {
    game: 'quiz',
    battleId: 'b1',
    code: 'ABC234',
    hostProfileId: 'p1',
    hostName: 'Μαμά',
    hostAvatar: '🦊',
    playersJoined: 1,
    maxPlayers: 4,
    difficulty: 'kids',
    level: null,
    detail: 'animals',
    isMine: false,
    createdAt: '2026-12-27T10:00:00Z',
    ...overrides,
  };
}

describe('open family battles', () => {
  it('normalizes RPC rows', () => {
    const row = normalizeOpenBattle({
      game: 'lingo',
      battle_id: 'b9',
      code: ' xyz789 ',
      host_profile_id: 'p2',
      host_name: '  Μπαμπάς ',
      host_avatar: '🚀',
      players_joined: 2,
      max_players: 4,
      difficulty: 'kids5',
      level: null,
      detail: 'first-timed',
      is_mine: true,
      created_at: '2026-12-27T10:05:00Z',
    });
    expect(row).toMatchObject({
      game: 'lingo',
      code: 'XYZ789',
      hostName: 'Μπαμπάς',
      playersJoined: 2,
      isMine: true,
    });
  });

  it('rejects unknown games and missing codes', () => {
    expect(normalizeOpenBattle({ game: 'chess', code: 'ABC234' })).toBeNull();
    expect(normalizeOpenBattle({ game: 'quiz', code: '' })).toBeNull();
    expect(normalizeOpenBattle(null)).toBeNull();
  });

  it('labels game and settings in Greek', () => {
    expect(openBattleGameLabel('triades')).toContain('Τριάδες');
    expect(openBattleInfoLabel(battle({ game: 'triades', level: 7, difficulty: null, detail: null })))
      .toBe('Επίπεδο 7');
    expect(openBattleInfoLabel(battle())).toContain('Παιδιά');
    expect(openBattleInfoLabel(battle())).toContain('Ζώα');
    expect(
      openBattleInfoLabel(battle({ game: 'lingo', difficulty: 'kids5', detail: 'first' })),
    ).toContain('Πρώτο γράμμα');
    // Spot difficulty already encodes the difference count.
    expect(
      openBattleInfoLabel(battle({ game: 'spot', difficulty: 'family', detail: '8 διαφορές' })),
    ).not.toContain('διαφορές');
  });

  it('hides full battles and filters per game', () => {
    const battles = [
      battle(),
      battle({ game: 'blocks', playersJoined: 4 }),
      battle({ game: 'blocks', playersJoined: 3, isMine: true }),
    ];
    expect(visibleOpenBattles(battles)).toHaveLength(2);
    expect(visibleOpenBattles(battles, 'blocks')).toHaveLength(1);
    expect(visibleOpenBattles(battles, 'draw')).toHaveLength(0);
  });
});
