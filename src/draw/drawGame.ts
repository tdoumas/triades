import type { SoundEffect } from '../audio';
import { stopSpeaking } from '../speech';
import { friendlyError, isCloudConfigured } from '../cloud/client';
import {
  appendDrawStrokes,
  createDrawBattle,
  decorateDrawPlayers,
  drawShareUrl,
  fetchDrawBattleState,
  fetchDrawStrokes,
  finishDrawRound,
  joinDrawBattle,
  leaveDrawBattle,
  pendingDrawCode,
  rematchDrawBattle,
  replayStrokes,
  setActiveDrawRef,
  setDrawReady,
  setPendingDrawCode,
  activeDrawRef,
  submitDrawGuess,
  subscribeDrawBattle,
  type DrawChannel,
  type DrawLiveSegment,
} from '../cloud/drawBattle';
import { countdownSeconds, escapeHtml, medalForRank, normalizeCode } from '../cloud/helpers';
import type {
  DrawBattleState,
  DrawPlayer,
  DrawStrokeEvent,
  Profile,
} from '../cloud/types';
import {
  CATEGORY_ICON,
  CATEGORY_LABEL,
  DIFFICULTY_ICON,
  DIFFICULTY_LABEL,
  DRAW_CATEGORIES,
  DRAW_DIFFICULTIES,
  cardById,
  comboFromSeed,
  normalizeDrawDifficulty,
  speakCombo,
  type DrawCategory,
  type DrawCombo,
  type DrawDifficulty,
} from './cards';
import {
  IDENTITY_VIEW,
  panBy,
  screenToBoard,
  zoomAt,
  type CanvasView,
} from './zoom';

export interface DrawGameDeps {
  getProfile(): Profile | null;
  openProfile(): void;
  toast(message: string): void;
  play(effect: SoundEffect): void;
  vibrate(pattern: number | number[]): void;
  onBattleActiveChange(active: boolean): void;
}

type DrawMode = 'practice' | 'menu' | 'battle';
type Stroke = Extract<DrawStrokeEvent, { t: 'stroke' }>;

interface DrawSession {
  battleId: string;
  state: DrawBattleState | null;
  channel: DrawChannel;
  pollTimer: number;
  tickerTimer: number;
  /** Round whose strokes are loaded: `${battleId}:${round}`. */
  strokeKey: string;
  strokes: Stroke[];
  partials: Map<string, Stroke>;
  persistQueue: DrawStrokeEvent[];
  persistTimer: number | null;
  finishSentForRound: number;
  resultShown: boolean;
  lastRevealRound: number;
}

const SLOT_COLORS = ['#2f9e6e', '#e8590c', '#1971c2', '#a61e4d'];
// Like the physical game: a black marker, a sponge, and just a few
// extra colours. Precision comes from zoom, not from a big palette.
const PALETTE = ['#222222', '#e03131', '#1971c2', '#2f9e44'];
const PALETTE_LABEL: Record<string, string> = {
  '#222222': 'Μαύρος μαρκαδόρος',
  '#e03131': 'Κόκκινο',
  '#1971c2': 'Μπλε',
  '#2f9e44': 'Πράσινο',
};
const BRUSH_WIDTHS = [5, 11, 22];
const ERASER_COLOR = '#ffffff';

/**
 * «Σκίτσο-Μάντεψε» — original draw-and-guess for the whole family.
 * The drawer secretly sees Ποιος/Τι/Πού picture cards and draws;
 * guessers pick from 4 picture options per category. Picture-first,
 * big buttons, spoken combo, no typing, generous 90-second rounds.
 */
export class DrawGame {
  private mode: DrawMode = 'practice';
  private visible = false;
  private profileWatchTimer: number | null = null;
  private lastProfileId: string | null = null;
  private busy = false;
  private menuError = '';
  private renderKey = '';

  // Practice state
  private practiceDifficulty: DrawDifficulty = 'easy';
  private battleDifficulty: DrawDifficulty = 'easy';
  private practiceCombo: DrawCombo = comboFromSeed(
    Math.floor(Math.random() * 2147483647),
    'easy',
  ).combo;
  private practiceStrokes: Stroke[] = [];

  // Shared drawing tools
  private color = PALETTE[0] as string;
  private brushWidth = BRUSH_WIDTHS[1] as number;
  private erasing = false;
  private currentStroke: Stroke | null = null;
  /** Cached canvas geometry/context so pointermove never forces layout. */
  private canvasCache: {
    el: HTMLCanvasElement;
    ctx: CanvasRenderingContext2D;
    width: number;
    height: number;
    rect: DOMRect;
  } | null = null;
  private segmentBuffer: Array<[number, number]> = [];
  private segmentTimer: number | null = null;
  private strokeCounter = 0;
  /** True once any segment of the in-progress stroke was broadcast, so a
   * pinch-cancel must finalize instead of discarding (guessers saw it). */
  private strokeBroadcast = false;

  // Zoom/pan (drawer/practice only; guessers always see the full board).
  private view: CanvasView = { ...IDENTITY_VIEW };
  private viewContext = '';
  private activePointers = new Map<number, { x: number; y: number }>();
  private pinch: {
    dist: number;
    midX: number;
    midY: number;
    view: CanvasView;
  } | null = null;
  /** After a pinch, the remaining finger must lift before drawing resumes. */
  private suppressStroke = false;
  private zoomRedrawQueued = false;
  private lastTap: { time: number; x: number; y: number; strokeId: string } | null =
    null;

  private session: DrawSession | null = null;

  constructor(
    private readonly root: HTMLElement,
    private readonly deps: DrawGameDeps,
  ) {
    this.root.addEventListener('click', (event) => this.onClick(event));
    this.root.addEventListener('pointerdown', (event) => this.onPointerDown(event));
    this.root.addEventListener('pointermove', (event) => this.onPointerMove(event));
    this.root.addEventListener('pointerup', (event) => this.onPointerUp(event));
    this.root.addEventListener('pointercancel', (event) => this.onPointerUp(event));
    this.render(true);
  }

  get battleActive(): boolean {
    const status = this.session?.state?.battle.status;
    return status === 'countdown' || status === 'playing';
  }

  /** Actual gameplay (not setup/menu/lobby/result): music gate. */
  get isPlaying(): boolean {
    return this.mode === 'practice' || this.battleActive;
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
    stopSpeaking(); // combo narration never follows you out
    if (this.profileWatchTimer !== null) {
      window.clearInterval(this.profileWatchTimer);
      this.profileWatchTimer = null;
    }
  }

  /** From the game home page: straight into practice drawing. */
  openSolo(): void {
    if (this.battleActive) {
      this.deps.toast('⚔️ Τελείωσε πρώτα τη μάχη!');
      return;
    }
    this.mode = 'practice';
    this.render(true);
  }

  /** From the game home page: battle creation/join menu (or live battle). */
  openBattle(): void {
    this.mode = this.session ? 'battle' : 'menu';
    this.render(true);
  }

  handlePendingCode(code: string): void {
    setPendingDrawCode(code);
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
    const pending = pendingDrawCode();
    if (!profile || !pending || this.session || this.busy) return;
    this.busy = true;
    try {
      const state = await joinDrawBattle(pending);
      setPendingDrawCode(null);
      await decorateDrawPlayers(state);
      this.enterBattle(state);
    } catch (error) {
      this.menuError = friendlyError(error);
      this.mode = 'menu';
      this.render(true);
    } finally {
      this.busy = false;
    }
  }

