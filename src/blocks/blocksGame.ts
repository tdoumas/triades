import type { SoundEffect } from '../audio';
import { blocksStars, endCardHtml } from '../endCard';
import { emptyBlocksBests, type BlocksBests } from '../gameHome';
import { stopSpeaking } from '../speech';
import {
  activeBlocksRef,
  blocksShareUrl,
  createBlocksBattle,
  fetchBlocksBattleState,
  finishBlocksBattle,
  joinBlocksBattle,
  leaveBlocksBattle,
  pendingBlocksCode,
  rankBlocksPlayers,
  rematchBlocksBattle,
  reportBlocksProgress,
  setActiveBlocksRef,
  setBlocksReady,
  setPendingBlocksCode,
  subscribeBlocksBattle,
} from '../cloud/blocksBattle';
import { friendlyError, isCloudConfigured } from '../cloud/client';
import type { GameScoreSubmission } from '../cloud/gameScores';
import { countdownSeconds, escapeHtml, medalForRank, normalizeCode } from '../cloud/helpers';
import type { BlocksBattleState, Profile } from '../cloud/types';
import {
  BLOCKS_DIFFICULTIES,
  BLOCK_COLORS,
  BLOCK_GRADIENTS,
  BOARD_SIZE,
  blocksDifficultyConfig,
  canPlace,
  createBlocksGame,
  isBlocksDifficulty,
  pieceFits,
  placePiece,
  previewClears,
  undoBlocks,
  type BlocksDifficulty,
  type BlocksState,
  type Piece,
} from './engine';

export interface BlocksGameDeps {
  getProfile(): Profile | null;
  openProfile(): void;
  toast(message: string): void;
  play(effect: SoundEffect): void;
  vibrate(pattern: number | number[]): void;
  /** Lets the shell lock navigation during a live blocks battle. */
  onBattleActiveChange(active: boolean): void;
  /** Per-game family leaderboard submission (signed-in profiles). */
  onGameScore?(submission: GameScoreSubmission): void;
  /** Back to the home game picker (end-of-game card). */
  goHome(): void;
}

type BlocksMode = 'setup' | 'solo' | 'menu' | 'battle';

interface BlocksSession {
  battleId: string;
  state: BlocksBattleState | null;
  unsubscribe: () => void;
  pollTimer: number;
  countdownTimer: number | null;
  boardKey: string;
  board: BlocksState | null;
  unlocked: boolean;
  resultShown: boolean;
  reportChain: Promise<void>;
}

const DIFFICULTY_KEY = 'triades-blocks-difficulty-v1';
// v2: scoring model changed (clear/streak/empty bonuses), so old bests
// are not comparable and start fresh. Leaderboard best stays historical.
const BEST_KEY = 'triades-blocks-best-v2';
const SLOT_COLORS = ['#2f9e6e', '#e8590c', '#1971c2', '#a61e4d'];
/** How far above the finger the dragged piece floats (px). */
const DRAG_LIFT_PX = 52;

function storedDifficulty(): BlocksDifficulty {
  try {
    const value = localStorage.getItem(DIFFICULTY_KEY);
    return isBlocksDifficulty(value) ? value : 'kids';
  } catch {
    return 'kids';
  }
}

function storeDifficulty(difficulty: BlocksDifficulty): void {
  try {
    localStorage.setItem(DIFFICULTY_KEY, difficulty);
  } catch {
    // Storage unavailable; difficulty still applies this session.
  }
}

/** Solo bests per profile + difficulty on this device (guest included). */
export function loadBlocksBests(profileId: string | null): BlocksBests {
  const bests = emptyBlocksBests();
  try {
    const raw = localStorage.getItem(BEST_KEY);
    if (!raw) return bests;
    const all = JSON.parse(raw) as Record<string, Partial<BlocksBests>>;
    const entry = all[profileId ?? 'guest'];
    if (!entry) return bests;
    for (const difficulty of ['kids', 'family', 'hard'] as const) {
      const value = entry[difficulty];
      if (value) {
        bests[difficulty] = {
          bestScore: Math.max(0, Math.round(value.bestScore ?? 0) || 0),
          games: Math.max(0, Math.round(value.games ?? 0) || 0),
        };
      }
    }
    return bests;
  } catch {
    return bests;
  }
}

