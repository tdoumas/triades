import { fetchFamilyProfiles } from './auth';
import { CloudError, getSupabase } from './client';
import { normalizeCode, normalizeRank, safeAvatar, sanitizeDisplayName } from './helpers';
import type {
  Profile,
  QuizAnswerInfo,
  QuizBattle,
  QuizBattleState,
  QuizPlayer,
  QuizQuestionInfo,
} from './types';
import {
  isQuizCategoryChoice,
  isQuizDifficulty,
  type QuizCategoryChoice,
  type QuizDifficulty,
} from '../quiz/questions';

/**
 * «❓ Κουίζ» family battles: 2-4 players answer the same 10 questions
 * simultaneously. The server picks the questions from a secret seed,
 * arbitrates the question windows with its own timestamps and scores
 * answers; the correct answer is never in the payload before reveal.
 * All RPCs return the uniform { battle, players, question } state.
 */

const QUIZ_STATUSES = ['waiting', 'countdown', 'playing', 'finished', 'cancelled', 'expired'];
const QUIZ_PLAYER_STATUSES = ['joined', 'ready', 'playing', 'finished', 'left'];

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

function nullableIndex(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 3
    ? value
    : null;
}

export function normalizeQuizBattle(value: unknown): QuizBattle {
  const r = asRecord(value);
  const status = str(r, 'status');
  const category = str(r, 'category');
  const difficulty = str(r, 'difficulty');
  return {
    id: str(r, 'id', 'battle_id', 'battleId'),
    familyId: str(r, 'family_id', 'familyId'),
    code: normalizeCode(str(r, 'code')),
    category: isQuizCategoryChoice(category) ? category : 'all',
    difficulty: isQuizDifficulty(difficulty) ? difficulty : 'family',
    status: (QUIZ_STATUSES.includes(status) ? status : 'waiting') as QuizBattle['status'],
    currentQuestion: Math.min(
      10,
      Math.max(1, Math.round(num(r, 'current_question', 'currentQuestion')) || 1),
    ),
    questionsTotal: Math.max(
      1,
      Math.round(num(r, 'questions_total', 'questionsTotal')) || 10,
    ),
    createdBy: str(r, 'created_by', 'createdBy'),
    startsAt: nullableStr(r, 'starts_at', 'startsAt'),
    finishedAt: nullableStr(r, 'finished_at', 'finishedAt'),
    winnerProfileId: nullableStr(r, 'winner_profile_id', 'winnerProfileId'),
    expiresAt: nullableStr(r, 'expires_at', 'expiresAt'),
    createdAt: nullableStr(r, 'created_at', 'createdAt'),
  };
}

export function normalizeQuizPlayer(value: unknown): QuizPlayer {
  const r = asRecord(value);
  const status = str(r, 'status');
  const player: QuizPlayer = {
    battleId: str(r, 'battle_id', 'battleId'),
    profileId: str(r, 'profile_id', 'profileId'),
    slot: Math.round(num(r, 'slot')),
    isHost: r.is_host === true || r.isHost === true,
    ready: r.ready === true,
    status: (QUIZ_PLAYER_STATUSES.includes(status)
      ? status
      : 'joined') as QuizPlayer['status'],
    score: Math.max(0, Math.round(num(r, 'score'))),
    correctCount: Math.max(0, Math.round(num(r, 'correct_count', 'correctCount'))),
    rank: normalizeRank(r.rank),
  };
  const displayName = str(r, 'display_name', 'displayName');
  if (displayName) player.displayName = sanitizeDisplayName(displayName);
  if (typeof r.avatar === 'string' && r.avatar) player.avatar = safeAvatar(r.avatar);
  return player;
}

