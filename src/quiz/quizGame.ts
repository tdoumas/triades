import type { SoundEffect } from '../audio';
import { speakGreek, stopSpeaking } from '../speech';
import { endCardHtml, quizStars } from '../endCard';
import { friendlyError, isCloudConfigured } from '../cloud/client';
import { countdownSeconds, escapeHtml, medalForRank, normalizeCode } from '../cloud/helpers';
import {
  activeQuizRef,
  createQuizBattle,
  decorateQuizPlayers,
  getQuizBattleState,
  joinQuizBattle,
  leaveQuizBattle,
  pendingQuizCode,
  quizShareUrl,
  rankQuizPlayers,
  rematchQuizBattle,
  setActiveQuizRef,
  setPendingQuizCode,
  setQuizReady,
  submitQuizAnswer,
  subscribeQuizBattle,
  useQuizFiftyFifty,
} from '../cloud/quizBattle';
import type { Profile, QuizBattleState } from '../cloud/types';
import {
  QUIZ_CATEGORIES,
  QUIZ_DIFFICULTIES,
  QUIZ_QUESTIONS_PER_MATCH,
  categoryLabel,
  difficultyLabel,
  isQuizCategoryChoice,
  isQuizDifficulty,
  pickQuizQuestions,
  questionById,
  quizPoints,
  quizSecondsPerQuestion,
  quizStreakBonus,
  speakQuestion,
  type QuizCategoryChoice,
  type QuizDifficulty,
  type QuizPick,
} from './questions';
import {
  QUIZ_LIFELINES,
  audiencePercents,
  fiftyFiftyRemoved,
  lifelineUses,
  phoneHint,
  type QuizLifelineId,
} from './lifelines';

export interface QuizGameDeps {
  getProfile(): Profile | null;
  openProfile(): void;
  toast(message: string): void;
  play(effect: SoundEffect): void;
  vibrate(pattern: number | number[]): void;
  /** Lets the shell lock navigation during a live quiz battle. */
  onBattleActiveChange(active: boolean): void;
  /** Back to the home game picker (end-of-game card). */
  goHome(): void;
}

type QuizMode = 'solo' | 'menu' | 'battle';
type SoloPhase = 'setup' | 'answering' | 'reveal' | 'done';

interface QuizSession {
  battleId: string;
  state: QuizBattleState | null;
  unsubscribe: () => void;
  pollTimer: number;
  tickerTimer: number | null;
  unlocked: boolean;
  resultShown: boolean;
  /** Last question number whose reveal sound already played. */
  revealSoundFor: number;
  /** Last whole second ticked for the current question. */
  lastTickSecond: number;
  /** Throttles boundary refreshes from the ticker. */
  lastBoundaryRefreshAt: number;
}

const BEST_KEY = 'triades-quiz-best-v1';
const SLOT_COLORS = ['#2f9e6e', '#e8590c', '#1971c2', '#a61e4d'];
const OPTION_LETTERS = ['Α', 'Β', 'Γ', 'Δ'];
const OPTION_COLORS = ['#e8590c', '#1971c2', '#2f9e6e', '#a61e4d'];

function randomSeed(): number {
  return Math.floor(Math.random() * 2147483647);
}

/** Best scores per profile (also read by the game home page records). */
export function loadQuizBest(profileId: string | null): Record<string, number> {
  try {
    const raw = localStorage.getItem(BEST_KEY);
    if (!raw) return {};
    const all = JSON.parse(raw) as Record<string, Record<string, number>>;
    return all[profileId ?? 'guest'] ?? {};
  } catch {
    return {};
  }
}

function saveBest(profileId: string | null, best: Record<string, number>): void {
  try {
    const raw = localStorage.getItem(BEST_KEY);
    const all = raw ? (JSON.parse(raw) as Record<string, Record<string, number>>) : {};
    all[profileId ?? 'guest'] = best;
    localStorage.setItem(BEST_KEY, JSON.stringify(all));
  } catch {
    // Storage unavailable; solo still works for this session.
  }
}

/**
 * «❓ Κουίζ» — 10 questions, 4 big answer buttons. Solo works for
 * guests/offline; battles reuse the family profiles with server-timed
 * simultaneous questions, speed points and a reveal scoreboard.
 * Kids difficulty is picture-first with 🔊 read-aloud.
 */
export class QuizGame {
  private mode: QuizMode = 'solo';
  private visible = false;
  private profileWatchTimer: number | null = null;
  private lastProfileId: string | null = null;
  private renderKey = '';
  private menuError = '';
  private busy = false;

  // Solo state
  private soloCategory: QuizCategoryChoice = 'all';
  private soloDifficulty: QuizDifficulty = 'kids';
  private soloPhase: SoloPhase = 'setup';
  private soloPicks: QuizPick[] = [];
  private soloIndex = 0;
  private soloScore = 0;
  private soloStreak = 0;
  private soloCorrect = 0;
  private soloSelected: number | null = null;
  private soloLastPoints = 0;
  private soloDeadline = 0;
  private soloTimer: number | null = null;
  private soloRevealTimer: number | null = null;
  private soloLastTickSecond = -1;
  private soloNewBest = false;
  private soloSpares: QuizPick[] = [];
  private lifelineLeft: Record<QuizLifelineId, number> = {
    fifty: 0,
    swap: 0,
    audience: 0,
    phone: 0,
  };
  private soloRemoved = new Set<number>();
  private soloAudience: number[] | null = null;
  private soloPhone: string | null = null;
  private soloBestStreak = 0;
  private soloBestScore = 0;

  // Battle setup choices
  private battleCategory: QuizCategoryChoice = 'all';
  private battleDifficulty: QuizDifficulty = 'family';
  private session: QuizSession | null = null;

  constructor(
    private readonly root: HTMLElement,
    private readonly deps: QuizGameDeps,
  ) {
    this.root.addEventListener('click', (event) => this.onClick(event));
    this.render(true);
  }

  get battleActive(): boolean {
    const status = this.session?.state?.battle.status;
    return status === 'countdown' || status === 'playing';
  }

  /** Actual gameplay (not setup/menu/lobby/result): music gate. */
  get isPlaying(): boolean {
    return (this.mode === 'solo' && (this.soloPhase === 'answering' || this.soloPhase === 'reveal')) || this.battleActive;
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
    // Leaving the quiz ends the solo run: no background timer advancing
    // questions and re-speaking them on the home/game page.
    this.abandonSoloRun();
    if (this.profileWatchTimer !== null) {
      window.clearInterval(this.profileWatchTimer);
      this.profileWatchTimer = null;
    }
  }

