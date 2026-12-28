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

// --- «Βρες τη Διαφορά» (spot-the-difference) battles -------------------

export type SpotBattleStatus =
  | 'waiting'
  | 'countdown'
  | 'playing'
  | 'finished'
  | 'cancelled'
  | 'expired';

export type SpotPlayerStatus = 'joined' | 'ready' | 'playing' | 'finished' | 'left';

export interface SpotBattle {
  id: string;
  familyId: string;
  code: string;
  /** One server seed per round (3 rounds); same scene on every device. */
  seeds: number[];
  status: SpotBattleStatus;
  currentRound: number;
  /** Differences per round chosen by the host: 5, 8 or 12. */
  differenceCount: number;
  createdBy: string;
  startsAt: string | null;
  roundStartsAt: string | null;
  finishedAt: string | null;
  winnerProfileId: string | null;
  expiresAt: string | null;
  createdAt: string | null;
}

export interface SpotPlayer {
  battleId: string;
  profileId: string;
  slot: number;
  isHost: boolean;
  ready: boolean;
  status: SpotPlayerStatus;
  score: number;
  rank: number | null;
  /** Joined client-side from the family profile list when available. */
  displayName?: string;
  avatar?: string;
}

export interface SpotClaim {
  battleId: string;
  round: number;
  differenceIndex: number;
  profileId: string;
  claimedAt: string | null;
}

export interface SpotBattleState {
  battle: SpotBattle;
  players: SpotPlayer[];
  claims: SpotClaim[];
}

// --- «Σκίτσο-Μάντεψε» (draw-and-guess) battles --------------------------

export type DrawBattleStatus =
  | 'waiting'
  | 'countdown'
  | 'playing'
  | 'finished'
  | 'cancelled'
  | 'expired';

export type DrawPlayerStatus = 'joined' | 'ready' | 'playing' | 'finished' | 'left';

export interface DrawBattle {
  id: string;
  difficulty: 'easy' | 'medium' | 'hard';
  familyId: string;
  code: string;
  status: DrawBattleStatus;
  /** Rounds = players at start; 0 until the battle starts. */
  roundsTotal: number;
  currentRound: number;
  createdBy: string;
  startsAt: string | null;
  finishedAt: string | null;
  winnerProfileId: string | null;
  expiresAt: string | null;
  createdAt: string | null;
}

export interface DrawPlayer {
  battleId: string;
  profileId: string;
  slot: number;
  isHost: boolean;
  ready: boolean;
  status: DrawPlayerStatus;
  score: number;
  rank: number | null;
  displayName?: string;
  avatar?: string;
}

export interface DrawRoundInfo {
  round: number;
  drawerProfileId: string;
  status: 'playing' | 'finished';
  startsAt: string | null;
  endsAt: string | null;
  /** 4 card ids per category, same for every guesser. */
  options: Record<'who' | 'where' | 'what', string[]>;
  /** Secret combo: only present for the drawer, or after the round ends. */
  combo: Record<'who' | 'where' | 'what', string> | null;
  /** Caller's own picks so far. */
  myGuesses: Partial<Record<'who' | 'where' | 'what', string>>;
}

export interface DrawReveal {
  round: number;
  drawerProfileId: string;
  combo: Record<'who' | 'where' | 'what', string>;
  /** profileId -> category -> card id, for every guesser who picked. */
  guesses: Record<string, Partial<Record<'who' | 'where' | 'what', string>>>;
}

export interface DrawBattleState {
  battle: DrawBattle;
  players: DrawPlayer[];
  round: DrawRoundInfo | null;
  reveal: DrawReveal | null;
}

/** One persisted/broadcast drawing event. Coordinates are 0-1000. */
export type DrawStrokeEvent =
  | {
      t: 'stroke';
      id: string;
      color: string;
      width: number;
      points: Array<[number, number]>;
    }
  | { t: 'undo' }
  | { t: 'clear' };

// --- «Βέλη» (arrow-escape) battles --------------------------------------

export type ArrowsBattleStatus =
  | 'waiting'
  | 'countdown'
  | 'playing'
  | 'finished'
  | 'cancelled'
  | 'expired';

export type ArrowsPlayerStatus =
  | 'joined'
  | 'ready'
  | 'playing'
  | 'finished'
  | 'failed'
  | 'left';