  // ------------------------------------------------------------ rendering

  private render(force = false): void {
    const profile = this.deps.getProfile();
    const key = this.computeRenderKey(profile);
    if (!force && key === this.renderKey) {
      if (!this.currentStroke) this.drawCanvas();
      return;
    }
    this.renderKey = key;
    this.syncViewContext();
    let body = '';
    if (this.mode === 'practice') body = this.practiceHtml();
    else if (this.mode === 'menu') body = this.menuHtml(profile);
    else body = this.battleHtml(profile);
    const scrollable =
      this.mode === 'menu' ||
      (this.mode === 'battle' &&
        this.session?.state?.battle.status !== 'countdown' &&
        this.session?.state?.battle.status !== 'playing');
    this.root.classList.toggle('draw-scroll', scrollable);
    this.root.innerHTML = body;
    this.canvasCache = null;
    this.drawCanvas();
    this.updateTimerLabel();
  }

  /** Structural key: re-render only when something visible changed, so
   * polling never interrupts an in-progress stroke. */
  private computeRenderKey(profile: Profile | null): string {
    const base = `${this.mode}|${profile?.id ?? ''}|${this.busy}|${this.menuError}`;
    if (this.mode === 'practice') {
      return `${base}|${this.practiceDifficulty}|${this.practiceCombo.who}|${this.practiceCombo.what}|${this.practiceCombo.where}|${this.color}|${this.brushWidth}|${this.erasing}`;
    }
    if (this.mode === 'menu') {
      return `${base}|${this.battleDifficulty}|${pendingDrawCode()}|${activeDrawRef()?.battleId ?? ''}`;
    }
    const state = this.session?.state;
    if (!state) return `${base}|loading`;
    const { battle, players, round, reveal } = state;
    const revealing = this.isRevealing(state);
    return [
      base,
      battle.id,
      battle.difficulty,
      battle.status,
      battle.currentRound,
      battle.roundsTotal,
      players
        .map((p) => `${p.profileId}:${p.status}:${p.ready}:${p.score}:${p.rank ?? ''}:${p.displayName ?? ''}`)
        .join(','),
      round
        ? `${round.round}:${round.drawerProfileId}:${round.status}:${round.combo ? 'combo' : ''}:${JSON.stringify(round.myGuesses)}`
        : 'noround',
      reveal ? `reveal${reveal.round}` : '',
      revealing ? 'revealing' : '',
      this.color,
      this.brushWidth,
      this.erasing,
    ].join('|');
  }

  /** Reveal of the previous round shows during the 6s intermission. */
  private isRevealing(state: DrawBattleState): boolean {
    const { battle, round, reveal } = state;
    if (!reveal || !round) return false;
    if (battle.status === 'finished') return true;
    return (
      reveal.round === round.round - 1 &&
      round.startsAt !== null &&
      Date.now() < Date.parse(round.startsAt)
    );
  }

  private modeChipsHtml(): string {
    return `<span class="draw-mode-chips" role="group" aria-label="Τρόπος παιχνιδιού">
      <button type="button" class="draw-mode-chip${this.mode === 'practice' ? ' active' : ''}"
        data-draw-action="mode-practice" aria-pressed="${this.mode === 'practice'}"
        aria-label="Ζωγραφική μόνος μου" title="Ζωγραφική μόνος μου">🎨</button>
      <button type="button" class="draw-mode-chip${this.mode !== 'practice' ? ' active' : ''}"
        data-draw-action="mode-battle" aria-pressed="${this.mode !== 'practice'}"
        aria-label="Μάχη" title="Μάχη">⚔️</button>
    </span>`;
  }

  private difficultyChipsHtml(
    selected: DrawDifficulty,
    action: string,
  ): string {
    const chips = DRAW_DIFFICULTIES.map(
      (difficulty) => `<button type="button"
        class="draw-difficulty-chip${selected === difficulty ? ' active' : ''}"
        data-draw-action="${action}" data-difficulty="${difficulty}"
        aria-pressed="${selected === difficulty}">
        ${DIFFICULTY_ICON[difficulty]} ${DIFFICULTY_LABEL[difficulty]}
      </button>`,
    ).join('');
    return `<div class="draw-difficulty" role="group" aria-label="Δυσκολία λέξεων">${chips}</div>`;
  }

  private comboChipsHtml(combo: DrawCombo): string {
    const chips = DRAW_CATEGORIES.map((category) => {
      const card = cardById(combo[category]);
      return `<span class="draw-combo-chip">
        <span class="draw-combo-cat">${CATEGORY_ICON[category]} ${CATEGORY_LABEL[category]}</span>
        <span class="draw-combo-emoji" aria-hidden="true">${card?.emoji ?? '❓'}</span>
        <span class="draw-combo-label">${escapeHtml(card?.label ?? '')}</span>
      </span>`;
    }).join('');
    return `<div class="draw-combo" aria-label="Τι να ζωγραφίσεις">${chips}
      <button type="button" class="draw-icon-btn" data-draw-action="speak"
        aria-label="Άκου το" title="Άκου το">🔊</button>
    </div>`;
  }

  private toolsHtml(showDone: boolean): string {
    const colors = PALETTE.map(
      (color) => `<button type="button" class="draw-color${!this.erasing && this.color === color ? ' active' : ''}"
        data-draw-action="color" data-color="${color}" style="background:${color}"
        aria-label="${PALETTE_LABEL[color] ?? 'Χρώμα'}" title="${PALETTE_LABEL[color] ?? 'Χρώμα'}"></button>`,
    ).join('');
    const widths = BRUSH_WIDTHS.map(
      (width) => `<button type="button" class="draw-icon-btn${!this.erasing && this.brushWidth === width ? ' active' : ''}"
        data-draw-action="width" data-width="${width}"
        aria-label="Πάχος ${width}" title="Πάχος"><span class="draw-width-dot" style="width:${Math.min(20, width + 4)}px;height:${Math.min(20, width + 4)}px"></span></button>`,
    ).join('');
    return `<div class="draw-tools" role="toolbar" aria-label="Εργαλεία ζωγραφικής">
      ${colors}
      ${widths}
      <button type="button" class="draw-icon-btn${this.erasing ? ' active' : ''}"
        data-draw-action="eraser" aria-label="Γόμα" title="Γόμα">🧽</button>
      <button type="button" class="draw-icon-btn" data-draw-action="undo"
        aria-label="Αναίρεση" title="Αναίρεση">↩️</button>
      <button type="button" class="draw-icon-btn" data-draw-action="clear"
        aria-label="Καθάρισε" title="Καθάρισε">🗑️</button>
      <span class="draw-zoom" role="group" aria-label="Μεγέθυνση">
        <button type="button" class="draw-icon-btn" data-draw-action="zoom-out"
          aria-label="Σμίκρυνση" title="Σμίκρυνση">🔍−</button>
        <button type="button" class="draw-icon-btn draw-zoom-reset" data-draw-action="zoom-reset"
          aria-label="Επαναφορά μεγέθυνσης" title="Επαναφορά μεγέθυνσης (ή διπλό πάτημα)"><span data-draw-zoom-label>${Math.round(this.view.scale * 100)}%</span></button>
        <button type="button" class="draw-icon-btn" data-draw-action="zoom-in"
          aria-label="Μεγέθυνση" title="Μεγέθυνση">🔍+</button>
      </span>
      ${showDone ? `<button type="button" class="draw-done-btn" data-draw-action="done">✅ Τέλος!</button>` : ''}
    </div>`;
  }