export function normalizeQuizQuestion(value: unknown): QuizQuestionInfo | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const r = asRecord(value);
  const questionId = str(r, 'question_id', 'questionId');
  if (!questionId) return null;
  const rawOrder = Array.isArray(r.option_order ?? r.optionOrder)
    ? ((r.option_order ?? r.optionOrder) as unknown[])
    : [];
  const optionOrder = rawOrder
    .map((entry) => (typeof entry === 'number' ? Math.round(entry) : NaN))
    .filter((entry) => entry >= 0 && entry <= 3);
  const phase = str(r, 'phase') === 'reveal' ? 'reveal' : 'answering';
  const answers: QuizAnswerInfo[] = (Array.isArray(r.answers) ? r.answers : []).map(
    (entry) => {
      const a = asRecord(entry);
      return {
        profileId: str(a, 'profile_id', 'profileId'),
        displayIndex: nullableIndex(a.display_index ?? a.displayIndex),
        correct: a.correct === true,
        points: Math.max(0, Math.round(num(a, 'points'))),
      };
    },
  );
  return {
    questionNo: Math.max(1, Math.round(num(r, 'question_no', 'questionNo')) || 1),
    questionId,
    optionOrder: optionOrder.length === 4 ? optionOrder : [0, 1, 2, 3],
    phase,
    startsAt: nullableStr(r, 'starts_at', 'startsAt'),
    endsAt: nullableStr(r, 'ends_at', 'endsAt'),
    revealUntil: nullableStr(r, 'reveal_until', 'revealUntil'),
    myAnswer: nullableIndex(r.my_answer ?? r.myAnswer),
    answeredCount: Math.max(0, Math.round(num(r, 'answered_count', 'answeredCount'))),
    // Anti-leak: only trust a correct index during reveal, even if a
    // buggy/old payload sent one earlier.
    correctDisplayIndex:
      phase === 'reveal'
        ? nullableIndex(r.correct_display_index ?? r.correctDisplayIndex)
        : null,
    answers: phase === 'reveal' ? answers : [],
    myRemoved: (Array.isArray(r.my_removed ?? r.myRemoved)
      ? ((r.my_removed ?? r.myRemoved) as unknown[])
      : []
    )
      .map((entry) => nullableIndex(entry))
      .filter((entry): entry is number => entry !== null),
    fiftyFiftyLeft: Math.max(
      0,
      Math.round(num(r, 'fifty_fifty_left', 'fiftyFiftyLeft')),
    ),
  };
}

export function normalizeQuizState(value: unknown): QuizBattleState {
  const r = asRecord(value);
  const battle = normalizeQuizBattle(r.battle ?? value);
  const players = (Array.isArray(r.players) ? r.players : [])
    .map((row) => normalizeQuizPlayer(row))
    .sort((a, b) => a.slot - b.slot);
  return { battle, players, question: normalizeQuizQuestion(r.question) };
}

/** Display ordering: server rank, else score, correct count, slot. */
export function rankQuizPlayers(players: QuizPlayer[]): QuizPlayer[] {
  return [...players].sort((a, b) => {
    if (a.rank !== null && b.rank !== null) return a.rank - b.rank;
    if (a.rank !== null) return -1;
    if (b.rank !== null) return 1;
    if (b.score !== a.score) return b.score - a.score;
    if (b.correctCount !== a.correctCount) return b.correctCount - a.correctCount;
    return a.slot - b.slot;
  });
}

async function rpcQuizState(
  fn: string,
  args: Record<string, unknown>,
): Promise<QuizBattleState> {
  const supabase = getSupabase();
  if (!supabase) {
    throw new CloudError('not_configured', 'Οι μάχες δεν είναι διαθέσιμες αυτή τη στιγμή.');
  }
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw error;
  const state = normalizeQuizState(data);
  if (!state.battle.id) {
    throw new CloudError('server_error', 'Κάτι πήγε στραβά με τη μάχη. Δοκίμασε ξανά.');
  }
  return state;
}

export function createQuizBattle(
  category: QuizCategoryChoice,
  difficulty: QuizDifficulty,
): Promise<QuizBattleState> {
  return rpcQuizState('create_quiz_battle', {
    p_category: category,
    p_difficulty: difficulty,
  });
}

export function joinQuizBattle(code: string): Promise<QuizBattleState> {
  return rpcQuizState('join_quiz_battle', { p_code: normalizeCode(code) });
}

export function setQuizReady(
  battleId: string,
  ready: boolean,
): Promise<QuizBattleState> {
  return rpcQuizState('set_quiz_ready', { p_battle_id: battleId, p_ready: ready });
}

export function getQuizBattleState(battleId: string): Promise<QuizBattleState> {
  return rpcQuizState('get_quiz_battle_state', { p_battle_id: battleId });
}