  /** A ?quiz=CODE link was opened: remember it and try to join. */
  /** From the game home page: solo setup (category/difficulty). */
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
    setPendingQuizCode(code);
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
    const pending = pendingQuizCode();
    if (!profile || !pending || this.session || this.busy) return;
    this.busy = true;
    try {
      const state = await joinQuizBattle(pending);
      setPendingQuizCode(null);
      await decorateQuizPlayers(state);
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
    this.root.classList.toggle('quiz-scroll', scrollable);
    this.root.innerHTML = body;
  }

  /** Structural key: polling/ticker must not wipe answer feedback. */
  private computeRenderKey(profile: Profile | null): string {
    const base = `${this.mode}|${profile?.id ?? ''}|${this.busy}|${this.menuError}`;
    if (this.mode === 'solo') {
      return [
        base,
        this.soloCategory,
        this.soloDifficulty,
        this.soloPhase,
        this.soloIndex,
        this.soloScore,
        this.soloStreak,
        this.soloSelected ?? '',
        this.soloPicks[this.soloIndex]?.question.id ?? '',
        Object.values(this.lifelineLeft).join(','),
        [...this.soloRemoved].join(','),
        this.soloAudience?.join(',') ?? '',
        this.soloPhone ?? '',
      ].join('|');
    }
    if (this.mode === 'menu') {
      return `${base}|${pendingQuizCode()}|${activeQuizRef()?.battleId ?? ''}|${this.battleCategory}|${this.battleDifficulty}`;
    }
    const session = this.session;
    const state = session?.state;
    if (!session || !state) return `${base}|loading`;
    const question = state.question;
    return [
      base,
      state.battle.id,
      state.battle.status,
      state.battle.currentQuestion,
      session.unlocked ? 'unlocked' : 'locked',
      state.players
        .map(
          (p) =>
            `${p.profileId}:${p.status}:${p.ready}:${p.score}:${p.correctCount}:${p.rank ?? ''}:${p.displayName ?? ''}`,
        )
        .join(','),
      question
        ? `${question.questionNo}:${question.questionId}:${question.phase}:${question.myAnswer ?? ''}:${question.answeredCount}:${question.correctDisplayIndex ?? ''}:${question.myRemoved.join(',')}:${question.fiftyFiftyLeft}`
        : 'noquestion',
    ].join('|');
  }

  private modeChipsHtml(): string {
    return `<span class="quiz-mode-chips" role="group" aria-label="Τρόπος παιχνιδιού">
      <button type="button" class="quiz-mode-chip${this.mode === 'solo' ? ' active' : ''}"
        data-quiz-action="mode-solo" aria-pressed="${this.mode === 'solo'}"
        aria-label="Μόνος μου" title="Μόνος μου">👤</button>
      <button type="button" class="quiz-mode-chip${this.mode !== 'solo' ? ' active' : ''}"
        data-quiz-action="mode-battle" aria-pressed="${this.mode !== 'solo'}"
        aria-label="Μάχη" title="Μάχη">⚔️</button>
    </span>`;
  }

  private categoryChipsHtml(
    selected: QuizCategoryChoice,
    action: string,
  ): string {
    return `<div class="quiz-chips" role="group" aria-label="Κατηγορία">
      ${QUIZ_CATEGORIES.map(
        (category) => `<button type="button"
          class="quiz-chip${selected === category.id ? ' active' : ''}"
          data-quiz-action="${action}" data-quiz-value="${category.id}"
          aria-pressed="${selected === category.id}">${category.icon} ${category.label}</button>`,
      ).join('')}
    </div>`;
  }

  private difficultyChipsHtml(
    selected: QuizDifficulty,
    action: string,
  ): string {
    return `<div class="quiz-chips" role="group" aria-label="Δυσκολία">
      ${QUIZ_DIFFICULTIES.map(
        (difficulty) => `<button type="button"
          class="quiz-chip${selected === difficulty.id ? ' active' : ''}"
          data-quiz-action="${action}" data-quiz-value="${difficulty.id}"
          aria-pressed="${selected === difficulty.id}">${difficulty.icon} ${difficulty.label}</button>`,
      ).join('')}
    </div>`;
  }

  private timerBarHtml(): string {
    return `<div class="quiz-timer" aria-hidden="true">
      <div class="quiz-timer-fill" data-quiz-timer-fill></div>
    </div>
    <span class="quiz-timer-label" data-quiz-timer-label></span>`;
  }

  /** Gold prize pill: question x/10, points at stake, current score. */
  private stagePillHtml(questionNo: number, total: number, score: number): string {
    return `<div class="quiz-stage-pill" aria-label="Ερώτηση ${questionNo} από ${total}, σκορ ${score}">
      <span class="quiz-stage-pill-q">Ερώτηση ${questionNo}/${total}</span>
      <span class="quiz-stage-pill-prize">⭐ έως 200 πόντοι</span>
      <span class="quiz-stage-pill-score">${score}</span>
    </div>`;
  }

  /** Lifeline diamonds row (solo: all four; battle: 50:50 only). */
  private lifelinesHtml(
    left: Record<QuizLifelineId, number>,
    enabled: boolean,
    battle: boolean,
  ): string {
    const diamonds = QUIZ_LIFELINES.map((lifeline) => {
      const uses = left[lifeline.id];
      const battleLocked = battle && lifeline.id !== 'fifty';
      const disabled = !enabled || uses <= 0 || battleLocked;
      const title = battleLocked
        ? `${lifeline.label} (μόνο solo)`
        : `${lifeline.label}${uses > 1 ? ` · ${uses} χρήσεις` : ''}`;
      return `<button type="button" class="quiz-lifeline${uses <= 0 || battleLocked ? ' used' : ''}"
        data-quiz-action="lifeline-${lifeline.id}" ${disabled ? 'disabled' : ''}
        aria-label="${escapeHtml(title)}" title="${escapeHtml(title)}">
        <span class="quiz-lifeline-icon" aria-hidden="true">${lifeline.icon}</span>
        ${uses > 1 ? `<span class="quiz-lifeline-count" aria-hidden="true">${uses}</span>` : ''}
      </button>`;
    }).join('');
    return `<div class="quiz-lifelines" role="group" aria-label="Βοήθειες">${diamonds}</div>`;
  }

