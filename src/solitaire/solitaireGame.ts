import { animate } from 'motion/mini';
import { DUR, EASE, reducedMotion } from '../anim';
import type { SoundEffect } from '../audio';
import { endCardHtml, solitaireStars } from '../endCard';
import { emptySolitaireBests, type SolitaireBests } from '../gameHome';
import { stopSpeaking } from '../speech';
import {
  activeSolitaireRef,
  createSolitaireBattle,
  fetchSolitaireBattleState,
  finishSolitaireBattle,
  joinSolitaireBattle,
  leaveSolitaireBattle,
  pendingSolitaireCode,
  rankSolitairePlayers,
  rematchSolitaireBattle,
  reportSolitaireProgress,
  setActiveSolitaireRef,
  setPendingSolitaireCode,
  setSolitaireReady,
  solitaireShareUrl,
  subscribeSolitaireBattle,
} from '../cloud/solitaireBattle';
import { friendlyError, isCloudConfigured } from '../cloud/client';
import type { GameScoreSubmission } from '../cloud/gameScores';
import { countdownSeconds, escapeHtml, medalForRank, normalizeCode } from '../cloud/helpers';
import type { Profile, SolitaireBattleState } from '../cloud/types';
import {
  RANK_LABELS,
  SOLITAIRE_DIFFICULTIES,
  SUIT_SYMBOLS,
  autoFinishStep,
  autoToFoundation,
  canAutoFinish,
  canPlaceOnFoundation,
  canPlaceOnTableau,
  createSolitaireGame,
  drawStock,
  findHint,
  foundationCount,
  isMovableSequence,
  isRed,
  isSolitaireDifficulty,
  isStuck,
  solitaireDifficultyConfig,
  solitaireSignature,
  tryMove,
  undoSolitaire,
  type Card,
  type PileRef,
  type SolitaireDifficulty,
  type SolitaireState,
} from './engine';

export interface SolitaireGameDeps {
  getProfile(): Profile | null;
  openProfile(): void;
  toast(message: string): void;
  play(effect: SoundEffect): void;
  vibrate(pattern: number | number[]): void;
  onBattleActiveChange(active: boolean): void;
  onGameScore?(submission: GameScoreSubmission): void;
  goHome(): void;
}

type SolitaireMode = 'setup' | 'solo' | 'menu' | 'battle';
export type SolitaireTheme = 'felt' | 'christmas' | 'knit' | 'cabin';
export type SolitaireBack = 'red' | 'blue' | 'green';

export const SOLITAIRE_THEMES: Array<{ id: SolitaireTheme; icon: string; label: string }> = [
  { id: 'felt', icon: '🟢', label: 'Πράσινη τσόχα' },
  { id: 'christmas', icon: '🎄', label: 'Χριστουγεννιάτικο σαλόνι' },
  { id: 'knit', icon: '🧶', label: 'Κόκκινο πλεκτό' },
  { id: 'cabin', icon: '🏔️', label: 'Χειμωνιάτικη καλύβα' },
];

export const SOLITAIRE_BACKS: Array<{ id: SolitaireBack; icon: string; label: string }> = [
  { id: 'red', icon: '🟥', label: 'Κόκκινη πλάτη' },
  { id: 'blue', icon: '🟦', label: 'Μπλε πλάτη' },
  { id: 'green', icon: '🟩', label: 'Πράσινη πλάτη' },
];

interface SolitaireSession {
  battleId: string;
  state: SolitaireBattleState | null;
  unsubscribe: () => void;
  pollTimer: number;
  countdownTimer: number | null;
  boardKey: string;
  board: SolitaireState | null;
  unlocked: boolean;
  resultShown: boolean;
  reportChain: Promise<void>;
  finishedReported: boolean;
}

interface Selection {
  from: PileRef;
  cardIndex: number;
}

interface DragState {
  from: PileRef;
  cardIndex: number;
  pointerId: number;
  startX: number;
  startY: number;
  dragging: boolean;
  clone: HTMLElement | null;
  target: PileRef | null;
  targetLegal: boolean;
}

const DIFFICULTY_KEY = 'triades-solitaire-difficulty-v1';
const BEST_KEY = 'triades-solitaire-best-v1';
const LOOK_KEY = 'triades-solitaire-look-v1';
const SLOT_COLORS = ['#2f9e6e', '#e8590c', '#1971c2', '#a61e4d'];

/** AI-generated theme/back artwork (public/solitaire, precached). */
function solitaireAsset(name: string): string {
  return `${import.meta.env.BASE_URL}solitaire/${name}.webp`;
}

/**
 * Classic pip arrangements for ranks 2–10 as [x%, y%] centres in the
 * card's inner field. Bottom-half pips render rotated, like real cards.
 */
const PIP_LAYOUTS: Record<number, Array<[number, number]>> = {
  2: [[50, 16], [50, 84]],
  3: [[50, 16], [50, 50], [50, 84]],
  4: [[28, 16], [72, 16], [28, 84], [72, 84]],
  5: [[28, 16], [72, 16], [50, 50], [28, 84], [72, 84]],
  6: [[28, 16], [72, 16], [28, 50], [72, 50], [28, 84], [72, 84]],
  7: [[28, 14], [72, 14], [50, 32], [28, 50], [72, 50], [28, 86], [72, 86]],
  8: [[28, 14], [72, 14], [50, 32], [28, 50], [72, 50], [50, 68], [28, 86], [72, 86]],
  9: [[28, 14], [72, 14], [28, 38], [72, 38], [50, 50], [28, 62], [72, 62], [28, 86], [72, 86]],
  10: [[28, 13], [72, 13], [50, 26], [28, 38], [72, 38], [28, 62], [72, 62], [50, 74], [28, 87], [72, 87]],
};

function storedDifficulty(): SolitaireDifficulty {
  try {
    const value = localStorage.getItem(DIFFICULTY_KEY);
    return isSolitaireDifficulty(value) ? value : 'kids';
  } catch {
    return 'kids';
  }
}

function storeDifficulty(difficulty: SolitaireDifficulty): void {
  try {
    localStorage.setItem(DIFFICULTY_KEY, difficulty);
  } catch {
    // Storage unavailable; difficulty still applies this session.
  }
}

function storedLook(): { theme: SolitaireTheme; back: SolitaireBack } {
  try {
    const raw = localStorage.getItem(LOOK_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { theme?: string; back?: string };
      const theme = SOLITAIRE_THEMES.some((t) => t.id === parsed.theme)
        ? (parsed.theme as SolitaireTheme)
        : 'felt';
      const back = SOLITAIRE_BACKS.some((b) => b.id === parsed.back)
        ? (parsed.back as SolitaireBack)
        : 'red';
      return { theme, back };
    }
  } catch {
    // fall through
  }
  return { theme: 'felt', back: 'red' };
}

/** Solo bests per profile + difficulty on this device (guest included). */
export function loadSolitaireBests(profileId: string | null): SolitaireBests {
  const bests = emptySolitaireBests();
  try {
    const raw = localStorage.getItem(BEST_KEY);
    if (!raw) return bests;
    const all = JSON.parse(raw) as Record<string, Partial<SolitaireBests>>;
    const entry = all[profileId ?? 'guest'];
    if (!entry) return bests;
    for (const difficulty of ['kids', 'family', 'hard'] as const) {
      const value = entry[difficulty];
      if (value) {
        bests[difficulty] = {
          bestScore: Math.max(0, Math.round(value.bestScore ?? 0) || 0),
          games: Math.max(0, Math.round(value.games ?? 0) || 0),
          wins: Math.max(0, Math.round(value.wins ?? 0) || 0),
          bestTimeMs:
            typeof value.bestTimeMs === 'number' && value.bestTimeMs > 0
              ? value.bestTimeMs
              : null,
        };
      }
    }
    return bests;
  } catch {
    return bests;
  }
}

function saveSolitaireBests(profileId: string | null, bests: SolitaireBests): void {
  try {
    const raw = localStorage.getItem(BEST_KEY);
    const all = raw ? (JSON.parse(raw) as Record<string, SolitaireBests>) : {};
    all[profileId ?? 'guest'] = bests;
    localStorage.setItem(BEST_KEY, JSON.stringify(all));
  } catch {
    // Storage unavailable; bests still show for this session.
  }
}

