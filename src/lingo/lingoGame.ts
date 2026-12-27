import type { SoundEffect } from '../audio';
import { stopSpeaking } from '../speech';
import { endCardHtml } from '../endCard';
import type { LingoSummary } from '../gameHome';
import { friendlyError, isCloudConfigured } from '../cloud/client';
import { lingoWordPoints, type GameScoreSubmission } from '../cloud/gameScores';
import { countdownSeconds, escapeHtml, medalForRank, normalizeCode } from '../cloud/helpers';
import {
  activeLingoRef,
  createLingoBattle,
  decorateLingoPlayers,
  getLingoBattleState,
  joinLingoBattle,
  leaveLingoBattle,
  lingoShareUrl,
  pendingLingoCode,
  rankLingoPlayers,
  rematchLingoBattle,
  setActiveLingoRef,
  setLingoReady,
  setPendingLingoCode,
  submitLingoGuess,
  useLingoHint,
  subscribeLingoBattle,
} from '../cloud/lingoBattle';
import type { LingoBattleState, Profile } from '../cloud/types';
import {
  athensDateKey,
  dailyLingoWord,
  dailyShareText,
  emptyDailyRecord,
  recordDailyResult,
  sanitizeDailyRecord,
  shortDateLabel,
  type DailyEntry,
  type DailyRecord,
} from './daily';
import {
  GREEK_KEYBOARD_ROWS,
  LINGO_VARIANTS,
  evaluateGuess,
  formatCountdown,
  hardModeViolation,
  isLingoVariant,
  isTimeUp,
  keyboardStates,
  lingoVariantInfo,
  lingoVariantLabel,
  LINGO_MAX_HINTS,
  lingoStarsWithHints,
  migrateLingoStatsEntry,
  nextHintPosition,
  normalizeGreek,
  patternFromString,
  recordLingoResult,
  remainingSeconds,
  sanitizeLingoStats,
  speakLingoWord,
  type LetterState,
  type LingoStats,
  type LingoVariant,
} from './engine';
import {
  LINGO_DIFFICULTIES,
  isAllowedGuess,
  isKidsLingoDifficulty,
  isLingoDifficulty,
  lingoDifficultyInfo,
  lingoDifficultyLabel,
  lingoKidsCategory,
  pickLingoWord,
  type LingoDifficulty,
} from './words';

export interface LingoGameDeps {
  getProfile(): Profile | null;
  openProfile(): void;
  toast(message: string): void;
  play(effect: SoundEffect): void;
  vibrate(pattern: number | number[]): void;
  /** Lets the shell lock navigation during a live lingo battle. */
  onBattleActiveChange(active: boolean): void;
  /** Per-game family leaderboard submission (signed-in profiles). */
  onGameScore?(submission: GameScoreSubmission): void;
  /** Back to the home game picker (end-of-game card). */
  goHome(): void;
}

type LingoMode = 'solo' | 'menu' | 'battle';
type SoloPhase = 'setup' | 'playing' | 'done';

interface GuessRow {
  guess: string;
  pattern: LetterState[];
}

interface LingoSession {
  battleId: string;
  state: LingoBattleState | null;
  unsubscribe: () => void;
  pollTimer: number;
  tickerTimer: number | null;
  unlocked: boolean;
  resultShown: boolean;
  /** Guess count already flip-animated / sounded. */
  seenGuesses: number;
}

const STATS_KEY = 'triades-lingo-stats-v1';
const DAILY_KEY = 'triades-lingo-daily-v1';
const SLOT_COLORS = ['#2f9e6e', '#e8590c', '#1971c2', '#a61e4d'];

/** Stats per difficulty and variant (old flat saves = classic). */
type StatsByDifficulty = Partial<
  Record<LingoDifficulty, Partial<Record<LingoVariant, LingoStats>>>
>;

function loadStats(profileId: string | null): StatsByDifficulty {
  try {
    const raw = localStorage.getItem(STATS_KEY);
    if (!raw) return {};
    const all = JSON.parse(raw) as Record<string, Record<string, unknown>>;
    const mine = all[profileId ?? 'guest'] ?? {};
    const out: StatsByDifficulty = {};
    for (const difficulty of LINGO_DIFFICULTIES) {
      if (mine[difficulty.id] !== undefined) {
        out[difficulty.id] = migrateLingoStatsEntry(
          mine[difficulty.id],
          difficulty.maxAttempts,
        );
      }
    }
    return out;
  } catch {
    return {};
  }
}

function saveStats(profileId: string | null, stats: StatsByDifficulty): void {
  try {
    const raw = localStorage.getItem(STATS_KEY);
    const all = raw
      ? (JSON.parse(raw) as Record<string, StatsByDifficulty>)
      : {};
    all[profileId ?? 'guest'] = stats;
    localStorage.setItem(STATS_KEY, JSON.stringify(all));
  } catch {
    // Storage unavailable; solo still works for this session.
  }
}

function statsFor(
  all: StatsByDifficulty,
  difficulty: LingoDifficulty,
  variant: LingoVariant,
): LingoStats {
  return sanitizeLingoStats(
    all[difficulty]?.[variant],
    lingoDifficultyInfo(difficulty).maxAttempts,
  );
}

type DailyByDifficulty = Partial<Record<LingoDifficulty, DailyRecord>>;

function loadDaily(profileId: string | null): DailyByDifficulty {
  try {
    const raw = localStorage.getItem(DAILY_KEY);
    if (!raw) return {};
    const all = JSON.parse(raw) as Record<string, Record<string, unknown>>;
    const mine = all[profileId ?? 'guest'] ?? {};
    const out: DailyByDifficulty = {};
    for (const difficulty of LINGO_DIFFICULTIES) {
      if (mine[difficulty.id] !== undefined) {
        out[difficulty.id] = sanitizeDailyRecord(mine[difficulty.id]);
      }
    }
    return out;
  } catch {
    return {};
  }
}

function saveDaily(profileId: string | null, daily: DailyByDifficulty): void {
  try {
    const raw = localStorage.getItem(DAILY_KEY);
    const all = raw
      ? (JSON.parse(raw) as Record<string, DailyByDifficulty>)
      : {};
    all[profileId ?? 'guest'] = daily;
    localStorage.setItem(DAILY_KEY, JSON.stringify(all));
  } catch {
    // Storage unavailable; the daily still plays for this session.
  }
}

/** Aggregated stats per difficulty for the game home page records. */
export function lingoStatsSummary(profileId: string | null): LingoSummary {
  const stats = loadStats(profileId);
  const daily = loadDaily(profileId);
  const summary = {} as LingoSummary;
  for (const difficulty of LINGO_DIFFICULTIES) {
    const variants = Object.values(stats[difficulty.id] ?? {});
    const classic = stats[difficulty.id]?.classic;
    summary[difficulty.id] = {
      played: variants.reduce((sum, s) => sum + (s?.played ?? 0), 0),
      won: variants.reduce((sum, s) => sum + (s?.won ?? 0), 0),
      streak: classic?.streak ?? 0,
      bestStreak: Math.max(0, ...variants.map((s) => s?.bestStreak ?? 0)),
      dailyStreak: daily[difficulty.id]?.streak ?? 0,
      dailyBestStreak: daily[difficulty.id]?.bestStreak ?? 0,
    };
  }
  return summary;
}

/**
 * «🔤 Lingo» — guess the Greek word, letter colors 🟩🟨⬜.
 * Solo works for guests/offline with local stats per difficulty;
 * battles reuse the family profiles: same secret word for everyone,
 * server-validated guesses, others see only attempts counts.
 */
export class LingoGame {
  private mode: LingoMode = 'solo';
  private visible = false;
  private profileWatchTimer: number | null = null;
  private lastProfileId: string | null = null;
  private renderKey = '';
  private menuError = '';
  private busy = false;

  // Solo state
  private soloDifficulty: LingoDifficulty = 'kids';
  private soloVariant: LingoVariant = 'classic';
  private soloHardMode = false;
  private soloPhase: SoloPhase = 'setup';
  private soloAnswer = '';
  private soloGuesses: GuessRow[] = [];
  private soloInput = '';
  private soloSolved = false;
  private soloTimedOut = false;
  private soloHints: { position: number; letter: string }[] = [];
  private soloDeadlineMs: number | null = null;
  private soloTimer: number | null = null;
  /** Playing today's daily word (classic rules, one play per day). */
  private soloDaily = false;
  private soloDailyDate = '';
  private lastSoloWord: string | null = null;

  // Shared board feedback
  private message = '';
  private shakeRow = false;
  private flippingRow = -1;
  private feedbackTimer: number | null = null;

  // Battle setup / session
  private battleDifficulty: LingoDifficulty = 'family';
  private battleVariant: LingoVariant = 'classic';
  private battleHardMode = false;
  private session: LingoSession | null = null;
  private battleInput = '';
  private submittingGuess = false;

  constructor(
    private readonly root: HTMLElement,
    private readonly deps: LingoGameDeps,
  ) {
    this.root.addEventListener('click', (event) => this.onClick(event));
    window.addEventListener('keydown', (event) => this.onKeyDown(event));
    this.render(true);
  }

  get battleActive(): boolean {
    const status = this.session?.state?.battle.status;
    return status === 'countdown' || status === 'playing';
  }