  private answersHtml(
    pick: QuizPick,
    selected: number | null,
    correctDisplayIndex: number | null,
    locked: boolean,
    removed: ReadonlySet<number> = new Set(),
    audience: number[] | null = null,
  ): string {
    return `<div class="quiz-answers" role="group" aria-label="Απαντήσεις">
      ${pick.optionOrder
        .map((optionIndex, displayIndex) => {
          const classes = ['quiz-answer'];
          const isRemoved = removed.has(displayIndex) && correctDisplayIndex === null;
          if (isRemoved) classes.push('removed');
          if (correctDisplayIndex !== null && displayIndex === correctDisplayIndex) {
            classes.push('correct');
          } else if (
            correctDisplayIndex !== null &&
            selected === displayIndex &&
            displayIndex !== correctDisplayIndex
          ) {
            classes.push('wrong');
          } else if (selected === displayIndex) {
            classes.push('selected');
          }
          const mark =
            correctDisplayIndex !== null && displayIndex === correctDisplayIndex
              ? ' ✅'
              : correctDisplayIndex !== null &&
                  selected === displayIndex &&
                  displayIndex !== correctDisplayIndex
                ? ' ❌'
                : '';
          const audienceBar =
            audience && !isRemoved
              ? `<span class="quiz-audience-bar" aria-hidden="true"><span style="width:${audience[displayIndex] ?? 0}%"></span></span>
                 <span class="quiz-audience-pct" aria-hidden="true">${audience[displayIndex] ?? 0}%</span>`
              : '';
          return `<button type="button" class="${classes.join(' ')}"
            data-quiz-action="answer" data-quiz-value="${displayIndex}"
            ${locked || isRemoved ? 'disabled' : ''}
            aria-label="Απάντηση ${OPTION_LETTERS[displayIndex]}: ${escapeHtml(pick.question.options[optionIndex] ?? '')}${audience ? `, κοινό ${audience[displayIndex] ?? 0}%` : ''}">
            <span class="quiz-answer-letter" aria-hidden="true">${OPTION_LETTERS[displayIndex]}:</span>
            <span class="quiz-answer-text">${isRemoved ? '✕' : `${escapeHtml(pick.question.options[optionIndex] ?? '')}${mark}`}</span>
            ${audienceBar}
          </button>`;
        })
        .join('')}
    </div>`;
  }

  private questionCardHtml(
    pick: QuizPick,
    header: string,
    showSpeak: boolean,
  ): string {
    return `<div class="quiz-question-card">
      <div class="quiz-question-head">
        <span>${header}</span>
        ${
          showSpeak
            ? `<button type="button" class="quiz-icon-btn" data-quiz-action="speak"
                aria-label="Άκου την ερώτηση" title="Άκου την ερώτηση">🔊</button>`
            : ''
        }
      </div>
      <p class="quiz-question-text">${escapeHtml(pick.question.text)}</p>
    </div>`;
  }

  // ----------------------------------------------------------------- solo

  private soloHtml(): string {
    if (this.soloPhase === 'setup') {
      const best =
        loadQuizBest(this.deps.getProfile()?.id ?? null)[
          `${this.soloCategory}-${this.soloDifficulty}`
        ] ?? 0;
      return `
        <div class="quiz-toolbar">${this.modeChipsHtml()}</div>
        <p class="quiz-prompt">❓ ${QUIZ_QUESTIONS_PER_MATCH} ερωτήσεις · γρήγορη απάντηση = περισσότεροι πόντοι!</p>
        ${this.categoryChipsHtml(this.soloCategory, 'solo-category')}
        ${this.difficultyChipsHtml(this.soloDifficulty, 'solo-difficulty')}
        ${best > 0 ? `<p class="quiz-note">⭐ Ρεκόρ σου εδώ: <strong>${best}</strong></p>` : ''}
        <div class="quiz-controls">
          <button type="button" class="quiz-big-btn primary" data-quiz-action="solo-start">▶️ Ξεκίνα!</button>
        </div>`;
    }

    if (this.soloPhase === 'done') {
      const total = this.soloPicks.length;
      const praise =
        this.soloCorrect === total
          ? '🏆 Τέλειο σκορ!'
          : this.soloCorrect >= total * 0.7
            ? '🎉 Μπράβο!'
            : this.soloCorrect >= total * 0.4
              ? '👏 Καλή προσπάθεια!'
              : '💪 Την επόμενη φορά καλύτερα!';
      return `
        <div class="quiz-toolbar">${this.modeChipsHtml()}</div>
        <p class="quiz-note">${categoryLabel(this.soloCategory)} · ${difficultyLabel(this.soloDifficulty)}</p>
        ${endCardHtml({
          title: praise,
          stars: quizStars(this.soloCorrect, total),
          stats: [
            `✅ Σωστές <strong>${this.soloCorrect}/${total}</strong> · ⭐ <strong>${this.soloScore}</strong> πόντοι`,
            `🔥 Καλύτερο σερί <strong>${this.soloBestStreak}</strong>${this.soloBestScore > 0 ? ` · Ρεκόρ <strong>${this.soloBestScore}</strong>` : ''}`,
          ],
          record: this.soloNewBest ? '🏆 Νέο ρεκόρ!' : undefined,
          buttons: [
            { label: '↻ Ξανά', actionAttr: 'data-quiz-action="solo-start"', primary: true },
            { label: '🎲 Αλλαγή', actionAttr: 'data-quiz-action="solo-setup"' },
            { label: '🏠 Αρχική', actionAttr: 'data-quiz-action="solo-home"' },
          ],
        })}`;
    }

    const pick = this.soloPicks[this.soloIndex] as QuizPick;
    const revealing = this.soloPhase === 'reveal';
    const feedback = revealing
      ? this.soloSelected === null
        ? `<p class="quiz-feedback" role="status">⏰ Τέλος χρόνου!</p>`
        : this.soloSelected === pick.correctDisplayIndex
          ? `<p class="quiz-feedback good" role="status">✅ Σωστά! +${this.soloLastPoints}${this.soloStreak >= 2 ? ` · 🔥 Σερί ${this.soloStreak}` : ''}</p>`
          : `<p class="quiz-feedback bad" role="status">❌ Όχι αυτή.</p>`
      : `<p class="quiz-feedback" aria-hidden="true">&nbsp;</p>`;
    return `
      <div class="quiz-stage">
        <div class="quiz-toolbar quiz-stage-toolbar">
          ${this.soloStreak >= 2 ? `<span class="quiz-streak">🔥 ${this.soloStreak}</span>` : '<span></span>'}
          ${this.modeChipsHtml()}
        </div>
        ${this.stagePillHtml(this.soloIndex + 1, this.soloPicks.length, this.soloScore)}
        ${this.timerBarHtml()}
        ${this.questionCardHtml(
          pick,
          `${categoryLabel(pick.question.category)} · ${difficultyLabel(this.soloDifficulty)}`,
          this.soloDifficulty === 'kids',
        )}
        ${this.answersHtml(
          pick,
          this.soloSelected,
          revealing ? pick.correctDisplayIndex : null,
          revealing || this.soloSelected !== null,
          this.soloRemoved,
          revealing ? null : this.soloAudience,
        )}
        ${this.soloPhone && !revealing ? `<p class="quiz-phone-hint" role="status">📞 ${escapeHtml(this.soloPhone)}</p>` : ''}
        ${feedback}
        ${
          revealing
            ? `<div class="quiz-controls">
                 <button type="button" class="quiz-big-btn primary" data-quiz-action="solo-next">
                   ${this.soloIndex + 1 >= this.soloPicks.length ? '🏁 Αποτέλεσμα' : '▶️ Επόμενη'}
                 </button>
               </div>`
            : this.lifelinesHtml(this.lifelineLeft, this.soloSelected === null, false)
        }
      </div>`;
  }

