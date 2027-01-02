import { normalizeProgress, type Progress } from '../storage';
import { mergeNecklaceState } from '../necklace/engine';
import { mergeDetectiveState } from '../detective/engine';
import { normalizeThemeId } from '../themes';
import type {
  Battle,
  BattlePlayer,
  LeaderboardRow,
  Profile,
  ProfileRole,
} from './types';

/** Neutral avatar choices offered in the UI. Stored values outside this
 * list are still rendered, but always HTML-escaped. */
export const AVATARS = ['🙂', '😀', '🦊', '🐼', '🦁', '🐸', '🦉', '🐢', '🚀', '⭐', '🌈', '⚽', '🎨', '🎵', '🍀', '🔥'];

export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Family/battle codes: trim, drop inner spaces, uppercase. Hyphens are
 * kept because the backend may use them as visual grouping. */
export function normalizeCode(value: unknown): string {
  return String(value ?? '')
    .trim()
    .replace(/\s+/g, '')
    .toUpperCase();
}

export function isValidPin(pin: string, length: number): boolean {
  return new RegExp(`^\\d{${length}}$`).test(pin);
}

export function sanitizeDisplayName(value: string): string {
  return value.trim().replace(/\s+/g, ' ').slice(0, 24);
}

export function isValidDisplayName(value: string): boolean {
  const name = sanitizeDisplayName(value);
  return name.length >= 1 && name.length <= 24;
}

export function safeAvatar(value: unknown): string {
  const avatar = typeof value === 'string' ? value.trim() : '';
  return avatar.length > 0 && avatar.length <= 8 ? avatar : '⭐';
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function str(record: Record<string, unknown>, ...keys: string[]): string {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'string' && value.length > 0) return value;
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  }
  return '';
}

function num(record: Record<string, unknown>, ...keys: string[]): number {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) {
      return Number(value);
    }
  }
  return 0;
}

function nullableStr(record: Record<string, unknown>, ...keys: string[]): string | null {
  const value = str(record, ...keys);
  return value === '' ? null : value;
}

export function normalizeRole(value: unknown): ProfileRole {
  return value === 'parent' ? 'parent' : 'child';
}

/** Accepts both the Edge Function camelCase shape and table snake_case. */
export function normalizeProfile(value: unknown): Profile {
  const r = asRecord(value);
  const profile: Profile = {
    id: str(r, 'id', 'profile_id', 'profileId'),
    familyId: str(r, 'familyId', 'family_id'),
    displayName: sanitizeDisplayName(str(r, 'displayName', 'display_name')) || 'Προφίλ',
    avatar: safeAvatar(r.avatar),
    role: normalizeRole(r.role),
  };
  const authUserId = str(r, 'authUserId', 'auth_user_id');
  if (authUserId) profile.authUserId = authUserId;
  return profile;
}

export function normalizeLeaderboardRow(value: unknown): LeaderboardRow {
  const r = asRecord(value);
  const times = asRecord(r.best_times_ms ?? r.bestTimesMs);
  const bestTimesMs: Record<string, number> = {};
  for (const [level, ms] of Object.entries(times)) {
    if (typeof ms === 'number' && Number.isFinite(ms) && ms > 0) {
      bestTimesMs[level] = Math.round(ms);
    }
  }
  return {
    profileId: str(r, 'profile_id', 'profileId', 'id'),
    displayName: sanitizeDisplayName(str(r, 'display_name', 'displayName')) || 'Προφίλ',
    avatar: safeAvatar(r.avatar),
    role: normalizeRole(r.role),
    totalScore: Math.round(num(r, 'total_score', 'totalScore')),
    unlockedLevel: Math.max(1, Math.round(num(r, 'unlocked_level', 'unlockedLevel')) || 1),
    bestTimesMs,
    battleWins: Math.round(num(r, 'battle_wins', 'battleWins')),
    battleLosses: Math.round(num(r, 'battle_losses', 'battleLosses')),
    battleDraws: Math.round(num(r, 'battle_draws', 'battleDraws')),
  };
}