  /** Actual gameplay (not setup/menu/lobby/result): music gate. */
  get isPlaying(): boolean {
    return (this.mode === 'solo' && this.soloPhase === 'playing') || this.battleActive;
  }

  show(): void {
    this.visible = true;
    this.lastProfileId = this.deps.getProfile()?.id ?? null;
    if (this.profileWatchTimer === null) {
      this.profileWatchTimer = window.setInterval(() => this.watchProfile(), 1000);
    }
    void this.maybeAutoJoin();
    this.render(true);
  }

  hide(): void {
    this.visible = false;
    // Leaving ends the solo word (daily progress stays saved for
    // resume): the timed variant must not expire — and speak the word —
    // in the background.
    this.stopSoloTimer();
    stopSpeaking();
    if (this.soloPhase === 'playing') {
      if (this.soloDaily) this.saveDailyEntry(false, false);
      this.soloDaily = false;
      this.soloPhase = 'setup';
      this.message = '';
    }
    if (this.profileWatchTimer !== null) {
      window.clearInterval(this.profileWatchTimer);
      this.profileWatchTimer = null;
    }
  }

  /** A ?lingo=CODE link was opened: remember it and try to join. */
  /** From the game home page: solo setup (difficulty/variant/daily). */
  openSolo(): void {
    if (this.battleActive) {
      this.deps.toast('⚔️ Τελείωσε πρώτα τη μάχη!');
      return;
    }
    this.mode = 'solo';
    if (this.soloPhase === 'done') this.soloPhase = 'setup';
    this.render(true);
  }

  /** From the game home page: battle creation/join menu (or live battle). */
  openBattle(): void {
    this.mode = this.session ? 'battle' : 'menu';
    this.render(true);
  }

  handlePendingCode(code: string): void {
    setPendingLingoCode(code);
    this.mode = 'menu';
    void this.maybeAutoJoin();
    this.render(true);
  }

  private watchProfile(): void {
    const profileId = this.deps.getProfile()?.id ?? null;
    if (profileId === this.lastProfileId) return;
    this.lastProfileId = profileId;
    if (this.mode === 'menu') void this.maybeAutoJoin();
    this.render(true);
  }

  private async maybeAutoJoin(): Promise<void> {
    const profile = this.deps.getProfile();
    const pending = pendingLingoCode();
    if (!profile || !pending || this.session || this.busy) return;
    this.busy = true;
    try {
      const state = await joinLingoBattle(pending);
      setPendingLingoCode(null);
      await decorateLingoPlayers(state);
      this.enterBattle(state);
    } catch (error) {
      this.menuError = friendlyError(error);
      this.mode = 'menu';
      this.render(true);
    } finally {
      this.busy = false;
      this.render();
    }
  }

  // ------------------------------------------------------------ rendering

  private render(force = false): void {
    const profile = this.deps.getProfile();
    const key = this.computeRenderKey(profile);
    if (!force && key === this.renderKey) return;
    this.renderKey = key;
    let body = '';
    if (this.mode === 'solo') body = this.soloHtml();
    else if (this.mode === 'menu') body = this.menuHtml(profile);
    else body = this.battleHtml(profile);
    const scrollable =
      this.mode === 'menu' ||
      (this.mode === 'solo' && this.soloPhase === 'setup') ||
      (this.mode === 'battle' &&
        this.session?.state?.battle.status !== 'countdown' &&
        this.session?.state?.battle.status !== 'playing');
    this.root.classList.toggle('lingo-scroll', scrollable);
    this.root.innerHTML = body;
  }

  /** Structural key: polling must not wipe typing or flip animations. */
  private computeRenderKey(profile: Profile | null): string {
    const base = `${this.mode}|${profile?.id ?? ''}|${this.busy}|${this.menuError}|${this.message}|${this.shakeRow}|${this.flippingRow}`;
    if (this.mode === 'solo') {
      return [
        base,
        this.soloDifficulty,
        this.soloVariant,
        this.soloHardMode,
        this.soloDaily
          ? `daily:${this.soloDailyDate}`
          : this.soloPhase === 'setup'
            ? `today:${athensDateKey(new Date())}`
            : '',
        this.soloPhase,
        this.soloGuesses.map((row) => row.guess).join(','),
        this.soloInput,
        this.soloSolved,
        this.soloTimedOut,
        this.soloHints.map((hint) => hint.position).join(','),
      ].join('|');
    }
    if (this.mode === 'menu') {
      return `${base}|${pendingLingoCode()}|${activeLingoRef()?.battleId ?? ''}|${this.battleDifficulty}|${this.battleVariant}|${this.battleHardMode}`;
    }
    const session = this.session;
    const state = session?.state;
    if (!session || !state) return `${base}|loading`;
    return [
      base,
      state.battle.id,
      state.battle.status,
      state.battle.variant,
      state.battle.hardMode,
      state.firstLetter ?? '',
      session.unlocked ? 'unlocked' : 'locked',
      this.battleInput,
      this.submittingGuess,
      state.myGuesses.map((row) => row.guess).join(','),
      state.myHints.map((hint) => hint.position).join(','),
      state.word ?? '',
      state.players
        .map(
          (p) =>
            `${p.profileId}:${p.status}:${p.ready}:${p.attemptsUsed}:${p.solved}:${p.rank ?? ''}:${p.displayName ?? ''}`,
        )
        .join(','),
    ].join('|');
  }


  private difficultyChipsHtml(
    selected: LingoDifficulty,
    action: string,
  ): string {
    return `<div class="lingo-chips" role="group" aria-label="Δυσκολία">
      ${LINGO_DIFFICULTIES.map(
        (difficulty) => `<button type="button"
          class="lingo-chip${selected === difficulty.id ? ' active' : ''}"
          data-lingo-action="${action}" data-lingo-value="${difficulty.id}"
          aria-pressed="${selected === difficulty.id}">${difficulty.icon} ${difficulty.label} · ${difficulty.wordLength} γράμματα</button>`,
      ).join('')}
    </div>`;
  }

  private variantChipsHtml(selected: LingoVariant, action: string): string {
    return `<div class="lingo-chips" role="group" aria-label="Παραλλαγή">
      ${LINGO_VARIANTS.map(
        (variant) => `<button type="button"
          class="lingo-chip${selected === variant.id ? ' active' : ''}"
          data-lingo-action="${action}" data-lingo-value="${variant.id}"
          aria-pressed="${selected === variant.id}">${variant.icon} ${variant.label}</button>`,
      ).join('')}
    </div>
    <p class="lingo-note">${lingoVariantInfo(selected).hint}</p>`;
  }

  private hardToggleHtml(on: boolean, action: string): string {
    return `<div class="lingo-chips">
      <button type="button" class="lingo-chip${on ? ' active' : ''}"
        data-lingo-action="${action}" aria-pressed="${on}"
        title="Κάθε μαντεψιά πρέπει να χρησιμοποιεί τα γράμματα που βρήκες">🔥 Σκληρός κανόνας${on ? ' ✓' : ''}</button>
    </div>
    ${on ? '<p class="lingo-note">Κάθε μαντεψιά πρέπει να χρησιμοποιεί τα 🟩/🟨 γράμματα που βρήκες.</p>' : ''}`;
  }

  /** Countdown chip; the ticker updates its text without re-render. */
  private timerHtml(deadlineMs: number): string {
    const seconds = remainingSeconds(deadlineMs, Date.now());
    return `<span class="lingo-timer${seconds <= 10 ? ' urgent' : ''}"
      data-lingo-timer role="timer" aria-label="Χρόνος που μένει">⏱️ ${formatCountdown(seconds)}</span>`;
  }

  private boardHtml(
    guesses: GuessRow[],
    input: string,
    wordLength: number,
    maxAttempts: number,
    canType: boolean,
    firstLetter: string | null = null,
  ): string {
    const rows: string[] = [];
    for (let rowIndex = 0; rowIndex < maxAttempts; rowIndex += 1) {
      const submitted = guesses[rowIndex];
      const isCurrent = !submitted && rowIndex === guesses.length && canType;
      const letters = submitted
        ? [...submitted.guess]
        : isCurrent
          ? [...input]
          : firstLetter
            ? [firstLetter]
            : [];
      const tiles: string[] = [];
      for (let col = 0; col < wordLength; col += 1) {
        const letter = letters[col] ?? '';
        const state = submitted?.pattern[col];
        const classes = ['lingo-tile'];
        if (state) classes.push(state);
        // The given first letter is locked in every unsubmitted row.
        if (!submitted && firstLetter && col === 0) classes.push('given');
        else if (letter && !state) classes.push('filled');
        if (submitted && rowIndex === this.flippingRow) classes.push('flip');
        const delay =
          submitted && rowIndex === this.flippingRow
            ? ` style="--flip-delay:${col * 140}ms"`
            : '';
        tiles.push(
          `<span class="${classes.join(' ')}"${delay} aria-hidden="true">${escapeHtml(letter)}</span>`,
        );
      }
      const rowClasses = ['lingo-row'];
      if (isCurrent && this.shakeRow) rowClasses.push('shake');
      rows.push(`<div class="${rowClasses.join(' ')}">${tiles.join('')}</div>`);
    }
    const label = guesses
      .map(
        (row) =>
          `${row.guess}: ${row.pattern
            .map((state) =>
              state === 'green' ? 'σωστό' : state === 'yellow' ? 'αλλού' : 'όχι',
            )
            .join(', ')}`,
      )
      .join('. ');
    return `<div class="lingo-board" style="--lingo-rows:${maxAttempts};--lingo-cols:${wordLength}" role="img" aria-label="${escapeHtml(label || 'Κενός πίνακας')}">${rows.join('')}</div>`;
  }