  /** End any in-progress solo run and silence the narrator. */
  private abandonSoloRun(): void {
    this.stopSoloTimer();
    stopSpeaking();
    if (this.soloPhase === 'answering' || this.soloPhase === 'reveal') {
      this.soloPhase = 'setup';
    }
  }

  private startSolo(): void {
    const picks = pickQuizQuestions(
      this.soloCategory,
      this.soloDifficulty,
      randomSeed(),
      QUIZ_QUESTIONS_PER_MATCH + 4,
    );
    this.soloPicks = picks.slice(0, QUIZ_QUESTIONS_PER_MATCH);
    this.soloSpares = picks.slice(QUIZ_QUESTIONS_PER_MATCH);
    const uses = lifelineUses(this.soloDifficulty);
    this.lifelineLeft = { fifty: uses, swap: uses, audience: uses, phone: uses };
    this.soloIndex = 0;
    this.soloScore = 0;
    this.soloStreak = 0;
    this.soloCorrect = 0;
    this.soloNewBest = false;
    this.soloBestStreak = 0;
    this.soloBestScore = 0;
    this.beginSoloQuestion();
  }

  private beginSoloQuestion(): void {
    this.soloPhase = 'answering';
    this.soloSelected = null;
    this.soloRemoved = new Set();
    this.soloAudience = null;
    this.soloPhone = null;
    this.soloLastPoints = 0;
    this.soloLastTickSecond = -1;
    const seconds = quizSecondsPerQuestion(this.soloDifficulty);
    this.soloDeadline = Date.now() + seconds * 1000;
    this.render(true);
    this.startSoloTimer();
    if (this.soloDifficulty === 'kids') {
      const pick = this.soloPicks[this.soloIndex];
      if (pick) speakQuestion(pick);
    }
  }

  private startSoloTimer(): void {
    this.stopSoloTimer();
    const totalMs = quizSecondsPerQuestion(this.soloDifficulty) * 1000;
    const tick = () => {
      if (this.mode !== 'solo' || this.soloPhase !== 'answering') return;
      const remainingMs = this.soloDeadline - Date.now();
      this.paintTimer(remainingMs, totalMs);
      const wholeSeconds = Math.ceil(remainingMs / 1000);
      if (
        wholeSeconds <= 3 &&
        wholeSeconds >= 1 &&
        wholeSeconds !== this.soloLastTickSecond
      ) {
        this.soloLastTickSecond = wholeSeconds;
        this.deps.play('tick');
      }
      if (remainingMs <= 0) this.revealSolo(null);
    };
    this.soloTimer = window.setInterval(tick, 100);
    tick();
  }

  private stopSoloTimer(): void {
    if (this.soloTimer !== null) {
      window.clearInterval(this.soloTimer);
      this.soloTimer = null;
    }
    if (this.soloRevealTimer !== null) {
      window.clearTimeout(this.soloRevealTimer);
      this.soloRevealTimer = null;
    }
  }

  private paintTimer(remainingMs: number, totalMs: number): void {
    const fill = this.root.querySelector<HTMLElement>('[data-quiz-timer-fill]');
    if (fill) {
      const ratio = Math.min(1, Math.max(0, remainingMs / totalMs));
      fill.style.width = `${ratio * 100}%`;
      fill.classList.toggle('low', remainingMs <= 3000);
    }
    const label = this.root.querySelector('[data-quiz-timer-label]');
    if (label) {
      label.textContent = `⏱️ ${Math.max(0, Math.ceil(remainingMs / 1000))}`;
    }
  }

  private answerSolo(displayIndex: number): void {
    if (this.soloPhase !== 'answering' || this.soloSelected !== null) return;
    this.revealSolo(displayIndex);
  }

  /** Solo lifeline tap (50:50 / swap / audience / phone). */
  private useSoloLifeline(id: QuizLifelineId): void {
    if (this.mode !== 'solo' || this.soloPhase !== 'answering') return;
    if (this.soloSelected !== null || this.lifelineLeft[id] <= 0) return;
    const pick = this.soloPicks[this.soloIndex];
    if (!pick) return;
    if (id === 'swap' && this.soloSpares.length === 0) {
      this.deps.toast('🔄 Δεν υπάρχουν άλλες ερωτήσεις για αλλαγή!');
      return;
    }
    this.lifelineLeft[id] -= 1;
    this.deps.play('pick');
    switch (id) {
      case 'fifty':
        for (const index of fiftyFiftyRemoved(pick.correctDisplayIndex)) {
          this.soloRemoved.add(index);
        }
        if (this.soloAudience) {
          this.soloAudience = audiencePercents(
            pick.correctDisplayIndex,
            this.soloRemoved,
          );
        }
        break;
      case 'swap': {
        const spare = this.soloSpares.shift() as QuizPick;
        this.soloPicks[this.soloIndex] = spare;
        this.soloRemoved = new Set();
        this.soloAudience = null;
        this.soloPhone = null;
        // Fresh question, fresh clock.
        this.soloDeadline =
          Date.now() + quizSecondsPerQuestion(this.soloDifficulty) * 1000;
        this.soloLastTickSecond = -1;
        stopSpeaking();
        if (this.soloDifficulty === 'kids') speakQuestion(spare);
        break;
      }
      case 'audience':
        this.soloAudience = audiencePercents(
          pick.correctDisplayIndex,
          this.soloRemoved,
        );
        break;
      case 'phone':
        this.soloPhone = phoneHint(pick, this.soloDifficulty);
        speakGreek(this.soloPhone, 0.95);
        break;
    }
    this.render(true);
    const totalMs = quizSecondsPerQuestion(this.soloDifficulty) * 1000;
    this.paintTimer(Math.max(0, this.soloDeadline - Date.now()), totalMs);
  }

  /** Battle 50:50: server picks the removals, correct index never sent. */
  private async useBattleFifty(): Promise<void> {
    const session = this.session;
    const question = session?.state?.question;
    if (!session || !question || question.phase !== 'answering') return;
    if (question.myAnswer !== null || !session.unlocked) return;
    if (question.fiftyFiftyLeft <= 0 || question.myRemoved.length > 0) return;
    this.deps.play('pick');
    try {
      const state = await useQuizFiftyFifty(session.battleId, question.questionNo);
      if (this.session !== session) return;
      this.mergeKnownPlayers(state);
      this.handleState(state);
      this.render(true);
    } catch (error) {
      if (this.session !== session) return;
      this.menuError = friendlyError(error);
      void this.refreshBattle();
      this.render(true);
    }
  }

