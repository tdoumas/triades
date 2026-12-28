import type { SoundEffect } from '../audio';
import { stopSpeaking } from '../speech';
import { arrowsStars, endCardHtml } from '../endCard';
import {
  activeArrowsRef,
  arrowsShareUrl,
  createArrowsBattle,
  failArrowsBattle,
  fetchArrowsBattleState,
  finishArrowsBattle,
  joinArrowsBattle,
  leaveArrowsBattle,
  pendingArrowsCode,
  rankArrowsPlayers,
  rematchArrowsBattle,
  reportArrowsProgress,
  setActiveArrowsRef,
  setArrowsReady,
  setPendingArrowsCode,
  subscribeArrowsBattle,
} from '../cloud/arrowsBattle';
import { friendlyError, isCloudConfigured } from '../cloud/client';
import type { GameScoreSubmission } from '../cloud/gameScores';
import { countdownSeconds, escapeHtml, medalForRank, normalizeCode } from '../cloud/helpers';
import type { ArrowsBattleState, Profile } from '../cloud/types';
import {
  ARROWS_HEARTS,
  ARROWS_BATTLE_MAX_LEVEL,
  ARROWS_MAX_LEVEL,
  ARROW_DELTA,
  ARROW_DIR_LABEL,
  arrowsLevelParams,
  blockingArrows,
  createArrowsLevel,
  headCell,
  hintArrowId,
  isArrowFree,
  laneCells,
  tapArrow,
  undoArrows,
  type Arrow,
  type ArrowsState,
} from './engine';
import {
  bodyLength,
  buildExitTrack,
  exitDurationMs,
  snakeEase,
  snakeWindow,
  trackLength,
  type Pt,
} from './snake';

export interface ArrowsGameDeps {
  getProfile(): Profile | null;
  openProfile(): void;
  toast(message: string): void;
  play(effect: SoundEffect): void;
  vibrate(pattern: number | number[]): void;
  /** Lets the shell lock navigation during a live arrows battle. */
  onBattleActiveChange(active: boolean): void;
  /** Per-game family leaderboard submission (signed-in profiles). */
  onGameScore?(submission: GameScoreSubmission): void;
  /** Back to the home game picker (end-of-game card). */
  goHome(): void;
}

type ArrowsMode = 'solo' | 'menu' | 'battle';

interface ArrowsSession {
  battleId: string;
  state: ArrowsBattleState | null;
  unsubscribe: () => void;
  pollTimer: number;
  countdownTimer: number | null;
  /** Board currently on screen: `${battleId}` (one board per battle). */
  boardKey: string;
  board: ArrowsState | null;
  unlocked: boolean;
  resultShown: boolean;
  /** Serializes progress/finish reports so they cannot race. */
  reportChain: Promise<void>;
}

/**
 * Solo progress is a local per-profile snapshot on this device (guest
 * included): unlocked level + best time per level. It deliberately does
 * not cloud-sync — the cloud progress table is shaped for Τριάδες —
 * but switching profiles on a shared device keeps copies separate.
 */
interface ArrowsSoloProgress {
  currentLevel: number;
  unlockedLevel: number;
  bestTimesMs: Record<string, number>;
}

const SOLO_PROGRESS_KEY = 'triades-arrows-progress-v1';
const SLOT_COLORS = ['#2f9e6e', '#e8590c', '#1971c2', '#a61e4d'];
/** Confetti colours for the win celebration (arrows are monochrome). */
const CONFETTI_COLORS = [
  '#e8590c', '#1971c2', '#2f9e6e', '#a61e4d', '#7048e8',
  '#dd9b0d', '#0ca6a6', '#d6336c', '#5f8d2f', '#4263eb',
];

/** Arrowhead polygon points for a head center + unit direction. */
function headPolygon([cx, cy]: Pt, [dx, dy]: Pt): string {
  const tip = `${cx + dx * 0.32},${cy + dy * 0.32}`;
  const baseA = `${cx - dx * 0.08 - dy * 0.17},${cy - dy * 0.08 + dx * 0.17}`;
  const baseB = `${cx - dx * 0.08 + dy * 0.17},${cy - dy * 0.08 - dx * 0.17}`;
  return `${tip} ${baseA} ${baseB}`;
}

function reducedMotion(): boolean {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
}

function defaultSoloProgress(): ArrowsSoloProgress {
  return { currentLevel: 1, unlockedLevel: 1, bestTimesMs: {} };
}

/** Solo progress per profile (also read by the game home page records). */
export function loadArrowsSoloProgress(profileId: string | null): ArrowsSoloProgress {
  try {
    const raw = localStorage.getItem(SOLO_PROGRESS_KEY);
    if (!raw) return defaultSoloProgress();
    const all = JSON.parse(raw) as Record<string, Partial<ArrowsSoloProgress>>;
    const entry = all[profileId ?? 'guest'];
    if (!entry) return defaultSoloProgress();
    const unlocked = Math.min(
      ARROWS_MAX_LEVEL,
      Math.max(1, Math.round(entry.unlockedLevel ?? 1) || 1),
    );
    return {
      currentLevel: Math.min(unlocked, Math.max(1, Math.round(entry.currentLevel ?? 1) || 1)),
      unlockedLevel: unlocked,
      bestTimesMs:
        entry.bestTimesMs && typeof entry.bestTimesMs === 'object'
          ? entry.bestTimesMs
          : {},
    };
  } catch {
    return defaultSoloProgress();
  }
}

function saveSoloProgress(
  profileId: string | null,
  progress: ArrowsSoloProgress,
): void {
  try {
    const raw = localStorage.getItem(SOLO_PROGRESS_KEY);
    const all = raw
      ? (JSON.parse(raw) as Record<string, ArrowsSoloProgress>)
      : {};
    all[profileId ?? 'guest'] = progress;
    localStorage.setItem(SOLO_PROGRESS_KEY, JSON.stringify(all));
  } catch {
    // Storage unavailable; solo still works for this session.
  }
}