/** Highest total score first; ties broken by unlocked level, battle wins,
 * then name, so the order is stable between refreshes. */
export function sortLeaderboard(rows: LeaderboardRow[]): LeaderboardRow[] {
  return [...rows].sort(
    (a, b) =>
      b.totalScore - a.totalScore ||
      b.unlockedLevel - a.unlockedLevel ||
      b.battleWins - a.battleWins ||
      a.displayName.localeCompare(b.displayName, 'el'),
  );
}

export function leaderboardTotals(rows: LeaderboardRow[]): {
  profiles: number;
  totalScore: number;
  battlesPlayed: number;
} {
  return {
    profiles: rows.length,
    totalScore: rows.reduce((sum, row) => sum + row.totalScore, 0),
    battlesPlayed: rows.reduce(
      (sum, row) => sum + row.battleWins + row.battleLosses + row.battleDraws,
      0,
    ),
  };
}

export function bestTimeLevels(row: LeaderboardRow): number[] {
  return Object.keys(row.bestTimesMs)
    .map(Number)
    .filter((level) => Number.isFinite(level))
    .sort((a, b) => a - b);
}

const BATTLE_STATUSES = ['waiting', 'countdown', 'playing', 'finished', 'cancelled', 'expired'];
const PLAYER_STATUSES = ['joined', 'ready', 'playing', 'finished', 'failed', 'left'];

export function normalizeBattle(value: unknown): Battle {
  const r = asRecord(value);
  const status = str(r, 'status');
  return {
    id: str(r, 'id', 'battle_id', 'battleId'),
    familyId: str(r, 'family_id', 'familyId'),
    code: normalizeCode(str(r, 'code')),
    level: Math.max(1, Math.round(num(r, 'level')) || 1),
    seed: Math.round(num(r, 'seed')),
    status: (BATTLE_STATUSES.includes(status) ? status : 'waiting') as Battle['status'],
    createdBy: str(r, 'created_by', 'createdBy'),
    startsAt: nullableStr(r, 'starts_at', 'startsAt'),
    finishedAt: nullableStr(r, 'finished_at', 'finishedAt'),
    winnerProfileId: nullableStr(r, 'winner_profile_id', 'winnerProfileId'),
    expiresAt: nullableStr(r, 'expires_at', 'expiresAt'),
    createdAt: nullableStr(r, 'created_at', 'createdAt'),
  };
}

export function normalizeBattlePlayer(value: unknown): BattlePlayer {
  const r = asRecord(value);
  const status = str(r, 'status');
  const elapsed = r.elapsed_ms ?? r.elapsedMs;
  const player: BattlePlayer = {
    battleId: str(r, 'battle_id', 'battleId'),
    profileId: str(r, 'profile_id', 'profileId'),
    slot: Math.round(num(r, 'slot')),
    ready: r.ready === true,
    status: (PLAYER_STATUSES.includes(status) ? status : 'joined') as BattlePlayer['status'],
    tilesCleared: Math.max(0, Math.round(num(r, 'tiles_cleared', 'tilesCleared'))),
    tilesRemaining: Math.max(0, Math.round(num(r, 'tiles_remaining', 'tilesRemaining'))),
    score: Math.round(num(r, 'score')),
    moves: Math.round(num(r, 'moves')),
    elapsedMs:
      typeof elapsed === 'number' && Number.isFinite(elapsed) ? Math.round(elapsed) : null,
    finishedAt: nullableStr(r, 'finished_at', 'finishedAt'),
    rank: normalizeRank(r.rank),
  };
  const displayName = str(r, 'display_name', 'displayName');
  if (displayName) player.displayName = sanitizeDisplayName(displayName);
  if (typeof r.avatar === 'string' && r.avatar) player.avatar = safeAvatar(r.avatar);
  return player;
}

export const MAX_BATTLE_PLAYERS = 4;

export function normalizeRank(value: unknown): number | null {
  const rank =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && value.trim() !== ''
        ? Number(value)
        : NaN;
  return Number.isInteger(rank) && rank >= 1 && rank <= MAX_BATTLE_PLAYERS ? rank : null;
}