  private revealSolo(displayIndex: number | null): void {
    if (this.soloPhase !== 'answering') return;
    const pick = this.soloPicks[this.soloIndex] as QuizPick;
    const totalMs = quizSecondsPerQuestion(this.soloDifficulty) * 1000;
    const remainingMs = Math.max(0, this.soloDeadline - Date.now());
    this.soloSelected = displayIndex;
    this.soloPhase = 'reveal';
    stopSpeaking(); // answered: the question narration is done
    if (displayIndex !== null && displayIndex === pick.correctDisplayIndex) {
      this.soloStreak += 1;
      this.soloBestStreak = Math.max(this.soloBestStreak, this.soloStreak);
      this.soloCorrect += 1;
      this.soloLastPoints =
        quizPoints(true, remainingMs, totalMs) +
        quizStreakBonus(this.soloStreak - 1);
      this.soloScore += this.soloLastPoints;
      this.deps.play('correct');
      this.deps.vibrate(35);
    } else {
      this.soloStreak = 0;
      this.soloLastPoints = 0;
      this.deps.play('wrong');
      this.deps.vibrate(70);
    }
    this.stopSoloTimer();
    this.render(true);
    this.paintTimer(displayIndex === null ? 0 : remainingMs, totalMs);
    this.soloRevealTimer = window.setTimeout(() => this.nextSolo(), 3500);
  }

  private nextSolo(): void {
    this.stopSoloTimer();
    if (this.soloIndex + 1 >= this.soloPicks.length) {
      stopSpeaking();
      this.soloPhase = 'done';
      const profileId = this.deps.getProfile()?.id ?? null;
      const best = loadQuizBest(profileId);
      const key = `${this.soloCategory}-${this.soloDifficulty}`;
      const previousBest = best[key] ?? 0;
      if (this.soloScore > previousBest) {
        best[key] = this.soloScore;
        saveBest(profileId, best);
        this.soloNewBest = previousBest > 0;
      }
      this.soloBestScore = best[key] ?? 0;
      this.deps.play('fanfare');
      this.deps.vibrate([60, 40, 60, 40, 120]);
      this.render(true);
      return;
    }
    this.soloIndex += 1;
    this.beginSoloQuestion();
  }

  // ----------------------------------------------------------------- menu

  private menuHtml(profile: Profile | null): string {
    if (!isCloudConfigured()) {
      return `<div class="quiz-toolbar">${this.modeChipsHtml()}</div>
        <p class="quiz-prompt">Οι μάχες δεν είναι διαθέσιμες αυτή τη στιγμή.</p>`;
    }
    if (!profile) {
      const pending = pendingQuizCode();
      return `
        <div class="quiz-toolbar">${this.modeChipsHtml()}</div>
        <p class="quiz-prompt">⚔️ Οι μάχες παίζονται με προφίλ, με όλη την οικογένεια!</p>
        ${pending ? `<p class="quiz-note">Ο κωδικός <strong>${escapeHtml(pending)}</strong> κρατήθηκε· θα μπεις μόλις συνδεθείς.</p>` : ''}
        <div class="quiz-controls">
          <button type="button" class="quiz-big-btn primary" data-quiz-action="open-profile">👤 Προφίλ</button>
        </div>`;
    }
    const pending = pendingQuizCode();
    const active = activeQuizRef();
    return `
      <div class="quiz-toolbar">${this.modeChipsHtml()}</div>
      <p class="quiz-prompt">⚔️ 2–4 παίκτες · ίδιες ${QUIZ_QUESTIONS_PER_MATCH} ερωτήσεις · γρήγορη απάντηση = περισσότεροι πόντοι!</p>
      ${
        active && active.profileId === profile.id
          ? `<div class="quiz-controls">
               <button type="button" class="quiz-big-btn primary" data-quiz-action="resume" ${this.busy ? 'disabled' : ''}>
                 ↩️ Συνέχεια μάχης ${escapeHtml(active.code)}
               </button>
             </div>`
          : ''
      }
      ${this.categoryChipsHtml(this.battleCategory, 'battle-category')}
      ${this.difficultyChipsHtml(this.battleDifficulty, 'battle-difficulty')}
      <div class="quiz-controls">
        <button type="button" class="quiz-big-btn primary" data-quiz-action="create" ${this.busy ? 'disabled' : ''}>
          ⚔️ Νέα μάχη
        </button>
      </div>
      <form class="quiz-join" data-quiz-join-form>
        <label class="quiz-join-label" for="quizJoinCode">Κωδικός μάχης</label>
        <div class="quiz-join-row">
          <input id="quizJoinCode" name="code" type="text" autocomplete="off"
            autocapitalize="characters" spellcheck="false" placeholder="π.χ. K7X2P9"
            value="${escapeHtml(pending)}" required />
          <button type="submit" class="quiz-big-btn" ${this.busy ? 'disabled' : ''}>▶️ Μπες</button>
        </div>
      </form>
      ${this.menuError ? `<p class="quiz-error" role="alert">${escapeHtml(this.menuError)}</p>` : ''}`;
  }

  // --------------------------------------------------------------- battle

  private scoreboardHtml(state: QuizBattleState, profile: Profile | null): string {
    const ranked = rankQuizPlayers(state.players);
    const chips = ranked
      .map((player) => {
        const color = SLOT_COLORS[(player.slot - 1) % SLOT_COLORS.length] as string;
        const isMe = profile !== null && player.profileId === profile.id;
        const medal = state.battle.status === 'finished' ? medalForRank(player.rank) : '';
        const statusIcon = player.status === 'left' ? '👋' : `⭐ ${player.score}`;
        return `<span class="quiz-chip-score${isMe ? ' me' : ''}${player.status === 'left' ? ' left' : ''}"
          style="border-color:${color}">
          ${medal} ${escapeHtml(player.avatar ?? '⭐')} ${escapeHtml(player.displayName ?? 'Παίκτης')}
          <strong>${statusIcon}</strong>
        </span>`;
      })
      .join('');
    return `<div class="quiz-scoreboard" aria-label="Βαθμολογία παικτών">${chips}</div>`;
  }

