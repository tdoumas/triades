import { describe, expect, it } from 'vitest';
import {
  athensDateKey,
  dailyHash,
  dailyLingoWord,
  dailyShareText,
  emptyDailyRecord,
  previousDateKey,
  recordDailyResult,
  sanitizeDailyRecord,
  shortDateLabel,
  type DailyEntry,
} from './daily';
import { evaluateGuess } from './engine';
import { isAllowedGuess, lingoAnswers } from './words';

describe('athensDateKey', () => {
  it('uses the Europe/Athens calendar date (winter, UTC+2)', () => {
    expect(athensDateKey(new Date('2026-12-25T21:59:00Z'))).toBe('2026-12-25');
    expect(athensDateKey(new Date('2026-12-25T22:30:00Z'))).toBe('2026-12-26');
  });

  it('uses the Europe/Athens calendar date (summer, UTC+3)', () => {
    expect(athensDateKey(new Date('2026-07-01T20:59:00Z'))).toBe('2026-07-01');
    expect(athensDateKey(new Date('2026-07-01T21:30:00Z'))).toBe('2026-07-02');
  });
});

describe('previousDateKey / shortDateLabel', () => {
  it('steps back across month and year boundaries', () => {
    expect(previousDateKey('2026-12-25')).toBe('2026-12-24');
    expect(previousDateKey('2026-01-01')).toBe('2025-12-31');
    expect(previousDateKey('2026-03-01')).toBe('2026-02-28');
  });

  it('formats d/m without leading zeros', () => {
    expect(shortDateLabel('2026-12-25')).toBe('25/12');
    expect(shortDateLabel('2026-01-05')).toBe('5/1');
  });
});

describe('dailyLingoWord', () => {
  it('is deterministic for a date and difficulty', () => {
    const first = dailyLingoWord('2026-12-25', 'family');
    const second = dailyLingoWord('2026-12-25', 'family');
    expect(first).toBe(second);
    expect(first).toHaveLength(5);
    expect(lingoAnswers('family')).toContain(first);
    expect(isAllowedGuess('family', first)).toBe(true);
  });

  it('gives the right word length per difficulty', () => {
    expect(dailyLingoWord('2026-12-25', 'kids')).toHaveLength(4);
    expect(dailyLingoWord('2026-12-25', 'kids5')).toHaveLength(5);
    expect(lingoAnswers('kids5')).toContain(
      dailyLingoWord('2026-12-25', 'kids5'),
    );
    expect(dailyLingoWord('2026-12-25', 'hard')).toHaveLength(6);
  });

  it('varies across days and difficulties', () => {
    const words = new Set(
      Array.from({ length: 30 }, (_, i) =>
        dailyLingoWord(`2026-12-${String(i + 1).padStart(2, '0')}`, 'family'),
      ),
    );
    expect(words.size).toBeGreaterThan(20);
    expect(dailyHash('2026-12-25:family')).not.toBe(
      dailyHash('2026-12-25:kids'),
    );
  });
});

function entry(date: string, solved: boolean, guesses = 3): DailyEntry {
  return {
    date,
    guesses: Array.from({ length: guesses }, () => ({
      guess: 'ΓΑΤΑ',
      pattern: evaluateGuess('ΓΑΤΑ', 'ΓΑΤΑ'),
    })),
    done: true,
    solved,
  };
}

describe('recordDailyResult streak', () => {
  it('starts at 1, extends on consecutive solved days', () => {
    let record = emptyDailyRecord();
    record = recordDailyResult(record, entry('2026-12-24', true));
    expect(record.streak).toBe(1);
    record = recordDailyResult(record, entry('2026-12-25', true));
    expect(record.streak).toBe(2);
    expect(record.bestStreak).toBe(2);
    expect(record.lastSolvedDate).toBe('2026-12-25');
  });

  it('restarts after a gap and resets on a loss', () => {
    let record = emptyDailyRecord();
    record = recordDailyResult(record, entry('2026-12-20', true));
    record = recordDailyResult(record, entry('2026-12-21', true));
    record = recordDailyResult(record, entry('2026-12-25', true));
    expect(record.streak).toBe(1);
    expect(record.bestStreak).toBe(2);
    record = recordDailyResult(record, entry('2026-12-26', false));
    expect(record.streak).toBe(0);
    expect(record.bestStreak).toBe(2);
    // Solving the day after a loss starts a fresh streak.
    record = recordDailyResult(record, entry('2026-12-27', true));
    expect(record.streak).toBe(1);
  });
});

describe('sanitizeDailyRecord', () => {
  it('returns empty for garbage', () => {
    expect(sanitizeDailyRecord(null)).toEqual(emptyDailyRecord());
    expect(sanitizeDailyRecord('nope')).toEqual(emptyDailyRecord());
  });

  it('keeps a valid entry and drops malformed guesses', () => {
    const record = sanitizeDailyRecord({
      entry: {
        date: '2026-12-25',
        guesses: [
          { guess: 'ΓΑΤΑ', pattern: ['green', 'gray', 'yellow', 'gray'] },
          { guess: 'BAD!', pattern: ['green'] },
          { guess: 'ΜΗΛΟ', pattern: ['green', 'green'] },
        ],
        done: false,
        solved: false,
      },
      streak: 3,
      bestStreak: 5,
      lastSolvedDate: '2026-12-24',
    });
    expect(record.entry?.guesses).toHaveLength(1);
    expect(record.streak).toBe(3);
    expect(record.lastSolvedDate).toBe('2026-12-24');
  });

  it('drops entries with bad dates', () => {
    expect(
      sanitizeDailyRecord({ entry: { date: '25/12', guesses: [] } }).entry,
    ).toBeNull();
  });
});

describe('dailyShareText', () => {
  it('builds the emoji grid with score and date', () => {
    const solved: DailyEntry = {
      date: '2026-12-25',
      guesses: [
        { guess: 'ΣΠΙΤΙ', pattern: evaluateGuess('ΣΠΙΤΙ', 'ΠΙΣΤΑ') },
        { guess: 'ΠΙΣΤΑ', pattern: evaluateGuess('ΠΙΣΤΑ', 'ΠΙΣΤΑ') },
      ],
      done: true,
      solved: true,
    };
    const text = dailyShareText('2026-12-25', 'family', solved);
    const lines = text.split('\n');
    expect(lines[0]).toBe('Lingo 📅 25/12 🟡 2/6');
    expect(lines[2]).toBe('🟩🟩🟩🟩🟩');
    expect([...(lines[1] ?? '')]).toHaveLength(5);
  });

  it('marks a loss with X', () => {
    const lost = entry('2026-12-25', false, 6);
    expect(dailyShareText('2026-12-25', 'family', lost).split('\n')[0]).toBe(
      'Lingo 📅 25/12 🟡 X/6',
    );
  });
});