  private keyboardHtml(
    guesses: GuessRow[],
    disabled: boolean,
    firstLetter: string | null = null,
  ): string {
    const states = keyboardStates(guesses);
    if (firstLetter) states.set(firstLetter, 'green');
    const rows = GREEK_KEYBOARD_ROWS.map((row, rowIndex) => {
      const keys = row
        .map((letter) => {
          const state = states.get(letter);
          return `<button type="button" class="lingo-key${state ? ` ${state}` : ''}"
            data-lingo-key="${letter}" ${disabled ? 'disabled' : ''}
            aria-label="Γράμμα ${letter}">${letter}</button>`;
        })
        .join('');
      const enter =
        rowIndex === GREEK_KEYBOARD_ROWS.length - 1
          ? `<button type="button" class="lingo-key wide enter" data-lingo-key="ENTER"
              ${disabled ? 'disabled' : ''} aria-label="Υποβολή λέξης">⏎</button>`
          : '';
      const backspace =
        rowIndex === GREEK_KEYBOARD_ROWS.length - 1
          ? `<button type="button" class="lingo-key wide" data-lingo-key="BACK"
              ${disabled ? 'disabled' : ''} aria-label="Σβήσιμο">⌫</button>`
          : '';
      return `<div class="lingo-key-row">${enter}${keys}${backspace}</div>`;
    }).join('');
    return `<div class="lingo-keyboard" role="group" aria-label="Πληκτρολόγιο">${rows}</div>`;
  }

  /** 💡 Revealed hint letters as a strip above the board. */
  private hintStripHtml(
    hints: { position: number; letter: string }[],
    wordLength: number,
  ): string {
    if (hints.length === 0) return '';
    const tiles = Array.from({ length: wordLength }, (_, index) => {
      const hint = hints.find((entry) => entry.position === index);
      return `<span class="lingo-tile hint-tile${hint ? ' given' : ''}" aria-hidden="true">${hint ? escapeHtml(hint.letter) : '·'}</span>`;
    }).join('');
    return `<div class="lingo-hint-strip" role="img" aria-label="Βοήθειες: ${hints
      .map((hint) => `θέση ${hint.position + 1} το ${hint.letter}`)
      .join(', ')}">💡 ${tiles}</div>`;
  }

  private hintButtonHtml(action: string, hintsUsed: number, disabled: boolean): string {
    return `<button type="button" class="lingo-icon-btn" data-lingo-action="${action}"
      ${disabled || hintsUsed >= LINGO_MAX_HINTS ? 'disabled' : ''}
      aria-label="Βοήθεια: δείξε μου ένα γράμμα" title="Βοήθεια 💡 (${LINGO_MAX_HINTS - hintsUsed} ακόμη)">💡</button>`;
  }

  private messageHtml(): string {
    return `<p class="lingo-message" role="status" aria-live="polite">${escapeHtml(this.message) || '&nbsp;'}</p>`;
  }

  // ----------------------------------------------------------------- solo

  private soloStats(): LingoStats {
    return statsFor(
      loadStats(this.deps.getProfile()?.id ?? null),
      this.soloDifficulty,
      this.soloVariant,
    );
  }

  private dailyRecord(): DailyRecord {
    return (
      loadDaily(this.deps.getProfile()?.id ?? null)[this.soloDifficulty] ??
      emptyDailyRecord()
    );
  }

  /** 📅 Λέξη της ημέρας block on the solo setup screen. */
  private dailyHtml(): string {
    const info = lingoDifficultyInfo(this.soloDifficulty);
    const today = athensDateKey(new Date());
    const record = this.dailyRecord();
    const entry = record.entry?.date === today ? record.entry : null;
    const streak =
      record.streak > 0 ? ` · 🔥 Σερί ${record.streak} ${record.streak === 1 ? 'μέρα' : 'μέρες'}` : '';
    let action: string;
    if (entry?.done) {
      action = `<p class="lingo-note">${entry.solved ? `✅ Τη βρήκες σε ${entry.guesses.length}/${info.maxAttempts}!` : '❌ Δεν τη βρήκες σήμερα.'}${streak}</p>
        <div class="lingo-controls">
          <button type="button" class="lingo-big-btn" data-lingo-action="daily-view">📅 Δες το αποτέλεσμα</button>
          <button type="button" class="lingo-big-btn" data-lingo-action="daily-copy">📋 Αντιγραφή</button>
        </div>`;
    } else if (entry && entry.guesses.length > 0) {
      action = `<div class="lingo-controls">
          <button type="button" class="lingo-big-btn" data-lingo-action="daily-start">📅 Συνέχισε τη σημερινή (${entry.guesses.length}/${info.maxAttempts})</button>
        </div>`;
    } else {
      action = `<div class="lingo-controls">
          <button type="button" class="lingo-big-btn" data-lingo-action="daily-start">📅 Λέξη της ημέρας ${shortDateLabel(today)}</button>
        </div>`;
    }
    return `<div class="lingo-daily">
      <p class="lingo-note">📅 <strong>Λέξη της ημέρας</strong> (${info.icon} ${info.label}) — ίδια για όλους, μία φορά τη μέρα${entry?.done ? '' : streak}</p>
      ${action}
    </div>`;
  }

  private statsHtml(stats: LingoStats): string {
    if (stats.played === 0) return '';
    const winPercent = Math.round((stats.won / stats.played) * 100);
    const maxBar = Math.max(1, ...stats.distribution);
    const bars = stats.distribution
      .map(
        (count, index) => `<div class="lingo-dist-row">
          <span class="lingo-dist-label">${index + 1}</span>
          <span class="lingo-dist-bar" style="width:${Math.max(8, (count / maxBar) * 100)}%">${count}</span>
        </div>`,
      )
      .join('');
    return `<div class="lingo-stats">
      <p class="lingo-note">🎮 ${stats.played} παιχνίδια · 🏆 ${stats.won} νίκες (${winPercent}%) · 🔥 Σερί ${stats.streak} (καλύτερο ${stats.bestStreak})</p>
      <div class="lingo-dist" aria-label="Κατανομή προσπαθειών">${bars}</div>
    </div>`;
  }