  private canvasHtml(interactive: boolean): string {
    return `<div class="draw-stage">
      <canvas class="draw-canvas${interactive ? ' interactive' : ''}"
        aria-label="${interactive ? 'Ζωγράφισε εδώ με το δάχτυλο' : 'Η ζωγραφιά του ζωγράφου'}"></canvas>
    </div>`;
  }

  private practiceHtml(): string {
    return `
      <div class="draw-toolbar">
        <span class="draw-round">🎨 Ζωγράφισε!</span>
        ${this.modeChipsHtml()}
        <button type="button" class="draw-icon-btn" data-draw-action="practice-new"
          aria-label="Νέο θέμα" title="Νέο θέμα">🔀</button>
      </div>
      ${this.difficultyChipsHtml(this.practiceDifficulty, 'practice-difficulty')}
      ${this.comboChipsHtml(this.practiceCombo)}
      ${this.canvasHtml(true)}
      ${this.toolsHtml(false)}`;
  }

  private menuHtml(profile: Profile | null): string {
    if (!isCloudConfigured()) {
      return `<div class="draw-toolbar">${this.modeChipsHtml()}</div>
        <p class="draw-prompt">Οι μάχες δεν είναι διαθέσιμες αυτή τη στιγμή.</p>`;
    }
    if (!profile) {
      const pending = pendingDrawCode();
      return `
        <div class="draw-toolbar">${this.modeChipsHtml()}</div>
        <p class="draw-prompt">🎨 Οι μάχες παίζονται με προφίλ, με όλη την οικογένεια!</p>
        ${pending ? `<p class="draw-note">Ο κωδικός <strong>${escapeHtml(pending)}</strong> κρατήθηκε· θα μπεις μόλις συνδεθείς.</p>` : ''}
        <div class="draw-controls">
          <button type="button" class="draw-big-btn primary" data-draw-action="open-profile">👤 Προφίλ</button>
        </div>`;
    }
    const pending = pendingDrawCode();
    const active = activeDrawRef();
    return `
      <div class="draw-toolbar">${this.modeChipsHtml()}</div>
      <p class="draw-prompt">🎨 2–4 παίκτες · όλοι ζωγραφίζουν από μία φορά · μάντεψε Ποιος, Τι, Πού!</p>
      ${
        active && active.profileId === profile.id
          ? `<div class="draw-controls">
               <button type="button" class="draw-big-btn primary" data-draw-action="resume" ${this.busy ? 'disabled' : ''}>
                 ↩️ Συνέχεια μάχης ${escapeHtml(active.code)}
               </button>
             </div>`
          : ''
      }
      ${this.difficultyChipsHtml(this.battleDifficulty, 'battle-difficulty')}
      <div class="draw-controls">
        <button type="button" class="draw-big-btn primary" data-draw-action="create" ${this.busy ? 'disabled' : ''}>
          ⚔️ Νέα μάχη
        </button>
      </div>
      <form class="draw-join" data-draw-join-form>
        <label class="draw-join-label" for="drawJoinCode">Κωδικός μάχης</label>
        <div class="draw-join-row">
          <input id="drawJoinCode" name="code" type="text" autocomplete="off"
            autocapitalize="characters" spellcheck="false" placeholder="π.χ. K7X2P9"
            value="${escapeHtml(pending)}" required />
          <button type="submit" class="draw-big-btn" ${this.busy ? 'disabled' : ''}>▶️ Μπες</button>
        </div>
      </form>
      ${this.menuError ? `<p class="draw-error" role="alert">${escapeHtml(this.menuError)}</p>` : ''}`;
  }

  private scoreboardHtml(state: DrawBattleState, profile: Profile | null): string {
    const ranked = [...state.players].sort(
      (a, b) => b.score - a.score || a.slot - b.slot,
    );
    const chips = ranked
      .map((player) => {
        const color = SLOT_COLORS[(player.slot - 1) % SLOT_COLORS.length] as string;
        const isMe = profile !== null && player.profileId === profile.id;
        const isDrawer =
          state.round?.drawerProfileId === player.profileId &&
          state.battle.status !== 'finished';
        const medal =
          state.battle.status === 'finished' ? medalForRank(player.rank) : '';
        return `<span class="draw-chip${isMe ? ' me' : ''}${player.status === 'left' ? ' left' : ''}"
          style="border-color:${color}">
          ${medal} ${escapeHtml(player.avatar ?? '⭐')} ${escapeHtml(player.displayName ?? 'Παίκτης')}
          ${isDrawer ? '🎨' : ''} <strong>${player.score}</strong>${player.status === 'left' ? ' 👋' : ''}
        </span>`;
      })
      .join('');
    return `<div class="draw-scoreboard" aria-label="Βαθμολογία">${chips}</div>`;
  }

  private revealHtml(state: DrawBattleState, profile: Profile | null): string {
    const reveal = state.reveal;
    if (!reveal) return '';
    const byId = new Map(state.players.map((p) => [p.profileId, p]));
    const drawer = byId.get(reveal.drawerProfileId);
    const rows = state.players
      .filter((player) => player.profileId !== reveal.drawerProfileId)
      .map((player) => {
        const picks = reveal.guesses[player.profileId] ?? {};
        const marks = DRAW_CATEGORIES.map((category) =>
          picks[category] === reveal.combo[category] ? '✅' : '❌',
        ).join(' ');
        return `<li class="draw-reveal-row">
          <span>${escapeHtml(player.avatar ?? '⭐')} ${escapeHtml(player.displayName ?? 'Παίκτης')}${player.profileId === profile?.id ? ' (εσύ)' : ''}</span>
          <span aria-hidden="true">${marks}</span>
        </li>`;
      })
      .join('');
    return `<div class="draw-reveal" role="status">
      <p class="draw-reveal-title">🎉 Ήταν…</p>
      ${this.comboChipsHtml(reveal.combo)}
      <p class="draw-note">🎨 Ζωγράφος: ${escapeHtml(drawer?.avatar ?? '⭐')} ${escapeHtml(drawer?.displayName ?? 'Παίκτης')}</p>
      <ul class="draw-reveal-list">${rows}</ul>
    </div>`;
  }

  private optionsHtml(state: DrawBattleState): string {
    const round = state.round;
    if (!round) return '';
    const rows = DRAW_CATEGORIES.map((category) => {
      const chips = round.options[category]
        .map((cardId) => {
          const card = cardById(cardId);
          const selected = round.myGuesses[category] === cardId;
          return `<button type="button" class="draw-option${selected ? ' selected' : ''}"
            data-draw-action="guess" data-category="${category}" data-card="${cardId}"
            aria-pressed="${selected}" aria-label="${escapeHtml(card?.label ?? '')}">
            <span class="draw-option-emoji" aria-hidden="true">${card?.emoji ?? '❓'}</span>
            <span class="draw-option-label">${escapeHtml(card?.label ?? '')}</span>
          </button>`;
        })
        .join('');
      return `<div class="draw-option-row">
        <span class="draw-option-cat">${CATEGORY_ICON[category]} ${CATEGORY_LABEL[category]}</span>
        <div class="draw-options">${chips}</div>
      </div>`;
    }).join('');
    return `<div class="draw-guess" aria-label="Μάντεψε">${rows}</div>`;
  }

