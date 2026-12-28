import { normalizeProgress, type Progress } from '../storage';
import type { GameScoreGame } from './gameScores';
import type { ScoreEventInput } from './types';

/**
 * Offline sync queue persisted in localStorage. Progress entries are
 * coalesced per profile (only the newest snapshot matters, merging with
 * the cloud happens at flush time); score events are deduplicated by
 * their idempotent client_event_id so a retry never double-counts.
 */
export type QueuedItem =
  | {
      kind: 'progress';
      profileId: string;
      familyId: string;
      progress: Progress;
      queuedAt: number;
    }
  | {
      kind: 'score';
      profileId: string;
      familyId: string;
      event: ScoreEventInput;
      queuedAt: number;
    }
  | {
      kind: 'gameScore';
      profileId: string;
      familyId: string;
      event: {
        game: GameScoreGame;
        difficulty: string;
        score: number;
        won: boolean;
        clientEventId: string;
      };
      queuedAt: number;
    };

export function enqueueItem(queue: QueuedItem[], item: QueuedItem): QueuedItem[] {
  if (item.kind === 'progress') {
    return [
      ...queue.filter(
        (entry) => !(entry.kind === 'progress' && entry.profileId === item.profileId),
      ),
      item,
    ];
  }
  if (
    queue.some(
      (entry) =>
        (entry.kind === 'score' || entry.kind === 'gameScore') &&
        entry.event.clientEventId === item.event.clientEventId,
    )
  ) {
    return queue;
  }
  return [...queue, item];
}

const GAME_SCORE_GAME_SET = new Set([
  'triades',
  'spot',
  'draw',
  'arrows',
  'quiz',
  'lingo',
  'blocks',
  'solitaire',
]);

export function parseQueue(raw: string | null): QueuedItem[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const items: QueuedItem[] = [];
    for (const entry of parsed) {
      if (!entry || typeof entry !== 'object') continue;
      const r = entry as Record<string, unknown>;
      const profileId = typeof r.profileId === 'string' ? r.profileId : '';
      const familyId = typeof r.familyId === 'string' ? r.familyId : '';
      const queuedAt = typeof r.queuedAt === 'number' ? r.queuedAt : 0;
      if (!profileId || !familyId) continue;
      if (r.kind === 'progress') {
        items.push({
          kind: 'progress',
          profileId,
          familyId,
          progress: normalizeProgress(r.progress),
          queuedAt,
        });
      } else if (r.kind === 'gameScore' && r.event && typeof r.event === 'object') {
        const e = r.event as Record<string, unknown>;
        const clientEventId = typeof e.clientEventId === 'string' ? e.clientEventId : '';
        const game = typeof e.game === 'string' ? e.game : '';
        const difficulty = typeof e.difficulty === 'string' ? e.difficulty : '';
        if (!clientEventId || !GAME_SCORE_GAME_SET.has(game) || !difficulty) continue;
        items.push({
          kind: 'gameScore',
          profileId,
          familyId,
          queuedAt,
          event: {
            game: game as GameScoreGame,
            difficulty,
            score: Math.max(0, Math.round(Number(e.score)) || 0),
            won: e.won === true,
            clientEventId,
          },
        });
      } else if (r.kind === 'score' && r.event && typeof r.event === 'object') {
        const e = r.event as Record<string, unknown>;
        const clientEventId = typeof e.clientEventId === 'string' ? e.clientEventId : '';
        if (!clientEventId) continue;
        items.push({
          kind: 'score',
          profileId,
          familyId,
          queuedAt,
          event: {
            level: Math.max(1, Math.round(Number(e.level)) || 1),
            score: Math.round(Number(e.score)) || 0,
            elapsedMs: Math.max(0, Math.round(Number(e.elapsedMs)) || 0),
            moves: Math.max(0, Math.round(Number(e.moves)) || 0),
            clientEventId,
          },
        });
      }
    }
    return items;
  } catch {
    return [];
  }
}

export interface QueueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const QUEUE_KEY = 'triades-sync-queue-v1';

export class SyncQueueStore {
  private items: QueuedItem[];

  constructor(private readonly storage: QueueStorage) {
    try {
      this.items = parseQueue(storage.getItem(QUEUE_KEY));
    } catch {
      this.items = [];
    }
  }

  list(profileId?: string): QueuedItem[] {
    return profileId
      ? this.items.filter((item) => item.profileId === profileId)
      : [...this.items];
  }

  get size(): number {
    return this.items.length;
  }

  enqueue(item: QueuedItem): void {
    this.items = enqueueItem(this.items, item);
    this.persist();
  }

  remove(item: QueuedItem): void {
    this.items = this.items.filter((entry) => entry !== item);
    this.persist();
  }

  private persist(): void {
    try {
      this.storage.setItem(QUEUE_KEY, JSON.stringify(this.items));
    } catch {
      // Storage unavailable; the in-memory queue still flushes this session.
    }
  }
}

/**
 * Flushes queued items for one profile through `handler`. Items whose
 * handler throws stay queued for the next attempt; other profiles' items
 * are untouched (row-level security only allows writing our own rows).
 */
export async function flushQueue(
  store: SyncQueueStore,
  profileId: string,
  handler: (item: QueuedItem) => Promise<void>,
): Promise<{ sent: number; remaining: number }> {
  let sent = 0;
  for (const item of store.list(profileId)) {
    try {
      await handler(item);
      store.remove(item);
      sent++;
    } catch {
      // Keep for later; continue with the rest so one bad item cannot
      // block score events behind it.
    }
  }
  return { sent, remaining: store.list(profileId).length };
}