  private soloHtml(): string {
    const info = lingoDifficultyInfo(this.soloDifficulty);
    if (this.soloPhase === 'setup') {
      return `
                <p class="lingo-prompt">🔤 Μάντεψε τη λέξη με ${info.wordLength} γράμματα σε ${info.maxAttempts} προσπάθειες!</p>
        <p class="lingo-legend"><span class="lingo-legend-tile green">Α</span> σωστή θέση
          <span class="lingo-legend-tile yellow">Β</span> υπάρχει αλλού
          <span class="lingo-legend-tile gray">Γ</span> δεν υπάρχει</p>
        ${this.difficultyChipsHtml(this.soloDifficulty, 'solo-difficulty')}
        ${this.variantChipsHtml(this.soloVariant, 'solo-variant')}
        ${this.hardToggleHtml(this.soloHardMode, 'solo-hard')}
        ${this.statsHtml(this.soloStats())}
        <div class="lingo-controls">
          <button type="button" class="lingo-big-btn primary" data-lingo-action="solo-start">▶️ Ξεκίνα!</button>
        </div>
        ${this.dailyHtml()}`;
    }

    const category =
      isKidsLingoDifficulty(this.soloDifficulty)
        ? lingoKidsCategory(this.soloAnswer, this.soloDifficulty)
        : null;
    const done = this.soloPhase === 'done';
    const firstLetter =
      !this.soloDaily && lingoVariantInfo(this.soloVariant).firstLetter
        ? (this.soloAnswer[0] ?? null)
        : null;
    const board = this.boardHtml(
      this.soloGuesses,
      this.soloInput,
      info.wordLength,
      info.maxAttempts,
      !done,
      firstLetter,
    );
    const keyboard = this.keyboardHtml(
      this.soloGuesses,
      done || this.flippingRow >= 0,
      firstLetter,
    );
    const headerLabel = this.soloDaily
      ? `📅 Λέξη της ημέρας ${shortDateLabel(this.soloDailyDate)} · ${lingoDifficultyLabel(this.soloDifficulty)}`
      : `🔤 ${lingoDifficultyLabel(this.soloDifficulty)} · ${lingoVariantLabel(this.soloVariant)}${this.soloHardMode ? ' · 🔥' : ''}`;
    if (!done) {
      return `
        <div class="lingo-toolbar">
          <span class="lingo-progress">${headerLabel}${category ? ` · ${category}` : ''}</span>
          ${this.soloDeadlineMs !== null ? this.timerHtml(this.soloDeadlineMs) : ''}
          <span class="lingo-progress">${this.soloGuesses.length}/${info.maxAttempts}</span>
          ${isKidsLingoDifficulty(this.soloDifficulty) && !this.soloDaily ? this.hintButtonHtml('solo-hint', this.soloHints.length, this.flippingRow >= 0) : ''}
          <button type="button" class="lingo-icon-btn lingo-exit-btn" data-lingo-action="solo-setup"
            aria-label="Έξοδος από το παιχνίδι" title="Έξοδος">🚪 Έξοδος</button>
        </div>
        ${this.messageHtml()}
        ${this.hintStripHtml(this.soloHints, info.wordLength)}
        <div class="lingo-board-wrap">${board}</div>
        ${keyboard}`;
    }

    const stats = this.soloStats();
    const daily = this.dailyRecord();
    const title = this.soloSolved
      ? this.soloGuesses.length === 1
        ? '🏆 Με την πρώτη!'
        : '🎉 Μπράβο!'
      : this.soloTimedOut
        ? '⏰ Τελείωσε ο χρόνος!'
        : '💪 Την επόμενη φορά!';
    const resultLine = this.soloSolved
      ? `✅ Τη βρήκες σε <strong>${this.soloGuesses.length}</strong> ${this.soloGuesses.length === 1 ? 'προσπάθεια' : 'προσπάθειες'}`
      : this.soloTimedOut
        ? `⏱️ Έκανες ${this.soloGuesses.length}/${info.maxAttempts} προσπάθειες`
        : null;
    return `
      <div class="lingo-toolbar">
        <span class="lingo-progress">${headerLabel}${category ? ` · ${category}` : ''}</span>
      </div>
      <div class="lingo-board-wrap">
        ${board}
        ${endCardHtml({
          title,
          stars: lingoStarsWithHints(this.soloGuesses.length, info.maxAttempts, this.soloSolved, this.soloHints.length),
          stats: [
            `Η λέξη ήταν <strong>${escapeHtml(this.soloAnswer)}</strong>${category ? ` ${category}` : ''}`,
            this.soloDaily
              ? `${resultLine ?? '❌ Δεν τη βρήκες'} · 📅 ${shortDateLabel(this.soloDailyDate)}${daily.streak > 0 ? ` · 🔥 Σερί ${daily.streak} ${daily.streak === 1 ? 'μέρα' : 'μέρες'}` : ''}`
              : resultLine
                ? `${resultLine} · 🔥 Σερί ${stats.streak}`
                : `🎮 ${stats.played} παιχνίδια · 🏆 ${stats.won} νίκες`,
            ...(this.soloDaily
              ? []
              : [
                  `${lingoDifficultyLabel(this.soloDifficulty)} · ${lingoVariantLabel(this.soloVariant)}${this.soloHardMode ? ' · 🔥 Σκληρός κανόνας' : ''}${this.soloHints.length > 0 ? ` · 💡 ${this.soloHints.length} βοήθει${this.soloHints.length === 1 ? 'α' : 'ες'}` : ''}`,
                ]),
          ],
          buttons: this.soloDaily
            ? [
                { label: '📋 Αντιγραφή αποτελέσματος', actionAttr: 'data-lingo-action="daily-copy"', primary: true },
                { label: '🔊 Άκου τη λέξη', actionAttr: 'data-lingo-action="speak-word"' },
                { label: '🎲 Κανονικό παιχνίδι', actionAttr: 'data-lingo-action="solo-setup"' },
                { label: '🏠 Αρχική', actionAttr: 'data-lingo-action="solo-home"' },
              ]
            : [
                { label: '↻ Ξανά', actionAttr: 'data-lingo-action="solo-start"', primary: true },
                { label: '🔊 Άκου τη λέξη', actionAttr: 'data-lingo-action="speak-word"' },
                { label: '🎲 Αλλαγή επιπέδου', actionAttr: 'data-lingo-action="solo-setup"' },
                { label: '🏠 Αρχική', actionAttr: 'data-lingo-action="solo-home"' },
              ],
        })}
      </div>
      ${keyboard}`;
  }

  /** Given first letter for the current solo game, if any. */
  private soloFirstLetter(): string | null {
    if (this.soloDaily) return null;
    return lingoVariantInfo(this.soloVariant).firstLetter
      ? (this.soloAnswer[0] ?? null)
      : null;
  }

  private startSolo(): void {
    this.stopSoloTimer();
    this.soloDaily = false;
    this.soloAnswer = pickLingoWord(this.soloDifficulty, this.lastSoloWord);
    this.lastSoloWord = this.soloAnswer;
    this.soloGuesses = [];
    this.soloInput = this.soloFirstLetter() ?? '';
    this.soloSolved = false;
    this.soloTimedOut = false;
    this.soloHints = [];
    this.soloPhase = 'playing';
    this.message = '';
    this.shakeRow = false;
    this.flippingRow = -1;
    const limit = lingoVariantInfo(this.soloVariant).timeLimitSeconds;
    this.soloDeadlineMs = limit !== null ? Date.now() + limit * 1000 : null;
    if (this.soloDeadlineMs !== null) this.startSoloTimer();
    this.render(true);
  }

  /** 📅 Start (or resume/view) today's daily word at this difficulty. */
  private startDaily(): void {
    this.stopSoloTimer();
    const today = athensDateKey(new Date());
    const record = this.dailyRecord();
    const entry = record.entry?.date === today ? record.entry : null;
    this.soloDaily = true;
    this.soloDailyDate = today;
    this.soloAnswer = dailyLingoWord(today, this.soloDifficulty);
    this.soloGuesses = entry ? [...entry.guesses] : [];
    this.soloInput = '';
    this.soloSolved = entry?.solved ?? false;
    this.soloTimedOut = false;
    this.soloHints = [];
    this.soloDeadlineMs = null;
    this.soloPhase = entry?.done ? 'done' : 'playing';
    this.message = '';
    this.shakeRow = false;
    this.flippingRow = -1;
    if (!entry) this.saveDailyEntry(false, false);
    this.render(true);
  }

  /** Persist daily progress so leaving mid-game resumes, not restarts. */
  private saveDailyEntry(done: boolean, solved: boolean): void {
    const profileId = this.deps.getProfile()?.id ?? null;
    const all = loadDaily(profileId);
    const record = all[this.soloDifficulty] ?? emptyDailyRecord();
    const entry: DailyEntry = {
      date: this.soloDailyDate,
      guesses: this.soloGuesses,
      done,
      solved,
    };
    all[this.soloDifficulty] = done
      ? recordDailyResult(record, entry)
      : { ...record, entry };
    saveDaily(profileId, all);
  }

  private startSoloTimer(): void {
    this.stopSoloTimer();
    this.soloTimer = window.setInterval(() => {
      if (this.soloPhase !== 'playing' || this.soloDeadlineMs === null) {
        this.stopSoloTimer();
        return;
      }
      const seconds = remainingSeconds(this.soloDeadlineMs, Date.now());
      const el = this.root.querySelector('[data-lingo-timer]');
      if (el) {
        el.textContent = `⏱️ ${formatCountdown(seconds)}`;
        el.classList.toggle('urgent', seconds <= 10);
      }
      if (isTimeUp(this.soloDeadlineMs, Date.now())) {
        // A guess already flipping was submitted in time: let its
        // feedback finish first (submitSolo checks the deadline).
        if (this.flippingRow < 0) this.finishSolo(false, true);
      }
    }, 250);
  }

  private stopSoloTimer(): void {
    if (this.soloTimer !== null) {
      window.clearInterval(this.soloTimer);
      this.soloTimer = null;
    }
  }

  private finishSolo(solved: boolean, timedOut = false): void {
    if (this.soloPhase === 'done') return;
    this.stopSoloTimer();
    this.soloSolved = solved;
    this.soloTimedOut = timedOut && !solved;
    this.soloPhase = 'done';
    const profileId = this.deps.getProfile()?.id ?? null;
    if (this.soloDaily) {
      this.saveDailyEntry(true, solved);
    } else {
      const all = loadStats(profileId);
      const byVariant = { ...(all[this.soloDifficulty] ?? {}) };
      byVariant[this.soloVariant] = recordLingoResult(
        statsFor(all, this.soloDifficulty, this.soloVariant),
        solved,
        this.soloGuesses.length,
      );
      all[this.soloDifficulty] = byVariant;
      saveStats(profileId, all);
    }
    this.deps.onGameScore?.({
      game: 'lingo',
      difficulty: this.soloDifficulty,
      score: lingoWordPoints(
        solved,
        this.soloGuesses.length,
        lingoDifficultyInfo(this.soloDifficulty).maxAttempts,
        this.soloHints.length,
      ),
      won: solved,
      // Daily word counts once per day/profile/difficulty, even if the
      // finished entry is re-opened on another device.
      ...(this.soloDaily && this.soloDailyDate
        ? {
            clientEventId: `daily:lingo:${this.soloDailyDate}:${this.soloDifficulty}:${profileId ?? 'guest'}`,
          }
        : {}),
    });
    this.deps.play(solved ? 'fanfare' : 'lose');
    this.deps.vibrate(solved ? [60, 40, 60, 40, 120] : 80);
    if (isKidsLingoDifficulty(this.soloDifficulty)) speakLingoWord(this.soloAnswer);
    this.render(true);
  }