  private battleHtml(profile: Profile | null): string {
    const session = this.session;
    if (!session?.state) {
      return `<div class="draw-toolbar">${this.modeChipsHtml()}</div>
        <p class="draw-prompt" aria-live="polite">⏳ Φόρτωση μάχης…</p>`;
    }
    const state = session.state;
    const { battle, players, round } = state;
    const me = players.find((player) => player.profileId === profile?.id) ?? null;
    const active = players.filter((player) => player.status !== 'left');
    const readyCount = active.filter((player) => player.ready).length;
    const isDrawer = round !== null && profile !== null && round.drawerProfileId === profile.id;
    const drawer = round
      ? players.find((player) => player.profileId === round.drawerProfileId)
      : null;
    const revealing = this.isRevealing(state);

    if (battle.status === 'waiting') {
      return `
        <div class="draw-toolbar">${this.modeChipsHtml()}</div>
        <p class="draw-prompt">${active.length < 2 ? '👥 Περιμένουμε παίκτες (2–4)!' : me?.ready ? '⏳ Περιμένουμε τους υπόλοιπους…' : '✅ Πάτα «Έτοιμος» όταν είστε όλοι εδώ!'}</p>
        <p class="draw-code" aria-label="Κωδικός μάχης">${escapeHtml(battle.code)}</p>
        <p class="draw-note">${DIFFICULTY_ICON[battle.difficulty]} Δυσκολία: ${DIFFICULTY_LABEL[battle.difficulty]}</p>
        <div class="draw-controls">
          <button type="button" class="draw-big-btn" data-draw-action="copy-code">📋 Κωδικός</button>
          <button type="button" class="draw-big-btn" data-draw-action="share">🔗 Πρόσκληση</button>
        </div>
        <ul class="draw-players">
          ${players
            .map(
              (player) => `<li class="draw-player${player.profileId === profile?.id ? ' me' : ''}">
                <span aria-hidden="true">${escapeHtml(player.avatar ?? '⭐')}</span>
                <strong>${escapeHtml(player.displayName ?? 'Παίκτης')}${player.profileId === profile?.id ? ' (εσύ)' : ''}</strong>
                <span>${player.ready ? '✅ Έτοιμος/η' : '⏳ Περιμένει'}</span>
              </li>`,
            )
            .join('')}
          ${Array.from(
            { length: Math.max(0, 4 - active.length) },
            () =>
              '<li class="draw-player empty"><span aria-hidden="true">❓</span><strong>Ελεύθερη θέση</strong></li>',
          ).join('')}
        </ul>
        <div class="draw-controls">
          <button type="button" class="draw-big-btn primary" data-draw-action="ready"
            ${active.length < 2 || this.busy ? 'disabled' : ''}>
            ${me?.ready ? `⏳ Έτοιμοι ${readyCount}/${active.length}` : '✅ Έτοιμος!'}
          </button>
          <button type="button" class="draw-big-btn" data-draw-action="leave">🚪 Αποχώρηση</button>
        </div>
        ${this.menuError ? `<p class="draw-error" role="alert">${escapeHtml(this.menuError)}</p>` : ''}`;
    }

    if (battle.status === 'finished') {
      const myRank = players.find((player) => player.profileId === profile?.id)?.rank;
      return `
        <div class="draw-toolbar">${this.modeChipsHtml()}</div>
        <p class="draw-result">${myRank === 1 ? '🏆 Κέρδισες!' : `${medalForRank(myRank ?? null)} Θέση ${myRank ?? '—'}`}</p>
        ${this.scoreboardHtml(state, profile)}
        ${this.revealHtml(state, profile)}
        <div class="draw-controls">
          <button type="button" class="draw-big-btn primary" data-draw-action="rematch" ${this.busy ? 'disabled' : ''}>🔁 Ρεβάνς για όλους</button>
          <button type="button" class="draw-big-btn" data-draw-action="close-battle">🏠 Τέλος</button>
        </div>
        ${this.menuError ? `<p class="draw-error" role="alert">${escapeHtml(this.menuError)}</p>` : ''}`;
    }

    // countdown / playing
    const started =
      round !== null &&
      round.startsAt !== null &&
      Date.now() >= Date.parse(round.startsAt);
    const roleBanner = revealing
      ? ''
      : isDrawer && round?.combo
        ? this.comboChipsHtml(round.combo)
        : `<p class="draw-role">🔍 Μάντεψε! Ζωγραφίζει: ${escapeHtml(drawer?.avatar ?? '⭐')} ${escapeHtml(drawer?.displayName ?? 'Παίκτης')}</p>`;
    return `
      <div class="draw-toolbar">
        <span class="draw-round" aria-label="Γύρος ${battle.currentRound} από ${battle.roundsTotal}">🎨 ${battle.currentRound}/${battle.roundsTotal}</span>
        <span class="draw-timer" data-draw-timer aria-live="off">⏱️</span>
        ${this.modeChipsHtml()}
        <button type="button" class="draw-icon-btn" data-draw-action="leave"
          aria-label="Αποχώρηση" title="Αποχώρηση">🚪</button>
      </div>
      ${this.scoreboardHtml(state, profile)}
      ${revealing ? this.revealHtml(state, profile) : roleBanner}
      ${this.canvasHtml(isDrawer && started && !revealing)}
      ${
        revealing
          ? `<p class="draw-note">⏳ Επόμενος γύρος σε λίγο…</p>`
          : isDrawer
            ? this.toolsHtml(started)
            : this.optionsHtml(state)
      }
      ${this.menuError ? `<p class="draw-error" role="alert">${escapeHtml(this.menuError)}</p>` : ''}`;
  }

  // -------------------------------------------------------------- canvas

  private visibleStrokes(): Stroke[] {
    if (this.mode === 'practice') return this.practiceStrokes;
    const session = this.session;
    if (!session) return [];
    const strokes = [...session.strokes];
    for (const partial of session.partials.values()) {
      if (!strokes.some((stroke) => stroke.id === partial.id)) strokes.push(partial);
    }
    if (
      this.currentStroke &&
      !strokes.some((stroke) => stroke.id === this.currentStroke?.id)
    ) {
      strokes.push(this.currentStroke);
    }
    return strokes;
  }

  private canvasContext(): NonNullable<DrawGame['canvasCache']> | null {
    const canvas = this.root.querySelector<HTMLCanvasElement>('.draw-canvas');
    if (!canvas) return null;
    if (this.canvasCache?.el === canvas) return this.canvasCache;
    const rect = canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return null;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const width = Math.round(rect.width * dpr);
    const height = Math.round(rect.height * dpr);
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return null;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    this.canvasCache = { el: canvas, ctx, width, height, rect };
    return this.canvasCache;
  }