function saveBlocksBests(profileId: string | null, bests: BlocksBests): void {
  try {
    const raw = localStorage.getItem(BEST_KEY);
    const all = raw ? (JSON.parse(raw) as Record<string, BlocksBests>) : {};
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

interface DragState {
  trayIndex: number;
  pointerId: number;
  startX: number;
  startY: number;
  dragging: boolean;
  clone: HTMLElement | null;
  cellPx: number;
  target: { row: number; col: number; valid: boolean } | null;
  overBoard: boolean;
}

interface LastClear {
  cells: number[];
  colors: Map<number, string>;
  points: number;
  units: number;
  streak: number;
  clearBonus: number;
  streakBonus: number;
  emptyBonus: number;
  at: number;
}

/**
 * «🧱 Μπλοκάκια» — drag polyomino pieces onto a 9×9 board; full rows,
 * columns and 3×3 boxes clear. Solo works for guests/offline with a
 * difficulty setup; battles give everyone the same seeded piece
 * sequence and rank by score. Tap-to-select + tap-to-place is the
 * fallback for small fingers.
 */
export class BlocksGame {
  private mode: BlocksMode = 'setup';
  private visible = false;
  private profileWatchTimer: number | null = null;
  private lastProfileId: string | null = null;
  private renderKey = '';

  private soloDifficulty: BlocksDifficulty = storedDifficulty();
  private battleDifficulty: BlocksDifficulty = storedDifficulty();
  private solo: BlocksState = createBlocksGame(this.soloDifficulty, randomSeed());
  private soloStarted = false;
  private soloSaved = false;
  private soloNewRecord = false;
  private bests: BlocksBests;

  private selected: number | null = null;
  private drag: DragState | null = null;
  private lastClear: LastClear | null = null;
  private shakeTrayIndex: number | null = null;
  private shakeTimer: number | null = null;

  private session: BlocksSession | null = null;
  private menuError = '';
  private busy = false;

  constructor(
    private readonly root: HTMLElement,
    private readonly deps: BlocksGameDeps,
  ) {
    this.bests = loadBlocksBests(deps.getProfile()?.id ?? null);
    this.root.addEventListener('click', (event) => this.onClick(event));
    this.root.addEventListener('pointerdown', (event) => this.onPointerDown(event));
    this.root.addEventListener('keydown', (event) => this.onKeyDown(event));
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
    if (this.mode === 'solo') return this.solo.status === 'playing';
    return this.mode === 'battle' && this.battleActive;
  }

  show(): void {
    this.visible = true;
    this.lastProfileId = this.deps.getProfile()?.id ?? null;
    this.bests = loadBlocksBests(this.lastProfileId);
    if (this.profileWatchTimer === null) {
      this.profileWatchTimer = window.setInterval(() => this.watchProfile(), 1000);
    }
    void this.maybeAutoJoin();
    this.render(true);
  }

  hide(): void {
    this.visible = false;
    stopSpeaking();
    this.cancelDrag();
    this.selected = null;
    if (this.shakeTimer !== null) {
      window.clearTimeout(this.shakeTimer);
      this.shakeTimer = null;
    }
    if (this.profileWatchTimer !== null) {
      window.clearInterval(this.profileWatchTimer);
      this.profileWatchTimer = null;
    }
  }

  /** From the game home page: difficulty setup, then solo play. */
  openSolo(): void {
    if (this.battleActive) {
      this.deps.toast('⚔️ Τελείωσε πρώτα τη μάχη!');
      return;
    }
    this.mode = 'setup';
    this.render(true);
  }

  /** From the game home page: battle creation/join menu (or live battle). */
  openBattle(): void {
    this.mode = this.session ? 'battle' : 'menu';
    this.render(true);
  }

  handlePendingCode(code: string): void {
    setPendingBlocksCode(code);
    this.mode = 'menu';
    void this.maybeAutoJoin();
    this.render(true);
  }

  private watchProfile(): void {
    const profileId = this.deps.getProfile()?.id ?? null;
    if (profileId === this.lastProfileId) return;
    this.lastProfileId = profileId;
    this.bests = loadBlocksBests(profileId);
    if (this.mode === 'menu') void this.maybeAutoJoin();
    this.render(true);
  }

  private async maybeAutoJoin(): Promise<void> {
    const profile = this.deps.getProfile();
    const pending = pendingBlocksCode();
    if (!profile || !pending || this.session || this.busy) return;
    this.busy = true;
    try {
      const state = await joinBlocksBattle(pending);
      setPendingBlocksCode(null);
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
    if (this.drag?.dragging && !force) return; // never wipe a live drag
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
    this.root.classList.toggle('blocks-scroll', scrollable);
    this.root.innerHTML = body;
  }

  private boardSignature(state: BlocksState | null): string {
    if (!state) return 'noboard';
    return [
      state.board.map((c) => (c === null ? '.' : String(c))).join(''),
      state.tray.map((p) => p?.shapeId ?? '-').join(','),
      state.score,
      state.streak,
      state.status,
      state.undosLeft,
    ].join('|');
  }

  private computeRenderKey(profile: Profile | null): string {
    const base = `${this.mode}|${profile?.id ?? ''}|${this.busy}|${this.menuError}|${this.selected}|${this.shakeTrayIndex}|${this.soloDifficulty}|${this.battleDifficulty}`;
    if (this.mode === 'setup') {
      return `${base}|${this.soloStarted}|${this.solo.difficulty}|${this.solo.status}|${this.bests[this.soloDifficulty].bestScore}`;
    }
    if (this.mode === 'solo') {
      return `${base}|${this.boardSignature(this.solo)}|${this.soloNewRecord}|${this.lastClear?.at ?? 0}`;
    }
    if (this.mode === 'menu') {
      return `${base}|${pendingBlocksCode()}|${activeBlocksRef()?.battleId ?? ''}`;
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
            `${p.profileId}:${p.status}:${p.ready}:${p.score}:${p.moves}:${p.rank ?? ''}:${p.displayName ?? ''}`,
        )
        .join(','),
      this.boardSignature(session.board),
      this.lastClear?.at ?? 0,
    ].join('|');
  }

  private difficultyChipsHtml(selected: BlocksDifficulty, action: string): string {
    return `<div class="blocks-difficulty-chips" role="group" aria-label="Δυσκολία">
      ${BLOCKS_DIFFICULTIES.map(
        (d) => `<button type="button"
          class="blocks-difficulty-chip${d.id === selected ? ' active' : ''}"
          data-blocks-action="${action}" data-difficulty="${d.id}"
          aria-pressed="${d.id === selected}">
          ${d.icon} ${d.label}
        </button>`,
      ).join('')}
    </div>`;
  }

  private setupHtml(): string {
    const config = blocksDifficultyConfig(this.soloDifficulty);
    const best = this.bests[this.soloDifficulty];
    const canContinue =
      this.soloStarted &&
      this.solo.difficulty === this.soloDifficulty &&
      this.solo.status === 'playing' &&
      this.solo.moves > 0;
    return `
      <p class="blocks-prompt">🧱 Διάλεξε δυσκολία!</p>
      ${this.difficultyChipsHtml(this.soloDifficulty, 'solo-difficulty')}
      <p class="blocks-note">${config.icon} ${config.label}: ${config.note}</p>
      <p class="blocks-note">Σύρε τα κομμάτια στον πίνακα ή πάτα κομμάτι και μετά θέση. Γέμισε γραμμές, στήλες και κουτιά 3×3!</p>
      ${best.games > 0 ? `<p class="blocks-note">🏆 Ρεκόρ: <strong>${best.bestScore}</strong> · ${best.games} παιχνίδια</p>` : ''}
      <div class="blocks-controls">
        <button type="button" class="blocks-big-btn primary blocks-play-btn" data-blocks-action="solo-play">
          ▶️ ${canContinue ? 'Συνέχεια' : 'Παίξε'}
        </button>
      </div>`;
  }

  private pieceHtml(piece: Piece, cellPx: number): string {
    const cells = piece.cells
      .map(
        ([r, c]) =>
          `<span class="blocks-piece-cell" style="left:${c * cellPx}px;top:${r * cellPx}px;width:${cellPx}px;height:${cellPx}px;background:${BLOCK_GRADIENTS[piece.color]}"></span>`,
      )
      .join('');
    return `<span class="blocks-piece" style="width:${piece.width * cellPx}px;height:${piece.height * cellPx}px">${cells}</span>`;
  }

  private boardHtml(state: BlocksState, interactive: boolean, overlay = ''): string {
    const cells: string[] = [];
    for (let r = 0; r < BOARD_SIZE; r++) {
      for (let c = 0; c < BOARD_SIZE; c++) {
        const index = r * BOARD_SIZE + c;
        const color = state.board[index];
        const boxShade = (Math.floor(r / 3) + Math.floor(c / 3)) % 2 === 1;
        const classes = [
          'blocks-cell',
          boxShade ? 'box-alt' : '',
          c % 3 === 2 && c < 8 ? 'box-right' : '',
          r % 3 === 2 && r < 8 ? 'box-bottom' : '',
          color !== null && color !== undefined ? 'filled' : '',
        ]
          .filter(Boolean)
          .join(' ');
        const style =
          color !== null && color !== undefined
            ? ` style="background:${BLOCK_GRADIENTS[color]}"`
            : '';
        cells.push(`<div class="${classes}" data-blocks-cell="${index}"${style}></div>`);
      }
    }
    let flash = '';
    if (this.lastClear && Date.now() - this.lastClear.at < 1100) {
      const unit = 100 / BOARD_SIZE;
      flash = this.lastClear.cells
        .map((index) => {
          const r = Math.floor(index / BOARD_SIZE);
          const c = index % BOARD_SIZE;
          return `<span class="blocks-flash-cell" style="left:${c * unit}%;top:${r * unit}%;width:${unit}%;height:${unit}%;background:${this.lastClear?.colors.get(index) ?? '#fff'}"></span>`;
        })
        .join('');
      const parts = [`✨ +${this.lastClear.clearBonus}`];
      if (this.lastClear.units >= 2) parts[0] = `✨ ×${this.lastClear.units} μαζί! +${this.lastClear.clearBonus}`;
      if (this.lastClear.streakBonus > 0) parts.push(`🔥 σερί +${this.lastClear.streakBonus}`);
      if (this.lastClear.emptyBonus > 0) parts.push(`🎉 άδειος πίνακας +${this.lastClear.emptyBonus}`);
      const label = parts.join(' · ');
      flash += `<span class="blocks-combo-pop" aria-hidden="true">${label}</span>`;
    }
    return `<div class="blocks-stage">
      <div class="blocks-board" data-blocks-board data-blocks-interactive="${interactive ? '1' : '0'}"
        role="group" aria-label="Πίνακας 9 επί 9">${cells.join('')}${flash}</div>
      ${overlay}
    </div>`;
  }

  private trayHtml(state: BlocksState, interactive: boolean): string {
    const slots = state.tray
      .map((piece, index) => {
        if (!piece) {
          return `<div class="blocks-tray-slot empty" aria-hidden="true"></div>`;
        }
        // Scale down to the slot: a 3×3 square gets 30px cells (90px,
        // inside the 96px phone slot), a 5-bar 18px cells.
        const cellPx = Math.min(30, Math.floor(92 / Math.max(piece.width, piece.height)));
        const fits = pieceFits(state.board, piece);
        const classes = [
          'blocks-tray-slot',
          interactive ? 'interactive' : '',
          this.selected === index ? 'selected' : '',
          !fits ? 'unfit' : '',
          this.shakeTrayIndex === index ? 'shake' : '',
          this.drag?.dragging && this.drag.trayIndex === index ? 'dragging-source' : '',
        ]
          .filter(Boolean)
          .join(' ');
        return `<div class="${classes}" data-blocks-piece="${index}"
          ${interactive ? 'role="button" tabindex="0"' : ''}
          aria-label="Κομμάτι ${piece.cells.length} τετραγώνων${fits ? '' : ', δεν χωράει πουθενά'}">
          ${this.pieceHtml(piece, cellPx)}
        </div>`;
      })
      .join('');
    return `<div class="blocks-tray" aria-label="Κομμάτια">${slots}</div>`;
  }

  private soloHtml(): string {
    const state = this.solo;
    const config = blocksDifficultyConfig(state.difficulty);
    const best = this.bests[state.difficulty].bestScore;
    const interactive = state.status === 'playing';
    return `
      <div class="blocks-toolbar" aria-label="Κατάσταση παιχνιδιού">
        <span class="blocks-pill" aria-label="Δυσκολία ${config.label}">${config.icon}</span>
        <span class="blocks-pill" aria-label="Σκορ">⭐ <strong>${state.score}</strong></span>
        <span class="blocks-pill" aria-label="Ρεκόρ">🏆 ${Math.max(best, state.score)}</span>
        ${state.streak >= 2 ? `<span class="blocks-pill blocks-streak">🔥 ×${state.streak}</span>` : ''}
        <span class="blocks-toolbar-spacer"></span>
        ${state.difficulty === 'kids' ? `<button type="button" class="blocks-icon-btn" data-blocks-action="solo-undo"
          aria-label="Αναίρεση, απομένουν ${state.undosLeft}" title="Αναίρεση"
          ${state.undosLeft <= 0 || state.history.length === 0 ? 'disabled' : ''}>↩️ ${state.undosLeft}</button>` : ''}
        <button type="button" class="blocks-icon-btn" data-blocks-action="solo-restart"
          aria-label="Νέο παιχνίδι" title="Νέο παιχνίδι">↻</button>
      </div>
      ${this.boardHtml(state, interactive)}
      ${this.trayHtml(state, interactive)}
      ${state.status === 'over' ? this.soloEndCardHtml() : ''}`;
  }

  private soloEndCardHtml(): string {
    const state = this.solo;
    const config = blocksDifficultyConfig(state.difficulty);
    const best = this.bests[state.difficulty].bestScore;
    return endCardHtml({
      title: '🧱 Τέλος παιχνιδιού!',
      stars: blocksStars(state.score, state.difficulty),
      stats: [
        `${config.icon} ${config.label} · Σκορ <strong>${state.score}</strong>`,
        `✨ Καθάρισες <strong>${state.unitsCleared}</strong> γραμμές/στήλες/κουτιά σε <strong>${state.moves}</strong> κινήσεις`,
        ...(state.bestStreak >= 2 ? [`🔥 Καλύτερο σερί: <strong>×${state.bestStreak}</strong>`] : []),
        ...(this.soloNewRecord ? [] : [`🏆 Ρεκόρ: <strong>${best}</strong>`]),
      ],
      record: this.soloNewRecord ? '🏆 Νέο ρεκόρ!' : undefined,
      buttons: [
        { label: '↻ Ξανά', actionAttr: 'data-blocks-action="solo-retry"', primary: true },
        { label: '🟢🟡🔴 Δυσκολία', actionAttr: 'data-blocks-action="solo-setup"' },
        { label: '🏠 Αρχική', actionAttr: 'data-blocks-action="solo-home"' },
      ],
    });
  }

  private menuHtml(profile: Profile | null): string {
    if (!isCloudConfigured()) {
      return `<p class="blocks-prompt">Οι μάχες δεν είναι διαθέσιμες αυτή τη στιγμή.</p>`;
    }
    if (!profile) {
      const pending = pendingBlocksCode();
      return `
        <p class="blocks-prompt">⚔️ Οι μάχες παίζονται με προφίλ, με όλη την οικογένεια!</p>
        ${pending ? `<p class="blocks-note">Ο κωδικός <strong>${escapeHtml(pending)}</strong> κρατήθηκε· θα μπεις μόλις συνδεθείς.</p>` : ''}
        <div class="blocks-controls">
          <button type="button" class="blocks-big-btn primary" data-blocks-action="open-profile">👤 Προφίλ</button>
        </div>`;
    }
    const pending = pendingBlocksCode();
    const active = activeBlocksRef();
    return `
      <p class="blocks-prompt">⚔️ 2–4 παίκτες · ίδια κομμάτια, ίδια σειρά · μεγαλύτερο σκορ κερδίζει!</p>
      ${this.difficultyChipsHtml(this.battleDifficulty, 'battle-difficulty')}
      ${
        active && active.profileId === profile.id
          ? `<div class="blocks-controls">
               <button type="button" class="blocks-big-btn primary" data-blocks-action="resume" ${this.busy ? 'disabled' : ''}>
                 ↩️ Συνέχεια μάχης ${escapeHtml(active.code)}
               </button>
             </div>`
          : ''
      }
      <div class="blocks-controls">
        <button type="button" class="blocks-big-btn primary" data-blocks-action="create" ${this.busy ? 'disabled' : ''}>
          ⚔️ Νέα μάχη
        </button>
      </div>
      <form class="blocks-join" data-blocks-join-form>
        <label class="blocks-join-label" for="blocksJoinCode">Κωδικός μάχης</label>
        <div class="blocks-join-row">
          <input id="blocksJoinCode" name="code" type="text" autocomplete="off"
            autocapitalize="characters" spellcheck="false" placeholder="π.χ. K7X2P9"
            value="${escapeHtml(pending)}" required />
          <button type="submit" class="blocks-big-btn" ${this.busy ? 'disabled' : ''}>▶️ Μπες</button>
        </div>
      </form>
      ${this.menuError ? `<p class="blocks-error" role="alert">${escapeHtml(this.menuError)}</p>` : ''}`;
  }

  private scoreboardHtml(state: BlocksBattleState, profile: Profile | null): string {
    const ranked = rankBlocksPlayers(state.players);
    const chips = ranked
      .map((player) => {
        const color = SLOT_COLORS[(player.slot - 1) % SLOT_COLORS.length] as string;
        const isMe = profile !== null && player.profileId === profile.id;
        const medal = state.battle.status === 'finished' ? medalForRank(player.rank) : '';
        const statusIcon =
          player.status === 'finished' ? '🏁' : player.status === 'left' ? '👋' : '⭐';
        return `<span class="blocks-chip${isMe ? ' me' : ''}${player.status === 'left' ? ' left' : ''}"
          style="border-color:${color}">
          ${medal} ${escapeHtml(player.avatar ?? '⭐')} ${escapeHtml(player.displayName ?? 'Παίκτης')}
          <strong>${statusIcon} ${player.score}</strong>
        </span>`;
      })
      .join('');
    return `<div class="blocks-scoreboard" aria-label="Βαθμολογία παικτών">${chips}</div>`;
  }

  private resultListHtml(state: BlocksBattleState, profile: Profile | null): string {
    const ranked = rankBlocksPlayers(state.players);
    const rows = ranked
      .map((player) => {
        const isMe = profile !== null && player.profileId === profile.id;
        const detail =
          player.status === 'left'
            ? `👋 ${player.score} πόντοι`
            : `🏁 ${player.score} πόντοι · ${player.moves} κινήσεις`;
        return `<li class="blocks-player${isMe ? ' me' : ''}">
          <span aria-hidden="true">${medalForRank(player.rank) || '⭐'}</span>
          <strong>${escapeHtml(player.avatar ?? '⭐')} ${escapeHtml(player.displayName ?? 'Παίκτης')}${isMe ? ' (εσύ)' : ''}</strong>
          <span>${detail}</span>
        </li>`;
      })
      .join('');
    return `<ul class="blocks-players">${rows}</ul>`;
  }

  private battleHtml(profile: Profile | null): string {
    const session = this.session;
    if (!session?.state) {
      return `<p class="blocks-prompt" aria-live="polite">⏳ Φόρτωση μάχης…</p>`;
    }
    const { battle, players } = session.state;
    const me = players.find((player) => player.profileId === profile?.id) ?? null;
    const active = players.filter((player) => player.status !== 'left');
    const readyCount = active.filter((player) => player.ready).length;
    const config = blocksDifficultyConfig(battle.difficulty);
    const remaining = countdownSeconds(battle.startsAt, Date.now());
    const countingDown =
      battle.status === 'countdown' &&
      remaining !== null &&
      remaining > 0 &&
      !session.unlocked;

    if (battle.status === 'waiting') {
      return `
        <p class="blocks-prompt">${active.length < 2 ? '👥 Περιμένουμε παίκτες (2–4)!' : me?.ready ? '⏳ Περιμένουμε τους υπόλοιπους…' : '✅ Πάτα «Έτοιμος» όταν είστε όλοι εδώ!'}</p>
        <p class="blocks-note">${config.icon} ${config.label} · ίδια κομμάτια για όλους · μεγαλύτερο σκορ κερδίζει</p>
        <p class="blocks-code" aria-label="Κωδικός μάχης">${escapeHtml(battle.code)}</p>
        <div class="blocks-controls">
          <button type="button" class="blocks-big-btn" data-blocks-action="copy-code">📋 Κωδικός</button>
          <button type="button" class="blocks-big-btn" data-blocks-action="share">🔗 Πρόσκληση</button>
        </div>
        <ul class="blocks-players">
          ${players
            .map(
              (player) => `<li class="blocks-player${player.profileId === profile?.id ? ' me' : ''}">
                <span aria-hidden="true">${escapeHtml(player.avatar ?? '⭐')}</span>
                <strong>${escapeHtml(player.displayName ?? 'Παίκτης')}${player.profileId === profile?.id ? ' (εσύ)' : ''}</strong>
                <span>${player.ready ? '✅ Έτοιμος/η' : '⏳ Περιμένει'}</span>
              </li>`,
            )
            .join('')}
          ${Array.from(
            { length: Math.max(0, 4 - active.length) },
            () =>
              '<li class="blocks-player empty"><span aria-hidden="true">❓</span><strong>Ελεύθερη θέση</strong></li>',
          ).join('')}
        </ul>
        <div class="blocks-controls">
          <button type="button" class="blocks-big-btn primary" data-blocks-action="ready"
            ${active.length < 2 || this.busy ? 'disabled' : ''}>
            ${me?.ready ? `⏳ Έτοιμοι ${readyCount}/${active.length}` : '✅ Έτοιμος!'}
          </button>
          <button type="button" class="blocks-big-btn" data-blocks-action="leave">🚪 Αποχώρηση</button>
        </div>
        ${this.menuError ? `<p class="blocks-error" role="alert">${escapeHtml(this.menuError)}</p>` : ''}`;
    }

    if (battle.status === 'finished') {
      const ranked = rankBlocksPlayers(players);
      const myRank = ranked.find((player) => player.profileId === profile?.id)?.rank;
      const topShared = ranked.filter((player) => player.rank === 1).length > 1;
      const title =
        myRank === 1
          ? topShared
            ? '🏆 Ισοπαλία στην κορυφή!'
            : '🏆 Κέρδισες!'
          : `${medalForRank(myRank ?? null)} Θέση ${myRank ?? '—'}`;
      return `
        <p class="blocks-result">${title}</p>
        ${this.resultListHtml(session.state, profile)}
        <div class="blocks-controls">
          <button type="button" class="blocks-big-btn primary" data-blocks-action="rematch" ${this.busy ? 'disabled' : ''}>🔁 Ρεβάνς για όλους</button>
          <button type="button" class="blocks-big-btn" data-blocks-action="close-battle">🏠 Τέλος</button>
        </div>
        ${this.menuError ? `<p class="blocks-error" role="alert">${escapeHtml(this.menuError)}</p>` : ''}`;
    }

    // countdown / playing
    const board = session.board;
    const myDone = me?.status === 'finished' || me?.status === 'left';
    const elapsedMs =
      battle.startsAt !== null
        ? Math.max(0, Date.now() - Date.parse(battle.startsAt))
        : 0;
    const interactive =
      session.unlocked && !myDone && board !== null && board.status === 'playing';
    return `
      <div class="blocks-toolbar" aria-label="Κατάσταση μάχης">
        <span class="blocks-pill" aria-label="Δυσκολία ${config.label}">${config.icon}</span>
        <span class="blocks-pill" aria-label="Το σκορ μου">⭐ <strong>${board?.score ?? me?.score ?? 0}</strong></span>
        ${board && board.streak >= 2 ? `<span class="blocks-pill blocks-streak">🔥 ×${board.streak}</span>` : ''}
        <span class="blocks-pill" data-blocks-timer>⏱️ ${formatTime(elapsedMs)}</span>
        <span class="blocks-toolbar-spacer"></span>
        <button type="button" class="blocks-icon-btn" data-blocks-action="leave"
          aria-label="Αποχώρηση" title="Αποχώρηση">🚪</button>
      </div>
      ${this.scoreboardHtml(session.state, profile)}
      ${
        myDone
          ? `<p class="blocks-prompt">🏁 Τέλος για σένα με ${me?.score ?? board?.score ?? 0} πόντους! Περιμένουμε τους υπόλοιπους…</p>`
          : ''
      }
      ${
        board
          ? this.boardHtml(
              board,
              interactive,
              countingDown
                ? `<div class="blocks-countdown-overlay" aria-live="assertive">
                     <span class="blocks-countdown" data-blocks-countdown>${Math.ceil(remaining as number)}</span>
                     <span class="blocks-countdown-label">🧱 Ετοιμάσου…</span>
                   </div>`
                : '',
            )
          : ''
      }
      ${board ? this.trayHtml(board, interactive) : ''}
      ${this.menuError ? `<p class="blocks-error" role="alert">${escapeHtml(this.menuError)}</p>` : ''}`;
  }

  // -------------------------------------------------------------- actions

  private onClick(event: Event): void {
    const target = event.target as HTMLElement;
    const button = target.closest<HTMLElement>('[data-blocks-action]');
    if (!button || (button as HTMLButtonElement).disabled) return;
    const action = button.dataset.blocksAction;
    this.deps.play('button');
    switch (action) {
      case 'solo-difficulty': {
        const difficulty = button.dataset.difficulty;
        if (isBlocksDifficulty(difficulty)) {
          this.soloDifficulty = difficulty;
          storeDifficulty(difficulty);
          this.render(true);
        }
        break;
      }
      case 'battle-difficulty': {
        const difficulty = button.dataset.difficulty;
        if (isBlocksDifficulty(difficulty)) {
          this.battleDifficulty = difficulty;
          storeDifficulty(difficulty);
          this.render(true);
        }
        break;
      }
      case 'solo-play': {
        const canContinue =
          this.soloStarted &&
          this.solo.difficulty === this.soloDifficulty &&
          this.solo.status === 'playing' &&
          this.solo.moves > 0;
        if (!canContinue) this.startSolo(this.soloDifficulty);
        this.mode = 'solo';
        this.render(true);
        break;
      }
      case 'solo-retry':
      case 'solo-restart':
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
      case 'solo-undo':
        if (undoBlocks(this.solo)) {
          this.deps.play('undo');
          this.selected = null;
          this.lastClear = null;
          this.soloSaved = false;
          this.render(true);
        }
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
    const url = blocksShareUrl(window.location.href, code);
    const shareData = {
      title: 'Μπλοκάκια — Μάχη',
      text: `Μπες στη μάχη «Μπλοκάκια»! Κωδικός: ${code}`,
      url,
    };
    if (navigator.share) {
      await navigator.share(shareData).catch(() => undefined);
    } else {
      await this.copyText(url, '🔗 Ο σύνδεσμος αντιγράφηκε.');
    }
  }

  // ----------------------------------------------------------------- solo

  private startSolo(difficulty: BlocksDifficulty): void {
    this.solo = createBlocksGame(difficulty, randomSeed());
    this.soloStarted = true;
    this.soloSaved = false;
    this.soloNewRecord = false;
    this.selected = null;
    this.lastClear = null;
    this.cancelDrag();
  }

  private onSoloGameOver(): void {
    if (this.soloSaved) return;
    this.soloSaved = true;
    const profileId = this.deps.getProfile()?.id ?? null;
    this.bests = loadBlocksBests(profileId);
    const entry = this.bests[this.solo.difficulty];
    this.soloNewRecord = entry.bestScore > 0 && this.solo.score > entry.bestScore;
    entry.bestScore = Math.max(entry.bestScore, this.solo.score);
    entry.games += 1;
    saveBlocksBests(profileId, this.bests);
    this.deps.onGameScore?.({
      game: 'blocks',
      difficulty: this.solo.difficulty,
      score: this.solo.score,
      won: blocksStars(this.solo.score, this.solo.difficulty) >= 2,
    });
    this.deps.play(this.soloNewRecord || blocksStars(this.solo.score, this.solo.difficulty) >= 2 ? 'win' : 'lose');
    this.deps.vibrate(this.soloNewRecord ? [60, 40, 60, 40, 120] : 80);
  }

  // ------------------------------------------------------- board interaction

  /** The board the player may currently manipulate, if any. */
  private playableState(): BlocksState | null {
    if (this.mode === 'solo') {
      return this.solo.status === 'playing' ? this.solo : null;
    }
    if (this.mode === 'battle') {
      const session = this.session;
      if (!session?.board || !session.unlocked) return null;
      const me = session.state?.players.find(
        (player) => player.profileId === this.deps.getProfile()?.id,
      );
      if (me?.status === 'finished' || me?.status === 'left') return null;
      return session.board.status === 'playing' ? session.board : null;
    }
    return null;
  }

  private onKeyDown(event: KeyboardEvent): void {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const pieceEl = (event.target as HTMLElement).closest<HTMLElement>('[data-blocks-piece]');
    if (!pieceEl || !this.playableState()) return;
    event.preventDefault();
    const index = Number(pieceEl.dataset.blocksPiece);
    this.selected = this.selected === index ? null : index;
    this.deps.play('pick');
    this.render(true);
  }

  private onPointerDown(event: PointerEvent): void {
    if (!this.visible || this.drag) return;
    const state = this.playableState();
    if (!state) return;
    const target = event.target as HTMLElement;
    const pieceEl = target.closest<HTMLElement>('[data-blocks-piece]');
    if (pieceEl) {
      const trayIndex = Number(pieceEl.dataset.blocksPiece);
      if (!state.tray[trayIndex]) return;
      event.preventDefault();
      this.drag = {
        trayIndex,
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        dragging: false,
        clone: null,
        cellPx: 0,
        target: null,
        overBoard: false,
      };
      return;
    }
    const cellEl = target.closest<HTMLElement>('[data-blocks-cell]');
    if (cellEl && this.selected !== null) {
      event.preventDefault();
      const index = Number(cellEl.dataset.blocksCell);
      this.tapPlace(state, this.selected, Math.floor(index / BOARD_SIZE), index % BOARD_SIZE);
    }
  }

  /** Tap-to-place: centre the piece on the tapped cell (clamped). */
  private tapPlace(state: BlocksState, trayIndex: number, tapRow: number, tapCol: number): void {
    const piece = state.tray[trayIndex];
    if (!piece) return;
    const row = Math.min(
      BOARD_SIZE - piece.height,
      Math.max(0, tapRow - Math.floor(piece.height / 2)),
    );
    const col = Math.min(
      BOARD_SIZE - piece.width,
      Math.max(0, tapCol - Math.floor(piece.width / 2)),
    );
    if (canPlace(state.board, piece, row, col)) {
      this.applyPlacement(state, trayIndex, row, col);
    } else {
      this.invalidFeedback(trayIndex);
    }
  }

  private invalidFeedback(trayIndex: number): void {
    this.deps.play('invalid');
    this.deps.vibrate(35);
    this.shakeTrayIndex = trayIndex;
    this.render(true);
    if (this.shakeTimer !== null) window.clearTimeout(this.shakeTimer);
    this.shakeTimer = window.setTimeout(() => {
      this.shakeTimer = null;
      this.shakeTrayIndex = null;
      this.render(true);
    }, 420);
  }

  private onPointerMove(event: PointerEvent): void {
    const drag = this.drag;
    if (!drag || event.pointerId !== drag.pointerId) return;
    const state = this.playableState();
    if (!state) {
      this.cancelDrag();
      return;
    }
    if (!drag.dragging) {
      if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 8) return;
      const piece = state.tray[drag.trayIndex];
      const boardEl = this.root.querySelector<HTMLElement>('[data-blocks-board]');
      if (!piece || !boardEl) {
        this.drag = null;
        return;
      }
      drag.dragging = true;
      this.selected = null;
      drag.cellPx = boardEl.getBoundingClientRect().width / BOARD_SIZE;
      const clone = document.createElement('div');
      clone.className = 'blocks-drag-clone';
      clone.innerHTML = this.pieceHtml(piece, drag.cellPx);
      document.body.appendChild(clone);
      drag.clone = clone;
      this.deps.play('pick');
      this.render(true); // dims the tray source slot
    }
    event.preventDefault();
    this.updateDragPosition(state, event.clientX, event.clientY);
  }

  private updateDragPosition(state: BlocksState, x: number, y: number): void {
    const drag = this.drag;
    if (!drag?.clone) return;
    const piece = state.tray[drag.trayIndex];
    const boardEl = this.root.querySelector<HTMLElement>('[data-blocks-board]');
    if (!piece || !boardEl) return;
    const width = piece.width * drag.cellPx;
    const height = piece.height * drag.cellPx;
    const left = x - width / 2;
    const top = y - height - DRAG_LIFT_PX;
    drag.clone.style.left = `${left}px`;
    drag.clone.style.top = `${top}px`;

    const rect = boardEl.getBoundingClientRect();
    const row = Math.round((top - rect.top) / drag.cellPx);
    const col = Math.round((left - rect.left) / drag.cellPx);
    drag.overBoard =
      x >= rect.left - drag.cellPx &&
      x <= rect.right + drag.cellPx &&
      y - DRAG_LIFT_PX >= rect.top - drag.cellPx &&
      y - DRAG_LIFT_PX <= rect.bottom + drag.cellPx;
    const valid = canPlace(state.board, piece, row, col);
    drag.target = { row, col, valid };
    this.paintGhost(state, piece, row, col, valid);
  }

  /** Ghost preview + would-clear highlight, painted without re-render. */
  private paintGhost(
    state: BlocksState,
    piece: Piece,
    row: number,
    col: number,
    valid: boolean,
  ): void {
    const boardEl = this.root.querySelector<HTMLElement>('[data-blocks-board]');
    if (!boardEl) return;
    for (const cell of boardEl.querySelectorAll('.blocks-cell.ghost, .blocks-cell.will-clear, .blocks-cell.ghost-invalid')) {
      cell.classList.remove('ghost', 'will-clear', 'ghost-invalid');
      (cell as HTMLElement).style.removeProperty('--ghost-color');
    }
    const preview = valid ? previewClears(state.board, piece, row, col) : null;
    if (preview) {
      for (const index of preview.cells) {
        boardEl
          .querySelector(`[data-blocks-cell="${index}"]`)
          ?.classList.add('will-clear');
      }
    }
    for (const [dr, dc] of piece.cells) {
      const r = row + dr;
      const c = col + dc;
      if (r < 0 || r >= BOARD_SIZE || c < 0 || c >= BOARD_SIZE) continue;
      const cell = boardEl.querySelector<HTMLElement>(
        `[data-blocks-cell="${r * BOARD_SIZE + c}"]`,
      );
      if (!cell) continue;
      if (valid) {
        cell.classList.add('ghost');
        cell.style.setProperty('--ghost-color', BLOCK_GRADIENTS[piece.color] as string);
      } else if (this.drag?.overBoard) {
        cell.classList.add('ghost-invalid');
      }
    }
  }

  private clearGhost(): void {
    const boardEl = this.root.querySelector<HTMLElement>('[data-blocks-board]');
    if (!boardEl) return;
    for (const cell of boardEl.querySelectorAll('.blocks-cell.ghost, .blocks-cell.will-clear, .blocks-cell.ghost-invalid')) {
      cell.classList.remove('ghost', 'will-clear', 'ghost-invalid');
      (cell as HTMLElement).style.removeProperty('--ghost-color');
    }
  }

  private onPointerUp(event: PointerEvent): void {
    const drag = this.drag;
    if (!drag || event.pointerId !== drag.pointerId) return;
    const state = this.playableState();
    if (!drag.dragging) {
      // Tap: select / deselect for tap-to-place.
      this.drag = null;
      if (state) {
        this.selected = this.selected === drag.trayIndex ? null : drag.trayIndex;
        this.deps.play('pick');
        this.render(true);
      }
      return;
    }
    const target = drag.target;
    const overBoard = drag.overBoard;
    const trayIndex = drag.trayIndex;
    if (state && target?.valid) {
      this.cleanupDragVisuals();
      this.drag = null;
      this.applyPlacement(state, trayIndex, target.row, target.col);
      return;
    }
    // Invalid drop: snap back to the tray slot.
    this.snapBack(drag);
    this.drag = null;
    if (overBoard) this.invalidFeedback(trayIndex);
    else this.render(true);
  }

  private onPointerCancel(event: PointerEvent): void {
    if (this.drag && event.pointerId === this.drag.pointerId) this.cancelDrag();
  }

  private cleanupDragVisuals(): void {
    this.drag?.clone?.remove();
    this.clearGhost();
  }

  private snapBack(drag: DragState): void {
    const clone = drag.clone;
    this.clearGhost();
    if (!clone) return;
    const slot = this.root.querySelector<HTMLElement>(
      `[data-blocks-piece="${drag.trayIndex}"]`,
    );
    if (!slot) {
      clone.remove();
      return;
    }
    const slotRect = slot.getBoundingClientRect();
    const cloneRect = clone.getBoundingClientRect();
    clone.style.transition = 'left 0.18s ease, top 0.18s ease, transform 0.18s ease, opacity 0.18s ease';
    clone.style.transformOrigin = 'top left';
    clone.style.left = `${slotRect.left + slotRect.width / 2 - cloneRect.width / 4}px`;
    clone.style.top = `${slotRect.top + slotRect.height / 2 - cloneRect.height / 4}px`;
    clone.style.transform = 'scale(0.5)';
    clone.style.opacity = '0.4';
    window.setTimeout(() => clone.remove(), 200);
  }

  private cancelDrag(): void {
    if (!this.drag) return;
    this.cleanupDragVisuals();
    this.drag = null;
    if (this.visible) this.render(true);
  }

  /** Shared placement flow for drag, tap-place, solo and battle. */
  private applyPlacement(
    state: BlocksState,
    trayIndex: number,
    row: number,
    col: number,
  ): void {
    const piece = state.tray[trayIndex];
    if (!piece) return;
    const preview = previewClears(state.board, piece, row, col);
    const colors = new Map<number, string>();
    if (preview) {
      for (const index of preview.cells) {
        const existing = state.board[index];
        colors.set(
          index,
          existing !== null && existing !== undefined
            ? (BLOCK_COLORS[existing] as string)
            : (BLOCK_GRADIENTS[piece.color] as string),
        );
      }
    }
    const result = placePiece(state, trayIndex, row, col);
    if (!result.ok) {
      this.invalidFeedback(trayIndex);
      return;
    }
    this.selected = null;
    if (result.units > 0) {
      this.lastClear = {
        cells: result.clearedCells,
        colors,
        points: result.points,
        units: result.units,
        streak: result.streak,
        clearBonus: result.clearBonus,
        streakBonus: result.streakBonus,
        emptyBonus: result.emptyBonus,
        at: Date.now(),
      };
      this.deps.play(result.units >= 2 || result.streak >= 3 ? 'fanfare' : 'match');
      this.deps.vibrate(result.units >= 2 ? [35, 30, 55] : 40);
    } else {
      this.lastClear = null;
      this.deps.play('thud');
      this.deps.vibrate(20);
    }
    if (this.mode === 'solo') {
      if (result.gameOver) this.onSoloGameOver();
      this.render(true);
    } else {
      this.render(true);
      this.reportBattleProgress();
    }
  }

  // --------------------------------------------------------------- battle

  private async createBattle(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.menuError = '';
    this.render(true);
    try {
      const state = await createBlocksBattle(this.battleDifficulty);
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
      const state = await joinBlocksBattle(code);
      setPendingBlocksCode(null);
      this.enterBattle(state);
    } catch (error) {
      this.menuError = friendlyError(error);
    } finally {
      this.busy = false;
      this.render(true);
    }
  }

  private async resumeBattle(): Promise<void> {
    const active = activeBlocksRef();
    const profile = this.deps.getProfile();
    if (!active || !profile || this.busy) return;
    this.busy = true;
    try {
      const state = await fetchBlocksBattleState(active.battleId, profile.familyId);
      if (!state || ['finished', 'cancelled', 'expired'].includes(state.battle.status)) {
        setActiveBlocksRef(null);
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

  private enterBattle(state: BlocksBattleState): void {
    this.cleanupSession();
    const session: BlocksSession = {
      battleId: state.battle.id,
      state,
      unsubscribe: subscribeBlocksBattle(state.battle.id, () => void this.refreshBattle()),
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
    this.selected = null;
    this.lastClear = null;
    this.cancelDrag();
    const profile = this.deps.getProfile();
    if (profile) {
      setActiveBlocksRef({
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
    let state: BlocksBattleState | null;
    try {
      state = await fetchBlocksBattleState(session.battleId, profile.familyId);
    } catch {
      return; // Polling/realtime will retry.
    }
    if (this.session !== session) return;
    if (!state) {
      setActiveBlocksRef(null);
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
    const el = this.root.querySelector('[data-blocks-timer]');
    if (el) {
      el.textContent = `⏱️ ${formatTime(Math.max(0, Date.now() - Date.parse(battle.startsAt)))}`;
    }
  }

  private handleState(state: BlocksBattleState): void {
    const session = this.session;
    const profile = this.deps.getProfile();
    if (!session || !profile) return;
    session.state = state;
    const { battle, players } = state;
    setActiveBlocksRef({ battleId: battle.id, code: battle.code, profileId: profile.id });

    if (battle.status === 'cancelled' || battle.status === 'expired') {
      setActiveBlocksRef(null);
      this.cleanupSession();
      this.mode = 'menu';
      this.deps.toast(battle.status === 'expired' ? 'Η μάχη έληξε.' : 'Η μάχη ακυρώθηκε.');
      return;
    }

    // Same seeded piece sequence on every device; the seed only arrives
    // with the countdown. Rejoining mid-battle restarts the local board
    // (family trust model, like the other games); the server keeps the
    // best reported score.
    if (
      (battle.status === 'countdown' || battle.status === 'playing') &&
      battle.seed !== null
    ) {
      if (session.boardKey !== battle.id) {
        session.boardKey = battle.id;
        // Battles: no undos and no fit guarantee — identical sequence.
        session.board = createBlocksGame(battle.difficulty, battle.seed, {
          undos: 0,
          fitGuarantee: false,
        });
        const me = players.find((player) => player.profileId === profile.id);
        if (me?.status === 'finished' || me?.status === 'left') {
          session.board.status = 'over';
          session.board.score = me.score;
        }
        session.unlocked = false;
        this.selected = null;
        this.lastClear = null;
      }
      const remaining = countdownSeconds(battle.startsAt, Date.now());
      if (battle.status === 'playing' || remaining === null || remaining <= 0) {
        // The server row may stay in 'countdown' until the first
        // progress report, so an elapsed countdown unlocks on every
        // refresh (the locked-board lesson from the tile battle).
        const firstUnlock = !session.unlocked;
        session.unlocked = true;
        if (firstUnlock && battle.status === 'countdown') {
          this.deps.toast('🧱 Ξεκίνα!');
          this.deps.play('match');
        }
      } else {
        session.unlocked = false;
        this.startCountdownTicker();
      }
    }

    if (battle.status === 'finished') {
      setActiveBlocksRef(null);
      if (!session.resultShown) {
        session.resultShown = true;
        const ranked = rankBlocksPlayers(players);
        const myRank = ranked.find((player) => player.profileId === profile.id)?.rank;
        const me = players.find((player) => player.profileId === profile.id);
        if (me && me.status !== 'left') {
          this.deps.onGameScore?.({
            game: 'blocks',
            difficulty: battle.difficulty,
            score: me.score,
            won: myRank === 1,
            clientEventId: `battle:blocks:${battle.id}:${profile.id}`,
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
          this.deps.toast('🧱 Ξεκίνα!');
          this.deps.play('match');
        }
        this.render(true);
        void this.refreshBattle();
        return;
      }
      const el = this.root.querySelector('[data-blocks-countdown]');
      if (el) el.textContent = String(Math.ceil(remaining));
    };
    session.countdownTimer = window.setInterval(tick, 250);
    tick();
  }

  private mergeKnownPlayers(state: BlocksBattleState): void {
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

  /** Reports score after each placement; game over uses finish. */
  private reportBattleProgress(): void {
    const session = this.session;
    const board = session?.board;
    if (!session || !board) return;
    const progress = {
      score: board.score,
      moves: board.moves,
      unitsCleared: board.unitsCleared,
    };
    const finished = board.status === 'over';
    session.reportChain = session.reportChain.then(async () => {
      if (this.session !== session) return;
      try {
        const state = finished
          ? await finishBlocksBattle(session.battleId, progress)
          : await reportBlocksProgress(session.battleId, progress);
        if (finished) this.deps.toast(`🏁 Τέλος! Σκορ ${progress.score}`);
        if (this.session !== session) return;
        this.mergeKnownPlayers(state);
        this.handleState(state);
        this.render(true);
      } catch {
        // Polling/realtime will resync; the next placement reports again.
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
      const state = await setBlocksReady(session.battleId, !(me?.ready ?? false));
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
      (status === 'waiting' || status === 'countdown' || status === 'playing') &&
      !window.confirm('Να αποχωρήσεις από τη μάχη;')
    ) {
      return;
    }
    this.busy = true;
    try {
      await leaveBlocksBattle(session.battleId);
    } catch {
      // Leaving locally regardless; the server expires stale battles.
    } finally {
      this.busy = false;
    }
    setActiveBlocksRef(null);
    this.cleanupSession();
    this.mode = 'menu';
    this.render(true);
  }

  private async rematch(): Promise<void> {
    const session = this.session;
    if (!session || this.busy) return;
    this.busy = true;
    try {
      const state = await rematchBlocksBattle(session.battleId);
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
export function bindBlocksJoinForm(root: HTMLElement, game: BlocksGame): void {
  root.addEventListener('submit', (event) => {
    const form = (event.target as HTMLElement).closest('[data-blocks-join-form]');
    if (!form) return;
    event.preventDefault();
    const code = normalizeCode(
      String(new FormData(form as HTMLFormElement).get('code') ?? ''),
    );
    if (code) void game.joinWithCode(code);
  });
}