  /** 💡 Kids solo hint: reveal one letter, costs a star. */
  private useSoloHint(): void {
    if (
      this.soloPhase !== 'playing' ||
      !isKidsLingoDifficulty(this.soloDifficulty) ||
      this.soloDaily ||
      this.soloHints.length >= LINGO_MAX_HINTS ||
      this.flippingRow >= 0
    ) {
      return;
    }
    const info = lingoDifficultyInfo(this.soloDifficulty);
    const position = nextHintPosition(
      info.wordLength,
      this.soloGuesses,
      this.soloHints.map((hint) => hint.position),
      this.soloFirstLetter() !== null,
    );
    if (position === null) {
      this.message = '💡 Τα ξέρεις ήδη όλα!';
      this.render(true);
      return;
    }
    const letter = this.soloAnswer[position] as string;
    this.soloHints = [...this.soloHints, { position, letter }];
    this.message = `💡 Στη θέση ${position + 1} είναι το ${letter}!`;
    this.deps.play('hint');
    this.render(true);
  }

  private submitSolo(): void {
    const info = lingoDifficultyInfo(this.soloDifficulty);
    if (this.soloPhase !== 'playing' || this.flippingRow >= 0) return;
    if (this.soloInput.length < info.wordLength) {
      this.rejectGuess('Γράψε όλη τη λέξη!');
      return;
    }
    if (!isAllowedGuess(this.soloDifficulty, this.soloInput)) {
      this.rejectGuess('Δεν ξέρω αυτή τη λέξη 🤔');
      return;
    }
    if (!this.soloDaily && this.soloHardMode) {
      const violation = hardModeViolation(this.soloInput, this.soloGuesses);
      if (violation) {
        this.rejectGuess(`🔥 ${violation}`);
        return;
      }
    }
    const guess = this.soloInput;
    const pattern = evaluateGuess(guess, this.soloAnswer);
    this.soloGuesses = [...this.soloGuesses, { guess, pattern }];
    this.soloInput = this.soloFirstLetter() ?? '';
    this.message = '';
    this.flippingRow = this.soloGuesses.length - 1;
    if (this.soloDaily) this.saveDailyEntry(false, false);
    this.deps.play(pattern.every((state) => state === 'green') ? 'correct' : 'pick');
    this.render(true);
    const solved = guess === this.soloAnswer;
    const exhausted = this.soloGuesses.length >= info.maxAttempts;
    this.scheduleFeedbackClear(() => {
      if (solved || exhausted) {
        this.finishSolo(solved);
      } else if (
        this.soloDeadlineMs !== null &&
        isTimeUp(this.soloDeadlineMs, Date.now())
      ) {
        this.finishSolo(false, true);
      } else {
        this.render(true);
      }
    });
  }

  private rejectGuess(message: string): void {
    this.message = message;
    this.shakeRow = true;
    this.deps.play('invalid');
    this.deps.vibrate(70);
    this.render(true);
    this.scheduleFeedbackClear(() => this.render(true));
  }

  /** Clears shake/flip after the animation, then runs `after`. */
  private scheduleFeedbackClear(after: () => void): void {
    if (this.feedbackTimer !== null) window.clearTimeout(this.feedbackTimer);
    const flipMs =
      this.flippingRow >= 0
        ? lingoDifficultyInfo(
            this.mode === 'battle'
              ? (this.session?.state?.battle.difficulty ?? 'family')
              : this.soloDifficulty,
          ).wordLength *
            140 +
          450
        : 500;
    this.feedbackTimer = window.setTimeout(() => {
      this.feedbackTimer = null;
      this.shakeRow = false;
      this.flippingRow = -1;
      after();
    }, flipMs);
  }

  // ----------------------------------------------------------------- menu

  private menuHtml(profile: Profile | null): string {
    if (!isCloudConfigured()) {
      return `        <p class="lingo-prompt">Οι μάχες δεν είναι διαθέσιμες αυτή τη στιγμή.</p>`;
    }
    if (!profile) {
      const pending = pendingLingoCode();
      return `
                <p class="lingo-prompt">⚔️ Οι μάχες παίζονται με προφίλ, με όλη την οικογένεια!</p>
        ${pending ? `<p class="lingo-note">Ο κωδικός <strong>${escapeHtml(pending)}</strong> κρατήθηκε· θα μπεις μόλις συνδεθείς.</p>` : ''}
        <div class="lingo-controls">
          <button type="button" class="lingo-big-btn primary" data-lingo-action="open-profile">👤 Προφίλ</button>
        </div>`;
    }
    const pending = pendingLingoCode();
    const active = activeLingoRef();
    const info = lingoDifficultyInfo(this.battleDifficulty);
    return `
            <p class="lingo-prompt">⚔️ 2–4 παίκτες · ίδια μυστική λέξη · κερδίζει όποιος τη βρει με λιγότερες προσπάθειες!</p>
      ${
        active && active.profileId === profile.id
          ? `<div class="lingo-controls">
               <button type="button" class="lingo-big-btn primary" data-lingo-action="resume" ${this.busy ? 'disabled' : ''}>
                 ↩️ Συνέχεια μάχης ${escapeHtml(active.code)}
               </button>
             </div>`
          : ''
      }
      ${this.difficultyChipsHtml(this.battleDifficulty, 'battle-difficulty')}
      ${this.variantChipsHtml(this.battleVariant, 'battle-variant')}
      ${this.hardToggleHtml(this.battleHardMode, 'battle-hard')}
      <p class="lingo-note">${info.wordLength} γράμματα · ${info.maxAttempts} προσπάθειες · ${lingoVariantLabel(this.battleVariant)}${this.battleHardMode ? ' · 🔥 Σκληρός κανόνας' : ''}</p>
      <div class="lingo-controls">
        <button type="button" class="lingo-big-btn primary" data-lingo-action="create" ${this.busy ? 'disabled' : ''}>
          ⚔️ Νέα μάχη
        </button>
      </div>
      <form class="lingo-join" data-lingo-join-form>
        <label class="lingo-join-label" for="lingoJoinCode">Κωδικός μάχης</label>
        <div class="lingo-join-row">
          <input id="lingoJoinCode" name="code" type="text" autocomplete="off"
            autocapitalize="characters" spellcheck="false" placeholder="π.χ. K7X2P9"
            value="${escapeHtml(pending)}" required />
          <button type="submit" class="lingo-big-btn" ${this.busy ? 'disabled' : ''}>▶️ Μπες</button>
        </div>
      </form>
      ${this.menuError ? `<p class="lingo-error" role="alert">${escapeHtml(this.menuError)}</p>` : ''}`;
  }

  // --------------------------------------------------------------- battle

  private scoreboardHtml(state: LingoBattleState, profile: Profile | null): string {
    const ranked = rankLingoPlayers(state.players);
    const chips = ranked
      .map((player) => {
        const color = SLOT_COLORS[(player.slot - 1) % SLOT_COLORS.length] as string;
        const isMe = profile !== null && player.profileId === profile.id;
        const medal = state.battle.status === 'finished' ? medalForRank(player.rank) : '';
        const statusIcon =
          player.status === 'left'
            ? '👋'
            : player.solved
              ? `✅ ${player.attemptsUsed}`
              : player.status === 'finished'
                ? `🏁 ${player.attemptsUsed}`
                : `🔤 ${player.attemptsUsed}/${state.battle.maxAttempts}`;
        return `<span class="lingo-chip-score${isMe ? ' me' : ''}${player.status === 'left' ? ' left' : ''}"
          style="border-color:${color}">
          ${medal} ${escapeHtml(player.avatar ?? '⭐')} ${escapeHtml(player.displayName ?? 'Παίκτης')}
          <strong>${statusIcon}</strong>
        </span>`;
      })
      .join('');
    return `<div class="lingo-scoreboard" aria-label="Πρόοδος παικτών">${chips}</div>`;
  }

  private resultListHtml(state: LingoBattleState, profile: Profile | null): string {
    const ranked = rankLingoPlayers(state.players);
    const rows = ranked
      .map((player) => {
        const isMe = profile !== null && player.profileId === profile.id;
        const detail =
          player.status === 'left'
            ? '👋 Αποχώρησε'
            : player.solved
              ? `✅ ${player.attemptsUsed} ${player.attemptsUsed === 1 ? 'προσπάθεια' : 'προσπάθειες'}`
              : '❌ Δεν τη βρήκε';
        return `<li class="lingo-player${isMe ? ' me' : ''}">
          <span aria-hidden="true">${medalForRank(player.rank) || '⭐'}</span>
          <strong>${escapeHtml(player.avatar ?? '⭐')} ${escapeHtml(player.displayName ?? 'Παίκτης')}${isMe ? ' (εσύ)' : ''}</strong>
          <span>${detail}</span>
        </li>`;
      })
      .join('');
    return `<ul class="lingo-players">${rows}</ul>`;
  }