  /** Applies the drawer zoom transform; strokes stay in board space. */
  private applyViewTransform(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
  ): void {
    ctx.setTransform(
      this.view.scale,
      0,
      0,
      this.view.scale,
      this.view.tx * width,
      this.view.ty * height,
    );
  }

  private drawCanvas(): void {
    const cache = this.canvasContext();
    if (!cache) return;
    const { ctx, width, height } = cache;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    this.applyViewTransform(ctx, width, height);
    for (const stroke of this.visibleStrokes()) {
      if (stroke.points.length === 0) continue;
      ctx.strokeStyle = stroke.color;
      ctx.fillStyle = stroke.color;
      ctx.lineWidth = Math.max(1, (stroke.width / 1000) * width);
      const first = stroke.points[0] as [number, number];
      if (stroke.points.length === 1) {
        ctx.beginPath();
        ctx.arc(
          (first[0] / 1000) * width,
          (first[1] / 1000) * height,
          ctx.lineWidth / 2,
          0,
          Math.PI * 2,
        );
        ctx.fill();
        continue;
      }
      ctx.beginPath();
      ctx.moveTo((first[0] / 1000) * width, (first[1] / 1000) * height);
      for (const point of stroke.points.slice(1)) {
        ctx.lineTo((point[0] / 1000) * width, (point[1] / 1000) * height);
      }
      ctx.stroke();
    }
  }

  /** Paints only the newest segment of the in-progress stroke, so drawing
   * stays at pointer speed no matter how much is already on the canvas. */
  private paintSegment(
    stroke: Stroke,
    from: [number, number],
    to: [number, number],
  ): void {
    const cache = this.canvasContext();
    if (!cache) return;
    const { ctx, width, height } = cache;
    this.applyViewTransform(ctx, width, height);
    ctx.strokeStyle = stroke.color;
    ctx.fillStyle = stroke.color;
    ctx.lineWidth = Math.max(1, (stroke.width / 1000) * width);
    if (from[0] === to[0] && from[1] === to[1]) {
      ctx.beginPath();
      ctx.arc((to[0] / 1000) * width, (to[1] / 1000) * height, ctx.lineWidth / 2, 0, Math.PI * 2);
      ctx.fill();
      return;
    }
    ctx.beginPath();
    ctx.moveTo((from[0] / 1000) * width, (from[1] / 1000) * height);
    ctx.lineTo((to[0] / 1000) * width, (to[1] / 1000) * height);
    ctx.stroke();
  }

  private canDraw(): boolean {
    if (this.mode === 'practice') return true;
    const state = this.session?.state;
    const profile = this.deps.getProfile();
    if (!state?.round || !profile) return false;
    if (state.round.drawerProfileId !== profile.id) return false;
    if (state.round.status !== 'playing') return false;
    if (this.isRevealing(state)) return false;
    return (
      state.round.startsAt !== null &&
      Date.now() >= Date.parse(state.round.startsAt) &&
      (state.round.endsAt === null || Date.now() <= Date.parse(state.round.endsAt) + 2000)
    );
  }

  private pointerPoint(event: PointerEvent): [number, number] | null {
    const cache = this.canvasContext();
    if (!cache) return null;
    const { rect } = cache;
    const [bx, by] = screenToBoard(
      this.view,
      (event.clientX - rect.left) / rect.width,
      (event.clientY - rect.top) / rect.height,
    );
    return [
      Math.round(Math.min(1000, Math.max(0, bx * 1000))),
      Math.round(Math.min(1000, Math.max(0, by * 1000))),
    ];
  }

  /** Zoom resets whenever the drawing context changes (new practice
   * topic, new round, becoming guesser), so nobody starts zoomed-in. */
  private syncViewContext(): void {
    const profile = this.deps.getProfile();
    const state = this.session?.state;
    const context =
      this.mode === 'practice'
        ? `practice:${this.practiceCombo.who}/${this.practiceCombo.what}/${this.practiceCombo.where}`
        : this.mode === 'battle' && state
          ? `battle:${state.battle.id}:${state.battle.currentRound}:${state.round?.drawerProfileId === profile?.id ? 'drawer' : 'guesser'}`
          : this.mode;
    if (context !== this.viewContext) {
      this.viewContext = context;
      this.view = { ...IDENTITY_VIEW };
      this.pinch = null;
      this.suppressStroke = false;
    }
  }

  private setView(view: CanvasView): void {
    this.view = view;
    const label = this.root.querySelector('[data-draw-zoom-label]');
    if (label) label.textContent = `${Math.round(view.scale * 100)}%`;
    // Full redraw, throttled to one per frame during pinch.
    if (!this.zoomRedrawQueued) {
      this.zoomRedrawQueued = true;
      requestAnimationFrame(() => {
        this.zoomRedrawQueued = false;
        this.drawCanvas();
      });
    }
  }

  /** Zoom is available to the drawer even during countdown. */
  private canZoom(): boolean {
    if (this.mode === 'practice') return true;
    const state = this.session?.state;
    const profile = this.deps.getProfile();
    return Boolean(
      state?.round && profile && state.round.drawerProfileId === profile.id,
    );
  }

  private zoomStep(factor: number): void {
    if (!this.canZoom()) return;
    this.setView(zoomAt(this.view, 0.5, 0.5, factor));
  }

  private resetZoom(): void {
    this.setView({ ...IDENTITY_VIEW });
  }

  private onPointerDown(event: PointerEvent): void {
    const target = event.target as HTMLElement;
    if (!target.closest('.draw-canvas') || (!this.canDraw() && !this.canZoom()))
      return;
    event.preventDefault();
    try {
      target.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture is a nicety; drawing works without it.
    }
    this.activePointers.set(event.pointerId, {
      x: event.clientX,
      y: event.clientY,
    });
    if (this.activePointers.size === 2) {
      // Second finger: pinch/pan takes over, no accidental stroke.
      this.cancelStrokeForPinch();
      const [a, b] = [...this.activePointers.values()] as [
        { x: number; y: number },
        { x: number; y: number },
      ];
      this.pinch = {
        dist: Math.hypot(a.x - b.x, a.y - b.y),
        midX: (a.x + b.x) / 2,
        midY: (a.y + b.y) / 2,
        view: { ...this.view },
      };
      this.suppressStroke = true;
      return;
    }
    if (this.activePointers.size > 2 || this.suppressStroke || !this.canDraw())
      return;
    // Double-tap resets zoom (and removes the dot from the first tap).
    const now = Date.now();
    if (
      this.lastTap &&
      now - this.lastTap.time < 350 &&
      Math.hypot(event.clientX - this.lastTap.x, event.clientY - this.lastTap.y) < 40
    ) {
      this.removeStrokeById(this.lastTap.strokeId);
      this.lastTap = null;
      this.suppressStroke = true;
      this.resetZoom();
      return;
    }
    const point = this.pointerPoint(event);
    if (!point) return;
    this.strokeCounter += 1;
    this.currentStroke = {
      t: 'stroke',
      id: `s${Date.now().toString(36)}-${this.strokeCounter}`,
      color: this.erasing ? ERASER_COLOR : this.color,
      width: this.erasing ? 34 : this.brushWidth,
      points: [point],
    };
    this.segmentBuffer = [point];
    this.strokeBroadcast = false;
    this.paintSegment(this.currentStroke, point, point);
  }