export interface ArrowsBattle {
  id: string;
  familyId: string;
  code: string;
  level: number;
  /** Server seed; every client generates the identical board. */
  seed: number;
  totalArrows: number;
  status: ArrowsBattleStatus;
  createdBy: string;
  startsAt: string | null;
  finishedAt: string | null;
  winnerProfileId: string | null;
  expiresAt: string | null;
  createdAt: string | null;
}

export interface ArrowsPlayer {
  battleId: string;
  profileId: string;
  slot: number;
  isHost: boolean;
  ready: boolean;
  status: ArrowsPlayerStatus;
  arrowsCleared: number;
  arrowsRemaining: number;
  hearts: number;
  moves: number;
  elapsedMs: number | null;
  finishedAt: string | null;
  rank: number | null;
  displayName?: string;
  avatar?: string;
}

export interface ArrowsBattleState {
  battle: ArrowsBattle;
  players: ArrowsPlayer[];
}

// --- «Κουίζ» (quiz) battles ---------------------------------------------

export type QuizBattleStatus =
  | 'waiting'
  | 'countdown'
  | 'playing'
  | 'finished'
  | 'cancelled'
  | 'expired';

export type QuizPlayerStatus = 'joined' | 'ready' | 'playing' | 'finished' | 'left';

export interface QuizBattle {
  id: string;
  familyId: string;
  code: string;
  category: string;
  difficulty: 'kids' | 'family' | 'hard';
  status: QuizBattleStatus;
  currentQuestion: number;
  questionsTotal: number;
  createdBy: string;
  startsAt: string | null;
  finishedAt: string | null;
  winnerProfileId: string | null;
  expiresAt: string | null;
  createdAt: string | null;
}

export interface QuizPlayer {
  battleId: string;
  profileId: string;
  slot: number;
  isHost: boolean;
  ready: boolean;
  status: QuizPlayerStatus;
  score: number;
  correctCount: number;
  rank: number | null;
  displayName?: string;
  avatar?: string;
}

export interface QuizAnswerInfo {
  profileId: string;
  /** Display index the player picked; null = no answer. */
  displayIndex: number | null;
  correct: boolean;
  points: number;
}

export interface QuizQuestionInfo {
  questionNo: number;
  questionId: string;
  /** Display order: indices into the bank question's options. */
  optionOrder: number[];
  phase: 'answering' | 'reveal';
  startsAt: string | null;
  endsAt: string | null;
  revealUntil: string | null;
  /** Caller's own pick (display index), if already answered. */
  myAnswer: number | null;
  /** How many active players have answered so far. */
  answeredCount: number;
  /** Only present during reveal; never sent before it. */
  correctDisplayIndex: number | null;
  /** Per-player results, only present during reveal. */
  answers: QuizAnswerInfo[];
  /** Caller's own 50:50 removals for this question (display indices). */
  myRemoved: number[];
  /** 50:50 uses the caller has left in this battle. */
  fiftyFiftyLeft: number;
}

export interface QuizBattleState {
  battle: QuizBattle;
  players: QuizPlayer[];
  question: QuizQuestionInfo | null;
}

export type LingoBattleStatus =
  | 'waiting'
  | 'countdown'
  | 'playing'
  | 'finished'
  | 'cancelled'
  | 'expired';

export type LingoPlayerStatus =
  | 'joined'
  | 'ready'
  | 'playing'
  | 'finished'
  | 'left';

export interface LingoBattle {
  id: string;
  familyId: string;
  code: string;
  difficulty: 'kids' | 'kids5' | 'family' | 'hard';
  /** classic / first letter + 2:00 clock / first letter, no clock. */
  variant: 'classic' | 'first-timed' | 'first';
  /** 🔥 guesses must use revealed hints. */
  hardMode: boolean;
  /** Total countdown seconds for first-timed, else null. */
  timeLimitSeconds: number | null;
  status: LingoBattleStatus;
  wordLength: number;
  maxAttempts: number;
  createdBy: string;
  startsAt: string | null;
  finishedAt: string | null;
  winnerProfileId: string | null;
  expiresAt: string | null;
  createdAt: string | null;
}

