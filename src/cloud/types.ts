import type { Progress } from '../storage';

export type ProfileRole = 'parent' | 'child';

export interface Profile {
  id: string;
  familyId: string;
  displayName: string;
  avatar: string;
  role: ProfileRole;
  authUserId?: string;
}

export interface FamilySession {
  accessToken: string;
  refreshToken: string;
  expiresAt?: number;
  userId?: string;
}

export interface LeaderboardRow {
  profileId: string;
  displayName: string;
  avatar: string;
  role: ProfileRole;
  totalScore: number;
  unlockedLevel: number;
  bestTimesMs: Record<string, number>;
  battleWins: number;
  battleLosses: number;
  battleDraws: number;
}

export type BattleStatus =
  | 'waiting'
  | 'countdown'
  | 'playing'
  | 'finished'
  | 'cancelled'
  | 'expired';

export type BattlePlayerStatus =
  | 'joined'
  | 'ready'
  | 'playing'
  | 'finished'
  | 'failed'
  | 'left';

export interface Battle {
  id: string;
  familyId: string;
  code: string;
  level: number;
  seed: number;
  status: BattleStatus;
  createdBy: string;
  startsAt: string | null;
  finishedAt: string | null;
  winnerProfileId: string | null;
  expiresAt: string | null;
  createdAt: string | null;
}

export interface BattlePlayer {
  battleId: string;
  profileId: string;
  slot: number;
  ready: boolean;
  status: BattlePlayerStatus;
  tilesCleared: number;
  tilesRemaining: number;
  score: number;
  moves: number;
  elapsedMs: number | null;
  finishedAt: string | null;
  /** Final place 1-4 once assigned; finishers get it on finishing. */
  rank: number | null;
  /** Joined client-side from the family profile list when available. */
  displayName?: string;
  avatar?: string;
}

export interface BattleState {
  battle: Battle;
  players: BattlePlayer[];
}

export interface ScoreEventInput {
  level: number;
  score: number;
  elapsedMs: number;
  moves: number;
  clientEventId: string;
}

export type { Progress };