export function submitQuizAnswer(
  battleId: string,
  questionNo: number,
  displayIndex: number,
): Promise<QuizBattleState> {
  return rpcQuizState('submit_quiz_answer', {
    p_battle_id: battleId,
    p_question_no: questionNo,
    p_display_index: displayIndex,
  });
}

/**
 * Battle 50:50 lifeline: the server picks two wrong display indices to
 * remove for this player only (the correct index itself is never sent).
 */
export function useQuizFiftyFifty(
  battleId: string,
  questionNo: number,
): Promise<QuizBattleState> {
  return rpcQuizState('use_quiz_fifty_fifty', {
    p_battle_id: battleId,
    p_question_no: questionNo,
  });
}

export function leaveQuizBattle(battleId: string): Promise<QuizBattleState> {
  return rpcQuizState('leave_quiz_battle', { p_battle_id: battleId });
}

export function rematchQuizBattle(battleId: string): Promise<QuizBattleState> {
  return rpcQuizState('rematch_quiz_battle', { p_battle_id: battleId });
}

export function expireQuizBattle(battleId: string): Promise<QuizBattleState> {
  return rpcQuizState('expire_quiz_battle', { p_battle_id: battleId });
}

/** Decorates players with names/avatars from the family profile list. */
export async function decorateQuizPlayers(state: QuizBattleState): Promise<void> {
  const familyId = state.battle.familyId;
  if (!familyId || state.players.every((player) => player.displayName)) return;
  try {
    const profiles = await fetchFamilyProfiles(familyId);
    const byId = new Map<string, Profile>(profiles.map((profile) => [profile.id, profile]));
    for (const player of state.players) {
      const profile = byId.get(player.profileId);
      if (profile) {
        player.displayName = profile.displayName;
        player.avatar = profile.avatar;
      }
    }
  } catch {
    // Names are cosmetic; the battle itself must not fail over them.
  }
}

/** Realtime on battle/players; caller also polls as fallback. */
export function subscribeQuizBattle(battleId: string, onChange: () => void): () => void {
  const supabase = getSupabase();
  if (!supabase) return () => undefined;
  const channel = supabase
    .channel(`quiz-battle-${battleId}`)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'quiz_battles', filter: `id=eq.${battleId}` },
      () => onChange(),
    )
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'quiz_players',
        filter: `battle_id=eq.${battleId}`,
      },
      () => onChange(),
    )
    .subscribe();
  return () => {
    void supabase.removeChannel(channel);
  };
}

/** Shareable link that carries the quiz battle code in ?quiz=CODE. */
export function quizShareUrl(baseUrl: string, code: string): string {
  try {
    const url = new URL(baseUrl);
    url.searchParams.set('quiz', normalizeCode(code));
    return url.toString();
  } catch {
    const separator = baseUrl.includes('?') ? '&' : '?';
    return `${baseUrl}${separator}quiz=${encodeURIComponent(normalizeCode(code))}`;
  }
}

// --- Pending / active quiz battle remembered on this device ------------

const PENDING_QUIZ_KEY = 'triades-pending-quiz-code';
const ACTIVE_QUIZ_KEY = 'triades-active-quiz-battle';

function storageGet(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function storageSet(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Private mode etc.; the battle still works for this session.
  }
}

export function pendingQuizCode(): string {
  return normalizeCode(storageGet(PENDING_QUIZ_KEY) ?? '');
}

export function setPendingQuizCode(code: string | null): void {
  const normalized = code ? normalizeCode(code) : '';
  storageSet(PENDING_QUIZ_KEY, normalized || null);
}

export interface ActiveQuizRef {
  battleId: string;
  code: string;
  profileId: string;
}

export function activeQuizRef(): ActiveQuizRef | null {
  try {
    const raw = storageGet(ACTIVE_QUIZ_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ActiveQuizRef>;
    if (!parsed.battleId || !parsed.profileId) return null;
    return {
      battleId: parsed.battleId,
      code: normalizeCode(parsed.code ?? ''),
      profileId: parsed.profileId,
    };
  } catch {
    return null;
  }
}

export function setActiveQuizRef(ref: ActiveQuizRef | null): void {
  storageSet(ACTIVE_QUIZ_KEY, ref ? JSON.stringify(ref) : null);
}