export function opponentOf(players: BattlePlayer[], myProfileId: string): BattlePlayer | null {
  return players.find((player) => player.profileId !== myProfileId) ?? null;
}

export function opponentsOf(players: BattlePlayer[], myProfileId: string): BattlePlayer[] {
  return players
    .filter((player) => player.profileId !== myProfileId)
    .sort((a, b) => a.slot - b.slot);
}

/** Players still in the lobby (not left). */
export function activePlayers(players: BattlePlayer[]): BattlePlayer[] {
  return players.filter((player) => player.status !== 'left');
}

export function isResolved(player: BattlePlayer): boolean {
  return player.status === 'finished' || player.status === 'failed' || player.status === 'left';
}

/**
 * Ranking order for display, mirroring the server finalization:
 * assigned rank first; otherwise finishers by time, then failed/left by
 * tiles cleared, then still-playing by progress.
 */
export function rankPlayers(players: BattlePlayer[]): BattlePlayer[] {
  const group = (player: BattlePlayer): number =>
    player.status === 'finished' ? 0 : isResolved(player) ? 1 : 2;
  return [...players].sort((a, b) => {
    if (a.rank !== null || b.rank !== null) {
      if (a.rank === null) return 1;
      if (b.rank === null) return -1;
      if (a.rank !== b.rank) return a.rank - b.rank;
    }
    if (group(a) !== group(b)) return group(a) - group(b);
    if (a.status === 'finished') {
      return (
        (a.elapsedMs ?? Number.MAX_SAFE_INTEGER) -
          (b.elapsedMs ?? Number.MAX_SAFE_INTEGER) || a.slot - b.slot
      );
    }
    return (
      b.tilesCleared - a.tilesCleared ||
      b.score - a.score ||
      (a.elapsedMs ?? Number.MAX_SAFE_INTEGER) -
        (b.elapsedMs ?? Number.MAX_SAFE_INTEGER) ||
      a.slot - b.slot
    );
  });
}

export function medalForRank(rank: number | null): string {
  return rank === 1 ? '🥇' : rank === 2 ? '🥈' : rank === 3 ? '🥉' : rank === 4 ? '4️⃣' : '';
}

export function meOf(players: BattlePlayer[], myProfileId: string): BattlePlayer | null {
  return players.find((player) => player.profileId === myProfileId) ?? null;
}

/** 0..1 share of tiles already cleared, for progress bars. */
export function battleProgressRatio(player: BattlePlayer | null): number {
  if (!player) return 0;
  if (player.status === 'finished') return 1;
  const total = player.tilesCleared + player.tilesRemaining;
  if (total <= 0) return 0;
  return Math.min(1, Math.max(0, player.tilesCleared / total));
}

/**
 * Seconds until the battle starts, from the server-provided starts_at and
 * the local clock. This is approximate: any device clock skew shifts both
 * players' countdowns by their own skew, so the start can differ by that
 * amount. Negative when the start time has passed.
 */
export function countdownSeconds(startsAt: string | null, nowMs: number): number | null {
  if (!startsAt) return null;
  const startMs = Date.parse(startsAt);
  if (!Number.isFinite(startMs)) return null;
  return (startMs - nowMs) / 1000;
}

export type BattleOutcome = 'win' | 'loss' | 'draw' | 'pending';

export function battleOutcome(
  battle: Battle,
  players: BattlePlayer[],
  myProfileId: string,
): BattleOutcome {
  if (battle.status !== 'finished') return 'pending';
  if (battle.winnerProfileId) {
    return battle.winnerProfileId === myProfileId ? 'win' : 'loss';
  }
  const winner = players.find(
    (player) => player.status === 'finished' && player.rank === 1,
  );
  if (winner) {
    return winner.profileId === myProfileId ? 'win' : 'loss';
  }
  const finished = players.filter((player) => player.status === 'finished');
  if (finished.length >= 1) {
    const first = rankPlayers(finished)[0] as BattlePlayer;
    return first.profileId === myProfileId ? 'win' : 'loss';
  }
  return 'draw';
}