  private battleHtml(profile: Profile | null): string {
    const session = this.session;
    if (!session?.state) {
      return `        <p class="lingo-prompt" aria-live="polite">⏳ Φόρτωση μάχης…</p>`;
    }
    const { battle, players } = session.state;
    const me = players.find((player) => player.profileId === profile?.id) ?? null;
    const active = players.filter((player) => player.status !== 'left');
    const readyCount = active.filter((player) => player.ready).length;
    const remaining = countdownSeconds(battle.startsAt, Date.now());
    const countingDown =
      battle.status === 'countdown' &&
      remaining !== null &&
      remaining > 0 &&
      !session.unlocked;

    if (battle.status === 'waiting') {
      return `
                <p class="lingo-prompt">${active.length < 2 ? '👥 Περιμένουμε παίκτες (2–4)!' : me?.ready ? '⏳ Περιμένουμε τους υπόλοιπους…' : '✅ Πάτα «Έτοιμος» όταν είστε όλοι εδώ!'}</p>
        <p class="lingo-note">🔤 ${lingoDifficultyLabel(battle.difficulty)} · ${battle.wordLength} γράμματα · ${battle.maxAttempts} προσπάθειες · ${lingoVariantLabel(battle.variant)}${battle.hardMode ? ' · 🔥 Σκληρός κανόνας' : ''}</p>
        <p class="lingo-code" aria-label="Κωδικός μάχης">${escapeHtml(battle.code)}</p>
        <div class="lingo-controls">
          <button type="button" class="lingo-big-btn" data-lingo-action="copy-code">📋 Κωδικός</button>
          <button type="button" class="lingo-big-btn" data-lingo-action="share">🔗 Πρόσκληση</button>
        </div>
        <ul class="lingo-players">
          ${players
            .map(
              (player) => `<li class="lingo-player${player.profileId === profile?.id ? ' me' : ''}">
                <span aria-hidden="true">${escapeHtml(player.avatar ?? '⭐')}</span>
                <strong>${escapeHtml(player.displayName ?? 'Παίκτης')}${player.profileId === profile?.id ? ' (εσύ)' : ''}</strong>
                <span>${player.ready ? '✅ Έτοιμος/η' : '⏳ Περιμένει'}</span>
              </li>`,
            )
            .join('')}
          ${Array.from(
            { length: Math.max(0, 4 - active.length) },
            () =>
              '<li class="lingo-player empty"><span aria-hidden="true">🔤</span><strong>Ελεύθερη θέση</strong></li>',
          ).join('')}
        </ul>
        <div class="lingo-controls">
          <button type="button" class="lingo-big-btn primary" data-lingo-action="ready"
            ${active.length < 2 || this.busy ? 'disabled' : ''}>
            ${me?.ready ? `⏳ Έτοιμοι ${readyCount}/${active.length}` : '✅ Έτοιμος!'}
          </button>
          <button type="button" class="lingo-big-btn" data-lingo-action="leave">🚪 Αποχώρηση</button>
        </div>
        ${this.menuError ? `<p class="lingo-error" role="alert">${escapeHtml(this.menuError)}</p>` : ''}`;
    }

    const myGuesses: GuessRow[] = session.state.myGuesses.map((row) => ({
      guess: row.guess,
      pattern: patternFromString(row.pattern),
    }));

    if (battle.status === 'finished') {
      const ranked = rankLingoPlayers(players);
      const myRank = ranked.find((player) => player.profileId === profile?.id)?.rank;
      return `
                <p class="lingo-result">${myRank === 1 ? '🏆 Κέρδισες!' : `${medalForRank(myRank ?? null)} Θέση ${myRank ?? '—'}`}</p>
        <p class="lingo-note">Η λέξη ήταν <strong>${escapeHtml(session.state.word ?? '')}</strong>${session.state.categoryEmoji ? ` ${session.state.categoryEmoji}` : ''} · ${lingoDifficultyLabel(battle.difficulty)} · ${lingoVariantLabel(battle.variant)}${battle.hardMode ? ' · 🔥' : ''}</p>
        ${this.boardHtml(myGuesses, '', battle.wordLength, battle.maxAttempts, false, session.state.firstLetter)}
        ${this.resultListHtml(session.state, profile)}
        <div class="lingo-controls">
          <button type="button" class="lingo-big-btn primary" data-lingo-action="rematch" ${this.busy ? 'disabled' : ''}>🔁 Ρεβάνς για όλους</button>
          ${isKidsLingoDifficulty(battle.difficulty) ? '<button type="button" class="lingo-big-btn" data-lingo-action="speak-word">🔊 Άκου τη λέξη</button>' : ''}
          <button type="button" class="lingo-big-btn" data-lingo-action="close-battle">🏠 Τέλος</button>
        </div>
        ${this.menuError ? `<p class="lingo-error" role="alert">${escapeHtml(this.menuError)}</p>` : ''}`;
    }

    // countdown / playing
    const iAmDone = me !== null && (me.solved || me.status === 'finished');
    const deadlineMs =
      battle.timeLimitSeconds !== null && battle.startsAt
        ? Date.parse(battle.startsAt) + battle.timeLimitSeconds * 1000
        : null;
    const timeUp = deadlineMs !== null && isTimeUp(deadlineMs, Date.now());
    const canType =
      session.unlocked &&
      !countingDown &&
      !iAmDone &&
      !timeUp &&
      !this.submittingGuess &&
      this.flippingRow < 0;
    const statusMessage = countingDown
      ? '🔤 Ετοιμάσου…'
      : me?.solved
        ? `✅ Τη βρήκες σε ${me.attemptsUsed}! Περιμένουμε τους υπόλοιπους…`
        : iAmDone
          ? timeUp && (me?.attemptsUsed ?? 0) < battle.maxAttempts
            ? '⏰ Τελείωσε ο χρόνος! Περιμένουμε τους υπόλοιπους…'
            : '🏁 Τελείωσαν οι προσπάθειες. Περιμένουμε τους υπόλοιπους…'
          : this.message;
    return `
      <div class="lingo-toolbar">
        <span class="lingo-progress">🔤 ${lingoDifficultyLabel(battle.difficulty)} · ${lingoVariantLabel(battle.variant)}${battle.hardMode ? ' · 🔥' : ''}${session.state.categoryEmoji ? ` · ${session.state.categoryEmoji}` : ''}</span>
        ${deadlineMs !== null && !countingDown ? this.timerHtml(deadlineMs) : ''}
        <span class="lingo-progress">${me?.attemptsUsed ?? 0}/${battle.maxAttempts}</span>
        ${isKidsLingoDifficulty(battle.difficulty) && !iAmDone ? this.hintButtonHtml('battle-hint', session.state.myHints.length, !canType || this.busy) : ''}
        <button type="button" class="lingo-icon-btn lingo-exit-btn" data-lingo-action="leave"
          aria-label="Αποχώρηση από τη μάχη" title="Αποχώρηση">🚪 Έξοδος</button>
      </div>
      ${this.scoreboardHtml(session.state, profile)}
      <p class="lingo-message" role="status" aria-live="polite">${escapeHtml(statusMessage) || '&nbsp;'}</p>
      ${this.hintStripHtml(session.state.myHints, battle.wordLength)}
      <div class="lingo-board-wrap">
        ${this.boardHtml(myGuesses, this.battleInput, battle.wordLength, battle.maxAttempts, canType, session.state.firstLetter)}
        ${
          countingDown
            ? `<div class="lingo-countdown-overlay" aria-live="assertive">
                 <span class="lingo-countdown" data-lingo-countdown>${Math.ceil(remaining as number)}</span>
                 <span class="lingo-countdown-label">🔤 Ετοιμάσου…</span>
               </div>`
            : ''
        }
      </div>
      ${this.keyboardHtml(myGuesses, !canType, session.state.firstLetter)}
      ${this.menuError ? `<p class="lingo-error" role="alert">${escapeHtml(this.menuError)}</p>` : ''}`;
  }

  // -------------------------------------------------------------- actions