function formatTime(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(totalSeconds / 60)}:${String(totalSeconds % 60).padStart(2, '0')}`;
}

function randomSeed(): number {
  return Math.floor(Math.random() * 2147483647);
}

function pileKey(ref: PileRef): string {
  return ref.kind === 'waste' ? 'waste' : `${ref.kind}-${ref.index}`;
}

function parsePileKey(key: string): PileRef | null {
  if (key === 'waste') return { kind: 'waste' };
  const match = /^(foundation|tableau)-(\d)$/.exec(key);
  if (!match) return null;
  return { kind: match[1] as 'foundation' | 'tableau', index: Number(match[2]) };
}

/**
 * «🃏 Πασιέντζα» — Klondike with finger drag, tap-to-select and
 * double-tap-to-foundation. Solo works for guests/offline (kids deals
 * are guaranteed solvable); battles give everyone the same seeded
 * deal and rank winner-first, then foundation cards, then score.
 */
export class SolitaireGame {
  private mode: SolitaireMode = 'setup';
  private visible = false;
  private profileWatchTimer: number | null = null;
  private lastProfileId: string | null = null;
  private renderKey = '';

  private soloDifficulty: SolitaireDifficulty = storedDifficulty();
  private battleDifficulty: SolitaireDifficulty = storedDifficulty();
  private theme: SolitaireTheme = storedLook().theme;
  private back: SolitaireBack = storedLook().back;
  private solo: SolitaireState = createSolitaireGame(this.soloDifficulty, randomSeed());
  private soloStarted = false;
  private soloSaved = false;
  private soloNewRecord = false;
  private soloFinished = false;
  private soloStartedAt: number | null = null;
  private soloElapsedMs = 0;
  private timerInterval: number | null = null;
  private bests: SolitaireBests;

  private selected: Selection | null = null;
  private drag: DragState | null = null;
  private lastTap: { key: string; at: number } | null = null;
  private hintUntil = 0;
  private hintFrom: Selection | null = null;
  private hintTo: PileRef | null = null;
  private hintDraw = false;
  private hintTimer: number | null = null;
  private autoFinishing = false;
  private autoFinishTimer: number | null = null;
  private stuckDismissedFor = '';
  /** One-shot motion consumed by the next render (never blocks input). */
  private dealPending = false;
  private celebratePending = false;
  private pendingFlight: { from: DOMRect; toKey: string } | null = null;
  private prevFaceUp = new Set<string>();

  private session: SolitaireSession | null = null;
  private menuError = '';
  private busy = false;

  constructor(
    private readonly root: HTMLElement,
    private readonly deps: SolitaireGameDeps,
  ) {
    this.bests = loadSolitaireBests(deps.getProfile()?.id ?? null);
    this.root.addEventListener('click', (event) => this.onClick(event));
    this.root.addEventListener('pointerdown', (event) => this.onPointerDown(event));
    window.addEventListener('pointermove', (event) => this.onPointerMove(event), {
      passive: false,
    });
    window.addEventListener('pointerup', (event) => this.onPointerUp(event));
    window.addEventListener('pointercancel', (event) => this.onPointerCancel(event));
    this.render(true);
  }

  get battleActive(): boolean {
    const status = this.session?.state?.battle.status;
    return status === 'countdown' || status === 'playing';
  }

  /** Actual gameplay (not setup/menu/lobby/result): music gate. */
  get isPlaying(): boolean {
    if (this.mode === 'solo') return this.solo.status === 'playing' && !this.soloFinished;
    return this.mode === 'battle' && this.battleActive;
  }

  show(): void {
    this.visible = true;
    this.lastProfileId = this.deps.getProfile()?.id ?? null;
    this.bests = loadSolitaireBests(this.lastProfileId);
    if (this.profileWatchTimer === null) {
      this.profileWatchTimer = window.setInterval(() => this.watchProfile(), 1000);
    }
    this.startTimerTicker();
    void this.maybeAutoJoin();
    this.render(true);
  }

  hide(): void {
    this.visible = false;
    stopSpeaking();
    this.cancelDrag();
    this.selected = null;
    this.clearHint();
    this.stopAutoFinish();
    if (this.profileWatchTimer !== null) {
      window.clearInterval(this.profileWatchTimer);
      this.profileWatchTimer = null;
    }
    if (this.timerInterval !== null) {
      window.clearInterval(this.timerInterval);
      this.timerInterval = null;
    }
    // Pause the solo clock while hidden.
    if (this.soloStartedAt !== null) {
      this.soloElapsedMs += Date.now() - this.soloStartedAt;
      this.soloStartedAt = null;
    }
  }

  openSolo(): void {
    if (this.battleActive) {
      this.deps.toast('⚔️ Τελείωσε πρώτα τη μάχη!');
      return;
    }
    this.mode = 'setup';
    this.render(true);
  }

  openBattle(): void {
    this.mode = this.session ? 'battle' : 'menu';
    this.render(true);
  }

  handlePendingCode(code: string): void {
    setPendingSolitaireCode(code);
    this.mode = 'menu';
    void this.maybeAutoJoin();
    this.render(true);
  }

  private watchProfile(): void {
    const profileId = this.deps.getProfile()?.id ?? null;
    if (profileId === this.lastProfileId) return;
    this.lastProfileId = profileId;
    this.bests = loadSolitaireBests(profileId);
    if (this.mode === 'menu') void this.maybeAutoJoin();
    this.render(true);
  }

  private async maybeAutoJoin(): Promise<void> {
    const profile = this.deps.getProfile();
    const pending = pendingSolitaireCode();
    if (!profile || !pending || this.session || this.busy) return;
    this.busy = true;
    try {
      const state = await joinSolitaireBattle(pending);
      setPendingSolitaireCode(null);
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

  private startTimerTicker(): void {
    if (this.timerInterval !== null) return;
    this.timerInterval = window.setInterval(() => {
      const soloEl = this.root.querySelector('[data-sol-timer]');
      if (soloEl && this.mode === 'solo') {
        soloEl.textContent = `⏱️ ${formatTime(this.currentSoloElapsed())}`;
      }
      const battle = this.session?.state?.battle;
      const battleEl = this.root.querySelector('[data-sol-battle-timer]');
      if (battleEl && battle?.startsAt && this.mode === 'battle') {
        battleEl.textContent = `⏱️ ${formatTime(Math.max(0, Date.now() - Date.parse(battle.startsAt)))}`;
      }
    }, 500);
  }

  private currentSoloElapsed(): number {
    return (
      this.soloElapsedMs +
      (this.soloStartedAt !== null ? Date.now() - this.soloStartedAt : 0)
    );
  }

  // ------------------------------------------------------------ rendering

  private render(force = false): void {
    if (this.drag?.dragging && !force) return;
    const profile = this.deps.getProfile();
    const key = this.computeRenderKey(profile);
    if (!force && key === this.renderKey) return;
    this.renderKey = key;
    let body = '';
    if (this.mode === 'setup') body = this.setupHtml();
    else if (this.mode === 'solo') body = this.soloHtml();
    else if (this.mode === 'menu') body = this.menuHtml(profile);
    else body = this.battleHtml(profile);
    const scrollable =
      this.mode === 'setup' ||
      this.mode === 'menu' ||
      (this.mode === 'battle' &&
        this.session?.state?.battle.status !== 'countdown' &&
        this.session?.state?.battle.status !== 'playing');
    this.root.classList.toggle('sol-scroll', scrollable);
    this.root.innerHTML = body;
    this.fitTableauOverlap();
    this.consumeCardMotion();
  }

  /**
   * Card motion after a render: deal stagger, flip reveals, flights to
   * a pile and the win celebration. Transform/opacity only, WAAPI via
   * motion/mini with the central easing tokens; input is never blocked
   * and everything is skipped under prefers-reduced-motion.
   */
  private consumeCardMotion(): void {
    const board = this.root.querySelector<HTMLElement>('.sol-board');
    const state =
      this.mode === 'solo' ? this.solo : this.mode === 'battle' ? this.session?.board : null;
    if (!board || !state) {
      this.dealPending = false;
      this.pendingFlight = null;
      this.celebratePending = false;
      return;
    }
    const reduced = reducedMotion();

    // Flip: tableau cards that just turned face-up.
    const faceUpNow = new Set<string>();
    state.tableau.forEach((col, index) => {
      col.forEach((card, i) => {
        if (!card.faceUp) return;
        const id = `${card.suit}-${card.rank}`;
        faceUpNow.add(id);
        if (!reduced && !this.dealPending && this.prevFaceUp.size > 0 && !this.prevFaceUp.has(id)) {
          const el = board.querySelector<HTMLElement>(
            `[data-sol-card="tableau-${index}:${i}"]`,
          );
          if (el) {
            animate(
              el,
              { transform: ['rotateY(88deg) scale(1.04)', 'rotateY(0deg) scale(1)'] },
              { duration: DUR.base / 1000, ease: [...EASE.pop] },
            );
          }
        }
      });
    });
    this.prevFaceUp = faceUpNow;

    // Deal: tableau cards fly from the stock, staggered by column.
    if (this.dealPending) {
      this.dealPending = false;
      if (!reduced) {
        const stock = board.querySelector<HTMLElement>('[data-sol-pile="stock"]');
        const stockRect = stock?.getBoundingClientRect();
        if (stockRect) {
          board
            .querySelectorAll<HTMLElement>('.sol-column .sol-card')
            .forEach((el, order) => {
              const rect = el.getBoundingClientRect();
              const dx = stockRect.left - rect.left;
              const dy = stockRect.top - rect.top;
              animate(
                el,
                {
                  transform: [
                    `translate(${dx}px, ${dy}px) rotate(-6deg) scale(0.92)`,
                    'translate(0px, 0px) rotate(0deg) scale(1)',
                  ],
                  opacity: [0.4, 1],
                },
                {
                  duration: DUR.slow / 1000,
                  delay: Math.min(order, 27) * 0.018,
                  ease: [...EASE.smooth],
                },
              );
            });
        }
      }
    }

    // Flight: the moved card(s) glide from their previous position.
    if (this.pendingFlight) {
      const flight = this.pendingFlight;
      this.pendingFlight = null;
      if (!reduced) {
        const pile = board.querySelector<HTMLElement>(`[data-sol-pile="${flight.toKey}"]`);
        const cards = pile?.querySelectorAll<HTMLElement>('.sol-card');
        const target = cards?.[cards.length - 1];
        if (target) {
          const rect = target.getBoundingClientRect();
          const dx = flight.from.left - rect.left;
          const dy = flight.from.top - rect.top;
          if (Math.hypot(dx, dy) > 4) {
            target.style.zIndex = '60';
            const anim = animate(
              target,
              {
                transform: [
                  `translate(${dx}px, ${dy}px) scale(1.05)`,
                  'translate(0px, 0px) scale(1)',
                ],
              },
              { duration: DUR.base / 1000, ease: [...EASE.smooth] },
            );
            void anim.then(() => {
              target.style.zIndex = '';
            }).catch(() => undefined);
          }
        }
      }
    }

    // Win celebration: foundation cards bounce + confetti rain.
    if (this.celebratePending) {
      this.celebratePending = false;
      if (!reduced) this.celebrate(board);
    }
  }

  private celebrate(board: HTMLElement): void {
    board
      .querySelectorAll<HTMLElement>('.sol-foundation .sol-card')
      .forEach((el, i) => {
        animate(
          el,
          {
            transform: [
              'translateY(0px) rotate(0deg)',
              'translateY(-16px) rotate(-4deg)',
              'translateY(0px) rotate(3deg)',
              'translateY(-8px) rotate(0deg)',
              'translateY(0px) rotate(0deg)',
            ],
          },
          { duration: 0.9, delay: i * 0.12, ease: [...EASE.pop] },
        );
      });
    const colors = ['#ffd43b', '#ff6b6b', '#4dabf7', '#69db7c', '#da77f2', '#ffa94d'];
    const layer = document.createElement('div');
    layer.className = 'sol-confetti';
    layer.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < 42; i++) {
      const piece = document.createElement('span');
      piece.style.left = `${Math.random() * 100}%`;
      piece.style.background = colors[i % colors.length] as string;
      piece.style.animationDelay = `${Math.random() * 0.5}s`;
      piece.style.animationDuration = `${1.4 + Math.random() * 0.9}s`;
      if (i % 3 === 0) piece.style.borderRadius = '50%';
      layer.appendChild(piece);
    }
    board.appendChild(layer);
    window.setTimeout(() => layer.remove(), 3200);
  }

  /** Compress column overlap so tall columns fit the available height. */
  private fitTableauOverlap(): void {
    const board = this.root.querySelector<HTMLElement>('.sol-board');
    const tableau = this.root.querySelector<HTMLElement>('.sol-tableau');
    if (!board || !tableau) return;
    const cols = [...tableau.querySelectorAll<HTMLElement>('.sol-column')];
    const maxCards = Math.max(1, ...cols.map((c) => c.children.length));
    const cardEl = tableau.querySelector<HTMLElement>('.sol-card');
    const availH = tableau.clientHeight;
    if (!cardEl || availH <= 0) return;
    const cardH = cardEl.offsetHeight;
    let overlap = 26;
    if (maxCards > 1) {
      overlap = Math.min(26, Math.max(11, Math.floor((availH - cardH) / (maxCards - 1))));
    }
    board.style.setProperty('--sol-overlap', `${overlap}px`);
  }

  private computeRenderKey(profile: Profile | null): string {
    const base = [
      this.mode,
      profile?.id ?? '',
      this.busy,
      this.menuError,
      this.theme,
      this.back,
      this.soloDifficulty,
      this.battleDifficulty,
      this.selected ? `${pileKey(this.selected.from)}:${this.selected.cardIndex}` : '',
      this.hintUntil > Date.now() ? 'hint' : '',
      this.autoFinishing ? 'autofin' : '',
    ].join('|');
    if (this.mode === 'setup') {
      return `${base}|${this.soloStarted}|${this.solo.difficulty}|${this.solo.status}|${this.bests[this.soloDifficulty].bestScore}`;
    }
    if (this.mode === 'solo') {
      return `${base}|${solitaireSignature(this.solo)}|${this.soloFinished}|${this.soloNewRecord}|${this.stuckDismissedFor}`;
    }
    if (this.mode === 'menu') {
      return `${base}|${pendingSolitaireCode()}|${activeSolitaireRef()?.battleId ?? ''}`;
    }
    const session = this.session;
    const state = session?.state;
    if (!session || !state) return `${base}|loading`;
    return [
      base,
      state.battle.id,
      state.battle.status,
      state.battle.difficulty,
      session.unlocked ? 'unlocked' : 'locked',
      state.players
        .map(
          (p) =>
            `${p.profileId}:${p.status}:${p.ready}:${p.score}:${p.foundationCount}:${p.rank ?? ''}:${p.displayName ?? ''}`,
        )
        .join(','),
      session.board ? solitaireSignature(session.board) : 'noboard',
    ].join('|');
  }

  private difficultyChipsHtml(selected: SolitaireDifficulty, action: string): string {
    return `<div class="sol-chips" role="group" aria-label="Δυσκολία">
      ${SOLITAIRE_DIFFICULTIES.map(
        (d) => `<button type="button"
          class="sol-chip${d.id === selected ? ' active' : ''}"
          data-sol-action="${action}" data-difficulty="${d.id}"
          aria-pressed="${d.id === selected}">${d.icon} ${d.label}</button>`,
      ).join('')}
    </div>`;
  }

  private lookChipsHtml(): string {
    return `
      <p class="sol-note sol-look-label">🎨 Φόντο</p>
      <div class="sol-chips" role="group" aria-label="Φόντο">
        ${SOLITAIRE_THEMES.map(
          (t) => `<button type="button"
            class="sol-chip sol-theme-chip sol-theme-chip-${t.id}${t.id === this.theme ? ' active' : ''}"
            data-sol-action="theme" data-theme="${t.id}"
            aria-pressed="${t.id === this.theme}">${t.icon} ${t.label}</button>`,
        ).join('')}
      </div>
      <p class="sol-note sol-look-label">🃏 Πλάτη φύλλων</p>
      <div class="sol-chips" role="group" aria-label="Πλάτη φύλλων">
        ${SOLITAIRE_BACKS.map(
          (b) => `<button type="button"
            class="sol-chip${b.id === this.back ? ' active' : ''}"
            data-sol-action="back" data-back="${b.id}"
            aria-pressed="${b.id === this.back}">${b.icon} ${b.label}</button>`,
        ).join('')}
      </div>`;
  }

  private setupHtml(): string {
    const config = solitaireDifficultyConfig(this.soloDifficulty);
    const best = this.bests[this.soloDifficulty];
    const canContinue =
      this.soloStarted &&
      this.solo.difficulty === this.soloDifficulty &&
      this.solo.status === 'playing' &&
      !this.soloFinished &&
      this.solo.moves > 0;
    return `
      <p class="sol-prompt">🃏 Διάλεξε δυσκολία!</p>
      ${this.difficultyChipsHtml(this.soloDifficulty, 'solo-difficulty')}
      <p class="sol-note">${config.icon} ${config.label}: ${config.note}</p>
      ${best.games > 0 ? `<p class="sol-note">🏆 Ρεκόρ: <strong>${best.bestScore}</strong> · ${best.wins}/${best.games} νίκες</p>` : ''}
      <div class="sol-controls">
        <button type="button" class="sol-big-btn primary sol-play-btn" data-sol-action="solo-play">
          ▶️ ${canContinue ? 'Συνέχεια' : 'Παίξε'}
        </button>
      </div>
      ${this.lookChipsHtml()}`;
  }

  private cardFaceHtml(card: Card): string {
    const rank = RANK_LABELS[card.rank - 1] as string;
    const suit = SUIT_SYMBOLS[card.suit] as string;
    let center: string;
    if (card.rank === 1) {
      center = `<span class="sol-ace"><span class="sol-ace-ring"></span><span class="sol-ace-suit">${suit}</span></span>`;
    } else if (card.rank >= 11) {
      center = this.royalHtml(card, rank, suit);
    } else {
      const pips = (PIP_LAYOUTS[card.rank] ?? [])
        .map(
          ([x, y]) =>
            `<span class="sol-pip${y > 55 ? ' flip' : ''}" style="left:${x}%;top:${y}%">${suit}</span>`,
        )
        .join('');
      center = `<span class="sol-pips" aria-hidden="true">${pips}</span>`;
    }
    return `
      <span class="sol-card-inner" aria-hidden="true"></span>
      <span class="sol-corner"><b>${rank}</b><i>${suit}</i></span>
      ${center}
      <span class="sol-corner sol-corner-bottom"><b>${rank}</b><i>${suit}</i></span>`;
  }

  /** Original geometric royal motif for J/Q/K (no copied card art). */
  private royalHtml(card: Card, rank: string, suit: string): string {
    const gold = '#c99700';
    const accent = isRed(card) ? '#d61f2c' : '#1b3a5c';
    const crown =
      card.rank === 13
        ? `<path d="M14 30 L20 14 L30 24 L40 10 L50 24 L60 14 L66 30 Z" fill="${gold}" stroke="#8a6500" stroke-width="1.5"/><circle cx="20" cy="12" r="3" fill="${accent}"/><circle cx="40" cy="8" r="3.4" fill="${accent}"/><circle cx="60" cy="12" r="3" fill="${accent}"/>`
        : card.rank === 12
          ? `<path d="M16 30 Q40 6 64 30 L58 34 Q40 20 22 34 Z" fill="${gold}" stroke="#8a6500" stroke-width="1.5"/><circle cx="40" cy="14" r="4" fill="${accent}"/><circle cx="24" cy="24" r="2.6" fill="${accent}"/><circle cx="56" cy="24" r="2.6" fill="${accent}"/>`
          : `<path d="M18 32 L30 16 L40 26 L50 16 L62 32 Z" fill="${gold}" stroke="#8a6500" stroke-width="1.5"/><circle cx="40" cy="22" r="3" fill="${accent}"/>`;
    return `<span class="sol-royal" aria-hidden="true">
      <svg viewBox="0 0 80 96" class="sol-royal-art" focusable="false">
        <rect x="6" y="4" width="68" height="88" rx="7" fill="${accent}" opacity="0.10"/>
        <rect x="6" y="4" width="68" height="88" rx="7" fill="none" stroke="${gold}" stroke-width="1.6"/>
        ${crown}
        <path d="M22 92 Q24 58 40 54 Q56 58 58 92 Z" fill="${accent}" opacity="0.85"/>
        <path d="M40 54 L32 92 M40 54 L48 92" stroke="${gold}" stroke-width="2" fill="none"/>
        <circle cx="40" cy="44" r="9" fill="#f6d7b0" stroke="#c99700" stroke-width="1.2"/>
      </svg>
      <span class="sol-royal-rank">${rank}<i>${suit}</i></span>
    </span>`;
  }

  private cardHtml(
    card: Card,
    pile: PileRef,
    index: number,
    interactive: boolean,
    extraClass = '',
  ): string {
    const selected =
      this.selected !== null &&
      pileKey(this.selected.from) === pileKey(pile) &&
      index >= this.selected.cardIndex;
    const hinted =
      this.hintUntil > Date.now() &&
      this.hintFrom !== null &&
      pileKey(this.hintFrom.from) === pileKey(pile) &&
      index >= this.hintFrom.cardIndex;
    const classes = [
      'sol-card',
      card.faceUp ? (isRed(card) ? 'red' : 'black') : `face-down back-${this.back}`,
      selected ? 'selected' : '',
      hinted ? 'hinted' : '',
      extraClass,
    ]
      .filter(Boolean)
      .join(' ');
    const label = card.faceUp
      ? `${RANK_LABELS[card.rank - 1]} ${SUIT_SYMBOLS[card.suit]}`
      : 'Κλειστό φύλλο';
    return `<div class="${classes}" style="--i:${index}" role="button"
      aria-label="${label}"
      data-sol-card="${pileKey(pile)}:${index}"
      ${interactive ? '' : 'data-sol-locked="1"'}>${
        card.faceUp ? this.cardFaceHtml(card) : '<span class="sol-back-art" aria-hidden="true">✦</span>'
      }</div>`;
  }

  private boardHtml(state: SolitaireState, interactive: boolean, overlay = ''): string {
    const stockTop = state.stock[state.stock.length - 1];
    const wasteCards = state.waste.slice(-3);
    const wasteStart = state.waste.length - wasteCards.length;
    const hintStock = this.hintUntil > Date.now() && this.hintDraw;
    const hintTargetKey =
      this.hintUntil > Date.now() && this.hintTo ? pileKey(this.hintTo) : '';

    const stockHtml = `
      <div class="sol-slot sol-stock${hintStock ? ' hinted' : ''}" data-sol-pile="stock"
        role="button" aria-label="Τράπουλα, ${state.stock.length} φύλλα">
        ${
          stockTop
            ? `<div class="sol-card face-down back-${this.back}"><span class="sol-back-art" aria-hidden="true">✦</span></div>
               <span class="sol-stock-count">${state.stock.length}</span>`
            : state.waste.length > 0
              ? '<span class="sol-slot-icon" aria-hidden="true">↻</span>'
              : '<span class="sol-slot-icon" aria-hidden="true">🃏</span>'
        }
      </div>`;
    const wasteHtml = `
      <div class="sol-slot sol-waste" data-sol-pile="waste" aria-label="Ανοιχτά φύλλα">
        ${wasteCards
          .map((card, i) =>
            this.cardHtml(card, { kind: 'waste' }, wasteStart + i, interactive, `waste-${i}`),
          )
          .join('')}
      </div>`;
    const foundationsHtml = state.foundations
      .map((pile, suit) => {
        const top = pile[pile.length - 1];
        const key = `foundation-${suit}`;
        return `<div class="sol-slot sol-foundation${hintTargetKey === key ? ' hinted' : ''}"
          data-sol-pile="${key}" aria-label="Βάση ${SUIT_SYMBOLS[suit]}, ${pile.length} φύλλα">
          ${
            top
              ? this.cardHtml(top, { kind: 'foundation', index: suit }, pile.length - 1, interactive)
              : `<span class="sol-slot-icon sol-foundation-suit ${suit === 1 || suit === 2 ? 'red' : ''}" aria-hidden="true">${SUIT_SYMBOLS[suit]}</span>`
          }
        </div>`;
      })
      .join('');
    const tableauHtml = state.tableau
      .map((col, index) => {
        const key = `tableau-${index}`;
        return `<div class="sol-column${hintTargetKey === key ? ' hinted' : ''}"
          data-sol-pile="${key}" aria-label="Στήλη ${index + 1}">
          ${col.length === 0 ? '<div class="sol-slot sol-empty-col"><span class="sol-slot-icon" aria-hidden="true">👑</span></div>' : ''}
          ${col
            .map((card, i) => this.cardHtml(card, { kind: 'tableau', index }, i, interactive))
            .join('')}
        </div>`;
      })
      .join('');

    return `
      <div class="sol-board sol-theme-${this.theme}"
        style="--sol-bg:url('${solitaireAsset(`bg-${this.theme}`)}');--sol-back-img:url('${solitaireAsset(`back-${this.back}`)}')">
        <div class="sol-scene" aria-hidden="true"></div>
        <div class="sol-toprow">
          ${stockHtml}
          ${wasteHtml}
          ${foundationsHtml}
        </div>
        <div class="sol-tableau">${tableauHtml}</div>
        ${overlay}
      </div>`;
  }

  private boosterBarHtml(state: SolitaireState, battle: boolean): string {
    const undos =
      state.undosLeft < 0 ? '∞' : String(state.undosLeft);
    const canUndo = state.undosLeft !== 0 && state.history.length > 0;
    return `
      <div class="sol-boosters" role="group" aria-label="Βοηθήματα">
        <button type="button" class="sol-booster" data-sol-action="hint"
          aria-label="Υπόδειξη"><span aria-hidden="true">💡</span><small>Υπόδειξη</small></button>
        <button type="button" class="sol-booster" data-sol-action="undo"
          aria-label="Αναίρεση, απομένουν ${undos}" ${canUndo ? '' : 'disabled'}>
          <span aria-hidden="true">↩️</span><small>Αναίρεση ${undos}</small></button>
        ${
          canAutoFinish(state) && !this.autoFinishing
            ? `<button type="button" class="sol-booster sol-booster-auto" data-sol-action="auto-finish"
                aria-label="Αυτόματο τέλος"><span aria-hidden="true">✨</span><small>Τέλος!</small></button>`
            : ''
        }
        ${
          battle
            ? `<button type="button" class="sol-booster" data-sol-action="battle-finish"
                aria-label="Τέλος για μένα"><span aria-hidden="true">🏁</span><small>Τέλος</small></button>
               <button type="button" class="sol-booster" data-sol-action="leave"
                aria-label="Αποχώρηση"><span aria-hidden="true">🚪</span><small>Έξοδος</small></button>`
            : `<button type="button" class="sol-booster" data-sol-action="solo-new"
                aria-label="Νέο παιχνίδι"><span aria-hidden="true">↻</span><small>Νέο</small></button>`
        }
      </div>`;
  }

  private stuckBannerHtml(state: SolitaireState, battle: boolean): string {
    if (state.status !== 'playing' || this.autoFinishing) return '';
    const signature = solitaireSignature(state);
    if (this.stuckDismissedFor === signature) return '';
    if (!isStuck(state)) return '';
    return `<div class="sol-stuck" role="alert">
      <span>😬 Δεν υπάρχουν άλλες κινήσεις!</span>
      <button type="button" class="sol-stuck-btn" data-sol-action="${battle ? 'battle-finish' : 'solo-finish'}">🏁 Τέλος</button>
      <button type="button" class="sol-stuck-btn" data-sol-action="stuck-dismiss">Συνεχίζω</button>
    </div>`;
  }

  private soloHtml(): string {
    const state = this.solo;
    const config = solitaireDifficultyConfig(state.difficulty);
    const interactive = state.status === 'playing' && !this.soloFinished && !this.autoFinishing;
    return `
      <div class="sol-toolbar" aria-label="Κατάσταση παιχνιδιού">
        <span class="sol-pill" aria-label="Δυσκολία ${config.label}">${config.icon}</span>
        <span class="sol-pill" aria-label="Σκορ">⭐ <strong>${state.score}</strong></span>
        <span class="sol-pill" aria-label="Φύλλα στις βάσεις">🃏 <strong>${foundationCount(state)}/52</strong></span>
        <span class="sol-pill" data-sol-timer>⏱️ ${formatTime(this.currentSoloElapsed())}</span>
        <span class="sol-pill" aria-label="Κινήσεις">👆 ${state.moves}</span>
        <span class="sol-toolbar-spacer"></span>
        <button type="button" class="sol-icon-btn" data-sol-action="cycle-theme"
          aria-label="Αλλαγή φόντου" title="Φόντο">🎨</button>
      </div>
      ${this.boardHtml(state, interactive)}
      ${this.stuckBannerHtml(state, false)}
      ${this.boosterBarHtml(state, false)}
      ${this.soloFinished ? this.soloEndCardHtml() : ''}`;
  }

  private soloEndCardHtml(): string {
    const state = this.solo;
    const config = solitaireDifficultyConfig(state.difficulty);
    const won = state.status === 'won';
    const best = this.bests[state.difficulty].bestScore;
    return endCardHtml({
      title: won ? '🏆 Τα κατάφερες!' : '🃏 Τέλος παρτίδας',
      stars: solitaireStars(state.score, foundationCount(state), won, this.currentSoloElapsed()),
      stats: [
        `${config.icon} ${config.label} · Σκορ <strong>${state.score}</strong>`,
        `🃏 <strong>${foundationCount(state)}/52</strong> φύλλα στις βάσεις · 👆 ${state.moves} κινήσεις · ⏱️ ${formatTime(this.currentSoloElapsed())}`,
        ...(this.soloNewRecord ? [] : [`🏆 Ρεκόρ: <strong>${best}</strong>`]),
      ],
      record: this.soloNewRecord ? '🏆 Νέο ρεκόρ!' : undefined,
      buttons: [
        { label: '↻ Ξανά', actionAttr: 'data-sol-action="solo-retry"', primary: true },
        { label: '🟢🟡🔴 Δυσκολία', actionAttr: 'data-sol-action="solo-setup"' },
        { label: '🏠 Αρχική', actionAttr: 'data-sol-action="solo-home"' },
      ],
    });
  }

  private menuHtml(profile: Profile | null): string {
    if (!isCloudConfigured()) {
      return `<p class="sol-prompt">Οι μάχες δεν είναι διαθέσιμες αυτή τη στιγμή.</p>`;
    }
    if (!profile) {
      const pending = pendingSolitaireCode();
      return `
        <p class="sol-prompt">⚔️ Οι μάχες παίζονται με προφίλ, με όλη την οικογένεια!</p>
        ${pending ? `<p class="sol-note">Ο κωδικός <strong>${escapeHtml(pending)}</strong> κρατήθηκε· θα μπεις μόλις συνδεθείς.</p>` : ''}
        <div class="sol-controls">
          <button type="button" class="sol-big-btn primary" data-sol-action="open-profile">👤 Προφίλ</button>
        </div>`;
    }
    const pending = pendingSolitaireCode();
    const active = activeSolitaireRef();
    return `
      <p class="sol-prompt">⚔️ 2–4 παίκτες · ίδια τράπουλα για όλους · όποιος τελειώσει πρώτος κερδίζει!</p>
      ${this.difficultyChipsHtml(this.battleDifficulty, 'battle-difficulty')}
      ${
        active && active.profileId === profile.id
          ? `<div class="sol-controls">
               <button type="button" class="sol-big-btn primary" data-sol-action="resume" ${this.busy ? 'disabled' : ''}>
                 ↩️ Συνέχεια μάχης ${escapeHtml(active.code)}
               </button>
             </div>`
          : ''
      }
      <div class="sol-controls">
        <button type="button" class="sol-big-btn primary" data-sol-action="create" ${this.busy ? 'disabled' : ''}>
          ⚔️ Νέα μάχη
        </button>
      </div>
      <form class="sol-join" data-sol-join-form>
        <label class="sol-join-label" for="solJoinCode">Κωδικός μάχης</label>
        <div class="sol-join-row">
          <input id="solJoinCode" name="code" type="text" autocomplete="off"
            autocapitalize="characters" spellcheck="false" placeholder="π.χ. K7X2P9"
            value="${escapeHtml(pending)}" required />
          <button type="submit" class="sol-big-btn" ${this.busy ? 'disabled' : ''}>▶️ Μπες</button>
        </div>
      </form>
      ${this.menuError ? `<p class="sol-error" role="alert">${escapeHtml(this.menuError)}</p>` : ''}
      ${this.lookChipsHtml()}`;
  }

  private scoreboardHtml(state: SolitaireBattleState, profile: Profile | null): string {
    const ranked = rankSolitairePlayers(state.players);
    const chips = ranked
      .map((player) => {
        const color = SLOT_COLORS[(player.slot - 1) % SLOT_COLORS.length] as string;
        const isMe = profile !== null && player.profileId === profile.id;
        const medal = state.battle.status === 'finished' ? medalForRank(player.rank) : '';
        const statusIcon =
          player.status === 'finished' ? '🏁' : player.status === 'left' ? '👋' : '🃏';
        return `<span class="sol-chip-player${isMe ? ' me' : ''}${player.status === 'left' ? ' left' : ''}"
          style="border-color:${color}">
          ${medal} ${escapeHtml(player.avatar ?? '⭐')} ${escapeHtml(player.displayName ?? 'Παίκτης')}
          <strong>${statusIcon} ${player.foundationCount}/52</strong>
        </span>`;
      })
      .join('');
    return `<div class="sol-scoreboard" aria-label="Βαθμολογία παικτών">${chips}</div>`;
  }

  private resultListHtml(state: SolitaireBattleState, profile: Profile | null): string {
    const ranked = rankSolitairePlayers(state.players);
    const rows = ranked
      .map((player) => {
        const isMe = profile !== null && player.profileId === profile.id;
        const detail = player.won
          ? `🏆 Τελείωσε! ⭐ ${player.score} · 👆 ${player.moves}`
          : player.status === 'left'
            ? `👋 🃏 ${player.foundationCount}/52 · ⭐ ${player.score}`
            : `🃏 ${player.foundationCount}/52 · ⭐ ${player.score} · 👆 ${player.moves}`;
        return `<li class="sol-player${isMe ? ' me' : ''}">
          <span aria-hidden="true">${medalForRank(player.rank) || '⭐'}</span>
          <strong>${escapeHtml(player.avatar ?? '⭐')} ${escapeHtml(player.displayName ?? 'Παίκτης')}${isMe ? ' (εσύ)' : ''}</strong>
          <span>${detail}</span>
        </li>`;
      })
      .join('');
    return `<ul class="sol-players">${rows}</ul>`;
  }

  private battleHtml(profile: Profile | null): string {
    const session = this.session;
    if (!session?.state) {
      return `<p class="sol-prompt" aria-live="polite">⏳ Φόρτωση μάχης…</p>`;
    }
    const { battle, players } = session.state;
    const me = players.find((player) => player.profileId === profile?.id) ?? null;
    const active = players.filter((player) => player.status !== 'left');
    const readyCount = active.filter((player) => player.ready).length;
    const config = solitaireDifficultyConfig(battle.difficulty);
    const remaining = countdownSeconds(battle.startsAt, Date.now());
    const countingDown =
      battle.status === 'countdown' && remaining !== null && remaining > 0 && !session.unlocked;

    if (battle.status === 'waiting') {
      return `
        <p class="sol-prompt">${active.length < 2 ? '👥 Περιμένουμε παίκτες (2–4)!' : me?.ready ? '⏳ Περιμένουμε τους υπόλοιπους…' : '✅ Πάτα «Έτοιμος» όταν είστε όλοι εδώ!'}</p>
        <p class="sol-note">${config.icon} ${config.label} · ίδια τράπουλα για όλους · πρώτος που τελειώνει κερδίζει</p>
        <p class="sol-code" aria-label="Κωδικός μάχης">${escapeHtml(battle.code)}</p>
        <div class="sol-controls">
          <button type="button" class="sol-big-btn" data-sol-action="copy-code">📋 Κωδικός</button>
          <button type="button" class="sol-big-btn" data-sol-action="share">🔗 Πρόσκληση</button>
        </div>
        <ul class="sol-players">
          ${players
            .map(
              (player) => `<li class="sol-player${player.profileId === profile?.id ? ' me' : ''}">
                <span aria-hidden="true">${escapeHtml(player.avatar ?? '⭐')}</span>
                <strong>${escapeHtml(player.displayName ?? 'Παίκτης')}${player.profileId === profile?.id ? ' (εσύ)' : ''}</strong>
                <span>${player.ready ? '✅ Έτοιμος/η' : '⏳ Περιμένει'}</span>
              </li>`,
            )
            .join('')}
          ${Array.from(
            { length: Math.max(0, 4 - active.length) },
            () =>
              '<li class="sol-player empty"><span aria-hidden="true">❓</span><strong>Ελεύθερη θέση</strong></li>',
          ).join('')}
        </ul>
        <div class="sol-controls">
          <button type="button" class="sol-big-btn primary" data-sol-action="ready"
            ${active.length < 2 || this.busy ? 'disabled' : ''}>
            ${me?.ready ? `⏳ Έτοιμοι ${readyCount}/${active.length}` : '✅ Έτοιμος!'}
          </button>
          <button type="button" class="sol-big-btn" data-sol-action="leave">🚪 Αποχώρηση</button>
        </div>
        ${this.menuError ? `<p class="sol-error" role="alert">${escapeHtml(this.menuError)}</p>` : ''}`;
    }

    if (battle.status === 'finished') {
      const ranked = rankSolitairePlayers(players);
      const myRank = ranked.find((player) => player.profileId === profile?.id)?.rank;
      const topShared = ranked.filter((player) => player.rank === 1).length > 1;
      const title =
        myRank === 1
          ? topShared
            ? '🏆 Ισοπαλία στην κορυφή!'
            : '🏆 Κέρδισες!'
          : `${medalForRank(myRank ?? null)} Θέση ${myRank ?? '—'}`;
      return `
        <p class="sol-result">${title}</p>
        ${this.resultListHtml(session.state, profile)}
        <div class="sol-controls">
          <button type="button" class="sol-big-btn primary" data-sol-action="rematch" ${this.busy ? 'disabled' : ''}>🔁 Ρεβάνς για όλους</button>
          <button type="button" class="sol-big-btn" data-sol-action="close-battle">🏠 Τέλος</button>
        </div>
        ${this.menuError ? `<p class="sol-error" role="alert">${escapeHtml(this.menuError)}</p>` : ''}`;
    }

    // countdown / playing
    const board = session.board;
    const myDone = me?.status === 'finished' || me?.status === 'left';
    const elapsedMs =
      battle.startsAt !== null ? Math.max(0, Date.now() - Date.parse(battle.startsAt)) : 0;
    const interactive =
      session.unlocked && !myDone && board !== null && board.status === 'playing' && !this.autoFinishing;
    return `
      <div class="sol-toolbar" aria-label="Κατάσταση μάχης">
        <span class="sol-pill" aria-label="Δυσκολία ${config.label}">${config.icon}</span>
        <span class="sol-pill" aria-label="Το σκορ μου">⭐ <strong>${board?.score ?? me?.score ?? 0}</strong></span>
        <span class="sol-pill" aria-label="Φύλλα στις βάσεις">🃏 <strong>${board ? foundationCount(board) : (me?.foundationCount ?? 0)}/52</strong></span>
        <span class="sol-pill" data-sol-battle-timer>⏱️ ${formatTime(elapsedMs)}</span>
        <span class="sol-toolbar-spacer"></span>
        <button type="button" class="sol-icon-btn" data-sol-action="cycle-theme"
          aria-label="Αλλαγή φόντου" title="Φόντο">🎨</button>
      </div>
      ${this.scoreboardHtml(session.state, profile)}
      ${
        myDone
          ? `<p class="sol-prompt">🏁 Τέλος για σένα με 🃏 ${me?.foundationCount ?? 0}/52! Περιμένουμε τους υπόλοιπους…</p>`
          : ''
      }
      ${
        board
          ? this.boardHtml(
              board,
              interactive,
              countingDown
                ? `<div class="sol-countdown-overlay" aria-live="assertive">
                     <span class="sol-countdown" data-sol-countdown>${Math.ceil(remaining as number)}</span>
                     <span class="sol-countdown-label">🃏 Ετοιμάσου…</span>
                   </div>`
                : '',
            )
          : ''
      }
      ${board && !myDone ? this.stuckBannerHtml(board, true) : ''}
      ${board && !myDone ? this.boosterBarHtml(board, true) : ''}
      ${this.menuError ? `<p class="sol-error" role="alert">${escapeHtml(this.menuError)}</p>` : ''}`;
  }

  // -------------------------------------------------------------- actions

  private onClick(event: Event): void {
    const target = event.target as HTMLElement;
    const button = target.closest<HTMLElement>('[data-sol-action]');
    if (!button || (button as HTMLButtonElement).disabled) return;
    const action = button.dataset.solAction;
    this.deps.play('button');
    switch (action) {
      case 'solo-difficulty': {
        const difficulty = button.dataset.difficulty;
        if (isSolitaireDifficulty(difficulty)) {
          this.soloDifficulty = difficulty;
          storeDifficulty(difficulty);
          this.render(true);
        }
        break;
      }
      case 'battle-difficulty': {
        const difficulty = button.dataset.difficulty;
        if (isSolitaireDifficulty(difficulty)) {
          this.battleDifficulty = difficulty;
          storeDifficulty(difficulty);
          this.render(true);
        }
        break;
      }
      case 'theme': {
        const theme = button.dataset.theme as SolitaireTheme;
        if (SOLITAIRE_THEMES.some((t) => t.id === theme)) {
          this.theme = theme;
          this.storeLook();
          this.render(true);
        }
        break;
      }
      case 'back': {
        const back = button.dataset.back as SolitaireBack;
        if (SOLITAIRE_BACKS.some((b) => b.id === back)) {
          this.back = back;
          this.storeLook();
          this.render(true);
        }
        break;
      }
      case 'cycle-theme': {
        const idx = SOLITAIRE_THEMES.findIndex((t) => t.id === this.theme);
        const next = SOLITAIRE_THEMES[(idx + 1) % SOLITAIRE_THEMES.length] as (typeof SOLITAIRE_THEMES)[number];
        this.theme = next.id;
        this.storeLook();
        this.deps.toast(`${next.icon} ${next.label}`);
        this.render(true);
        break;
      }
      case 'solo-play': {
        const canContinue =
          this.soloStarted &&
          this.solo.difficulty === this.soloDifficulty &&
          this.solo.status === 'playing' &&
          !this.soloFinished &&
          this.solo.moves > 0;
        if (!canContinue) this.startSolo(this.soloDifficulty);
        this.mode = 'solo';
        this.render(true);
        break;
      }
      case 'solo-retry':
      case 'solo-new':
        this.startSolo(this.solo.difficulty);
        this.mode = 'solo';
        this.render(true);
        break;
      case 'solo-setup':
        this.mode = 'setup';
        this.render(true);
        break;
      case 'solo-home':
        this.deps.goHome();
        break;
      case 'solo-finish':
        this.finishSolo(false);
        break;
      case 'stuck-dismiss': {
        const board = this.playableState();
        if (board) this.stuckDismissedFor = solitaireSignature(board);
        this.render(true);
        break;
      }
      case 'hint':
        this.showHint();
        break;
      case 'undo':
        this.doUndo();
        break;
      case 'auto-finish':
        this.startAutoFinish();
        break;
      case 'open-profile':
        this.deps.openProfile();
        break;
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
      case 'battle-finish':
        this.finishBattleForMe(false);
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

  private storeLook(): void {
    try {
      localStorage.setItem(LOOK_KEY, JSON.stringify({ theme: this.theme, back: this.back }));
    } catch {
      // Storage unavailable; look still applies this session.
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
    const url = solitaireShareUrl(window.location.href, code);
    const shareData = {
      title: 'Πασιέντζα — Μάχη',
      text: `Μπες στη μάχη «Πασιέντζα»! Κωδικός: ${code}`,
      url,
    };
    if (navigator.share) {
      await navigator.share(shareData).catch(() => undefined);
    } else {
      await this.copyText(url, '🔗 Ο σύνδεσμος αντιγράφηκε.');
    }
  }

  // ----------------------------------------------------------------- solo

  private startSolo(difficulty: SolitaireDifficulty): void {
    this.solo = createSolitaireGame(difficulty, randomSeed());
    this.dealPending = true;
    this.prevFaceUp.clear();
    this.soloStarted = true;
    this.soloSaved = false;
    this.soloNewRecord = false;
    this.soloFinished = false;
    this.soloElapsedMs = 0;
    this.soloStartedAt = Date.now();
    this.selected = null;
    this.clearHint();
    this.stopAutoFinish();
    this.stuckDismissedFor = '';
  }

  private finishSolo(won: boolean): void {
    if (this.soloFinished) return;
    this.soloFinished = true;
    if (this.soloStartedAt !== null) {
      this.soloElapsedMs += Date.now() - this.soloStartedAt;
      this.soloStartedAt = null;
    }
    this.selected = null;
    this.clearHint();
    this.stopAutoFinish();
    if (!this.soloSaved) {
      this.soloSaved = true;
      const profileId = this.deps.getProfile()?.id ?? null;
      const bests = loadSolitaireBests(profileId);
      const entry = bests[this.solo.difficulty];
      this.soloNewRecord = this.solo.score > entry.bestScore && entry.games > 0;
      entry.bestScore = Math.max(entry.bestScore, this.solo.score);
      entry.games++;
      if (won) {
        entry.wins++;
        if (entry.bestTimeMs === null || this.soloElapsedMs < entry.bestTimeMs) {
          entry.bestTimeMs = this.soloElapsedMs;
        }
      }
      saveSolitaireBests(profileId, bests);
      this.bests = bests;
      this.deps.onGameScore?.({
        game: 'solitaire',
        difficulty: this.solo.difficulty,
        score: this.solo.score,
        won,
      });
    }
    this.deps.play(won ? 'win' : 'lose');
    if (won) {
      this.deps.vibrate([60, 40, 60, 40, 120]);
      this.celebratePending = true;
    }
    this.render(true);
  }

  private playableState(): SolitaireState | null {
    if (this.mode === 'solo') {
      return this.solo.status === 'playing' && !this.soloFinished ? this.solo : null;
    }
    if (this.mode === 'battle' && this.session?.unlocked) {
      const board = this.session.board;
      const profile = this.deps.getProfile();
      const me = this.session.state?.players.find((p) => p.profileId === profile?.id);
      if (me?.status === 'finished' || me?.status === 'left') return null;
      return board && board.status === 'playing' ? board : null;
    }
    return null;
  }

  private afterMove(): void {
    this.selected = null;
    this.clearHint();
    const board = this.mode === 'solo' ? this.solo : this.session?.board;
    if (board?.status === 'won') {
      if (this.mode === 'solo') {
        this.finishSolo(true);
        return;
      }
      this.celebratePending = true;
      this.finishBattleForMe(true);
      this.render(true);
      return;
    }
    if (this.mode === 'battle') this.reportBattleProgress();
    this.render(true);
  }

  private doUndo(): void {
    const board = this.playableState();
    if (!board) return;
    if (undoSolitaire(board)) {
      this.deps.play('undo');
      this.selected = null;
      this.clearHint();
      this.stuckDismissedFor = '';
      if (this.mode === 'battle') this.reportBattleProgress();
      this.render(true);
    } else {
      this.deps.play('invalid');
      this.deps.toast(board.undosLeft === 0 ? 'Τελείωσαν οι αναίρεσεις!' : 'Δεν υπάρχει κίνηση για αναίρεση.');
    }
  }

  private showHint(): void {
    const board = this.playableState();
    if (!board) return;
    const hint = findHint(board);
    this.deps.play('hint');
    if (!hint) {
      this.deps.toast('😬 Δεν βλέπω καμία κίνηση…');
      return;
    }
    this.hintUntil = Date.now() + 1800;
    this.hintDraw = hint.type === 'draw';
    this.hintFrom = hint.type === 'move' ? { from: hint.from, cardIndex: hint.cardIndex } : null;
    this.hintTo = hint.type === 'move' ? hint.to : null;
    if (this.hintTimer !== null) window.clearTimeout(this.hintTimer);
    this.hintTimer = window.setTimeout(() => {
      this.clearHint();
      this.render(true);
    }, 1850);
    this.deps.toast(
      hint.type === 'draw'
        ? board.stock.length > 0
          ? '💡 Πάτα την τράπουλα για νέο φύλλο!'
          : '💡 Ανακάτεψε τα ανοιχτά φύλλα ξανά!'
        : hint.to.kind === 'foundation'
          ? '💡 Αυτό το φύλλο πάει στη βάση του!'
          : '💡 Μετακίνησε το φωτισμένο φύλλο!',
    );
    this.render(true);
  }

  private clearHint(): void {
    this.hintUntil = 0;
    this.hintFrom = null;
    this.hintTo = null;
    this.hintDraw = false;
    if (this.hintTimer !== null) {
      window.clearTimeout(this.hintTimer);
      this.hintTimer = null;
    }
  }

  private startAutoFinish(): void {
    const board = this.playableState();
    if (!board || !canAutoFinish(board) || this.autoFinishing) return;
    this.autoFinishing = true;
    this.selected = null;
    this.clearHint();
    const step = () => {
      const current = this.playableState();
      // Capture the card autoFinishStep is about to fly to its foundation.
      let flight: { from: DOMRect; toKey: string } | null = null;
      if (current) {
        let bestRank = 99;
        current.tableau.forEach((col, index) => {
          const top = col[col.length - 1];
          if (
            top?.faceUp &&
            top.rank < bestRank &&
            canPlaceOnFoundation(top, current.foundations[top.suit] as Card[])
          ) {
            const rect = this.root
              .querySelector(`[data-sol-card="tableau-${index}:${col.length - 1}"]`)
              ?.getBoundingClientRect();
            if (rect) {
              bestRank = top.rank;
              flight = { from: rect, toKey: `foundation-${top.suit}` };
            }
          }
        });
      }
      if (!current || !autoFinishStep(current)) {
        this.autoFinishing = false;
        this.autoFinishTimer = null;
        this.afterMove();
        return;
      }
      this.deps.play('pick');
      if (flight) this.pendingFlight = flight;
      this.render(true);
      this.autoFinishTimer = window.setTimeout(step, 130);
    };
    step();
  }

  private stopAutoFinish(): void {
    this.autoFinishing = false;
    if (this.autoFinishTimer !== null) {
      window.clearTimeout(this.autoFinishTimer);
      this.autoFinishTimer = null;
    }
  }

  // --------------------------------------------------------- pointer play

  private cardFromEvent(event: PointerEvent): { from: PileRef; cardIndex: number; el: HTMLElement } | null {
    const target = event.target as HTMLElement;
    const el = target.closest<HTMLElement>('[data-sol-card]');
    if (!el || el.dataset.solLocked) return null;
    const [key, indexRaw] = (el.dataset.solCard ?? '').split(':');
    const from = parsePileKey(key ?? '');
    if (!from) return null;
    return { from, cardIndex: Number(indexRaw), el };
  }

  private isMovable(board: SolitaireState, from: PileRef, cardIndex: number): boolean {
    if (from.kind === 'waste') return cardIndex === board.waste.length - 1 && board.waste.length > 0;
    if (from.kind === 'foundation') {
      const pile = board.foundations[from.index] as Card[];
      return cardIndex === pile.length - 1 && pile.length > 0;
    }
    return isMovableSequence(board.tableau[from.index] as Card[], cardIndex);
  }

  private movingHead(board: SolitaireState, from: PileRef, cardIndex: number): Card | null {
    if (from.kind === 'waste') return board.waste[cardIndex] ?? null;
    if (from.kind === 'foundation') return board.foundations[from.index]?.[cardIndex] ?? null;
    return board.tableau[from.index]?.[cardIndex] ?? null;
  }

  private onPointerDown(event: PointerEvent): void {
    if (this.drag) return;
    const board = this.playableState();
    if (!board || this.autoFinishing) return;
    const target = event.target as HTMLElement;

    // Stock tap = draw.
    if (target.closest('[data-sol-pile="stock"]')) {
      event.preventDefault();
      const stockRect = target
        .closest('[data-sol-pile="stock"]')
        ?.getBoundingClientRect();
      if (drawStock(board)) {
        if (stockRect && board.waste.length > 0) {
          this.pendingFlight = { from: stockRect, toKey: 'waste' };
        }
        this.deps.play('pick');
        this.afterMove();
      } else {
        this.deps.play('invalid');
      }
      return;
    }

    const hit = this.cardFromEvent(event);
    if (hit && this.isMovable(board, hit.from, hit.cardIndex)) {
      this.drag = {
        from: hit.from,
        cardIndex: hit.cardIndex,
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        dragging: false,
        clone: null,
        target: null,
        targetLegal: false,
      };
      return;
    }

    // Tap on an empty pile / foundation slot with a selection = move.
    const pileEl = target.closest<HTMLElement>('[data-sol-pile]');
    if (pileEl && this.selected) {
      const to = parsePileKey(pileEl.dataset.solPile ?? '');
      if (to && to.kind !== 'waste') {
        event.preventDefault();
        this.attemptMove(board, this.selected.from, this.selected.cardIndex, to);
      }
    }
  }

  private attemptMove(
    board: SolitaireState,
    from: PileRef,
    cardIndex: number,
    to: PileRef,
  ): boolean {
    const head = this.movingHead(board, from, cardIndex);
    const sourceRect = this.root
      .querySelector(`[data-sol-card="${pileKey(from)}:${cardIndex}"]`)
      ?.getBoundingClientRect();
    if (tryMove(board, from, cardIndex, to)) {
      if (sourceRect && !this.pendingFlight) {
        this.pendingFlight = { from: sourceRect, toKey: pileKey(to) };
      }
      this.deps.play(to.kind === 'foundation' ? 'match' : 'thud');
      if (head?.rank === 1) this.deps.vibrate(30);
      this.afterMove();
      return true;
    }
    this.deps.play('invalid');
    this.deps.vibrate(60);
    this.render(true);
    return false;
  }

  private onPointerMove(event: PointerEvent): void {
    const drag = this.drag;
    if (!drag || event.pointerId !== drag.pointerId) return;
    const board = this.playableState();
    if (!board) return;
    if (!drag.dragging) {
      if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 7) return;
      drag.dragging = true;
      this.selected = null;
      drag.clone = this.buildDragClone(board, drag);
      document.body.appendChild(drag.clone);
      this.deps.play('pick');
    }
    event.preventDefault();
    this.positionDragClone(drag, event.clientX, event.clientY);
    this.updateDragTarget(board, drag, event.clientX, event.clientY);
  }

  private buildDragClone(board: SolitaireState, drag: DragState): HTMLElement {
    const sourceEl = this.root.querySelector<HTMLElement>(
      `[data-sol-card="${pileKey(drag.from)}:${drag.cardIndex}"]`,
    );
    const rect = sourceEl?.getBoundingClientRect();
    const clone = document.createElement('div');
    clone.className = 'sol-drag-clone';
    const width = rect?.width ?? 44;
    clone.style.width = `${width}px`;
    const cards: Card[] =
      drag.from.kind === 'waste'
        ? board.waste.slice(drag.cardIndex)
        : drag.from.kind === 'foundation'
          ? (board.foundations[drag.from.index] as Card[]).slice(drag.cardIndex)
          : (board.tableau[drag.from.index] as Card[]).slice(drag.cardIndex);
    clone.innerHTML = cards
      .map(
        (card, i) =>
          `<div class="sol-card ${isRed(card) ? 'red' : 'black'} sol-drag-card" style="--i:${i}">${this.cardFaceHtml(card)}</div>`,
      )
      .join('');
    clone.dataset.cardWidth = String(width);
    clone.dataset.cardHeight = String(rect?.height ?? width * 1.4);
    return clone;
  }

  private positionDragClone(drag: DragState, x: number, y: number): void {
    const clone = drag.clone;
    if (!clone) return;
    const w = Number(clone.dataset.cardWidth ?? 44);
    const h = Number(clone.dataset.cardHeight ?? 62);
    clone.style.left = `${x - w / 2}px`;
    clone.style.top = `${y - h * 0.72}px`;
  }

  private updateDragTarget(
    board: SolitaireState,
    drag: DragState,
    x: number,
    y: number,
  ): void {
    const head = this.movingHead(board, drag.from, drag.cardIndex);
    let best: { to: PileRef; legal: boolean; dist: number } | null = null;
    const pileEls = this.root.querySelectorAll<HTMLElement>('[data-sol-pile]');
    pileEls.forEach((el) => {
      const to = parsePileKey(el.dataset.solPile ?? '');
      if (!to || to.kind === 'waste' || !head) return;
      if (drag.from.kind !== 'waste' && to.kind === drag.from.kind && to.index === drag.from.index) return;
      const rect = el.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = Math.min(rect.top + rect.height / 2, rect.top + 90);
      const dist = Math.hypot(x - cx, y - cy);
      const legal =
        to.kind === 'foundation'
          ? drag.cardIndex ===
              (drag.from.kind === 'waste'
                ? board.waste.length - 1
                : drag.from.kind === 'foundation'
                  ? (board.foundations[drag.from.index] as Card[]).length - 1
                  : (board.tableau[drag.from.index] as Card[]).length - 1) &&
            to.index === head.suit &&
            canPlaceOnFoundation(head, board.foundations[to.index] as Card[])
          : canPlaceOnTableau(head, board.tableau[to.index] as Card[]);
      if (dist < 90 && (!best || dist < best.dist)) best = { to, legal, dist };
    });
    const chosen = best as { to: PileRef; legal: boolean; dist: number } | null;
    drag.target = chosen?.to ?? null;
    drag.targetLegal = chosen?.legal ?? false;
    pileEls.forEach((el) => {
      const isTarget = chosen !== null && el.dataset.solPile === pileKey(chosen.to);
      el.classList.toggle('sol-drop-ok', isTarget && (chosen?.legal ?? false));
      el.classList.toggle('sol-drop-bad', isTarget && !(chosen?.legal ?? false));
    });
  }

  private onPointerUp(event: PointerEvent): void {
    const drag = this.drag;
    if (!drag || event.pointerId !== drag.pointerId) return;
    const board = this.playableState();
    this.drag = null;
    if (!board) {
      this.cleanupDragVisuals(drag);
      return;
    }
    if (drag.dragging) {
      const target = drag.target;
      const legal = drag.targetLegal;
      if (target && legal && drag.clone) {
        this.pendingFlight = {
          from: drag.clone.getBoundingClientRect(),
          toKey: pileKey(target),
        };
      }
      this.cleanupDragVisuals(drag);
      if (target && legal) {
        this.attemptMove(board, drag.from, drag.cardIndex, target);
      } else {
        this.deps.play('invalid');
        this.render(true);
      }
      return;
    }
    // Tap: double-tap → foundation; tap with selection → move; else select.
    const key = `${pileKey(drag.from)}:${drag.cardIndex}`;
    const now = Date.now();
    const isDouble = this.lastTap?.key === key && now - this.lastTap.at < 380;
    this.lastTap = { key, at: now };
    if (isDouble) {
      this.lastTap = null;
      const head = this.movingHead(board, drag.from, drag.cardIndex);
      const sourceRect = this.root
        .querySelector(`[data-sol-card="${pileKey(drag.from)}:${drag.cardIndex}"]`)
        ?.getBoundingClientRect();
      if (autoToFoundation(board, drag.from, drag.cardIndex)) {
        if (sourceRect && head) {
          this.pendingFlight = { from: sourceRect, toKey: `foundation-${head.suit}` };
        }
        this.deps.play('match');
        this.afterMove();
      } else {
        this.deps.play('invalid');
        this.selected = { from: drag.from, cardIndex: drag.cardIndex };
        this.render(true);
      }
      return;
    }
    if (
      this.selected &&
      pileKey(this.selected.from) !== pileKey(drag.from) &&
      drag.from.kind !== 'waste'
    ) {
      // Tapped a destination pile's card.
      const to = drag.from;
      if (this.attemptMove(board, this.selected.from, this.selected.cardIndex, to)) return;
      this.selected = { from: drag.from, cardIndex: drag.cardIndex };
      this.render(true);
      return;
    }
    this.selected =
      this.selected &&
      pileKey(this.selected.from) === pileKey(drag.from) &&
      this.selected.cardIndex === drag.cardIndex
        ? null
        : { from: drag.from, cardIndex: drag.cardIndex };
    this.deps.play('pick');
    this.render(true);
  }

  private onPointerCancel(event: PointerEvent): void {
    if (this.drag && event.pointerId === this.drag.pointerId) {
      this.cleanupDragVisuals(this.drag);
      this.drag = null;
      this.render(true);
    }
  }

  private cleanupDragVisuals(drag: DragState): void {
    drag.clone?.remove();
    this.root
      .querySelectorAll('.sol-drop-ok, .sol-drop-bad')
      .forEach((el) => el.classList.remove('sol-drop-ok', 'sol-drop-bad'));
  }

  private cancelDrag(): void {
    if (this.drag) {
      this.cleanupDragVisuals(this.drag);
      this.drag = null;
    }
  }

  // --------------------------------------------------------------- battle

  private async createBattle(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.menuError = '';
    this.render(true);
    try {
      const state = await createSolitaireBattle(this.battleDifficulty);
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
      const state = await joinSolitaireBattle(code);
      setPendingSolitaireCode(null);
      this.enterBattle(state);
    } catch (error) {
      this.menuError = friendlyError(error);
    } finally {
      this.busy = false;
      this.render(true);
    }
  }

  private async resumeBattle(): Promise<void> {
    const active = activeSolitaireRef();
    const profile = this.deps.getProfile();
    if (!active || !profile || this.busy) return;
    this.busy = true;
    try {
      const state = await fetchSolitaireBattleState(active.battleId, profile.familyId);
      if (!state || ['finished', 'cancelled', 'expired'].includes(state.battle.status)) {
        setActiveSolitaireRef(null);
        this.menuError = 'Η μάχη δεν είναι πια ενεργή.';
        return;
      }
      this.enterBattle(state);
    } catch (error) {
      this.menuError = friendlyError(error);
    } finally {
      this.busy = false;
      this.render(true);
    }
  }

  private enterBattle(state: SolitaireBattleState): void {
    this.cleanupSession();
    const session: SolitaireSession = {
      battleId: state.battle.id,
      state,
      unsubscribe: subscribeSolitaireBattle(state.battle.id, () => void this.refreshBattle()),
      pollTimer: window.setInterval(() => void this.refreshBattle(), 2500),
      countdownTimer: null,
      boardKey: '',
      board: null,
      unlocked: false,
      resultShown: state.battle.status === 'finished',
      reportChain: Promise.resolve(),
      finishedReported: false,
    };
    this.session = session;
    this.mode = 'battle';
    this.menuError = '';
    this.selected = null;
    this.cancelDrag();
    this.clearHint();
    const profile = this.deps.getProfile();
    if (profile) {
      setActiveSolitaireRef({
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
    if (session.countdownTimer !== null) window.clearInterval(session.countdownTimer);
    this.session = null;
    this.deps.onBattleActiveChange(false);
  }

  private async refreshBattle(): Promise<void> {
    const session = this.session;
    const profile = this.deps.getProfile();
    if (!session || !profile) return;
    let state: SolitaireBattleState | null;
    try {
      state = await fetchSolitaireBattleState(session.battleId, profile.familyId);
    } catch {
      return;
    }
    if (this.session !== session) return;
    if (!state) {
      setActiveSolitaireRef(null);
      this.cleanupSession();
      this.mode = 'menu';
      this.deps.toast('Η μάχη δεν βρέθηκε.');
      this.render(true);
      return;
    }
    this.handleState(state);
    this.render();
  }

  private handleState(state: SolitaireBattleState): void {
    const session = this.session;
    const profile = this.deps.getProfile();
    if (!session || !profile) return;
    session.state = state;
    const { battle, players } = state;
    setActiveSolitaireRef({ battleId: battle.id, code: battle.code, profileId: profile.id });

    if (battle.status === 'cancelled' || battle.status === 'expired') {
      setActiveSolitaireRef(null);
      this.cleanupSession();
      this.mode = 'menu';
      this.deps.toast(battle.status === 'expired' ? 'Η μάχη έληξε.' : 'Η μάχη ακυρώθηκε.');
      return;
    }

    if (
      (battle.status === 'countdown' || battle.status === 'playing') &&
      battle.seed !== null
    ) {
      if (session.boardKey !== battle.id) {
        session.boardKey = battle.id;
        session.board = createSolitaireGame(battle.difficulty, battle.seed);
        this.dealPending = true;
        this.prevFaceUp.clear();
        session.unlocked = false;
        session.finishedReported = false;
        this.selected = null;
        this.clearHint();
        this.stuckDismissedFor = '';
      }
      const remaining = countdownSeconds(battle.startsAt, Date.now());
      if (battle.status === 'playing' || remaining === null || remaining <= 0) {
        const firstUnlock = !session.unlocked;
        session.unlocked = true;
        if (firstUnlock && battle.status === 'countdown') {
          this.deps.toast('🃏 Ξεκίνα!');
          this.deps.play('match');
        }
      } else {
        session.unlocked = false;
        this.startCountdownTicker();
      }
    }

    if (battle.status === 'finished') {
      setActiveSolitaireRef(null);
      if (!session.resultShown) {
        session.resultShown = true;
        const ranked = rankSolitairePlayers(players);
        const myRank = ranked.find((player) => player.profileId === profile.id)?.rank;
        const me = players.find((player) => player.profileId === profile.id);
        if (me && me.status !== 'left') {
          this.deps.onGameScore?.({
            game: 'solitaire',
            difficulty: battle.difficulty,
            score: me.score,
            won: myRank === 1,
            clientEventId: `battle:solitaire:${battle.id}:${profile.id}`,
          });
        }
        this.deps.play(myRank === 1 ? 'win' : 'lose');
        this.deps.vibrate(myRank === 1 ? [60, 40, 60, 40, 120] : 80);
      }
    }
    this.deps.onBattleActiveChange(this.battleActive);
  }

  private startCountdownTicker(): void {
    const session = this.session;
    if (!session || session.countdownTimer !== null) return;
    const tick = () => {
      const current = this.session;
      if (!current?.state) return;
      const { battle } = current.state;
      const remaining = countdownSeconds(battle.startsAt, Date.now());
      if (remaining === null || remaining <= 0) {
        if (current.countdownTimer !== null) {
          window.clearInterval(current.countdownTimer);
          current.countdownTimer = null;
        }
        const firstUnlock = !current.unlocked;
        current.unlocked = true;
        if (firstUnlock) {
          this.deps.toast('🃏 Ξεκίνα!');
          this.deps.play('match');
        }
        this.render(true);
        void this.refreshBattle();
        return;
      }
      const el = this.root.querySelector('[data-sol-countdown]');
      if (el) el.textContent = String(Math.ceil(remaining));
    };
    session.countdownTimer = window.setInterval(tick, 250);
    tick();
  }

  private mergeKnownPlayers(state: SolitaireBattleState): void {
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

  private reportBattleProgress(): void {
    const session = this.session;
    const board = session?.board;
    if (!session || !board || session.finishedReported) return;
    const progress = {
      score: board.score,
      foundationCount: foundationCount(board),
      moves: board.moves,
    };
    session.reportChain = session.reportChain.then(async () => {
      if (this.session !== session || session.finishedReported) return;
      try {
        const state = await reportSolitaireProgress(session.battleId, progress);
        if (this.session !== session) return;
        this.mergeKnownPlayers(state);
        this.handleState(state);
        this.render();
      } catch {
        void this.refreshBattle();
      }
    });
  }

  /** 🏁 / win: report final numbers; a win finalizes for everyone. */
  private finishBattleForMe(won: boolean): void {
    const session = this.session;
    const board = session?.board;
    if (!session || !board || session.finishedReported) return;
    if (!won && !window.confirm('Να τελειώσεις εδώ; Θα μετρήσουν τα φύλλα στις βάσεις σου.')) {
      return;
    }
    session.finishedReported = true;
    this.selected = null;
    this.clearHint();
    this.stopAutoFinish();
    const progress = {
      score: board.score,
      foundationCount: foundationCount(board),
      moves: board.moves,
    };
    session.reportChain = session.reportChain.then(async () => {
      try {
        const state = await finishSolitaireBattle(session.battleId, progress, won);
        this.deps.toast(
          won ? '🏆 Τελείωσες πρώτος/η!' : `🏁 Τέλος με 🃏 ${progress.foundationCount}/52`,
        );
        if (this.session !== session) return;
        this.mergeKnownPlayers(state);
        this.handleState(state);
        this.render(true);
      } catch (error) {
        session.finishedReported = false;
        this.menuError = friendlyError(error);
        this.render(true);
      }
    });
    this.render(true);
  }

  private async toggleReady(): Promise<void> {
    const session = this.session;
    const profile = this.deps.getProfile();
    if (!session?.state || !profile || this.busy) return;
    const me = session.state.players.find((player) => player.profileId === profile.id);
    this.busy = true;
    try {
      const state = await setSolitaireReady(session.battleId, !(me?.ready ?? false));
      this.mergeKnownPlayers(state);
      this.handleState(state);
    } catch (error) {
      this.menuError = friendlyError(error);
    } finally {
      this.busy = false;
      this.render(true);
    }
  }

  async requestLeaveBattle(): Promise<void> {
    await this.leaveBattle();
  }

  private async leaveBattle(): Promise<void> {
    const session = this.session;
    if (!session || this.busy) return;
    const status = session.state?.battle.status;
    if (
      (status === 'waiting' || status === 'countdown' || status === 'playing') &&
      !window.confirm('Να αποχωρήσεις από τη μάχη;')
    ) {
      return;
    }
    this.busy = true;
    try {
      await leaveSolitaireBattle(session.battleId);
    } catch {
      // Leaving locally regardless; the server expires stale battles.
    } finally {
      this.busy = false;
    }
    setActiveSolitaireRef(null);
    this.cleanupSession();
    this.mode = 'menu';
    this.render(true);
  }

  private async rematch(): Promise<void> {
    const session = this.session;
    if (!session || this.busy) return;
    this.busy = true;
    try {
      const state = await rematchSolitaireBattle(session.battleId);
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
export function bindSolitaireJoinForm(root: HTMLElement, game: SolitaireGame): void {
  root.addEventListener('submit', (event) => {
    const form = (event.target as HTMLElement).closest('[data-sol-join-form]');
    if (!form) return;
    event.preventDefault();
    const code = normalizeCode(
      String(new FormData(form as HTMLFormElement).get('code') ?? ''),
    );
    if (code) void game.joinWithCode(code);
  });
}