  private resultListHtml(state: QuizBattleState, profile: Profile | null): string {
    const ranked = rankQuizPlayers(state.players);
    const rows = ranked
      .map((player) => {
        const isMe = profile !== null && player.profileId === profile.id;
        return `<li class="quiz-player${isMe ? ' me' : ''}">
          <span aria-hidden="true">${medalForRank(player.rank) || '⭐'}</span>
          <strong>${escapeHtml(player.avatar ?? '⭐')} ${escapeHtml(player.displayName ?? 'Παίκτης')}${isMe ? ' (εσύ)' : ''}</strong>
          <span>⭐ ${player.score} · ✅ ${player.correctCount}/${state.battle.questionsTotal}${player.status === 'left' ? ' · 👋' : ''}</span>
        </li>`;
      })
      .join('');
    return `<ul class="quiz-players">${rows}</ul>`;
  }

  private battleHtml(profile: Profile | null): string {
    const session = this.session;
    if (!session?.state) {
      return `<div class="quiz-toolbar">${this.modeChipsHtml()}</div>
        <p class="quiz-prompt" aria-live="polite">⏳ Φόρτωση μάχης…</p>`;
    }
    const { battle, players, question } = session.state;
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
        <div class="quiz-toolbar">${this.modeChipsHtml()}</div>
        <p class="quiz-prompt">${active.length < 2 ? '👥 Περιμένουμε παίκτες (2–4)!' : me?.ready ? '⏳ Περιμένουμε τους υπόλοιπους…' : '✅ Πάτα «Έτοιμος» όταν είστε όλοι εδώ!'}</p>
        <p class="quiz-note">❓ ${categoryLabel(battle.category as QuizCategoryChoice)} · ${difficultyLabel(battle.difficulty)} · ${battle.questionsTotal} ερωτήσεις · ⏱️ ${quizSecondsPerQuestion(battle.difficulty)}″ η καθεμία</p>
        <p class="quiz-code" aria-label="Κωδικός μάχης">${escapeHtml(battle.code)}</p>
        <div class="quiz-controls">
          <button type="button" class="quiz-big-btn" data-quiz-action="copy-code">📋 Κωδικός</button>
          <button type="button" class="quiz-big-btn" data-quiz-action="share">🔗 Πρόσκληση</button>
        </div>
        <ul class="quiz-players">
          ${players
            .map(
              (player) => `<li class="quiz-player${player.profileId === profile?.id ? ' me' : ''}">
                <span aria-hidden="true">${escapeHtml(player.avatar ?? '⭐')}</span>
                <strong>${escapeHtml(player.displayName ?? 'Παίκτης')}${player.profileId === profile?.id ? ' (εσύ)' : ''}</strong>
                <span>${player.ready ? '✅ Έτοιμος/η' : '⏳ Περιμένει'}</span>
              </li>`,
            )
            .join('')}
          ${Array.from(
            { length: Math.max(0, 4 - active.length) },
            () =>
              '<li class="quiz-player empty"><span aria-hidden="true">❓</span><strong>Ελεύθερη θέση</strong></li>',
          ).join('')}
        </ul>
        <div class="quiz-controls">
          <button type="button" class="quiz-big-btn primary" data-quiz-action="ready"
            ${active.length < 2 || this.busy ? 'disabled' : ''}>
            ${me?.ready ? `⏳ Έτοιμοι ${readyCount}/${active.length}` : '✅ Έτοιμος!'}
          </button>
          <button type="button" class="quiz-big-btn" data-quiz-action="leave">🚪 Αποχώρηση</button>
        </div>
        ${this.menuError ? `<p class="quiz-error" role="alert">${escapeHtml(this.menuError)}</p>` : ''}`;
    }

    if (battle.status === 'finished') {
      const ranked = rankQuizPlayers(players);
      const myRank = ranked.find((player) => player.profileId === profile?.id)?.rank;
      return `
        <div class="quiz-toolbar">${this.modeChipsHtml()}</div>
        <p class="quiz-result">${myRank === 1 ? '🏆 Κέρδισες!' : `${medalForRank(myRank ?? null)} Θέση ${myRank ?? '—'}`}</p>
        <p class="quiz-note">❓ ${categoryLabel(battle.category as QuizCategoryChoice)} · ${difficultyLabel(battle.difficulty)}</p>
        ${this.resultListHtml(session.state, profile)}
        <div class="quiz-controls">
          <button type="button" class="quiz-big-btn primary" data-quiz-action="rematch" ${this.busy ? 'disabled' : ''}>🔁 Ρεβάνς για όλους</button>
          <button type="button" class="quiz-big-btn" data-quiz-action="close-battle">🏠 Τέλος</button>
        </div>
        ${this.menuError ? `<p class="quiz-error" role="alert">${escapeHtml(this.menuError)}</p>` : ''}`;
    }

    // countdown / playing
    const bankQuestion = question ? questionById(question.questionId) : null;
    const pick: QuizPick | null =
      question && bankQuestion
        ? {
            question: bankQuestion,
            optionOrder: question.optionOrder,
            correctDisplayIndex: question.correctDisplayIndex ?? -1,
          }
        : null;
    const revealing = question?.phase === 'reveal';
    const myAnswer = question?.myAnswer ?? null;
    const myResult = question?.answers.find(
      (answer) => answer.profileId === profile?.id,
    );
    const feedback = revealing
      ? myResult?.correct
        ? `<p class="quiz-feedback good" role="status">✅ Σωστά! +${myResult.points}</p>`
        : myAnswer === null
          ? `<p class="quiz-feedback" role="status">⏰ Δεν πρόλαβες!</p>`
          : `<p class="quiz-feedback bad" role="status">❌ Όχι αυτή.</p>`
      : myAnswer !== null
        ? `<p class="quiz-feedback" role="status">✋ Απάντησες! Περιμένουμε τους υπόλοιπους… (${question?.answeredCount ?? 0}/${active.length})</p>`
        : `<p class="quiz-feedback" aria-hidden="true">&nbsp;</p>`;
    const revealChips = revealing
      ? `<div class="quiz-reveal-chips">${(question?.answers ?? [])
          .map((answer) => {
            const player = players.find((p) => p.profileId === answer.profileId);
            if (!player) return '';
            return `<span class="quiz-reveal-chip${answer.correct ? ' good' : ' bad'}">
              ${escapeHtml(player.avatar ?? '⭐')} ${escapeHtml(player.displayName ?? 'Παίκτης')}
              ${answer.correct ? `✅ +${answer.points}` : answer.displayIndex === null ? '⏰' : '❌'}
            </span>`;
          })
          .join('')}</div>`
      : '';
    return `
      <div class="quiz-stage">
      <div class="quiz-toolbar quiz-stage-toolbar">
        <span></span>
        ${this.modeChipsHtml()}
        <button type="button" class="quiz-icon-btn" data-quiz-action="leave"
          aria-label="Αποχώρηση" title="Αποχώρηση">🚪</button>
      </div>
      ${this.stagePillHtml(battle.currentQuestion, battle.questionsTotal, me?.score ?? 0)}
      ${this.scoreboardHtml(session.state, profile)}
      <div class="quiz-board-wrap">
        ${
          countingDown || !pick
            ? `<p class="quiz-prompt">❓ Ετοιμάσου για την πρώτη ερώτηση…</p>`
            : `${this.timerBarHtml()}
               ${this.questionCardHtml(
                 pick,
                 `${categoryLabel(pick.question.category)} · ${difficultyLabel(battle.difficulty)}`,
                 battle.difficulty === 'kids',
               )}
               ${this.answersHtml(
                 pick,
                 myAnswer,
                 revealing ? question?.correctDisplayIndex ?? null : null,
                 revealing || myAnswer !== null || !session.unlocked,
                 new Set(question?.myRemoved ?? []),
               )}
               ${feedback}
               ${revealChips}
               ${
                 revealing
                   ? ''
                   : this.lifelinesHtml(
                       {
                         fifty: question?.fiftyFiftyLeft ?? 0,
                         swap: 0,
                         audience: 0,
                         phone: 0,
                       },
                       myAnswer === null &&
                         session.unlocked &&
                         (question?.myRemoved.length ?? 0) === 0,
                       true,
                     )
               }`
        }
        ${
          countingDown
            ? `<div class="quiz-countdown-overlay" aria-live="assertive">
                 <span class="quiz-countdown" data-quiz-countdown>${Math.ceil(remaining as number)}</span>
                 <span class="quiz-countdown-label">❓ Ετοιμάσου…</span>
               </div>`
            : ''
        }
      </div>
      ${this.menuError ? `<p class="quiz-error" role="alert">${escapeHtml(this.menuError)}</p>` : ''}
      </div>`;
  }

  // -------------------------------------------------------------- actions

  private onClick(event: Event): void {
    const target = event.target as HTMLElement;
    const button = target.closest<HTMLElement>('[data-quiz-action]');
    if (!button || (button as HTMLButtonElement).disabled) return;
    const action = button.dataset.quizAction;
    const value = button.dataset.quizValue ?? '';
    if (action !== 'answer') this.deps.play('button');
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
        this.abandonSoloRun();
        this.mode = this.session ? 'battle' : 'menu';
        this.render(true);
        break;
      case 'open-profile':
        this.deps.openProfile();
        break;
      case 'solo-category':
        if (isQuizCategoryChoice(value)) {
          this.soloCategory = value;
          this.render(true);
        }
        break;
      case 'solo-difficulty':
        if (isQuizDifficulty(value)) {
          this.soloDifficulty = value;
          this.render(true);
        }
        break;
      case 'battle-category':
        if (isQuizCategoryChoice(value)) {
          this.battleCategory = value;
          this.render(true);
        }
        break;
      case 'battle-difficulty':
        if (isQuizDifficulty(value)) {
          this.battleDifficulty = value;
          this.render(true);
        }
        break;
      case 'solo-start':
        this.startSolo();
        break;
      case 'solo-setup':
        this.abandonSoloRun();
        this.soloPhase = 'setup';
        this.render(true);
        break;
      case 'solo-home':
        this.abandonSoloRun();
        this.deps.goHome();
        break;
      case 'solo-next':
        this.nextSolo();
        break;
      case 'answer': {
        const displayIndex = Number(value);
        if (this.mode === 'solo') this.answerSolo(displayIndex);
        else if (this.mode === 'battle') void this.answerBattle(displayIndex);
        break;
      }
      case 'lifeline-fifty':
      case 'lifeline-swap':
      case 'lifeline-audience':
      case 'lifeline-phone': {
        const id = action.slice('lifeline-'.length) as QuizLifelineId;
        if (this.mode === 'battle') {
          if (id === 'fifty') void this.useBattleFifty();
        } else {
          this.useSoloLifeline(id);
        }
        break;
      }
      case 'speak': {
        const pick = this.currentPick();
        if (pick) speakQuestion(pick);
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

  private currentPick(): QuizPick | null {
    if (this.mode === 'solo') return this.soloPicks[this.soloIndex] ?? null;
    const question = this.session?.state?.question;
    if (!question) return null;
    const bankQuestion = questionById(question.questionId);
    if (!bankQuestion) return null;
    return {
      question: bankQuestion,
      optionOrder: question.optionOrder,
      correctDisplayIndex: question.correctDisplayIndex ?? -1,
    };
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
    const url = quizShareUrl(window.location.href, code);
    const shareData = {
      title: 'Κουίζ — Μάχη',
      text: `Μπες στη μάχη «Κουίζ»! Κωδικός: ${code}`,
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
      const state = await createQuizBattle(this.battleCategory, this.battleDifficulty);
      await decorateQuizPlayers(state);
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
      const state = await joinQuizBattle(code);
      setPendingQuizCode(null);
      await decorateQuizPlayers(state);
      this.enterBattle(state);
    } catch (error) {
      this.menuError = friendlyError(error);
    } finally {
      this.busy = false;
      this.render(true);
    }
  }

  private async resumeBattle(): Promise<void> {
    const active = activeQuizRef();
    const profile = this.deps.getProfile();
    if (!active || !profile || this.busy) return;
    this.busy = true;
    try {
      const state = await getQuizBattleState(active.battleId);
      if (['finished', 'cancelled', 'expired'].includes(state.battle.status)) {
        setActiveQuizRef(null);
        this.menuError = 'Η μάχη δεν είναι πια ενεργή.';
        return;
      }
      await decorateQuizPlayers(state);
      this.enterBattle(state);
    } catch (error) {
      this.menuError = friendlyError(error);
    } finally {
      this.busy = false;
      this.render(true);
    }
  }

  private enterBattle(state: QuizBattleState): void {
    this.cleanupSession();
    const session: QuizSession = {
      battleId: state.battle.id,
      state,
      unsubscribe: subscribeQuizBattle(state.battle.id, () => void this.refreshBattle()),
      pollTimer: window.setInterval(() => void this.refreshBattle(), 2500),
      tickerTimer: null,
      unlocked: false,
      resultShown: state.battle.status === 'finished',
      revealSoundFor: 0,
      lastTickSecond: -1,
      lastBoundaryRefreshAt: 0,
    };
    this.session = session;
    this.mode = 'battle';
    this.menuError = '';
    const profile = this.deps.getProfile();
    if (profile) {
      setActiveQuizRef({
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
    let state: QuizBattleState;
    try {
      state = await getQuizBattleState(session.battleId);
    } catch {
      return; // Polling/realtime will retry.
    }
    if (this.session !== session) return;
    this.mergeKnownPlayers(state);
    this.handleState(state);
    this.render();
  }

  private mergeKnownPlayers(state: QuizBattleState): void {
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

  private handleState(state: QuizBattleState): void {
    const session = this.session;
    const profile = this.deps.getProfile();
    if (!session || !profile) return;
    session.state = state;
    const { battle, question } = state;
    setActiveQuizRef({ battleId: battle.id, code: battle.code, profileId: profile.id });

    if (battle.status === 'cancelled' || battle.status === 'expired') {
      setActiveQuizRef(null);
      this.cleanupSession();
      this.mode = 'menu';
      this.deps.toast(battle.status === 'expired' ? 'Η μάχη έληξε.' : 'Η μάχη ακυρώθηκε.');
      return;
    }

    if (battle.status === 'countdown' || battle.status === 'playing') {
      const remaining = countdownSeconds(battle.startsAt, Date.now());
      if (battle.status === 'playing' || remaining === null || remaining <= 0) {
        // The server row may stay in 'countdown' until the first state
        // fetch after starts_at, so an elapsed countdown unlocks on
        // every refresh (the locked-board lesson from the tile battle).
        const firstUnlock = !session.unlocked;
        session.unlocked = true;
        if (firstUnlock && battle.status === 'countdown') {
          this.deps.toast('❓ Ξεκίνα!');
          this.deps.play('match');
        }
      } else {
        session.unlocked = false;
      }
      this.startTicker();
    }

    if (
      question?.phase === 'reveal' &&
      session.revealSoundFor !== question.questionNo
    ) {
      session.revealSoundFor = question.questionNo;
      const myResult = question.answers.find(
        (answer) => answer.profileId === profile.id,
      );
      if (myResult?.correct) {
        this.deps.play('correct');
        this.deps.vibrate(35);
      } else if (question.myAnswer !== null) {
        this.deps.play('wrong');
        this.deps.vibrate(70);
      }
    }

    if (battle.status === 'finished') {
      setActiveQuizRef(null);
      if (!session.resultShown) {
        session.resultShown = true;
        const ranked = rankQuizPlayers(state.players);
        const myRank = ranked.find((player) => player.profileId === profile.id)?.rank;
        this.deps.play(myRank === 1 ? 'fanfare' : 'lose');
        this.deps.vibrate(myRank === 1 ? [60, 40, 60, 40, 120] : 80);
      }
    }
    this.deps.onBattleActiveChange(this.battleActive);
  }

  /**
   * 250ms ticker: countdown label, question timer bar + last-seconds
   * ticks, and a state refresh whenever a server boundary (question
   * start/end, reveal end) passes, so phases flip promptly even
   * between polls.
   */
  private startTicker(): void {
    const session = this.session;
    if (!session || session.tickerTimer !== null) return;
    const tick = () => {
      const current = this.session;
      const state = current?.state;
      if (!current || !state || this.mode !== 'battle') return;
      const { battle, question } = state;
      const now = Date.now();

      if (battle.status === 'countdown' && !current.unlocked) {
        const remaining = countdownSeconds(battle.startsAt, now);
        const el = this.root.querySelector('[data-quiz-countdown]');
        if (el && remaining !== null) {
          el.textContent = String(Math.max(1, Math.ceil(remaining)));
        }
        if (remaining !== null && remaining <= 0) {
          current.unlocked = true;
          this.deps.toast('❓ Ξεκίνα!');
          this.deps.play('match');
          this.render(true);
          void this.refreshBattle();
        }
        return;
      }

      if (!question) return;
      const totalMs = quizSecondsPerQuestion(battle.difficulty) * 1000;
      if (question.phase === 'answering' && question.endsAt) {
        const remainingMs = Date.parse(question.endsAt) - now;
        this.paintTimer(remainingMs, totalMs);
        const wholeSeconds = Math.ceil(remainingMs / 1000);
        if (
          wholeSeconds <= 3 &&
          wholeSeconds >= 1 &&
          wholeSeconds !== current.lastTickSecond &&
          question.myAnswer === null
        ) {
          current.lastTickSecond = wholeSeconds;
          this.deps.play('tick');
        }
        if (remainingMs <= 0) this.boundaryRefresh(current);
      } else if (question.phase === 'reveal' && question.revealUntil) {
        this.paintTimer(0, totalMs);
        if (Date.parse(question.revealUntil) <= now) {
          this.boundaryRefresh(current);
        }
      }
    };
    session.tickerTimer = window.setInterval(tick, 250);
    tick();
  }

  private boundaryRefresh(session: QuizSession): void {
    const now = Date.now();
    if (now - session.lastBoundaryRefreshAt < 700) return;
    session.lastBoundaryRefreshAt = now;
    void this.refreshBattle();
  }

  private async answerBattle(displayIndex: number): Promise<void> {
    const session = this.session;
    const question = session?.state?.question;
    if (!session || !question || question.phase !== 'answering') return;
    if (question.myAnswer !== null || !session.unlocked) return;
    // Optimistic lock so a double-tap cannot submit twice.
    question.myAnswer = displayIndex;
    question.answeredCount += 1;
    this.deps.play('pick');
    this.render(true);
    try {
      const state = await submitQuizAnswer(
        session.battleId,
        question.questionNo,
        displayIndex,
      );
      if (this.session !== session) return;
      this.mergeKnownPlayers(state);
      this.handleState(state);
      this.render(true);
    } catch (error) {
      if (this.session !== session) return;
      this.menuError = friendlyError(error);
      void this.refreshBattle();
      this.render(true);
    }
  }

  private async toggleReady(): Promise<void> {
    const session = this.session;
    const profile = this.deps.getProfile();
    if (!session?.state || !profile || this.busy) return;
    const me = session.state.players.find((player) => player.profileId === profile.id);
    this.busy = true;
    try {
      const state = await setQuizReady(session.battleId, !(me?.ready ?? false));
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
      await leaveQuizBattle(session.battleId);
    } catch {
      // Leaving locally regardless; the server expires stale battles.
    } finally {
      this.busy = false;
    }
    setActiveQuizRef(null);
    this.cleanupSession();
    this.mode = 'menu';
    this.render(true);
  }

  private async rematch(): Promise<void> {
    const session = this.session;
    if (!session || this.busy) return;
    this.busy = true;
    try {
      const state = await rematchQuizBattle(session.battleId);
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
export function bindQuizJoinForm(root: HTMLElement, game: QuizGame): void {
  root.addEventListener('submit', (event) => {
    const form = (event.target as HTMLElement).closest('[data-quiz-join-form]');
    if (!form) return;
    event.preventDefault();
    const code = normalizeCode(
      String(new FormData(form as HTMLFormElement).get('code') ?? ''),
    );
    if (code) void game.joinWithCode(code);
  });
}