  /** Discards the in-progress stroke when a pinch starts. If segments
   * were already broadcast to guessers, finalize instead so every
   * screen keeps the same drawing. */
  private cancelStrokeForPinch(): void {
    if (!this.currentStroke) return;
    if (this.strokeBroadcast) {
      this.finishCurrentStroke();
      return;
    }
    this.currentStroke = null;
    this.segmentBuffer = [];
    if (this.segmentTimer !== null) {
      window.clearTimeout(this.segmentTimer);
      this.segmentTimer = null;
    }
    this.drawCanvas();
  }

  private removeStrokeById(id: string): void {
    if (this.mode === 'practice') {
      const last = this.practiceStrokes[this.practiceStrokes.length - 1];
      if (last?.id === id) this.practiceStrokes.pop();
    } else if (this.session?.state?.round) {
      const strokes = this.session.strokes;
      if (strokes[strokes.length - 1]?.id === id) {
        strokes.pop();
        this.session.channel.sendEvent(this.session.state.round.round, {
          t: 'undo',
        });
        this.queuePersist({ t: 'undo' });
      }
    }
    this.drawCanvas();
  }

  private onPointerMove(event: PointerEvent): void {
    if (this.activePointers.has(event.pointerId)) {
      this.activePointers.set(event.pointerId, {
        x: event.clientX,
        y: event.clientY,
      });
    }
    if (this.pinch && this.activePointers.size >= 2) {
      event.preventDefault();
      const cache = this.canvasContext();
      if (!cache) return;
      const { rect } = cache;
      const [a, b] = [...this.activePointers.values()] as [
        { x: number; y: number },
        { x: number; y: number },
      ];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      const midX = (a.x + b.x) / 2;
      const midY = (a.y + b.y) / 2;
      let view = zoomAt(
        this.pinch.view,
        (this.pinch.midX - rect.left) / rect.width,
        (this.pinch.midY - rect.top) / rect.height,
        this.pinch.dist > 0 ? dist / this.pinch.dist : 1,
      );
      view = panBy(
        view,
        (midX - this.pinch.midX) / rect.width,
        (midY - this.pinch.midY) / rect.height,
      );
      this.setView(view);
      return;
    }
    if (!this.currentStroke) return;
    event.preventDefault();
    const events =
      typeof event.getCoalescedEvents === 'function'
        ? event.getCoalescedEvents()
        : [event];
    for (const coalesced of events.length > 0 ? events : [event]) {
      const point = this.pointerPoint(coalesced);
      if (!point) continue;
      const last = this.currentStroke.points[
        this.currentStroke.points.length - 1
      ] as [number, number];
      if (Math.abs(point[0] - last[0]) + Math.abs(point[1] - last[1]) < 2) continue;
      this.currentStroke.points.push(point);
      this.segmentBuffer.push(point);
      this.paintSegment(this.currentStroke, last, point);
    }
    if (this.mode === 'battle' && this.segmentBuffer.length >= 6) {
      this.flushSegment(false);
    } else if (this.mode === 'battle' && this.segmentTimer === null) {
      this.segmentTimer = window.setTimeout(() => {
        this.segmentTimer = null;
        this.flushSegment(false);
      }, 80);
    }
  }

  private onPointerUp(event: PointerEvent): void {
    this.activePointers.delete(event.pointerId);
    if (this.activePointers.size < 2) this.pinch = null;
    if (this.activePointers.size === 0) this.suppressStroke = false;
    if (!this.currentStroke) return;
    const stroke = this.finishCurrentStroke();
    // Remember tiny taps so a double-tap can reset zoom cleanly.
    if (stroke && stroke.points.length <= 2) {
      this.lastTap = {
        time: Date.now(),
        x: event.clientX,
        y: event.clientY,
        strokeId: stroke.id,
      };
    } else {
      this.lastTap = null;
    }
  }

  private finishCurrentStroke(): Stroke | null {
    if (!this.currentStroke) return null;
    const stroke = this.currentStroke;
    this.currentStroke = null;
    if (this.segmentTimer !== null) {
      window.clearTimeout(this.segmentTimer);
      this.segmentTimer = null;
    }
    if (this.mode === 'practice') {
      this.practiceStrokes.push(stroke);
    } else if (this.session) {
      this.session.strokes.push(stroke);
      this.flushSegment(true, stroke);
      this.queuePersist(stroke);
    }
    this.segmentBuffer = [];
    this.strokeBroadcast = false;
    return stroke;
  }

  private flushSegment(done: boolean, stroke?: Stroke): void {
    const session = this.session;
    const state = session?.state;
    if (!session || !state?.round) return;
    const active = stroke ?? this.currentStroke;
    if (!active) return;
    const points = done ? [] : this.segmentBuffer;
    if (!done && active === this.currentStroke) this.strokeBroadcast = true;
    session.channel.sendSegment({
      round: state.round.round,
      id: active.id,
      color: active.color,
      width: active.width,
      points,
      done,
    });
    if (!done) {
      const last = points[points.length - 1];
      this.segmentBuffer = last ? [last] : [];
    }
  }

  private queuePersist(event: DrawStrokeEvent): void {
    const session = this.session;
    if (!session) return;
    session.persistQueue.push(event);
    if (session.persistTimer === null) {
      session.persistTimer = window.setTimeout(() => {
        session.persistTimer = null;
        void this.flushPersist();
      }, 1200);
    }
  }

  private async flushPersist(): Promise<void> {
    const session = this.session;
    const state = session?.state;
    if (!session || !state?.round || session.persistQueue.length === 0) return;
    const events = session.persistQueue.splice(0, session.persistQueue.length);
    try {
      await appendDrawStrokes(session.battleId, state.round.round, events);
    } catch {
      // Live broadcast already delivered them; persistence is for
      // reconnects, so a dropped batch is not fatal.
    }
  }

  private applyStrokeEvent(round: number, event: DrawStrokeEvent): void {
    const session = this.session;
    if (!session?.state?.round || session.state.round.round !== round) return;
    if (event.t === 'stroke') {
      session.partials.delete(event.id);
      if (!session.strokes.some((stroke) => stroke.id === event.id)) {
        session.strokes.push(event);
      }
    } else if (event.t === 'undo') {
      session.strokes.pop();
    } else {
      session.strokes = [];
      session.partials.clear();
    }
    this.drawCanvas();
  }

  private applySegment(segment: DrawLiveSegment): void {
    const session = this.session;
    if (!session?.state?.round || session.state.round.round !== segment.round) return;
    if (segment.done) {
      const partial = session.partials.get(segment.id);
      session.partials.delete(segment.id);
      if (partial && !session.strokes.some((stroke) => stroke.id === segment.id)) {
        session.strokes.push(partial);
      }
    } else if (segment.points.length > 0) {
      const existing = session.partials.get(segment.id);
      if (existing) {
        existing.points.push(...segment.points.slice(1));
      } else {
        session.partials.set(segment.id, {
          t: 'stroke',
          id: segment.id,
          color: segment.color,
          width: segment.width,
          points: [...segment.points],
        });
      }
    }
    this.drawCanvas();
  }

  // -------------------------------------------------------------- actions