export interface LingoPlayer {
  battleId: string;
  profileId: string;
  slot: number;
  isHost: boolean;
  ready: boolean;
  status: LingoPlayerStatus;
  /** Guesses made so far — the only progress others can see. */
  attemptsUsed: number;
  /** 💡 hints used (kids battles; visible to everyone). */
  hintsUsed: number;
  solved: boolean;
  /** When the player solved or ran out of attempts (server time). */
  finishedAt: string | null;
  rank: number | null;
  displayName?: string;
  avatar?: string;
}

export interface LingoGuessInfo {
  guess: string;
  /** 'G'/'Y'/'X' per letter, as computed by the server. */
  pattern: string;
}

export interface LingoBattleState {
  battle: LingoBattle;
  players: LingoPlayer[];
  /** Caller's own guesses only; never anyone else's letters. */
  myGuesses: LingoGuessInfo[];
  /** Kids category hint emoji, once the battle has started. */
  categoryEmoji: string | null;
  /**
   * Given first letter for the first-letter variants, once the
   * battle has started. Intended reveal, not a leak; always null
   * in classic.
   */
  firstLetter: string | null;
  /** Caller's own 💡 hint reveals (kids battles), position + letter. */
  myHints: { position: number; letter: string }[];
  /** The secret word, only once the battle is finished. */
  word: string | null;
}

// --- «🧱 Μπλοκάκια» (block puzzle) battles -------------------------------

export type BlocksBattleStatus =
  | 'waiting'
  | 'countdown'
  | 'playing'
  | 'finished'
  | 'cancelled'
  | 'expired';

export type BlocksPlayerStatus =
  | 'joined'
  | 'ready'
  | 'playing'
  | 'finished'
  | 'left';

export interface BlocksBattle {
  id: string;
  familyId: string;
  code: string;
  difficulty: 'kids' | 'family' | 'hard';
  /**
   * Server seed for the shared piece sequence. Secret until the
   * countdown starts: null while waiting (and never in the table the
   * client can select from — it lives in blocks_secrets).
   */
  seed: number | null;
  status: BlocksBattleStatus;
  createdBy: string;
  startsAt: string | null;
  finishedAt: string | null;
  winnerProfileId: string | null;
  expiresAt: string | null;
  createdAt: string | null;
}

export interface BlocksPlayer {
  battleId: string;
  profileId: string;
  slot: number;
  isHost: boolean;
  ready: boolean;
  status: BlocksPlayerStatus;
  /** Live/final score; ranking is by score descending, ties share rank. */
  score: number;
  moves: number;
  unitsCleared: number;
  elapsedMs: number | null;
  finishedAt: string | null;
  rank: number | null;
  displayName?: string;
  avatar?: string;
}

export interface BlocksBattleState {
  battle: BlocksBattle;
  players: BlocksPlayer[];
}

// --- «🃏 Πασιέντζα» (Klondike) battles -----------------------------------

export type SolitaireBattleStatus =
  | 'waiting'
  | 'countdown'
  | 'playing'
  | 'finished'
  | 'cancelled'
  | 'expired';

export type SolitairePlayerStatus =
  | 'joined'
  | 'ready'
  | 'playing'
  | 'finished'
  | 'left';

export interface SolitaireBattle {
  id: string;
  familyId: string;
  code: string;
  difficulty: 'kids' | 'family' | 'hard';
  /**
   * Server seed for the shared deal. Secret until the countdown
   * starts: null while waiting (it lives in solitaire_secrets).
   */
  seed: number | null;
  status: SolitaireBattleStatus;
  createdBy: string;
  startsAt: string | null;
  finishedAt: string | null;
  winnerProfileId: string | null;
  expiresAt: string | null;
  createdAt: string | null;
}

export interface SolitairePlayer {
  battleId: string;
  profileId: string;
  slot: number;
  isHost: boolean;
  ready: boolean;
  status: SolitairePlayerStatus;
  /** Live/final score. */
  score: number;
  /** Cards on foundations (0..52); main ranking key after a win. */
  foundationCount: number;
  moves: number;
  /** Finished by completing all foundations (ends the battle). */
  won: boolean;
  elapsedMs: number | null;
  finishedAt: string | null;
  rank: number | null;
  displayName?: string;
  avatar?: string;
}

export interface SolitaireBattleState {
  battle: SolitaireBattle;
  players: SolitairePlayer[];
}
