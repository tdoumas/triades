import type { SoundEffect } from '../audio';
import { endCardHtml, lingoStars } from '../endCard';
import { friendlyError, isCloudConfigured } from '../cloud/client';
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
  subscribeLingoBattle,
} from '../cloud/lingoBattle';
import type { LingoBattleState, Profile } from '../cloud/types';
import {
  GREEK_KEYBOARD_ROWS,
  evaluateGuess,
  keyboardStates,
  normalizeGreek,
  patternFromString,
  recordLingoResult,
  sanitizeLingoStats,
  speakLingoWord,
  type LetterState,
  type LingoStats,
} from './engine';
import {
  LINGO_DIFFICULTIES,
  isAllowedGuess,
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
const SLOT_COLORS = ['#2f9e6e', '#e8590c', '#1971c2', '#a61e4d'];

type StatsByDifficulty = Partial<Record<LingoDifficulty, LingoStats>>;

function loadStats(profileId: string | null): StatsByDifficulty {
  try {
    const raw = localStorage.getItem(STATS_KEY);
    if (!raw) return {};
    const all = JSON.parse(raw) as Record<string, StatsByDifficulty>;
    return all[profileId ?? 'guest'] ?? {};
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
): LingoStats {
  return sanitizeLingoStats(
    all[difficulty],
    lingoDifficultyInfo(difficulty).maxAttempts,
  );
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
  private soloPhase: SoloPhase = 'setup';
  private soloAnswer = '';
  private soloGuesses: GuessRow[] = [];
  private soloInput = '';
  private soloSolved = false;
  private lastSoloWord: string | null = null;

  // Shared board feedback
  private message = '';
  private shakeRow = false;
  private flippingRow = -1;
  private feedbackTimer: number | null = null;

  // Battle setup / session
  private battleDifficulty: LingoDifficulty = 'family';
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
    if (this.profileWatchTimer !== null) {
      window.clearInterval(this.profileWatchTimer);
      this.profileWatchTimer = null;
    }
  }

  /** A ?lingo=CODE link was opened: remember it and try to join. */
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
        this.soloPhase,
        this.soloGuesses.map((row) => row.guess).join(','),
        this.soloInput,
        this.soloSolved,
      ].join('|');
    }
    if (this.mode === 'menu') {
      return `${base}|${pendingLingoCode()}|${activeLingoRef()?.battleId ?? ''}|${this.battleDifficulty}`;
    }
    const session = this.session;
    const state = session?.state;
    if (!session || !state) return `${base}|loading`;
    return [
      base,
      state.battle.id,
      state.battle.status,
      session.unlocked ? 'unlocked' : 'locked',
      this.battleInput,
      this.submittingGuess,
      state.myGuesses.map((row) => row.guess).join(','),
      state.word ?? '',
      state.players
        .map(
          (p) =>
            `${p.profileId}:${p.status}:${p.ready}:${p.attemptsUsed}:${p.solved}:${p.rank ?? ''}:${p.displayName ?? ''}`,
        )
        .join(','),
    ].join('|');
  }

  private modeChipsHtml(): string {
    return `<span class="lingo-mode-chips" role="group" aria-label="Τρόπος παιχνιδιού">
      <button type="button" class="lingo-mode-chip${this.mode === 'solo' ? ' active' : ''}"
        data-lingo-action="mode-solo" aria-pressed="${this.mode === 'solo'}"
        aria-label="Μόνος μου" title="Μόνος μου">👤</button>
      <button type="button" class="lingo-mode-chip${this.mode !== 'solo' ? ' active' : ''}"
        data-lingo-action="mode-battle" aria-pressed="${this.mode !== 'solo'}"
        aria-label="Μάχη" title="Μάχη">⚔️</button>
    </span>`;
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

  private boardHtml(
    guesses: GuessRow[],
    input: string,
    wordLength: number,
    maxAttempts: number,
    canType: boolean,
  ): string {
    const rows: string[] = [];
    for (let rowIndex = 0; rowIndex < maxAttempts; rowIndex += 1) {
      const submitted = guesses[rowIndex];
      const isCurrent = !submitted && rowIndex === guesses.length && canType;
      const letters = submitted
        ? [...submitted.guess]
        : isCurrent
          ? [...input]
          : [];
      const tiles: string[] = [];
      for (let col = 0; col < wordLength; col += 1) {
        const letter = letters[col] ?? '';
        const state = submitted?.pattern[col];
        const classes = ['lingo-tile'];
        if (state) classes.push(state);
        if (letter && !state) classes.push('filled');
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
    return `<div class="lingo-board" role="img" aria-label="${escapeHtml(label || 'Κενός πίνακας')}">${rows.join('')}</div>`;
  }

  private keyboardHtml(guesses: GuessRow[], disabled: boolean): string {
    const states = keyboardStates(guesses);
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

  private messageHtml(): string {
    return `<p class="lingo-message" role="status" aria-live="polite">${escapeHtml(this.message) || '&nbsp;'}</p>`;
  }

  // ----------------------------------------------------------------- solo

  private soloStats(): LingoStats {
    return statsFor(
      loadStats(this.deps.getProfile()?.id ?? null),
      this.soloDifficulty,
    );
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
        <div class="lingo-toolbar">${this.modeChipsHtml()}</div>
        <p class="lingo-prompt">🔤 Μάντεψε τη λέξη με ${info.wordLength} γράμματα σε ${info.maxAttempts} προσπάθειες!</p>
        <p class="lingo-legend"><span class="lingo-legend-tile green">Α</span> σωστή θέση
          <span class="lingo-legend-tile yellow">Β</span> υπάρχει αλλού
          <span class="lingo-legend-tile gray">Γ</span> δεν υπάρχει</p>
        ${this.difficultyChipsHtml(this.soloDifficulty, 'solo-difficulty')}
        ${this.statsHtml(this.soloStats())}
        <div class="lingo-controls">
          <button type="button" class="lingo-big-btn primary" data-lingo-action="solo-start">▶️ Ξεκίνα!</button>
        </div>`;
    }

    const category =
      this.soloDifficulty === 'kids' ? lingoKidsCategory(this.soloAnswer) : null;
    const done = this.soloPhase === 'done';
    const board = this.boardHtml(
      this.soloGuesses,
      this.soloInput,
      info.wordLength,
      info.maxAttempts,
      !done,
    );
    const keyboard = this.keyboardHtml(this.soloGuesses, done || this.flippingRow >= 0);
    if (!done) {
      return `
        <div class="lingo-toolbar">
          <span class="lingo-progress">🔤 ${lingoDifficultyLabel(this.soloDifficulty)}${category ? ` · ${category}` : ''}</span>
          <span class="lingo-progress">${this.soloGuesses.length}/${info.maxAttempts}</span>
          ${this.modeChipsHtml()}
        </div>
        ${this.messageHtml()}
        ${board}
        ${keyboard}`;
    }

    const stats = this.soloStats();
    const title = this.soloSolved
      ? this.soloGuesses.length === 1
        ? '🏆 Με την πρώτη!'
        : '🎉 Μπράβο!'
      : '💪 Την επόμενη φορά!';
    return `
      <div class="lingo-toolbar">
        <span class="lingo-progress">🔤 ${lingoDifficultyLabel(this.soloDifficulty)}${category ? ` · ${category}` : ''}</span>
        ${this.modeChipsHtml()}
      </div>
      <div class="lingo-board-wrap">
        ${board}
        ${endCardHtml({
          title,
          stars: lingoStars(this.soloGuesses.length, info.maxAttempts, this.soloSolved),
          stats: [
            `Η λέξη ήταν <strong>${escapeHtml(this.soloAnswer)}</strong>${category ? ` ${category}` : ''}`,
            this.soloSolved
              ? `✅ Τη βρήκες σε <strong>${this.soloGuesses.length}</strong> ${this.soloGuesses.length === 1 ? 'προσπάθεια' : 'προσπάθειες'} · 🔥 Σερί ${stats.streak}`
              : `🎮 ${stats.played} παιχνίδια · 🏆 ${stats.won} νίκες`,
          ],
          buttons: [
            { label: '↻ Ξανά', actionAttr: 'data-lingo-action="solo-start"', primary: true },
            { label: '🔊 Άκου τη λέξη', actionAttr: 'data-lingo-action="speak-word"' },
            { label: '🎲 Αλλαγή επιπέδου', actionAttr: 'data-lingo-action="solo-setup"' },
            { label: '🏠 Αρχική', actionAttr: 'data-lingo-action="solo-home"' },
          ],
        })}
      </div>
      ${keyboard}`;
  }

  private startSolo(): void {
    this.soloAnswer = pickLingoWord(this.soloDifficulty, this.lastSoloWord);
    this.lastSoloWord = this.soloAnswer;
    this.soloGuesses = [];
    this.soloInput = '';
    this.soloSolved = false;
    this.soloPhase = 'playing';
    this.message = '';
    this.shakeRow = false;
    this.flippingRow = -1;
    this.render(true);
  }

  private finishSolo(solved: boolean): void {
    this.soloSolved = solved;
    this.soloPhase = 'done';
    const profileId = this.deps.getProfile()?.id ?? null;
    const all = loadStats(profileId);
    all[this.soloDifficulty] = recordLingoResult(
      statsFor(all, this.soloDifficulty),
      solved,
      this.soloGuesses.length,
    );
    saveStats(profileId, all);
    this.deps.play(solved ? 'fanfare' : 'lose');
    this.deps.vibrate(solved ? [60, 40, 60, 40, 120] : 80);
    if (this.soloDifficulty === 'kids') speakLingoWord(this.soloAnswer);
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
    const guess = this.soloInput;
    const pattern = evaluateGuess(guess, this.soloAnswer);
    this.soloGuesses = [...this.soloGuesses, { guess, pattern }];
    this.soloInput = '';
    this.message = '';
    this.flippingRow = this.soloGuesses.length - 1;
    this.deps.play(pattern.every((state) => state === 'green') ? 'correct' : 'pick');
    this.render(true);
    const solved = guess === this.soloAnswer;
    const exhausted = this.soloGuesses.length >= info.maxAttempts;
    this.scheduleFeedbackClear(() => {
      if (solved || exhausted) this.finishSolo(solved);
      else this.render(true);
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
      return `<div class="lingo-toolbar">${this.modeChipsHtml()}</div>
        <p class="lingo-prompt">Οι μάχες δεν είναι διαθέσιμες αυτή τη στιγμή.</p>`;
    }
    if (!profile) {
      const pending = pendingLingoCode();
      return `
        <div class="lingo-toolbar">${this.modeChipsHtml()}</div>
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
      <div class="lingo-toolbar">${this.modeChipsHtml()}</div>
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
      <p class="lingo-note">${info.wordLength} γράμματα · ${info.maxAttempts} προσπάθειες</p>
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
      return `<div class="lingo-toolbar">${this.modeChipsHtml()}</div>
        <p class="lingo-prompt" aria-live="polite">⏳ Φόρτωση μάχης…</p>`;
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
        <div class="lingo-toolbar">${this.modeChipsHtml()}</div>
        <p class="lingo-prompt">${active.length < 2 ? '👥 Περιμένουμε παίκτες (2–4)!' : me?.ready ? '⏳ Περιμένουμε τους υπόλοιπους…' : '✅ Πάτα «Έτοιμος» όταν είστε όλοι εδώ!'}</p>
        <p class="lingo-note">🔤 ${lingoDifficultyLabel(battle.difficulty)} · ${battle.wordLength} γράμματα · ${battle.maxAttempts} προσπάθειες</p>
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
        <div class="lingo-toolbar">${this.modeChipsHtml()}</div>
        <p class="lingo-result">${myRank === 1 ? '🏆 Κέρδισες!' : `${medalForRank(myRank ?? null)} Θέση ${myRank ?? '—'}`}</p>
        <p class="lingo-note">Η λέξη ήταν <strong>${escapeHtml(session.state.word ?? '')}</strong>${session.state.categoryEmoji ? ` ${session.state.categoryEmoji}` : ''} · ${lingoDifficultyLabel(battle.difficulty)}</p>
        ${this.boardHtml(myGuesses, '', battle.wordLength, battle.maxAttempts, false)}
        ${this.resultListHtml(session.state, profile)}
        <div class="lingo-controls">
          <button type="button" class="lingo-big-btn primary" data-lingo-action="rematch" ${this.busy ? 'disabled' : ''}>🔁 Ρεβάνς για όλους</button>
          ${battle.difficulty === 'kids' ? '<button type="button" class="lingo-big-btn" data-lingo-action="speak-word">🔊 Άκου τη λέξη</button>' : ''}
          <button type="button" class="lingo-big-btn" data-lingo-action="close-battle">🏠 Τέλος</button>
        </div>
        ${this.menuError ? `<p class="lingo-error" role="alert">${escapeHtml(this.menuError)}</p>` : ''}`;
    }

    // countdown / playing
    const iAmDone = me !== null && (me.solved || me.status === 'finished');
    const canType =
      session.unlocked && !countingDown && !iAmDone && !this.submittingGuess && this.flippingRow < 0;
    const statusMessage = countingDown
      ? '🔤 Ετοιμάσου…'
      : me?.solved
        ? `✅ Τη βρήκες σε ${me.attemptsUsed}! Περιμένουμε τους υπόλοιπους…`
        : iAmDone
          ? '🏁 Τελείωσαν οι προσπάθειες. Περιμένουμε τους υπόλοιπους…'
          : this.message;
    return `
      <div class="lingo-toolbar">
        <span class="lingo-progress">🔤 ${lingoDifficultyLabel(battle.difficulty)}${session.state.categoryEmoji ? ` · ${session.state.categoryEmoji}` : ''}</span>
        <span class="lingo-progress">${me?.attemptsUsed ?? 0}/${battle.maxAttempts}</span>
        ${this.modeChipsHtml()}
        <button type="button" class="lingo-icon-btn" data-lingo-action="leave"
          aria-label="Αποχώρηση" title="Αποχώρηση">🚪</button>
      </div>
      ${this.scoreboardHtml(session.state, profile)}
      <p class="lingo-message" role="status" aria-live="polite">${escapeHtml(statusMessage) || '&nbsp;'}</p>
      <div class="lingo-board-wrap">
        ${this.boardHtml(myGuesses, this.battleInput, battle.wordLength, battle.maxAttempts, canType)}
        ${
          countingDown
            ? `<div class="lingo-countdown-overlay" aria-live="assertive">
                 <span class="lingo-countdown" data-lingo-countdown>${Math.ceil(remaining as number)}</span>
                 <span class="lingo-countdown-label">🔤 Ετοιμάσου…</span>
               </div>`
            : ''
        }
      </div>
      ${this.keyboardHtml(myGuesses, !canType)}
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
      case 'solo-start':
        this.startSolo();
        break;
      case 'solo-setup':
        this.soloPhase = 'setup';
        this.message = '';
        this.render(true);
        break;
      case 'solo-home':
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
      if (key === 'ENTER') {
        this.submitSolo();
      } else if (key === 'BACK') {
        this.soloInput = this.soloInput.slice(0, -1);
        this.message = '';
        this.render(true);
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
    if (key === 'ENTER') {
      void this.submitBattle();
    } else if (key === 'BACK') {
      this.battleInput = this.battleInput.slice(0, -1);
      this.message = '';
      this.render(true);
    } else if (this.battleInput.length < state.battle.wordLength) {
      this.battleInput += key;
      this.message = '';
      this.deps.play('pick');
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
    this.submittingGuess = true;
    this.message = '';
    this.render(true);
    try {
      const next = await submitLingoGuess(session.battleId, guess);
      if (this.session !== session) return;
      this.battleInput = '';
      this.mergeKnownPlayers(next);
      this.handleState(next);
    } catch (error) {
      if (this.session !== session) return;
      const message = friendlyError(error);
      if (message.includes('Δεν ξέρω')) {
        this.rejectGuess('Δεν ξέρω αυτή τη λέξη 🤔');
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
      const state = await createLingoBattle(this.battleDifficulty);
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
        this.deps.play(myRank === 1 ? 'fanfare' : 'lose');
        this.deps.vibrate(myRank === 1 ? [60, 40, 60, 40, 120] : 80);
        if (battle.difficulty === 'kids' && state.word) {
          speakLingoWord(state.word);
        }
      }
    }
    this.deps.onBattleActiveChange(this.battleActive);
  }

  /** 250ms ticker: countdown label + unlock refresh at the boundary. */
  private startTicker(): void {
    const session = this.session;
    if (!session || session.tickerTimer !== null) return;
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