  private onClick(event: Event): void {
    const button = (event.target as HTMLElement).closest<HTMLElement>(
      '[data-draw-action]',
    );
    if (!button || (button as HTMLButtonElement).disabled) return;
    const action = button.dataset.drawAction;
    this.deps.play('button');
    switch (action) {
      case 'mode-practice':
        if (this.battleActive) {
          this.deps.toast('⚔️ Τελείωσε πρώτα τη μάχη!');
          return;
        }
        this.mode = 'practice';
        this.render(true);
        break;
      case 'mode-battle':
        this.mode = this.session ? 'battle' : 'menu';
        this.render(true);
        break;
      case 'open-profile':
        this.deps.openProfile();
        break;
      case 'practice-new':
        this.practiceCombo = comboFromSeed(
          Math.floor(Math.random() * 2147483647),
          this.practiceDifficulty,
        ).combo;
        this.practiceStrokes = [];
        this.render(true);
        break;
      case 'practice-difficulty':
        this.practiceDifficulty = normalizeDrawDifficulty(
          button.dataset.difficulty,
        );
        this.practiceCombo = comboFromSeed(
          Math.floor(Math.random() * 2147483647),
          this.practiceDifficulty,
        ).combo;
        this.practiceStrokes = [];
        this.render(true);
        break;
      case 'battle-difficulty':
        this.battleDifficulty = normalizeDrawDifficulty(
          button.dataset.difficulty,
        );
        this.render(true);
        break;
      case 'speak': {
        const combo =
          this.mode === 'practice'
            ? this.practiceCombo
            : this.session?.state?.round?.combo ?? this.session?.state?.reveal?.combo;
        if (combo) speakCombo(combo);
        break;
      }
      case 'color':
        this.color = button.dataset.color ?? this.color;
        this.erasing = false;
        this.render(true);
        break;
      case 'width':
        this.brushWidth = Number(button.dataset.width) || this.brushWidth;
        this.erasing = false;
        this.render(true);
        break;
      case 'zoom-in':
        this.zoomStep(1.5);
        break;
      case 'zoom-out':
        this.zoomStep(1 / 1.5);
        break;
      case 'zoom-reset':
        this.resetZoom();
        break;
      case 'eraser':
        this.erasing = !this.erasing;
        this.render(true);
        break;
      case 'undo':
        this.undoStroke();
        break;
      case 'clear':
        this.clearStrokes();
        break;
      case 'done':
        void this.finishRoundEarly();
        break;
      case 'guess': {
        const category = button.dataset.category as DrawCategory;
        const cardId = button.dataset.card ?? '';
        if (category && cardId) void this.guess(category, cardId);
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

  private undoStroke(): void {
    if (this.mode === 'practice') {
      this.practiceStrokes.pop();
    } else if (this.session?.state?.round) {
      this.session.strokes.pop();
      this.session.channel.sendEvent(this.session.state.round.round, { t: 'undo' });
      this.queuePersist({ t: 'undo' });
    }
    this.deps.play('undo');
    this.drawCanvas();
  }

  private clearStrokes(): void {
    if (this.mode === 'practice') {
      this.practiceStrokes = [];
    } else if (this.session?.state?.round) {
      this.session.strokes = [];
      this.session.partials.clear();
      this.session.channel.sendEvent(this.session.state.round.round, { t: 'clear' });
      this.queuePersist({ t: 'clear' });
    }
    this.deps.play('shuffle');
    this.drawCanvas();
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
    const url = drawShareUrl(window.location.href, code);
    const shareData = {
      title: 'Σκίτσο-Μάντεψε — Μάχη',
      text: `Μπες στη μάχη «Σκίτσο-Μάντεψε»! Κωδικός: ${code}`,
      url,
    };
    if (navigator.share) {
      await navigator.share(shareData).catch(() => undefined);
    } else {
      await this.copyText(url, '🔗 Ο σύνδεσμος αντιγράφηκε.');
    }
  }

  // --------------------------------------------------------------- battle

  private async createBattle(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.menuError = '';
    this.render(true);
    try {
      const state = await createDrawBattle(this.battleDifficulty);
      await decorateDrawPlayers(state);
      this.enterBattle(state);
    } catch (error) {
      this.menuError = friendlyError(error);
    } finally {
      this.busy = false;
      this.render(true);
    }
  }

  async joinWithCode(code: string): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.menuError = '';
    this.render(true);
    try {
      const state = await joinDrawBattle(code);
      setPendingDrawCode(null);
      await decorateDrawPlayers(state);
      this.enterBattle(state);
    } catch (error) {
      this.menuError = friendlyError(error);
    } finally {
      this.busy = false;
      this.render(true);
    }
  }

  private async resumeBattle(): Promise<void> {
    const active = activeDrawRef();
    const profile = this.deps.getProfile();
    if (!active || !profile || this.busy) return;
    this.busy = true;
    try {
      const state = await fetchDrawBattleState(active.battleId);
      if (['finished', 'cancelled', 'expired'].includes(state.battle.status)) {
        setActiveDrawRef(null);
        this.menuError = 'Η μάχη δεν είναι πια ενεργή.';
        this.render(true);
        return;
      }
      await decorateDrawPlayers(state);
      this.enterBattle(state);
    } catch (error) {
      this.menuError = friendlyError(error);
      this.render(true);
    } finally {
      this.busy = false;
      this.render(true);
    }
  }

  private enterBattle(state: DrawBattleState): void {
    this.cleanupSession();
    const battleId = state.battle.id;
    const session: DrawSession = {
      battleId,
      state,
      channel: subscribeDrawBattle(battleId, {
        onSegment: (segment) => this.applySegment(segment),
        onEvent: (round, event) => this.applyStrokeEvent(round, event),
        onRefresh: () => void this.refreshBattle(),
      }),
      pollTimer: window.setInterval(() => void this.refreshBattle(), 2500),
      tickerTimer: window.setInterval(() => this.tick(), 250),
      strokeKey: '',
      strokes: [],
      partials: new Map(),
      persistQueue: [],
      persistTimer: null,
      finishSentForRound: 0,
      resultShown: state.battle.status === 'finished',
      lastRevealRound: state.reveal?.round ?? 0,
    };
    this.session = session;
    this.mode = 'battle';
    this.menuError = '';
    const profile = this.deps.getProfile();
    if (profile) {
      setActiveDrawRef({ battleId, code: state.battle.code, profileId: profile.id });
    }
    this.handleState(state);
    this.render(true);
  }

  private cleanupSession(): void {
    const session = this.session;
    if (!session) return;
    session.channel.close();
    window.clearInterval(session.pollTimer);
    window.clearInterval(session.tickerTimer);
    if (session.persistTimer !== null) window.clearTimeout(session.persistTimer);
    this.session = null;
    this.currentStroke = null;
    this.deps.onBattleActiveChange(false);
  }

  private async refreshBattle(): Promise<void> {
    const session = this.session;
    if (!session) return;
    let state: DrawBattleState;
    try {
      state = await fetchDrawBattleState(session.battleId);
    } catch {
      return;
    }
    if (this.session !== session) return;
    await decorateDrawPlayers(state);
    this.mergeKnownPlayers(state);
    this.handleState(state);
    this.render();
  }

  private mergeKnownPlayers(state: DrawBattleState): void {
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

  private handleState(state: DrawBattleState): void {
    const session = this.session;
    const profile = this.deps.getProfile();
    if (!session || !profile) return;
    session.state = state;
    const { battle, round, reveal } = state;
    setActiveDrawRef({ battleId: battle.id, code: battle.code, profileId: profile.id });

    if (battle.status === 'cancelled' || battle.status === 'expired') {
      setActiveDrawRef(null);
      this.cleanupSession();
      this.mode = 'menu';
      this.deps.toast(battle.status === 'expired' ? 'Η μάχη έληξε.' : 'Η μάχη ακυρώθηκε.');
      this.render(true);
      return;
    }

    // New round: reset canvas and load persisted strokes (reconnects).
    if (round && (battle.status === 'countdown' || battle.status === 'playing')) {
      const key = `${battle.id}:${round.round}`;
      if (session.strokeKey !== key) {
        session.strokeKey = key;
        session.strokes = [];
        session.partials.clear();
        session.persistQueue = [];
        this.currentStroke = null;
        const isDrawer = round.drawerProfileId === profile.id;
        if (!isDrawer) {
          void fetchDrawStrokes(battle.id, round.round)
            .then((events) => {
              if (this.session !== session || session.strokeKey !== key) return;
              session.strokes = replayStrokes(events);
              this.drawCanvas();
            })
            .catch(() => undefined);
        }
        if (round.round > 1 || battle.status === 'playing') {
          this.deps.toast(
            isDrawer ? '🎨 Η σειρά σου να ζωγραφίσεις!' : '🔍 Μάντεψε τι ζωγραφίζει!',
          );
          this.deps.play('themeChange');
        }
      }
    }

    if (reveal && reveal.round > session.lastRevealRound) {
      session.lastRevealRound = reveal.round;
      const myPicks = reveal.guesses[profile.id] ?? {};
      const correct = DRAW_CATEGORIES.filter(
        (category) => myPicks[category] === reveal.combo[category],
      ).length;
      if (reveal.drawerProfileId !== profile.id && correct > 0) {
        this.deps.toast(`⭐ Μάντεψες ${correct} από 3!`);
        this.deps.play('match');
        this.deps.vibrate(60);
      }
    }

    if (battle.status === 'finished') {
      setActiveDrawRef(null);
      if (!session.resultShown) {
        session.resultShown = true;
        const myRank = state.players.find(
          (player) => player.profileId === profile.id,
        )?.rank;
        this.deps.play(myRank === 1 ? 'win' : 'lose');
        this.deps.vibrate(myRank === 1 ? [60, 40, 60, 40, 120] : 80);
      }
    }
    this.deps.onBattleActiveChange(this.battleActive);
  }

  private tick(): void {
    this.updateTimerLabel();
    const session = this.session;
    const state = session?.state;
    if (!session || !state?.round) return;
    const { battle, round } = state;
    if (battle.status !== 'countdown' && battle.status !== 'playing') return;
    const now = Date.now();
    // Round start reached: re-render to unlock canvas/options.
    if (
      round.startsAt &&
      now >= Date.parse(round.startsAt) &&
      now - Date.parse(round.startsAt) < 300
    ) {
      this.render(true);
    }
    // Timer over: anyone may finalize (server enforces ends_at + grace).
    if (
      round.status === 'playing' &&
      round.endsAt &&
      now > Date.parse(round.endsAt) + 2200 &&
      session.finishSentForRound !== round.round
    ) {
      session.finishSentForRound = round.round;
      void finishDrawRound(battle.id, round.round)
        .then(async (next) => {
          await decorateDrawPlayers(next);
          this.mergeKnownPlayers(next);
          this.handleState(next);
          session.channel.sendRefresh();
          this.render(true);
        })
        .catch(() => void this.refreshBattle());
    }
  }

  private updateTimerLabel(): void {
    const el = this.root.querySelector<HTMLElement>('[data-draw-timer]');
    const state = this.session?.state;
    if (!el || !state?.round) return;
    const { round } = state;
    if (this.isRevealing(state)) {
      const remaining = countdownSeconds(round.startsAt, Date.now());
      el.textContent = `⏳ ${Math.max(0, Math.ceil(remaining ?? 0))}`;
      return;
    }
    if (round.startsAt && Date.now() < Date.parse(round.startsAt)) {
      const remaining = countdownSeconds(round.startsAt, Date.now());
      el.textContent = `⏳ ${Math.max(0, Math.ceil(remaining ?? 0))}`;
      return;
    }
    const remaining = countdownSeconds(round.endsAt, Date.now());
    const seconds = Math.max(0, Math.ceil(remaining ?? 0));
    el.textContent = `⏱️ ${seconds}`;
    el.classList.toggle('urgent', seconds <= 10 && seconds > 0);
  }

  private async guess(category: DrawCategory, cardId: string): Promise<void> {
    const session = this.session;
    const state = session?.state;
    if (!session || !state?.round || this.busy) return;
    if (
      this.isRevealing(state) ||
      (state.round.startsAt !== null &&
        Date.now() < Date.parse(state.round.startsAt))
    ) {
      this.deps.toast('⏳ Περίμενε να ξεκινήσει ο γύρος!');
      return;
    }
    this.deps.play('pick');
    // Optimistic local pick so the chip highlights immediately.
    state.round.myGuesses[category] = cardId;
    this.render(true);
    try {
      const next = await submitDrawGuess(
        state.battle.id,
        state.round.round,
        category,
        cardId,
      );
      await decorateDrawPlayers(next);
      this.mergeKnownPlayers(next);
      this.handleState(next);
      this.render();
    } catch (error) {
      this.menuError = friendlyError(error);
      await this.refreshBattle();
      this.render(true);
    }
  }

  private async finishRoundEarly(): Promise<void> {
    const session = this.session;
    const state = session?.state;
    if (!session || !state?.round || this.busy) return;
    await this.flushPersist();
    try {
      const next = await finishDrawRound(state.battle.id, state.round.round);
      await decorateDrawPlayers(next);
      this.mergeKnownPlayers(next);
      this.handleState(next);
      session.channel.sendRefresh();
      this.render(true);
    } catch (error) {
      this.menuError = friendlyError(error);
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
      const state = await setDrawReady(session.battleId, !(me?.ready ?? false));
      await decorateDrawPlayers(state);
      this.mergeKnownPlayers(state);
      this.handleState(state);
      session.channel.sendRefresh();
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
      await this.flushPersist();
      await leaveDrawBattle(session.battleId);
      session.channel.sendRefresh();
    } catch {
      // Leaving locally regardless; the server expires stale battles.
    } finally {
      this.busy = false;
    }
    setActiveDrawRef(null);
    this.cleanupSession();
    this.mode = 'menu';
    this.render(true);
  }

  private async rematch(): Promise<void> {
    const session = this.session;
    if (!session || this.busy) return;
    this.busy = true;
    try {
      const state = await rematchDrawBattle(session.battleId);
      await decorateDrawPlayers(state);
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
export function bindDrawJoinForm(root: HTMLElement, game: DrawGame): void {
  root.addEventListener('submit', (event) => {
    const form = (event.target as HTMLElement).closest('[data-draw-join-form]');
    if (!form) return;
    event.preventDefault();
    const code = normalizeCode(
      String(new FormData(form as HTMLFormElement).get('code') ?? ''),
    );
    if (code) void game.joinWithCode(code);
  });
}
