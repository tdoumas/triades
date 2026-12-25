import type { LetterState } from './engine';
import {
  lingoAnswers,
  lingoDifficultyInfo,
  type LingoDifficulty,
} from './words';

/**
 * «📅 Λέξη της ημέρας»: one word per day per difficulty, the same
 * for every player, derived deterministically from the Europe/Athens
 * calendar date. Classic rules (no first letter, no clock, no hard
 * mode) so results are comparable and shareable. One play per day
 * per difficulty per profile; progress and results live in
 * localStorage, with a consecutive-days-solved streak.
 *
 * The word is a seeded hash of `date:difficulty` into the answer
 * pool. Pools are append-only, so a given date's word is stable
 * unless words are appended later (which only shifts future dates
 * in practice, and every client on the same version agrees).
 */

export interface DailyGuess {
  guess: string;
  pattern: LetterState[];
}

export interface DailyEntry {
  /** Athens date key this entry belongs to (YYYY-MM-DD). */
  date: string;
  guesses: DailyGuess[];
  done: boolean;
  solved: boolean;
}

export interface DailyRecord {
  /** Most recent entry (today's, or the last day played). */
  entry: DailyEntry | null;
  /** Consecutive days solved, ending at the last solved day. */
  streak: number;
  bestStreak: number;
  /** Date key of the last solved day, for streak continuity. */
  lastSolvedDate: string | null;
}

export function emptyDailyRecord(): DailyRecord {
  return { entry: null, streak: 0, bestStreak: 0, lastSolvedDate: null };
}

/** Europe/Athens calendar date as YYYY-MM-DD for a moment in time. */
export function athensDateKey(now: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Athens',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/** The date key one day before `dateKey` (pure calendar math). */
export function previousDateKey(dateKey: string): string {
  const [year, month, day] = dateKey.split('-').map(Number);
  const date = new Date(Date.UTC(year ?? 1970, (month ?? 1) - 1, (day ?? 1) - 1));
  return date.toISOString().slice(0, 10);
}

/** "2026-12-25" -> "25/12" for the share text. */
export function shortDateLabel(dateKey: string): string {
  const [, month, day] = dateKey.split('-');
  return `${Number(day)}/${Number(month)}`;
}

/** FNV-1a 32-bit hash; stable across clients and versions. */
export function dailyHash(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** Today's word for a difficulty: same for everyone on that date. */
export function dailyLingoWord(
  dateKey: string,
  difficulty: LingoDifficulty,
): string {
  const pool = lingoAnswers(difficulty);
  const index = dailyHash(`${dateKey}:${difficulty}`) % pool.length;
  return pool[index] as string;
}

/**
 * Records a finished daily game and updates the solved-day streak:
 * solving the day after the last solved day extends it, solving
 * after a gap restarts it at 1, losing resets it to 0.
 */
export function recordDailyResult(
  record: DailyRecord,
  entry: DailyEntry,
): DailyRecord {
  if (!entry.solved) {
    return { ...record, entry, streak: 0 };
  }
  const streak =
    record.lastSolvedDate === previousDateKey(entry.date)
      ? record.streak + 1
      : 1;
  return {
    entry,
    streak,
    bestStreak: Math.max(record.bestStreak, streak),
    lastSolvedDate: entry.date,
  };
}

/** Defensive parse of a stored daily record. */
export function sanitizeDailyRecord(value: unknown): DailyRecord {
  const base = emptyDailyRecord();
  if (!value || typeof value !== 'object') return base;
  const record = value as Record<string, unknown>;
  const num = (key: string): number => {
    const raw = record[key];
    return typeof raw === 'number' && Number.isFinite(raw) && raw >= 0
      ? Math.round(raw)
      : 0;
  };
  return {
    entry: sanitizeDailyEntry(record.entry),
    streak: num('streak'),
    bestStreak: num('bestStreak'),
    lastSolvedDate:
      typeof record.lastSolvedDate === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(record.lastSolvedDate)
        ? record.lastSolvedDate
        : null,
  };
}

function sanitizeDailyEntry(value: unknown): DailyEntry | null {
  if (!value || typeof value !== 'object') return null;
  const record = value as Record<string, unknown>;
  if (
    typeof record.date !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(record.date)
  ) {
    return null;
  }
  const guesses: DailyGuess[] = [];
  if (Array.isArray(record.guesses)) {
    for (const row of record.guesses) {
      if (!row || typeof row !== 'object') continue;
      const guess = (row as Record<string, unknown>).guess;
      const pattern = (row as Record<string, unknown>).pattern;
      if (
        typeof guess === 'string' &&
        /^[Α-Ω]+$/.test(guess) &&
        Array.isArray(pattern) &&
        pattern.length === guess.length &&
        pattern.every(
          (state) => state === 'green' || state === 'yellow' || state === 'gray',
        )
      ) {
        guesses.push({ guess, pattern: pattern as LetterState[] });
      }
    }
  }
  return {
    date: record.date,
    guesses,
    done: record.done === true,
    solved: record.solved === true,
  };
}

const PATTERN_EMOJI: Record<LetterState, string> = {
  green: '🟩',
  yellow: '🟨',
  gray: '⬜',
};

/**
 * Shareable result, e.g.
 *   Lingo 📅 25/12 🟡 4/6
 *   ⬜🟨⬜⬜⬜
 *   🟩🟩🟩🟩🟩
 */
export function dailyShareText(
  dateKey: string,
  difficulty: LingoDifficulty,
  entry: DailyEntry,
): string {
  const info = lingoDifficultyInfo(difficulty);
  const score = entry.solved
    ? `${entry.guesses.length}/${info.maxAttempts}`
    : `X/${info.maxAttempts}`;
  const grid = entry.guesses
    .map((row) => row.pattern.map((state) => PATTERN_EMOJI[state]).join(''))
    .join('\n');
  return `Lingo 📅 ${shortDateLabel(dateKey)} ${info.icon} ${score}\n${grid}`;
}