/** Shareable link that carries the battle code in ?battle=CODE. */
export function battleShareUrl(baseUrl: string, code: string): string {
  try {
    const url = new URL(baseUrl);
    url.searchParams.set('battle', normalizeCode(code));
    return url.toString();
  } catch {
    const separator = baseUrl.includes('?') ? '&' : '?';
    return `${baseUrl}${separator}battle=${encodeURIComponent(normalizeCode(code))}`;
  }
}

export function formatDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms) || ms < 0) return '—';
  const totalSeconds = Math.floor(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

/**
 * Merges local (guest/device) progress with cloud progress.
 * - unlocked/current level: the furthest reached wins (current is capped
 *   at the merged unlocked level),
 * - best scores: maximum per level,
 * - best times: minimum positive time per level,
 * - settings (theme/sound/vibration): from `settingsFrom`. On first login
 *   with existing cloud progress the cloud settings win; during later syncs
 *   the device that just changed a setting wins.
 */
export function mergeProgress(
  local: Progress,
  cloud: Progress | null,
  settingsFrom: 'cloud' | 'local' = 'cloud',
): Progress {
  if (!cloud) return normalizeProgress(structuredCloneSafe(local));
  const unlockedLevel = Math.max(local.unlockedLevel, cloud.unlockedLevel);
  const currentLevel = Math.min(
    Math.max(local.currentLevel, cloud.currentLevel),
    unlockedLevel,
  );
  const bestScores: Record<string, number> = { ...cloud.bestScores };
  for (const [level, score] of Object.entries(local.bestScores)) {
    bestScores[level] = Math.max(bestScores[level] ?? 0, score);
  }
  const bestTimesMs: Record<string, number> = { ...cloud.bestTimesMs };
  for (const [level, ms] of Object.entries(local.bestTimesMs)) {
    if (ms <= 0) continue;
    const existing = bestTimesMs[level];
    bestTimesMs[level] = existing === undefined ? ms : Math.min(existing, ms);
  }
  const settings = settingsFrom === 'cloud' ? cloud : local;
  return {
    currentLevel,
    unlockedLevel,
    bestScores,
    bestTimesMs,
    sound: settings.sound,
    music: local.music,
    vibration: settings.vibration,
    theme: normalizeThemeId(settings.theme),
    necklace: mergeNecklaceState(local.necklace, cloud.necklace),
    detective: mergeDetectiveState(local.detective, cloud.detective),
  };
}

function structuredCloneSafe<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/** Cloud `progress` table row -> Progress (null when no row exists). */
export function cloudRowToProgress(row: unknown): Progress | null {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return null;
  const r = row as Record<string, unknown>;
  return normalizeProgress({
    currentLevel: r.current_level ?? r.currentLevel,
    unlockedLevel: r.unlocked_level ?? r.unlockedLevel,
    bestScores: r.best_scores ?? r.bestScores,
    bestTimesMs: r.best_times_ms ?? r.bestTimesMs,
    sound: r.sound,
    vibration: r.vibration,
    theme: r.theme,
    necklace: r.necklace,
    detective: r.detective,
  });
}

export function progressToCloudRow(
  profileId: string,
  familyId: string,
  progress: Progress,
): Record<string, unknown> {
  return {
    profile_id: profileId,
    family_id: familyId,
    current_level: progress.currentLevel,
    unlocked_level: progress.unlockedLevel,
    best_scores: progress.bestScores,
    best_times_ms: progress.bestTimesMs,
    theme: progress.theme,
    sound: progress.sound,
    vibration: progress.vibration,
    necklace: progress.necklace,
    detective: progress.detective,
    updated_at: new Date().toISOString(),
  };
}

export function makeClientEventId(): string {
  const cryptoObj = globalThis.crypto as Crypto | undefined;
  if (cryptoObj && typeof cryptoObj.randomUUID === 'function') {
    return cryptoObj.randomUUID();
  }
  return `evt-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}