  private onClick(event: Event): void {
    const target = event.target as HTMLElement;
    const keyButton = target.closest<HTMLElement>('[data-lingo-key]');
    if (keyButton && !(keyButton as HTMLButtonElement).disabled) {
      this.pressKey(keyButton.dataset.lingoKey ?? '');
      return;
    }
    const button = target.closest<HTMLElement>('[data-lingo-action]');
    if (!button || (button as HTMLButtonElement).disabled) return;
    const action = button.dataset.lingoAction;
    const value = button.dataset.lingoValue ?? '';
    this.deps.play('button');
    switch (action) {
      case 'mode-solo':
        if (this.battleActive) {
          this.deps.toast('⚔️ Τελείωσε πρώτα τη μάχη!');
          return;
        }
        this.mode = 'solo';
        this.render(true);
        break;
      case 'mode-battle':
        this.mode = this.session ? 'battle' : 'menu';
        this.render(true);
        break;
      case 'open-profile':
        this.deps.openProfile();
        break;
      case 'solo-difficulty':
        if (isLingoDifficulty(value)) {
          this.soloDifficulty = value;
          this.render(true);
        }
        break;
      case 'battle-difficulty':
        if (isLingoDifficulty(value)) {
          this.battleDifficulty = value;
          this.render(true);
        }
        break;
      case 'solo-variant':
        if (isLingoVariant(value)) {
          this.soloVariant = value;
          this.render(true);
        }
        break;
      case 'battle-variant':
        if (isLingoVariant(value)) {
          this.battleVariant = value;
          this.render(true);
        }
        break;
      case 'solo-hard':
        this.soloHardMode = !this.soloHardMode;
        this.render(true);
        break;
      case 'battle-hard':
        this.battleHardMode = !this.battleHardMode;
        this.render(true);
        break;
      case 'solo-start':
        this.startSolo();
        break;
      case 'solo-hint':
        this.useSoloHint();
        break;
      case 'battle-hint':
        void this.useBattleHint();
        break;
      case 'daily-start':
      case 'daily-view':
        this.startDaily();
        break;
      case 'daily-copy': {
        const today = athensDateKey(new Date());
        const entry = this.dailyRecord().entry;
        if (entry?.date === today && entry.done) {
          void this.copyText(
            dailyShareText(today, this.soloDifficulty, entry),
            '📋 Το αποτέλεσμα αντιγράφηκε.',
          );
        }
        break;
      }
      case 'solo-setup':
        this.stopSoloTimer();
        stopSpeaking();
        this.soloDaily = false;
        this.soloPhase = 'setup';
        this.message = '';
        this.render(true);
        break;
      case 'solo-home':
        this.stopSoloTimer();
        stopSpeaking();
        this.deps.goHome();
        break;
      case 'speak-word': {
        const word =
          this.mode === 'battle'
            ? (this.session?.state?.word ?? '')
            : this.soloAnswer;
        if (word) speakLingoWord(word);
        break;
      }
      case 'create':
        void this.createBattle();
        break;
      case 'resume':
        void this.resumeBattle();
        break;
      case 'ready':
        void this.toggleReady();
        break;
      case 'leave':
        void this.leaveBattle();
        break;
      case 'rematch':
        void this.rematch();
        break;
      case 'close-battle':
        stopSpeaking();
        this.cleanupSession();
        this.mode = 'menu';
        this.render(true);
        break;
      case 'copy-code':
        void this.copyText(this.session?.state?.battle.code ?? '', '📋 Ο κωδικός αντιγράφηκε.');
        break;
      case 'share':
        void this.shareBattle();
        break;
      default:
        break;
    }
  }