function formatTime(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(totalSeconds / 60)}:${String(totalSeconds % 60).padStart(2, '0')}`;
}

function randomSeed(): number {
  return Math.floor(Math.random() * 2147483647);
}

/**
 * Nearest arrow body to a tap, measured in *rendered pixels*: the board
 * may stretch vertically (up to 1.35×), so one grid cell is cellW px
 * wide but cellH px tall. Ranking by pixel distance picks the line the
 * finger actually sees as closest; the acceptance threshold scales with
 * the larger cell side so midway taps between lines still count.
 * (px, py) are grid coordinates of the tap.
 */
export function pickNearestArrow(
  arrows: readonly Arrow[],
  px: number,
  py: number,
  cellW: number,
  cellH: number,
): number | null {
  let bestId: number | null = null;
  let bestDist = 0.55 * Math.max(cellW, cellH);
  for (const arrow of arrows) {
    for (let i = 1; i < arrow.cells.length; i++) {
      const [ax, ay] = arrow.cells[i - 1] as [number, number];
      const [bx, by] = arrow.cells[i] as [number, number];
      const x1 = (ax + 0.5) * cellW;
      const y1 = (ay + 0.5) * cellH;
      const dx = (bx - ax) * cellW;
      const dy = (by - ay) * cellH;
      const lenSq = dx * dx + dy * dy || 1;
      const t = Math.min(
        1,
        Math.max(0, ((px * cellW - x1) * dx + (py * cellH - y1) * dy) / lenSq),
      );
      const dist = Math.hypot(px * cellW - (x1 + dx * t), py * cellH - (y1 + dy * t));
      if (dist < bestDist) {
        bestDist = dist;
        bestId = arrow.id;
      }
    }
  }
  return bestId;
}

/**
 * «🏹 Βέλη» — dense maze of long winding arrows filling a shape;
 * tap an arrow with a clear lane and it slithers off the grid;
 * a blocked tap costs a drop. Solo levels work for guests/offline;
 * battles reuse the family profiles (same seeded board, live progress,
 * finish-order ranking). Picture-first: big arrows, minimal text.
 */
export class ArrowsGame {
  private mode: ArrowsMode = 'solo';
  private visible = false;
  private profileWatchTimer: number | null = null;
  private lastProfileId: string | null = null;
  private renderKey = '';

  // Solo state
  private soloProgress: ArrowsSoloProgress;
  private solo: ArrowsState;
  private soloStartedAt: number | null = null;
  private soloElapsedMs = 0;
  private soloTimer: number | null = null;
  /** End-of-game card appears after a beat so the last snake/confetti shows. */
  private soloCardVisible = false;
  private soloCardTimer: number | null = null;
  private soloNewRecord = false;
  private soloScoreSubmitted = false;

  // Shared board feedback. Exiting arrows are already removed from the
  // logical board (they no longer block lanes) and only their snake
  // animation remains, so the next arrow can be tapped immediately.
  private exiting = new Map<
    number,
    { board: ArrowsState; arrow: Arrow; startedAt: number; duration: number }
  >();
  private exitRaf: number | null = null;
  private shakeId: number | null = null;
  private shakeTimer: number | null = null;
  private hintId: number | null = null;
  private hintTimer: number | null = null;
  private blockerIds = new Set<number>();
  private heartLostIndex: number | null = null;

  private battleLevel = 5;
  private session: ArrowsSession | null = null;
  private menuError = '';
  private busy = false;

  constructor(
    private readonly root: HTMLElement,
    private readonly deps: ArrowsGameDeps,
  ) {
    this.soloProgress = loadArrowsSoloProgress(deps.getProfile()?.id ?? null);
    this.solo = createArrowsLevel(this.soloProgress.currentLevel, randomSeed());
    this.battleLevel = Math.min(10, Math.max(1, this.soloProgress.currentLevel));
    this.root.addEventListener('click', (event) => this.onClick(event));
    // Arrows react on pointerdown, not click: the exit starts the
    // instant the finger lands, with no tap delay.
    this.root.addEventListener('pointerdown', (event) => this.onPointerDown(event));
    this.root.addEventListener('keydown', (event) => this.onKeyDown(event));
    this.root.addEventListener('change', (event) => this.onChange(event));
    this.render(true);
  }

  get battleActive(): boolean {
    const status = this.session?.state?.battle.status;
    return status === 'countdown' || status === 'playing';
  }

  /** Actual gameplay (not setup/menu/lobby/result): music gate. */
  get isPlaying(): boolean {
    return this.mode === 'solo' || this.battleActive;
  }

  show(): void {
    this.visible = true;
    this.lastProfileId = this.deps.getProfile()?.id ?? null;
    this.reloadSoloForProfile();
    if (this.profileWatchTimer === null) {
      this.profileWatchTimer = window.setInterval(() => this.watchProfile(), 1000);
    }
    void this.maybeAutoJoin();
    this.render(true);
  }

  hide(): void {
    this.visible = false;
    stopSpeaking();
    // Pause the solo clock while hidden.
    if (this.soloStartedAt !== null) {
      this.soloElapsedMs = Date.now() - this.soloStartedAt;
      this.soloStartedAt = null;
    }
    this.stopSoloTimer();
    if (this.profileWatchTimer !== null) {
      window.clearInterval(this.profileWatchTimer);
      this.profileWatchTimer = null;
    }
  }

  /** A ?arrows=CODE link was opened: remember it and try to join. */
  /** From the game home page: straight into solo play. */
  openSolo(): void {
    if (this.battleActive) {
      this.deps.toast('⚔️ Τελείωσε πρώτα τη μάχη!');
      return;
    }
    this.mode = 'solo';
    this.render(true);
  }

  /** Solo level shown on the game-page picker. */
  get soloLevel(): number {
    return this.solo.level;
  }

  get soloUnlockedLevel(): number {
    return this.soloProgress.unlockedLevel;
  }

  /** Game-page level picker: jump to an unlocked solo level. */
  selectSoloLevel(level: number): void {
    if (this.battleActive) return;
    this.reloadSoloForProfile();
    const target = Math.min(
      this.soloProgress.unlockedLevel,
      Math.max(1, Math.round(level) || 1),
    );
    if (target === this.solo.level && this.solo.status === 'playing') return;
    this.mode = 'solo';
    this.startSoloLevel(target, randomSeed());
  }

  /** From the game home page: battle creation/join menu (or live battle). */
  openBattle(): void {
    this.mode = this.session ? 'battle' : 'menu';
    this.render(true);
  }

  handlePendingCode(code: string): void {
    setPendingArrowsCode(code);
    this.mode = 'menu';
    void this.maybeAutoJoin();
    this.render(true);
  }

  private watchProfile(): void {
    const profileId = this.deps.getProfile()?.id ?? null;
    if (profileId === this.lastProfileId) return;
    this.lastProfileId = profileId;
    this.reloadSoloForProfile();
    if (this.mode === 'menu') void this.maybeAutoJoin();
    this.render(true);
  }

  private reloadSoloForProfile(): void {
    const profileId = this.deps.getProfile()?.id ?? null;
    const progress = loadArrowsSoloProgress(profileId);
    if (
      progress.currentLevel !== this.soloProgress.currentLevel ||
      progress.unlockedLevel !== this.soloProgress.unlockedLevel
    ) {
      this.soloProgress = progress;
      this.startSoloLevel(progress.currentLevel, randomSeed());
    } else {
      this.soloProgress = progress;
    }
  }

  private async maybeAutoJoin(): Promise<void> {
    const profile = this.deps.getProfile();
    const pending = pendingArrowsCode();
    if (!profile || !pending || this.session || this.busy) return;
    this.busy = true;
    try {
      const state = await joinArrowsBattle(pending);
      setPendingArrowsCode(null);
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
      (this.mode === 'battle' &&
        this.session?.state?.battle.status !== 'countdown' &&
        this.session?.state?.battle.status !== 'playing');
    this.root.classList.toggle('arrows-scroll', scrollable);
    this.root.innerHTML = body;
  }

  /** Structural key: polling must not wipe exit/shake animations. */
  private computeRenderKey(profile: Profile | null): string {
    const base = `${this.mode}|${profile?.id ?? ''}|${this.busy}|${this.menuError}|${[...this.exiting.keys()].join('.')}|${this.shakeId}|${this.hintId}|${[...this.blockerIds].join('.')}|${this.heartLostIndex}`;
    if (this.mode === 'solo') {
      const s = this.solo;
      return `${base}|${s.level}|${s.seed}|${s.arrows.map((a) => a.id).join(',')}|${s.hearts}|${s.status}|${this.soloProgress.unlockedLevel}|${this.soloCardVisible}|${this.soloNewRecord}`;
    }
    if (this.mode === 'menu') {
      return `${base}|${pendingArrowsCode()}|${activeArrowsRef()?.battleId ?? ''}|${this.battleLevel}`;
    }
    const session = this.session;
    const state = session?.state;
    if (!session || !state) return `${base}|loading`;
    const board = session.board;
    return [
      base,
      state.battle.id,
      state.battle.status,
      state.battle.level,
      session.unlocked ? 'unlocked' : 'locked',
      state.players
        .map(
          (p) =>
            `${p.profileId}:${p.status}:${p.ready}:${p.arrowsRemaining}:${p.hearts}:${p.rank ?? ''}:${p.displayName ?? ''}`,
        )
        .join(','),
      board
        ? `${board.arrows.map((a) => a.id).join(',')}|${board.hearts}|${board.status}`
        : 'noboard',
    ].join('|');
  }


  private heartsHtml(hearts: number): string {
    const icons = Array.from({ length: ARROWS_HEARTS }, (_, i) => {
      const lost = this.heartLostIndex === i;
      const empty = i >= hearts;
      return `<span class="arrows-heart${lost ? ' heart-lost' : ''}${empty ? ' drop-empty' : ''}" aria-hidden="true">💧</span>`;
    }).join('');
    return `<span class="arrows-pill arrows-hearts" data-arrows-hearts aria-label="Σταγόνες ${hearts} από ${ARROWS_HEARTS}">${icons}</span>`;
  }

  private arrowSvg(board: ArrowsState, arrow: Arrow, interactive: boolean): string {
    void board;
    const points = arrow.cells.map(([x, y]) => `${x + 0.5},${y + 0.5}`).join(' ');
    const [hx, hy] = headCell(arrow);
    const [dx, dy] = ARROW_DELTA[arrow.dir];
    const headPoints = headPolygon([hx + 0.5, hy + 0.5], [dx, dy]);
    const classes = [
      'arrows-arrow',
      this.exiting.has(arrow.id) ? 'exiting' : '',
      this.shakeId === arrow.id ? 'shake' : '',
      this.hintId === arrow.id ? 'hint' : '',
      this.blockerIds.has(arrow.id) ? 'blocker' : '',
    ]
      .filter(Boolean)
      .join(' ');
    return `<g class="${classes}" data-arrows-arrow="${arrow.id}"
        ${interactive ? 'role="button" tabindex="0"' : ''} aria-label="Βέλος ${ARROW_DIR_LABEL[arrow.dir]}">
      <polyline class="arrows-body" fill="none" points="${points}" />
      <polygon class="arrows-head" points="${headPoints}" />
    </g>`;
  }

  private confettiHtml(board: ArrowsState): string {
    if (board.status !== 'won') return '';
    const pieces = Array.from({ length: 40 }, (_, i) => {
      const left = (board.seed * (i + 3) * 37) % 100;
      const delay = ((i * 53) % 70) / 100;
      const color = CONFETTI_COLORS[i % CONFETTI_COLORS.length];
      const drift = ((i * 29) % 61) - 30;
      return `<span class="arrows-confetti-piece" style="left:${left}%;background:${color};animation-delay:${delay}s;--drift:${drift}px"></span>`;
    }).join('');
    return `<div class="arrows-confetti" aria-hidden="true">${pieces}</div>`;
  }

  private boardHtml(board: ArrowsState, interactive: boolean, overlay = ''): string {
    const size = board.size;
    let lane = '';
    const hinted = board.arrows.find((arrow) => arrow.id === this.hintId);
    if (hinted) {
      const cells = laneCells(hinted, size);
      if (cells.length > 0) {
        const [hx, hy] = headCell(hinted);
        const [dx, dy] = ARROW_DELTA[hinted.dir];
        const x = Math.min(hx + dx, hx + dx * cells.length) + 0.1;
        const y = Math.min(hy + dy, hy + dy * cells.length) + 0.1;
        const width = dx !== 0 ? cells.length - 0.2 : 0.8;
        const height = dy !== 0 ? cells.length - 0.2 : 0.8;
        lane = `<rect class="arrows-hint-lane" x="${x}" y="${y}" width="${width}" height="${height}" rx="0.4" />`;
      }
    }
    // Shape silhouette stays visible under the arrows as they leave.
    const maskCells = board.shape
      ? board.mask
          .map(
            ([x, y]) =>
              `<rect class="arrows-mask-cell" x="${x + 0.05}" y="${y + 0.05}" width="0.9" height="0.9" rx="0.22" />`,
          )
          .join('')
      : '';
    const exitingArrows = [...this.exiting.values()]
      .filter((entry) => entry.board === board)
      .map((entry) => entry.arrow)
      .filter((arrow) => !board.arrows.some((a) => a.id === arrow.id));
    const arrows = [...board.arrows, ...exitingArrows]
      .map((arrow) => this.arrowSvg(board, arrow, interactive))
      .join('');
    return `<div class="arrows-stage">
      <div class="arrows-board" role="group" aria-label="Πλέγμα βελών">
        <svg class="arrows-svg" viewBox="-0.35 -0.35 ${size + 0.7} ${size + 0.7}"
          preserveAspectRatio="none"
          data-arrows-interactive="${interactive ? '1' : '0'}"
          aria-hidden="false">
          ${maskCells}
          ${lane}
          ${arrows}
        </svg>
        ${this.confettiHtml(board)}
      </div>
      ${overlay}
    </div>`;
  }

  private soloEndCardHtml(): string {
    const s = this.solo;
    if (!this.soloCardVisible || s.status === 'playing') return '';
    if (s.status === 'failed') {
      return endCardHtml({
        title: '💪 Κόντεψες!',
        stats: [
          `Έμειναν <strong>${s.arrows.length}</strong> ${s.arrows.length === 1 ? 'βέλος' : 'βέλη'} στο επίπεδο ${s.level}.`,
        ],
        buttons: [
          { label: '↻ Ξανά', actionAttr: 'data-arrows-action="solo-retry"', primary: true },
          { label: '🏠 Αρχική', actionAttr: 'data-arrows-action="solo-home"' },
        ],
      });
    }
    const best = this.soloProgress.bestTimesMs[String(s.level)];
    const finalLevel = s.level >= ARROWS_MAX_LEVEL;
    return endCardHtml({
      title: finalLevel ? '🏆 Τερμάτισες όλα τα επίπεδα!' : '🎉 Μπράβο!',
      stars: arrowsStars(s.hearts),
      stats: [
        `Επίπεδο ${s.level}${s.shape ? ` ${s.shape.emoji} ${s.shape.name}` : ''}`,
        `⏱️ Χρόνος <strong>${formatTime(this.soloElapsedMs)}</strong>${best ? ` · Καλύτερος <strong>${formatTime(best)}</strong>` : ''}`,
        `💧 Σταγόνες που έμειναν: <strong>${s.hearts}</strong>`,
      ],
      record: this.soloNewRecord ? '🏆 Νέο ρεκόρ χρόνου!' : undefined,
      buttons: finalLevel
        ? [
            { label: '🎲 Τυχαία πίστα', actionAttr: 'data-arrows-action="solo-random"', primary: true },
            { label: '↻ Ξανά', actionAttr: 'data-arrows-action="solo-retry"' },
            { label: '🏠 Αρχική', actionAttr: 'data-arrows-action="solo-home"' },
          ]
        : [
            {
              label: `▶️ Επίπεδο ${s.level + 1}`,
              actionAttr: 'data-arrows-action="solo-next"',
              primary: true,
            },
            { label: '↻ Ξανά', actionAttr: 'data-arrows-action="solo-retry"' },
            { label: '🏠 Αρχική', actionAttr: 'data-arrows-action="solo-home"' },
          ],
    });
  }

  private soloHtml(): string {
    const s = this.solo;
    return `
      <div class="arrows-toolbar" aria-label="Κατάσταση παιχνιδιού">
        <span class="arrows-pill arrows-pill-level" aria-label="Επίπεδο ${s.level}">🏹 ${s.level}</span>
        ${s.shape ? `<span class="arrows-pill arrows-pill-shape">${s.shape.emoji} ${s.shape.name}</span>` : ''}
        ${this.heartsHtml(s.hearts)}
        <span class="arrows-pill" data-arrows-remaining aria-label="Μένουν ${s.arrows.length} βέλη">🎯 ${s.arrows.length}</span>
        <span class="arrows-pill" data-arrows-timer>⏱️ ${formatTime(this.soloElapsedMs)}</span>
      </div>
      ${this.boardHtml(s, s.status === 'playing')}
      <div class="arrows-round-btns">
        <button type="button" class="arrows-round-btn" data-arrows-action="solo-restart"
          aria-label="Νέα πίστα" title="Νέα πίστα">🔀</button>
        <button type="button" class="arrows-round-btn" data-arrows-action="solo-undo"
          aria-label="Αναίρεση" title="Αναίρεση">↩️</button>
        <button type="button" class="arrows-round-btn" data-arrows-action="solo-hint"
          aria-label="Βοήθεια" title="Βοήθεια">💡</button>
      </div>
      ${this.soloEndCardHtml()}`;
  }

  private menuHtml(profile: Profile | null): string {
    if (!isCloudConfigured()) {
      return `        <p class="arrows-prompt">Οι μάχες δεν είναι διαθέσιμες αυτή τη στιγμή.</p>`;
    }
    if (!profile) {
      const pending = pendingArrowsCode();
      return `
                <p class="arrows-prompt">⚔️ Οι μάχες παίζονται με προφίλ, με όλη την οικογένεια!</p>
        ${pending ? `<p class="arrows-note">Ο κωδικός <strong>${escapeHtml(pending)}</strong> κρατήθηκε· θα μπεις μόλις συνδεθείς.</p>` : ''}
        <div class="arrows-controls">
          <button type="button" class="arrows-big-btn primary" data-arrows-action="open-profile">👤 Προφίλ</button>
        </div>`;
    }
    const pending = pendingArrowsCode();
    const active = activeArrowsRef();
    const params = arrowsLevelParams(this.battleLevel);
    const levelOptions = Array.from({ length: ARROWS_BATTLE_MAX_LEVEL }, (_, i) => i + 1)
      .map(
        (level) =>
          `<option value="${level}"${level === this.battleLevel ? ' selected' : ''}>Επίπεδο ${level}${arrowsLevelParams(level).shape ? ` ${arrowsLevelParams(level).shape?.emoji}` : ''}</option>`,
      )
      .join('');
    return `
            <p class="arrows-prompt">⚔️ 2–4 παίκτες · ίδια πίστα · ποιος θα διώξει όλα τα βέλη πρώτος;</p>
      ${
        active && active.profileId === profile.id
          ? `<div class="arrows-controls">
               <button type="button" class="arrows-big-btn primary" data-arrows-action="resume" ${this.busy ? 'disabled' : ''}>
                 ↩️ Συνέχεια μάχης ${escapeHtml(active.code)}
               </button>
             </div>`
          : ''
      }
      <div class="arrows-controls">
        <label class="arrows-level-label" for="arrowsBattleLevel">🏹</label>
        <select id="arrowsBattleLevel" class="arrows-level-select" data-arrows-level-select
          aria-label="Επίπεδο μάχης">${levelOptions}</select>
        <span class="arrows-note">${params.size}×${params.size} · ${params.count} βέλη${params.shape ? ` · ${params.shape.emoji} ${params.shape.name}` : ''}</span>
      </div>
      <div class="arrows-controls">
        <button type="button" class="arrows-big-btn primary" data-arrows-action="create" ${this.busy ? 'disabled' : ''}>
          ⚔️ Νέα μάχη
        </button>
      </div>
      <form class="arrows-join" data-arrows-join-form>
        <label class="arrows-join-label" for="arrowsJoinCode">Κωδικός μάχης</label>
        <div class="arrows-join-row">
          <input id="arrowsJoinCode" name="code" type="text" autocomplete="off"
            autocapitalize="characters" spellcheck="false" placeholder="π.χ. K7X2P9"
            value="${escapeHtml(pending)}" required />
          <button type="submit" class="arrows-big-btn" ${this.busy ? 'disabled' : ''}>▶️ Μπες</button>
        </div>
      </form>
      ${this.menuError ? `<p class="arrows-error" role="alert">${escapeHtml(this.menuError)}</p>` : ''}`;
  }

  private scoreboardHtml(state: ArrowsBattleState, profile: Profile | null): string {
    const ranked = rankArrowsPlayers(state.players);
    const chips = ranked
      .map((player) => {
        const color = SLOT_COLORS[(player.slot - 1) % SLOT_COLORS.length] as string;
        const isMe = profile !== null && player.profileId === profile.id;
        const medal = state.battle.status === 'finished' ? medalForRank(player.rank) : '';
        const statusIcon =
          player.status === 'finished'
            ? '🏁'
            : player.status === 'failed'
              ? '💧'
              : player.status === 'left'
                ? '👋'
                : `🎯 ${player.arrowsRemaining}`;
        return `<span class="arrows-chip${isMe ? ' me' : ''}${player.status === 'left' ? ' left' : ''}"
          style="border-color:${color}">
          ${medal} ${escapeHtml(player.avatar ?? '⭐')} ${escapeHtml(player.displayName ?? 'Παίκτης')}
          <strong>${statusIcon}</strong>
        </span>`;
      })
      .join('');
    return `<div class="arrows-scoreboard" aria-label="Πρόοδος παικτών">${chips}</div>`;
  }

  private resultListHtml(state: ArrowsBattleState, profile: Profile | null): string {
    const ranked = rankArrowsPlayers(state.players);
    const rows = ranked
      .map((player) => {
        const isMe = profile !== null && player.profileId === profile.id;
        const detail =
          player.status === 'finished'
            ? `🏁 ${player.elapsedMs !== null ? formatTime(player.elapsedMs) : ''} · ${'💧'.repeat(player.hearts)}`
            : player.status === 'failed'
              ? `💧 ${player.arrowsCleared}/${state.battle.totalArrows} βέλη`
              : `👋 ${player.arrowsCleared}/${state.battle.totalArrows} βέλη`;
        return `<li class="arrows-player${isMe ? ' me' : ''}">
          <span aria-hidden="true">${medalForRank(player.rank) || '⭐'}</span>
          <strong>${escapeHtml(player.avatar ?? '⭐')} ${escapeHtml(player.displayName ?? 'Παίκτης')}${isMe ? ' (εσύ)' : ''}</strong>
          <span>${detail}</span>
        </li>`;
      })
      .join('');
    return `<ul class="arrows-players">${rows}</ul>`;
  }

  private battleHtml(profile: Profile | null): string {
    const session = this.session;
    if (!session?.state) {
      return `        <p class="arrows-prompt" aria-live="polite">⏳ Φόρτωση μάχης…</p>`;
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
                <p class="arrows-prompt">${active.length < 2 ? '👥 Περιμένουμε παίκτες (2–4)!' : me?.ready ? '⏳ Περιμένουμε τους υπόλοιπους…' : '✅ Πάτα «Έτοιμος» όταν είστε όλοι εδώ!'}</p>
        <p class="arrows-note">🏹 Επίπεδο ${battle.level}${arrowsLevelParams(battle.level).shape ? ` · ${arrowsLevelParams(battle.level).shape?.emoji} ${arrowsLevelParams(battle.level).shape?.name}` : ''} · ${battle.totalArrows} βέλη · 💧💧💧</p>
        <p class="arrows-code" aria-label="Κωδικός μάχης">${escapeHtml(battle.code)}</p>
        <div class="arrows-controls">
          <button type="button" class="arrows-big-btn" data-arrows-action="copy-code">📋 Κωδικός</button>
          <button type="button" class="arrows-big-btn" data-arrows-action="share">🔗 Πρόσκληση</button>
        </div>
        <ul class="arrows-players">
          ${players
            .map(
              (player) => `<li class="arrows-player${player.profileId === profile?.id ? ' me' : ''}">
                <span aria-hidden="true">${escapeHtml(player.avatar ?? '⭐')}</span>
                <strong>${escapeHtml(player.displayName ?? 'Παίκτης')}${player.profileId === profile?.id ? ' (εσύ)' : ''}</strong>
                <span>${player.ready ? '✅ Έτοιμος/η' : '⏳ Περιμένει'}</span>
              </li>`,
            )
            .join('')}
          ${Array.from(
            { length: Math.max(0, 4 - active.length) },
            () =>
              '<li class="arrows-player empty"><span aria-hidden="true">❓</span><strong>Ελεύθερη θέση</strong></li>',
          ).join('')}
        </ul>
        <div class="arrows-controls">
          <button type="button" class="arrows-big-btn primary" data-arrows-action="ready"
            ${active.length < 2 || this.busy ? 'disabled' : ''}>
            ${me?.ready ? `⏳ Έτοιμοι ${readyCount}/${active.length}` : '✅ Έτοιμος!'}
          </button>
          <button type="button" class="arrows-big-btn" data-arrows-action="leave">🚪 Αποχώρηση</button>
        </div>
        ${this.menuError ? `<p class="arrows-error" role="alert">${escapeHtml(this.menuError)}</p>` : ''}`;
    }

    if (battle.status === 'finished') {
      const ranked = rankArrowsPlayers(players);
      const myRank = ranked.find((player) => player.profileId === profile?.id)?.rank;
      return `
                <p class="arrows-result">${myRank === 1 ? '🏆 Κέρδισες!' : `${medalForRank(myRank ?? null)} Θέση ${myRank ?? '—'}`}</p>
        ${this.resultListHtml(session.state, profile)}
        <div class="arrows-controls">
          <button type="button" class="arrows-big-btn primary" data-arrows-action="rematch" ${this.busy ? 'disabled' : ''}>🔁 Ρεβάνς για όλους</button>
          <button type="button" class="arrows-big-btn" data-arrows-action="close-battle">🏠 Τέλος</button>
        </div>
        ${this.menuError ? `<p class="arrows-error" role="alert">${escapeHtml(this.menuError)}</p>` : ''}`;
    }

    // countdown / playing
    const board = session.board;
    const myDone = me?.status === 'finished' || me?.status === 'failed';
    const elapsedMs =
      battle.startsAt !== null
        ? Math.max(0, Date.now() - Date.parse(battle.startsAt))
        : 0;
    return `
      <div class="arrows-toolbar" aria-label="Κατάσταση μάχης">
        <span class="arrows-pill arrows-pill-level" aria-label="Επίπεδο ${battle.level}">🏹 ${battle.level}</span>
        ${board ? this.heartsHtml(board.hearts) : ''}
        <span class="arrows-pill" data-arrows-remaining>🎯 ${board?.arrows.length ?? battle.totalArrows}</span>
        <span class="arrows-pill" data-arrows-timer>⏱️ ${formatTime(elapsedMs)}</span>
        <button type="button" class="arrows-icon-btn arrows-leave-btn" data-arrows-action="leave"
          aria-label="Αποχώρηση" title="Αποχώρηση">🚪</button>
      </div>
      ${this.scoreboardHtml(session.state, profile)}
      ${
        myDone
          ? `<p class="arrows-prompt">${me?.status === 'finished' ? '🏁 Τέλειωσες! Περιμένουμε τους υπόλοιπους…' : '💧 Έχασες τις σταγόνες. Περιμένουμε τους υπόλοιπους…'}</p>`
          : ''
      }
      ${
        board
          ? this.boardHtml(
              board,
              session.unlocked && !myDone && board.status === 'playing',
              countingDown
                ? `<div class="arrows-countdown-overlay" aria-live="assertive">
                     <span class="arrows-countdown" data-arrows-countdown>${Math.ceil(remaining as number)}</span>
                     <span class="arrows-countdown-label">🏹 Ετοιμάσου…</span>
                   </div>`
                : '',
            )
          : ''
      }
      ${this.menuError ? `<p class="arrows-error" role="alert">${escapeHtml(this.menuError)}</p>` : ''}`;
  }

  // -------------------------------------------------------------- actions

  private onChange(event: Event): void {
    const select = (event.target as HTMLElement).closest<HTMLSelectElement>(
      '[data-arrows-level-select]',
    );
    if (!select) return;
    this.battleLevel = Math.min(
      ARROWS_BATTLE_MAX_LEVEL,
      Math.max(1, Math.round(Number(select.value)) || 1),
    );
    this.render(true);
  }

  private onPointerDown(event: PointerEvent): void {
    const target = event.target as HTMLElement;
    const svg = target.closest<SVGSVGElement>('[data-arrows-interactive]');
    if (!svg || svg.dataset.arrowsInteractive !== '1') return;
    const arrowId = this.pickArrow(svg, event);
    if (arrowId === null) return;
    event.preventDefault();
    this.onArrowTap(arrowId);
  }

  /**
   * Dense boards pack parallel lines a cell apart, so the topmost hit
   * stroke is often not the line under the finger. Pick the arrow
   * whose body is geometrically nearest to the tap instead.
   */
  private pickArrow(svg: SVGSVGElement, event: PointerEvent): number | null {
    const board =
      this.mode === 'solo' ? this.solo : this.session?.board ?? null;
    if (!board) return null;
    const rect = svg.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return null;
    // The board stretches vertically (preserveAspectRatio="none"), so
    // width and height map to the grid independently.
    const span = board.size + 0.7;
    const px = ((event.clientX - rect.left) / rect.width) * span - 0.35;
    const py = ((event.clientY - rect.top) / rect.height) * span - 0.35;
    return pickNearestArrow(
      board.arrows,
      px,
      py,
      rect.width / span,
      rect.height / span,
    );
  }

  private onKeyDown(event: KeyboardEvent): void {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const target = event.target as HTMLElement;
    const arrowEl = target.closest<HTMLElement>('[data-arrows-arrow]');
    if (!arrowEl) return;
    const svg = arrowEl.closest<HTMLElement>('[data-arrows-interactive]');
    if (svg?.dataset.arrowsInteractive !== '1') return;
    event.preventDefault();
    this.onArrowTap(Number(arrowEl.dataset.arrowsArrow));
  }

  private onClick(event: Event): void {
    const target = event.target as HTMLElement;
    // Arrow taps are handled on pointerdown; the trailing click is
    // ignored so one tap never counts twice.
    if (target.closest('[data-arrows-arrow]')) return;
    const button = target.closest<HTMLElement>('[data-arrows-action]');
    if (!button || (button as HTMLButtonElement).disabled) return;
    const action = button.dataset.arrowsAction;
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
      case 'solo-prev':
        this.startSoloLevel(this.solo.level - 1, randomSeed());
        break;
      case 'solo-next-level':
        this.startSoloLevel(
          Math.min(this.soloProgress.unlockedLevel, this.solo.level + 1),
          randomSeed(),
        );
        break;
      case 'solo-next':
        this.startSoloLevel(Math.min(ARROWS_MAX_LEVEL, this.solo.level + 1), randomSeed());
        break;
      case 'solo-retry':
        this.startSoloLevel(this.solo.level, this.solo.seed);
        break;
      case 'solo-random':
        // Random max-difficulty board: difficulty caps at level 30 and
        // shapes cycle, so a late level gives a fresh silhouette.
        this.startSoloLevel(
          ARROWS_MAX_LEVEL - Math.floor(Math.random() * 17),
          randomSeed(),
        );
        break;
      case 'solo-home':
        this.deps.goHome();
        break;
      case 'solo-restart':
        this.startSoloLevel(this.solo.level, randomSeed());
        break;
      case 'solo-hint':
        this.showHint(this.solo);
        break;
      case 'solo-undo':
        if (undoArrows(this.solo)) {
          // A restored arrow stops slithering out.
          for (const [id, entry] of this.exiting) {
            if (entry.board === this.solo && this.solo.arrows.some((a) => a.id === id)) {
              this.exiting.delete(id);
            }
          }
          this.deps.play('undo');
          this.hintId = null;
          this.render(true);
        }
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
    const url = arrowsShareUrl(window.location.href, code);
    const shareData = {
      title: 'Βέλη — Μάχη',
      text: `Μπες στη μάχη «Βέλη»! Κωδικός: ${code}`,
      url,
    };
    if (navigator.share) {
      await navigator.share(shareData).catch(() => undefined);
    } else {
      await this.copyText(url, '🔗 Ο σύνδεσμος αντιγράφηκε.');
    }
  }

  private showHint(board: ArrowsState): void {
    const hint = hintArrowId(board);
    if (hint === null) return;
    this.deps.play('hint');
    this.hintId = hint;
    this.render(true);
    if (this.hintTimer !== null) window.clearTimeout(this.hintTimer);
    this.hintTimer = window.setTimeout(() => {
      this.hintId = null;
      this.render(true);
    }, 1800);
  }

  private shake(arrowId: number, blockerIds: number[], heartLostIndex: number): void {
    this.shakeId = arrowId;
    this.blockerIds = new Set(blockerIds);
    this.heartLostIndex = heartLostIndex;
    // Immediate DOM feedback, no full re-render (which would also
    // restart any snake exits still animating).
    for (const el of this.root.querySelectorAll<SVGGElement>('[data-arrows-arrow]')) {
      const id = Number(el.dataset.arrowsArrow);
      el.classList.toggle('shake', id === arrowId);
      el.classList.toggle('blocker', this.blockerIds.has(id));
    }
    if (this.shakeTimer !== null) window.clearTimeout(this.shakeTimer);
    this.shakeTimer = window.setTimeout(() => {
      this.shakeId = null;
      this.blockerIds = new Set();
      this.heartLostIndex = null;
      for (const node of this.root.querySelectorAll('.arrows-arrow.shake, .arrows-arrow.blocker')) {
        node.classList.remove('shake', 'blocker');
      }
      const hearts = this.root.querySelector('[data-arrows-hearts]');
      hearts?.querySelector('.heart-lost')?.classList.remove('heart-lost');
    }, 650);
  }

  /** Updates drops/remaining in place; no board re-render. */
  private updateHud(board: ArrowsState): void {
    const remaining = this.root.querySelector('[data-arrows-remaining]');
    if (remaining) remaining.textContent = `🎯 ${board.arrows.length}`;
    const hearts = this.root.querySelector('[data-arrows-hearts]');
    if (hearts) hearts.outerHTML = this.heartsHtml(board.hearts);
  }

  private clearExiting(): void {
    this.exiting.clear();
    if (this.exitRaf !== null) {
      cancelAnimationFrame(this.exitRaf);
      this.exitRaf = null;
    }
  }

  // ----------------------------------------------------------------- solo

  private startSoloLevel(level: number, seed: number): void {
    this.solo = createArrowsLevel(level, seed);
    this.soloProgress.currentLevel = this.solo.level;
    saveSoloProgress(this.deps.getProfile()?.id ?? null, this.soloProgress);
    this.soloStartedAt = null;
    this.soloElapsedMs = 0;
    this.soloCardVisible = false;
    this.soloNewRecord = false;
    this.soloScoreSubmitted = false;
    if (this.soloCardTimer !== null) {
      window.clearTimeout(this.soloCardTimer);
      this.soloCardTimer = null;
    }
    this.clearExiting();
    this.shakeId = null;
    this.hintId = null;
    this.blockerIds = new Set();
    this.heartLostIndex = null;
    this.stopSoloTimer();
    this.render(true);
  }

  private stopSoloTimer(): void {
    if (this.soloTimer !== null) {
      window.clearInterval(this.soloTimer);
      this.soloTimer = null;
    }
  }

  private ensureSoloTimer(): void {
    if (this.soloStartedAt !== null) return;
    // Backdate by already-elapsed time so pause/resume keeps the total.
    this.soloStartedAt = Date.now() - this.soloElapsedMs;
    this.soloTimer = window.setInterval(() => {
      if (this.soloStartedAt === null) return;
      this.soloElapsedMs = Date.now() - this.soloStartedAt;
      const el = this.root.querySelector('[data-arrows-timer]');
      if (el && this.mode === 'solo') el.textContent = `⏱️ ${formatTime(this.soloElapsedMs)}`;
    }, 500);
  }

  private onSoloResolved(): void {
    if (this.soloStartedAt !== null) {
      this.soloElapsedMs = Date.now() - this.soloStartedAt;
    }
    this.stopSoloTimer();
    if (this.solo.status === 'won') {
      const level = this.solo.level;
      this.soloProgress.unlockedLevel = Math.max(
        this.soloProgress.unlockedLevel,
        Math.min(ARROWS_MAX_LEVEL, level + 1),
      );
      const key = String(level);
      const best = this.soloProgress.bestTimesMs[key];
      this.soloNewRecord = best !== undefined && this.soloElapsedMs < best;
      if (!best || this.soloElapsedMs < best) {
        this.soloProgress.bestTimesMs[key] = this.soloElapsedMs;
      }
      saveSoloProgress(this.deps.getProfile()?.id ?? null, this.soloProgress);
      this.deps.play('win');
      this.deps.vibrate([60, 40, 60, 40, 120]);
    } else if (this.solo.status === 'failed') {
      this.deps.play('lose');
      this.deps.vibrate(80);
    }
    if (!this.soloScoreSubmitted) {
      this.soloScoreSubmitted = true;
      this.deps.onGameScore?.({
        game: 'arrows',
      difficulty: 'solo',
        score: this.solo.status === 'won' ? this.solo.level : 0,
        won: this.solo.status === 'won',
      });
    }
    if (this.soloCardTimer !== null) window.clearTimeout(this.soloCardTimer);
    this.soloCardTimer = window.setTimeout(
      () => {
        this.soloCardTimer = null;
        this.soloCardVisible = true;
        if (this.mode === 'solo') this.render(true);
      },
      this.solo.status === 'won' ? 800 : 550,
    );
  }

  // ------------------------------------------------------------ arrow tap

  private onArrowTap(arrowId: number): void {
    if (this.exiting.has(arrowId)) return;
    if (this.mode === 'solo') {
      this.tapBoard(this.solo, arrowId, () => {
        if (this.solo.status !== 'playing') this.onSoloResolved();
      });
      return;
    }
    if (this.mode !== 'battle') return;
    const session = this.session;
    if (!session?.board || !session.unlocked) return;
    const me = session.state?.players.find(
      (player) => player.profileId === this.deps.getProfile()?.id,
    );
    if (me?.status === 'finished' || me?.status === 'failed' || me?.status === 'left') {
      return;
    }
    this.tapBoard(session.board, arrowId, () => this.reportBattleProgress());
  }

  /**
   * Shared tap flow, built for instant response: a free arrow is
   * removed from the logical board the moment it is tapped (so it no
   * longer blocks lanes and the next arrow can be tapped right away)
   * while its snake exit animates concurrently with any others. A
   * blocked arrow shakes, its blockers flash red, and a drop is lost —
   * all immediately, without a full board re-render.
   */
  private tapBoard(board: ArrowsState, arrowId: number, after: () => void): void {
    if (board.status !== 'playing') return;
    const arrow = board.arrows.find((candidate) => candidate.id === arrowId);
    if (!arrow) return;
    if (this.mode === 'solo') this.ensureSoloTimer();
    if (this.hintId !== null) {
      this.hintId = null;
      this.root.querySelector('.arrows-arrow.hint')?.classList.remove('hint');
      this.root.querySelector('.arrows-hint-lane')?.remove();
    }
    if (isArrowFree(arrow, board.arrows, board.size)) {
      tapArrow(board, arrowId);
      this.deps.play('whoosh');
      this.deps.vibrate(20);
      const duration = reducedMotion()
        ? 60
        : exitDurationMs(buildExitTrack(arrow, board.size), bodyLength(arrow));
      this.exiting.set(arrowId, {
        board,
        arrow,
        startedAt: performance.now(),
        duration,
      });
      const el = this.root.querySelector<SVGGElement>(
        `[data-arrows-arrow="${arrowId}"]`,
      );
      el?.classList.add('exiting');
      el?.removeAttribute('tabindex');
      this.updateHud(board);
      after();
      this.startExitLoop();
      if (board.status !== 'playing') this.render(true);
      return;
    }
    const blockers = blockingArrows(arrow, board.arrows, board.size).map((a) => a.id);
    const heartsBefore = board.hearts;
    tapArrow(board, arrowId);
    this.deps.play('thud');
    this.deps.vibrate(50);
    this.updateHud(board);
    after();
    if (board.status !== 'playing') {
      this.render(true);
      return;
    }
    this.shake(arrowId, blockers, heartsBefore - 1);
  }

  /**
   * One rAF loop animates every exiting arrow as a «φιδάκι»: the head
   * leads straight through its lane beyond the edge and the body
   * follows its own track, bends travelling along it and straightening
   * as it leaves. Elements are looked up per frame, so a re-render
   * (battle polling, win banner) never strands an animation; finished
   * arrows are removed from the DOM and the exiting set.
   */
  private startExitLoop(): void {
    if (this.exitRaf !== null) return;
    const frame = (now: number): void => {
      this.exitRaf = null;
      for (const [id, entry] of [...this.exiting]) {
        const t = Math.min(1, (now - entry.startedAt) / entry.duration);
        const el = this.root.querySelector<SVGGElement>(
          `[data-arrows-arrow="${id}"]`,
        );
        if (el && t < 1) {
          const track = buildExitTrack(entry.arrow, entry.board.size);
          const body = bodyLength(entry.arrow);
          const maxTravel = Math.max(0, trackLength(track) - body);
          const win = snakeWindow(track, body, snakeEase(t) * maxTravel, 0.12);
          const pts = win.points.map(([x, y]) => `${x},${y}`).join(' ');
          el.querySelector('.arrows-body')?.setAttribute('points', pts);
          el.querySelector('.arrows-head')?.setAttribute(
            'points',
            headPolygon(win.head, win.headDir),
          );
        }
        if (t >= 1) {
          this.exiting.delete(id);
          el?.remove();
        }
      }
      if (this.exiting.size > 0) {
        this.exitRaf = requestAnimationFrame(frame);
      }
    };
    this.exitRaf = requestAnimationFrame(frame);
  }

  // --------------------------------------------------------------- battle

  private async createBattle(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.menuError = '';
    this.render(true);
    try {
      const params = arrowsLevelParams(this.battleLevel);
      const state = await createArrowsBattle(params.level, params.count);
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
      const state = await joinArrowsBattle(code);
      setPendingArrowsCode(null);
      this.enterBattle(state);
    } catch (error) {
      this.menuError = friendlyError(error);
    } finally {
      this.busy = false;
      this.render(true);
    }
  }

  private async resumeBattle(): Promise<void> {
    const active = activeArrowsRef();
    const profile = this.deps.getProfile();
    if (!active || !profile || this.busy) return;
    this.busy = true;
    try {
      const state = await fetchArrowsBattleState(active.battleId, profile.familyId);
      if (!state || ['finished', 'cancelled', 'expired'].includes(state.battle.status)) {
        setActiveArrowsRef(null);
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

  private enterBattle(state: ArrowsBattleState): void {
    this.cleanupSession();
    const session: ArrowsSession = {
      battleId: state.battle.id,
      state,
      unsubscribe: subscribeArrowsBattle(state.battle.id, () => void this.refreshBattle()),
      pollTimer: window.setInterval(() => void this.refreshBattle(), 2500),
      countdownTimer: null,
      boardKey: '',
      board: null,
      unlocked: false,
      resultShown: state.battle.status === 'finished',
      reportChain: Promise.resolve(),
    };
    this.session = session;
    this.mode = 'battle';
    this.menuError = '';
    this.clearExiting();
    this.shakeId = null;
    this.hintId = null;
    this.blockerIds = new Set();
    this.heartLostIndex = null;
    const profile = this.deps.getProfile();
    if (profile) {
      setActiveArrowsRef({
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
    let state: ArrowsBattleState | null;
    try {
      state = await fetchArrowsBattleState(session.battleId, profile.familyId);
    } catch {
      return; // Polling/realtime will retry.
    }
    if (this.session !== session) return;
    if (!state) {
      setActiveArrowsRef(null);
      this.cleanupSession();
      this.mode = 'menu';
      this.deps.toast('Η μάχη δεν βρέθηκε.');
      this.render(true);
      return;
    }
    this.handleState(state);
    this.render();
    this.updateBattleTimerLabel();
  }

  private updateBattleTimerLabel(): void {
    const battle = this.session?.state?.battle;
    if (!battle?.startsAt || this.mode !== 'battle') return;
    const el = this.root.querySelector('[data-arrows-timer]');
    if (el) {
      el.textContent = `⏱️ ${formatTime(Math.max(0, Date.now() - Date.parse(battle.startsAt)))}`;
    }
  }

  private handleState(state: ArrowsBattleState): void {
    const session = this.session;
    const profile = this.deps.getProfile();
    if (!session || !profile) return;
    session.state = state;
    const { battle, players } = state;
    setActiveArrowsRef({ battleId: battle.id, code: battle.code, profileId: profile.id });

    if (battle.status === 'cancelled' || battle.status === 'expired') {
      setActiveArrowsRef(null);
      this.cleanupSession();
      this.mode = 'menu';
      this.deps.toast(battle.status === 'expired' ? 'Η μάχη έληξε.' : 'Η μάχη ακυρώθηκε.');
      return;
    }

    // Same seeded board on every device. Rejoining mid-battle recreates
    // the board from the start (family trust model, like Τριάδες); a
    // player who already finished/failed sees that state instead.
    if (battle.status === 'countdown' || battle.status === 'playing') {
      if (session.boardKey !== battle.id) {
        session.boardKey = battle.id;
        session.board = createArrowsLevel(battle.level, battle.seed);
        const me = players.find((player) => player.profileId === profile.id);
        if (me?.status === 'finished') {
          session.board.arrows = [];
          session.board.status = 'won';
          session.board.hearts = me.hearts;
        } else if (me?.status === 'failed') {
          session.board.status = 'failed';
          session.board.hearts = 0;
        }
        session.unlocked = false;
      }
      const remaining = countdownSeconds(battle.startsAt, Date.now());
      if (battle.status === 'playing' || remaining === null || remaining <= 0) {
        // The server row may stay in 'countdown' until the first
        // progress report, so an elapsed countdown unlocks on every
        // refresh (the locked-board lesson from the tile battle).
        const firstUnlock = !session.unlocked;
        session.unlocked = true;
        if (firstUnlock && battle.status === 'countdown') {
          this.deps.toast('🏹 Ξεκίνα!');
          this.deps.play('match');
        }
      } else {
        session.unlocked = false;
        this.startCountdownTicker();
      }
    }

    if (battle.status === 'finished') {
      setActiveArrowsRef(null);
      if (!session.resultShown) {
        session.resultShown = true;
        const ranked = rankArrowsPlayers(players);
        const myRank = ranked.find((player) => player.profileId === profile.id)?.rank;
        const me = players.find((player) => player.profileId === profile.id);
        if (me && me.status !== 'left') {
          this.deps.onGameScore?.({
            game: 'arrows',
            difficulty: 'battle',
            score: me.status === 'finished' ? battle.level : 0,
            won: myRank === 1,
            clientEventId: `battle:arrows:${battle.id}:${profile.id}`,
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
          this.deps.toast('🏹 Ξεκίνα!');
          this.deps.play('match');
        }
        this.render(true);
        void this.refreshBattle();
        return;
      }
      const el = this.root.querySelector('[data-arrows-countdown]');
      if (el) el.textContent = String(Math.ceil(remaining));
    };
    session.countdownTimer = window.setInterval(tick, 250);
    tick();
  }

  private mergeKnownPlayers(state: ArrowsBattleState): void {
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

  /** Reports local progress; finish/fail use their own RPCs. */
  private reportBattleProgress(): void {
    const session = this.session;
    const board = session?.board;
    if (!session || !board) return;
    const progress = {
      arrowsCleared: board.total - board.arrows.length,
      hearts: board.hearts,
      moves: board.moves,
    };
    const status = board.status;
    session.reportChain = session.reportChain.then(async () => {
      if (this.session !== session) return;
      try {
        let state: ArrowsBattleState;
        if (status === 'won') {
          state = await finishArrowsBattle(session.battleId, progress);
          this.deps.toast('🏁 Τέλειωσες!');
        } else if (status === 'failed') {
          state = await failArrowsBattle(session.battleId, {
            ...progress,
            arrowsRemaining: board.arrows.length,
          });
          this.deps.toast('💧 Έχασες τις σταγόνες.');
        } else {
          state = await reportArrowsProgress(session.battleId, progress);
        }
        if (this.session !== session) return;
        this.mergeKnownPlayers(state);
        this.handleState(state);
        this.render(true);
      } catch {
        // Polling/realtime will resync; the next tap reports again.
        void this.refreshBattle();
      }
    });
  }

  private async toggleReady(): Promise<void> {
    const session = this.session;
    const profile = this.deps.getProfile();
    if (!session?.state || !profile || this.busy) return;
    const me = session.state.players.find((player) => player.profileId === profile.id);
    this.busy = true;
    try {
      const state = await setArrowsReady(session.battleId, !(me?.ready ?? false));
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
    this.busy = true;
    try {
      await leaveArrowsBattle(session.battleId);
    } catch {
      // Leaving locally regardless; the server expires stale battles.
    } finally {
      this.busy = false;
    }
    setActiveArrowsRef(null);
    this.cleanupSession();
    this.mode = 'menu';
    this.render(true);
  }

  private async rematch(): Promise<void> {
    const session = this.session;
    if (!session || this.busy) return;
    this.busy = true;
    try {
      const state = await rematchArrowsBattle(session.battleId);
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
export function bindArrowsJoinForm(root: HTMLElement, game: ArrowsGame): void {
  root.addEventListener('submit', (event) => {
    const form = (event.target as HTMLElement).closest('[data-arrows-join-form]');
    if (!form) return;
    event.preventDefault();
    const code = normalizeCode(
      String(new FormData(form as HTMLFormElement).get('code') ?? ''),
    );
    if (code) void game.joinWithCode(code);
  });
}