  private onKeyDown(event: KeyboardEvent): void {
    if (!this.visible || event.metaKey || event.ctrlKey || event.altKey) return;
    const target = event.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === 'INPUT' ||
        target.tagName === 'SELECT' ||
        target.tagName === 'TEXTAREA')
    ) {
      return;
    }
    if (event.key === 'Enter') {
      // Let focused buttons keep their native Enter behavior.
      if (target?.tagName === 'BUTTON') return;
      event.preventDefault();
      this.pressKey('ENTER');
    } else if (event.key === 'Backspace') {
      event.preventDefault();
      this.pressKey('BACK');
    } else {
      const letter = normalizeGreek(event.key);
      if (letter.length === 1) {
        event.preventDefault();
        this.pressKey(letter);
      }
    }
  }

  private pressKey(key: string): void {
    if (this.mode === 'solo') {
      if (this.soloPhase !== 'playing' || this.flippingRow >= 0) return;
      const info = lingoDifficultyInfo(this.soloDifficulty);
      const firstLetter = this.soloFirstLetter();
      if (key === 'ENTER') {
        this.submitSolo();
      } else if (key === 'BACK') {
        // The given first letter cannot be erased.
        if (this.soloInput.length > (firstLetter ? 1 : 0)) {
          this.soloInput = this.soloInput.slice(0, -1);
        }
        this.message = '';
        this.render(true);
      } else if (firstLetter && this.soloInput === firstLetter && key === firstLetter) {
        // Typing the given letter first is a no-op, not a duplicate.
        this.deps.play('pick');
      } else if (this.soloInput.length < info.wordLength) {
        this.soloInput += key;
        this.message = '';
        this.deps.play('pick');
        this.render(true);
      }
      return;
    }
    if (this.mode !== 'battle') return;
    const session = this.session;
    const state = session?.state;
    if (!session || !state || !session.unlocked || this.submittingGuess) return;
    const profile = this.deps.getProfile();
    const me = state.players.find((player) => player.profileId === profile?.id);
    if (!me || me.solved || me.status === 'finished' || me.status === 'left') return;
    if (state.battle.status !== 'countdown' && state.battle.status !== 'playing') return;
    const firstLetter = state.firstLetter;
    if (key === 'ENTER') {
      void this.submitBattle();
    } else if (key === 'BACK') {
      if (this.battleInput.length > (firstLetter ? 1 : 0)) {
        this.battleInput = this.battleInput.slice(0, -1);
      }
      this.message = '';
      this.render(true);
    } else if (firstLetter && this.battleInput === firstLetter && key === firstLetter) {
      this.deps.play('pick');
    } else if (this.battleInput.length < state.battle.wordLength) {
      this.battleInput += key;
      this.message = '';
      this.deps.play('pick');
      this.render(true);
    }
  }

  /** 💡 Kids battle hint: the server reveals one letter position. */
  private async useBattleHint(): Promise<void> {
    const session = this.session;
    if (!session || this.busy) return;
    this.busy = true;
    try {
      const next = await useLingoHint(session.battleId);
      if (this.session !== session) return;
      const hint = next.myHints[next.myHints.length - 1];
      if (hint) {
        this.message = `💡 Στη θέση ${hint.position + 1} είναι το ${hint.letter}!`;
      }
      this.mergeKnownPlayers(next);
      this.handleState(next);
    } catch (error) {
      if (this.session !== session) return;
      this.menuError = friendlyError(error);
    } finally {
      this.busy = false;
      this.render(true);
    }
  }

  private async submitBattle(): Promise<void> {
    const session = this.session;
    const state = session?.state;
    if (!session || !state || this.submittingGuess || this.flippingRow >= 0) return;
    const guess = this.battleInput;
    if (guess.length < state.battle.wordLength) {
      this.rejectGuess('Γράψε όλη τη λέξη!');
      return;
    }
    if (!isAllowedGuess(state.battle.difficulty, guess)) {
      this.rejectGuess('Δεν ξέρω αυτή τη λέξη 🤔');
      return;
    }
    if (state.battle.hardMode) {
      const violation = hardModeViolation(
        guess,
        state.myGuesses.map((row) => ({
          guess: row.guess,
          pattern: patternFromString(row.pattern),
        })),
      );
      if (violation) {
        this.rejectGuess(`🔥 ${violation}`);
        return;
      }
    }
    this.submittingGuess = true;
    this.message = '';
    this.render(true);
    try {
      const next = await submitLingoGuess(session.battleId, guess);
      if (this.session !== session) return;
      this.battleInput = next.firstLetter ?? '';
      this.mergeKnownPlayers(next);
      this.handleState(next);
    } catch (error) {
      if (this.session !== session) return;
      const message = friendlyError(error);
      if (message.includes('Δεν ξέρω')) {
        this.rejectGuess('Δεν ξέρω αυτή τη λέξη 🤔');
      } else if (message.includes('Πρέπει να χρησιμοποιήσεις')) {
        this.rejectGuess(`🔥 ${message}`);
      } else if (message.includes('Τελείωσε ο χρόνος')) {
        this.message = '⏰ Τελείωσε ο χρόνος!';
        void this.refreshBattle();
      } else {
        this.menuError = message;
        void this.refreshBattle();
      }
    } finally {
      this.submittingGuess = false;
      this.render(true);
    }
  }

  private async copyText(text: string, message: string): Promise<void> {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      this.deps.toast(message);
    } catch {
      this.deps.toast(text);
    }
  }

  private async shareBattle(): Promise<void> {
    const code = this.session?.state?.battle.code;
    if (!code) return;
    const url = lingoShareUrl(window.location.href, code);
    const shareData = {
      title: 'Lingo — Μάχη',
      text: `Μπες στη μάχη «Lingo»! Κωδικός: ${code}`,
      url,
    };
    if (navigator.share) {
      await navigator.share(shareData).catch(() => undefined);
    } else {
      await this.copyText(url, '🔗 Ο σύνδεσμος αντιγράφηκε.');
    }
  }

  // ---------------------------------------------------------- battle flow

  private async createBattle(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.menuError = '';
    this.render(true);
    try {
      const state = await createLingoBattle(
        this.battleDifficulty,
        this.battleVariant,
        this.battleHardMode,
      );
      await decorateLingoPlayers(state);
      this.enterBattle(state);
    } catch (error) {
      this.menuError = friendlyError(error);
    } finally {
      this.busy = false;
      this.render(true);
    }
  }

  /** Join a battle by its 6-character code (menu form / share link). */
  async joinWithCode(code: string): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.menuError = '';
    this.render(true);
    try {
      const state = await joinLingoBattle(code);
      setPendingLingoCode(null);
      await decorateLingoPlayers(state);
      this.enterBattle(state);
    } catch (error) {
      this.menuError = friendlyError(error);
    } finally {
      this.busy = false;
      this.render(true);
    }
  }

  private async resumeBattle(): Promise<void> {
    const active = activeLingoRef();
    const profile = this.deps.getProfile();
    if (!active || !profile || this.busy) return;
    this.busy = true;
    try {
      const state = await getLingoBattleState(active.battleId);
      if (['finished', 'cancelled', 'expired'].includes(state.battle.status)) {
        setActiveLingoRef(null);
        this.menuError = 'Η μάχη δεν είναι πια ενεργή.';
        return;
      }
      await decorateLingoPlayers(state);
      this.enterBattle(state);
    } catch (error) {
      this.menuError = friendlyError(error);
    } finally {
      this.busy = false;
      this.render(true);
    }
  }

  private enterBattle(state: LingoBattleState): void {
    this.cleanupSession();
    const session: LingoSession = {
      battleId: state.battle.id,
      state,
      unsubscribe: subscribeLingoBattle(state.battle.id, () => void this.refreshBattle()),
      pollTimer: window.setInterval(() => void this.refreshBattle(), 2500),
      tickerTimer: null,
      unlocked: false,
      resultShown: state.battle.status === 'finished',
      seenGuesses: state.myGuesses.length,
    };
    this.session = session;
    this.mode = 'battle';
    this.menuError = '';
    this.battleInput = '';
    this.message = '';
    const profile = this.deps.getProfile();
    if (profile) {
      setActiveLingoRef({
        battleId: state.battle.id,
        code: state.battle.code,
        profileId: profile.id,
      });
    }
    this.handleState(state);
    this.render(true);
  }

  private cleanupSession(): void {
    const session = this.session;
    if (!session) return;
    session.unsubscribe();
    window.clearInterval(session.pollTimer);
    if (session.tickerTimer !== null) window.clearInterval(session.tickerTimer);
    this.session = null;
    this.deps.onBattleActiveChange(false);
  }

  private async refreshBattle(): Promise<void> {
    const session = this.session;
    const profile = this.deps.getProfile();
    if (!session || !profile) return;
    let state: LingoBattleState;
    try {
      state = await getLingoBattleState(session.battleId);
    } catch {
      return; // Polling/realtime will retry.
    }
    if (this.session !== session) return;
    this.mergeKnownPlayers(state);
    this.handleState(state);
    this.render();
  }

  private mergeKnownPlayers(state: LingoBattleState): void {
    const known = new Map(
      (this.session?.state?.players ?? []).map((player) => [player.profileId, player]),
    );
    for (const player of state.players) {
      const previous = known.get(player.profileId);
      if (previous?.displayName && !player.displayName) {
        player.displayName = previous.displayName;
        if (previous.avatar) player.avatar = previous.avatar;
      }
    }
  }

  private handleState(state: LingoBattleState): void {
    const session = this.session;
    const profile = this.deps.getProfile();
    if (!session || !profile) return;
    session.state = state;
    const { battle } = state;
    setActiveLingoRef({ battleId: battle.id, code: battle.code, profileId: profile.id });
    // Pre-fill the given first letter once the server reveals it.
    if (state.firstLetter && this.battleInput === '') {
      this.battleInput = state.firstLetter;
    }

    if (battle.status === 'cancelled' || battle.status === 'expired') {
      setActiveLingoRef(null);
      this.cleanupSession();
      this.mode = 'menu';
      this.deps.toast(battle.status === 'expired' ? 'Η μάχη έληξε.' : 'Η μάχη ακυρώθηκε.');
      return;
    }

    if (battle.status === 'countdown' || battle.status === 'playing') {
      const remaining = countdownSeconds(battle.startsAt, Date.now());
      if (battle.status === 'playing' || remaining === null || remaining <= 0) {
        // Elapsed countdown unlocks on every refresh, like the other
        // battles (the server row may lag behind starts_at).
        const firstUnlock = !session.unlocked;
        session.unlocked = true;
        if (firstUnlock && battle.status === 'countdown') {
          this.deps.toast('🔤 Ξεκίνα!');
          this.deps.play('match');
        }
      } else {
        session.unlocked = false;
      }
      this.startTicker();
    }

    // Flip-animate a newly submitted own guess.
    if (state.myGuesses.length > session.seenGuesses) {
      session.seenGuesses = state.myGuesses.length;
      this.flippingRow = state.myGuesses.length - 1;
      const last = state.myGuesses[state.myGuesses.length - 1];
      const solvedNow = last !== undefined && [...last.pattern].every((c) => c === 'G');
      this.deps.play(solvedNow ? 'correct' : 'pick');
      if (solvedNow) this.deps.vibrate(35);
      this.scheduleFeedbackClear(() => this.render(true));
    }

    if (battle.status === 'finished') {
      setActiveLingoRef(null);
      if (!session.resultShown) {
        session.resultShown = true;
        const ranked = rankLingoPlayers(state.players);
        const myRank = ranked.find((player) => player.profileId === profile.id)?.rank;
        const me = state.players.find((player) => player.profileId === profile.id);
        if (me && me.status !== 'left') {
          this.deps.onGameScore?.({
            game: 'lingo',
            difficulty: battle.difficulty,
            score: lingoWordPoints(
              me.solved,
              me.attemptsUsed,
              battle.maxAttempts,
              me.hintsUsed,
            ),
            won: myRank === 1,
            clientEventId: `battle:lingo:${battle.id}:${profile.id}`,
          });
        }
        this.deps.play(myRank === 1 ? 'fanfare' : 'lose');
        this.deps.vibrate(myRank === 1 ? [60, 40, 60, 40, 120] : 80);
        if (isKidsLingoDifficulty(battle.difficulty) && state.word) {
          speakLingoWord(state.word);
        }
      }
    }
    this.deps.onBattleActiveChange(this.battleActive);
  }

  /**
   * 250ms ticker: countdown label + unlock refresh at the boundary,
   * plus the first-timed variant's 2:00 clock (label updates in
   * place; at zero we refresh so the server marks us finished).
   */
  private startTicker(): void {
    const session = this.session;
    if (!session || session.tickerTimer !== null) return;
    let expiryRefreshed = false;
    const tick = () => {
      const current = this.session;
      const state = current?.state;
      if (!current || !state || this.mode !== 'battle') return;
      const { battle } = state;
      if (battle.status === 'countdown' && !current.unlocked) {
        const remaining = countdownSeconds(battle.startsAt, Date.now());
        const el = this.root.querySelector('[data-lingo-countdown]');
        if (el && remaining !== null) {
          el.textContent = String(Math.max(1, Math.ceil(remaining)));
        }
        if (remaining !== null && remaining <= 0) {
          current.unlocked = true;
          this.deps.toast('🔤 Ξεκίνα!');
          this.deps.play('match');
          this.render(true);
          void this.refreshBattle();
        }
      }
      if (
        battle.timeLimitSeconds !== null &&
        battle.startsAt &&
        (battle.status === 'countdown' || battle.status === 'playing')
      ) {
        const deadlineMs =
          Date.parse(battle.startsAt) + battle.timeLimitSeconds * 1000;
        const seconds = remainingSeconds(deadlineMs, Date.now());
        const el = this.root.querySelector('[data-lingo-timer]');
        if (el) {
          el.textContent = `⏱️ ${formatCountdown(seconds)}`;
          el.classList.toggle('urgent', seconds <= 10);
        }
        if (isTimeUp(deadlineMs, Date.now()) && !expiryRefreshed) {
          expiryRefreshed = true;
          this.render(true);
          void this.refreshBattle();
        }
      }
    };
    session.tickerTimer = window.setInterval(tick, 250);
    tick();
  }

  private async toggleReady(): Promise<void> {
    const session = this.session;
    const profile = this.deps.getProfile();
    if (!session?.state || !profile || this.busy) return;
    const me = session.state.players.find((player) => player.profileId === profile.id);
    this.busy = true;
    try {
      const state = await setLingoReady(session.battleId, !(me?.ready ?? false));
      this.mergeKnownPlayers(state);
      this.handleState(state);
    } catch (error) {
      this.menuError = friendlyError(error);
    } finally {
      this.busy = false;
      this.render(true);
    }
  }

  /** Android back button: same leave flow (incl. confirm) as 🚪. */
  async requestLeaveBattle(): Promise<void> {
    await this.leaveBattle();
  }

  private async leaveBattle(): Promise<void> {
    const session = this.session;
    if (!session || this.busy) return;
    const status = session.state?.battle.status;
    if (
      (status === 'countdown' || status === 'playing') &&
      !window.confirm('Να αποχωρήσεις από τη μάχη;')
    ) {
      return;
    }
    stopSpeaking();
    this.busy = true;
    try {
      await leaveLingoBattle(session.battleId);
    } catch {
      // Leaving locally regardless; the server expires stale battles.
    } finally {
      this.busy = false;
    }
    setActiveLingoRef(null);
    this.cleanupSession();
    this.mode = 'menu';
    this.render(true);
  }

  private async rematch(): Promise<void> {
    const session = this.session;
    if (!session || this.busy) return;
    this.busy = true;
    try {
      const state = await rematchLingoBattle(session.battleId);
      this.mergeKnownPlayers(state);
      this.busy = false;
      this.enterBattle(state);
    } catch (error) {
      this.menuError = friendlyError(error);
      this.busy = false;
      this.render(true);
    }
  }
}

/** Wires the join-by-code form (submit is not a click on a button). */
export function bindLingoJoinForm(root: HTMLElement, game: LingoGame): void {
  root.addEventListener('submit', (event) => {
    const form = (event.target as HTMLElement).closest('[data-lingo-join-form]');
    if (!form) return;
    event.preventDefault();
    const code = normalizeCode(
      String(new FormData(form as HTMLFormElement).get('code') ?? ''),
    );
    if (code) void game.joinWithCode(code);
  });
}
