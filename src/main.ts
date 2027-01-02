import { registerSW } from 'virtual:pwa-register';
import { installAnimTokens, installEndCardAnimation, installPressFeedback, setRollingNumber, staggerRise } from './anim';
import {
  BOARD_H,
  BOARD_W,
  TRAY_CAPACITY,
  createLevel,
  freeTiles,
  levelConfig,
  resolveClear,
  selectTile,
  shuffleBoard,
  undo,
  useHint,
  type GameState,
  type Tile,
} from './game/engine';
import { THEMES, getTheme, type ThemeId } from './themes';
import { loadProgress, saveProgress, type Progress } from './storage';
import { setMusicTheme, sounds, startMusic, stopMusic, vibrate, type SoundEffect } from './audio';
import { activeBattleRef, pendingBattleCode, setActiveBattleRef, setPendingBattleCode } from './cloud/auth';
import { escapeHtml, normalizeCode } from './cloud/helpers';
import { CloudUi, type BattleBarState, type BattleSnapshot } from './cloud/ui';
import type { Battle } from './cloud/types';
import { activeSpotRef, pendingSpotCode, setActiveSpotRef, setPendingSpotCode } from './cloud/spotBattle';
import { SpotGame, bindSpotJoinForm, loadSpotBests } from './spot/spotGame';
import { activeDrawRef, pendingDrawCode, setActiveDrawRef, setPendingDrawCode } from './cloud/drawBattle';
import { DrawGame, bindDrawJoinForm } from './draw/drawGame';
import { activeArrowsRef, pendingArrowsCode, setActiveArrowsRef, setPendingArrowsCode } from './cloud/arrowsBattle';
import { ArrowsGame, bindArrowsJoinForm, loadArrowsSoloProgress } from './arrows/arrowsGame';
import { activeQuizRef, pendingQuizCode, setActiveQuizRef, setPendingQuizCode } from './cloud/quizBattle';
import { QuizGame, bindQuizJoinForm, loadQuizBest } from './quiz/quizGame';
import { activeLingoRef, pendingLingoCode, setActiveLingoRef, setPendingLingoCode } from './cloud/lingoBattle';
import { LingoGame, bindLingoJoinForm, lingoStatsSummary } from './lingo/lingoGame';
import { activeBlocksRef, pendingBlocksCode, setActiveBlocksRef, setPendingBlocksCode } from './cloud/blocksBattle';
import { activeSolitaireRef, pendingSolitaireCode, setActiveSolitaireRef, setPendingSolitaireCode } from './cloud/solitaireBattle';
import {
  fetchOpenFamilyBattles,
  openBattleGameLabel,
  openBattleInfoLabel,
  visibleOpenBattles,
  type OpenBattle,
} from './cloud/openBattles';
import type { GameScoreGame } from './cloud/gameScores';
import { BlocksGame, bindBlocksJoinForm, loadBlocksBests } from './blocks/blocksGame';
import { SolitaireGame, bindSolitaireJoinForm, loadSolitaireBests } from './solitaire/solitaireGame';
import { NecklaceGame } from './necklace/necklaceGame';
import { DetectiveGame } from './detective/detectiveGame';
import { endCardHtml, tilesStars, type EndCardOptions } from './endCard';
import {
  GAMES,
  arrowsRecordRows,
  blocksRecordRows,
  solitaireRecordRows,
  drawRecordRows,
  lingoRecordRows,
  necklaceRecordRows,
  detectiveRecordRows,
  quizRecordRows,
  speakHelp,
  spotRecordRows,
  stopSpeaking,
  tilesRecordRows,
  type GameId,
  type RecordRow,
} from './gameHome';
import { decideBack, isNavState, navDepth, navState } from './navHistory';
import { clearTileFace, readTileArt, renderTileFace, saveTileArt, tileArtPath, type TileArt } from './game/tileArt';
import { gameCoverHtml, installArtFallback, themeIconHtml } from './game/gameArt';
import './style.css';
import './game/tileArt.css';

const app = document.getElementById('app') as HTMLDivElement;

installArtFallback();

app.innerHTML = `
  <div class="app">
    <header class="topbar">
      <button id="exitBtn" class="icon-btn exit-btn" type="button" aria-label="Έξοδος">🚪 Έξοδος</button>
      <h1 class="logo"><span aria-hidden="true">🎮</span> Παιχνίδια</h1>
      <div class="top-actions">
        <button id="installBtn" class="icon-btn install-btn" type="button" hidden aria-label="Εγκατάσταση εφαρμογής">⬇️</button>
        <button id="leaderboardBtn" class="cloud-btn top-chip" type="button" aria-label="Βαθμολογία">🏆</button>
        <button id="profileBtn" class="cloud-btn top-chip profile-chip" type="button">👤 Προφίλ</button>
        <button id="settingsBtn" class="icon-btn" type="button" aria-label="Ρυθμίσεις">⚙️</button>
      </div>
    </header>

    <section id="homeScreen" class="home-screen" aria-label="Επιλογή παιχνιδιού">
      <div id="homeResume" class="home-resume" hidden></div>
      <div id="homeOpenBattles" class="open-battles" hidden></div>
      <div class="home-grid">
      <button id="homeTilesBtn" class="home-card home-card-tiles" type="button">
        <span class="home-card-badge" aria-hidden="true">⚔️ Μάχη</span>
        <span class="home-card-art" aria-hidden="true">${gameCoverHtml('tiles', '🧩🍓🦊')}</span>
        <span class="home-card-name">Τριάδες</span>
        <span class="home-card-sub">Μάζεψε τρία ίδια πλακίδια</span>
      </button>
      <button id="homeSpotBtn" class="home-card home-card-spot" type="button">
        <span class="home-card-badge" aria-hidden="true">⚔️ Μάχη</span>
        <span class="home-card-art" aria-hidden="true">${gameCoverHtml('spot', '🔍🌻🦋')}</span>
        <span class="home-card-name">Βρες τη Διαφορά</span>
        <span class="home-card-sub">Βρες τις διαφορές</span>
      </button>
      <button id="homeDrawBtn" class="home-card home-card-draw" type="button">
        <span class="home-card-badge" aria-hidden="true">⚔️ Μάχη</span>
        <span class="home-card-art" aria-hidden="true">${gameCoverHtml('draw', '🎨🦁🏖️')}</span>
        <span class="home-card-name">Σκίτσο-Μάντεψε</span>
        <span class="home-card-sub">Ζωγράφισε και μάντεψε</span>
      </button>
      <button id="homeArrowsBtn" class="home-card home-card-arrows" type="button">
        <span class="home-card-badge" aria-hidden="true">⚔️ Μάχη</span>
        <span class="home-card-art" aria-hidden="true">${gameCoverHtml('arrows', '🏹🦋🏆')}</span>
        <span class="home-card-name">Βέλη</span>
        <span class="home-card-sub">Διώξε όλα τα βέλη</span>
      </button>
      <button id="homeQuizBtn" class="home-card home-card-quiz" type="button">
        <span class="home-card-badge" aria-hidden="true">⚔️ Μάχη</span>
        <span class="home-card-art" aria-hidden="true">${gameCoverHtml('quiz', '❓🦁🌍')}</span>
        <span class="home-card-name">Κουίζ</span>
        <span class="home-card-sub">Απάντησε γρήγορα και σωστά</span>
      </button>
      <button id="homeLingoBtn" class="home-card home-card-lingo" type="button">
        <span class="home-card-badge" aria-hidden="true">⚔️ Μάχη</span>
        <span class="home-card-art" aria-hidden="true">${gameCoverHtml('lingo', '🔤🟩🟨')}</span>
        <span class="home-card-name">Lingo</span>
        <span class="home-card-sub">Μάντεψε τη λέξη</span>
      </button>
      <button id="homeBlocksBtn" class="home-card home-card-blocks" type="button">
        <span class="home-card-badge" aria-hidden="true">⚔️ Μάχη</span>
        <span class="home-card-art" aria-hidden="true">${gameCoverHtml('blocks', '🧱🟧🟦')}</span>
        <span class="home-card-name">Μπλοκάκια</span>
        <span class="home-card-sub">Γέμισε γραμμές και κουτιά</span>
      </button>
      <button id="homeSolitaireBtn" class="home-card home-card-solitaire" type="button">
        <span class="home-card-badge" aria-hidden="true">⚔️ Μάχη</span>
        <span class="home-card-art" aria-hidden="true">${gameCoverHtml('solitaire', '🃏♥️♠️')}</span>
        <span class="home-card-name">Πασιέντζα</span>
        <span class="home-card-sub">Βάλε όλα τα φύλλα στις βάσεις</span>
      </button>
      <button id="homeNecklaceBtn" class="home-card home-card-necklace" type="button">
        <span class="home-card-badge" aria-hidden="true">🧚 Αποστολές</span>
        <span class="home-card-art" aria-hidden="true">${gameCoverHtml('necklace', '🧚💎🔮')}</span>
        <span class="home-card-name">Το Κολιέ της Νεράιδας</span>
        <span class="home-card-sub">Μπίλιες, μαθηματικά και λογική</span>
      </button>
      <button id="homeDetectiveBtn" class="home-card home-card-detective" type="button">
        <span class="home-card-badge" aria-hidden="true">🔍 Υποθέσεις</span>
        <span class="home-card-art" aria-hidden="true">${gameCoverHtml('detective', '🕵️🔎🗂️')}</span>
        <span class="home-card-name">Ο Φάκελος του Αγνώστου</span>
        <span class="home-card-sub">Υποθέσεις που λύνονται με μαθηματικά</span>
      </button>
      </div>
    </section>

    <section id="gameHomeScreen" class="game-home-screen" hidden aria-label="Σελίδα παιχνιδιού"></section>

    <div id="tileGame" class="tile-game" hidden>
    <div class="tiles-slimbar">
      <span class="tiles-pill tiles-level-pill" id="levelPill">🧩 Επίπεδο 1</span>
      <span class="tiles-pill" aria-label="Σκορ">⭐ <strong id="scoreVal">0</strong></span>
      <span class="tiles-pill" aria-label="Χρόνος">⏱️ <strong id="timeVal">0:00</strong></span>
      <span class="tiles-pill tiles-left-pill" aria-label="Πλακίδια που μένουν">🧩 <strong id="leftVal">0</strong></span>
      <button id="restartBtn" class="tiles-restart-btn" type="button" aria-label="Ξανά από την αρχή" title="Ξανά">↻</button>
    </div>

    <div id="tray" class="tray" aria-label="Δίσκος πλακιδίων"></div>

    <div id="battleBar" class="battle-bar" hidden aria-live="polite">
      <div class="battle-bar-row">
        <span class="battle-status">⚔️ <span id="battleStatusLabel"></span><span class="battle-note"> · Βοηθήματα απενεργοποιημένα</span></span>
        <button id="leaveBattleBarBtn" class="battle-leave-btn" type="button">🚪 Αποχώρηση</button>
      </div>
      <div id="battleOpponents" class="battle-opponents"></div>
    </div>

    <main class="board-wrap">
      <div id="board" class="board" role="group" aria-label="Πίνακας πλακιδίων"></div>
      <div id="comboPop" class="combo-pop" hidden aria-hidden="true"></div>
    </main>

    <div class="boosters" id="boostersBar">
      <button id="undoBtn" class="booster-btn" type="button" title="Αναίρεση"></button>
      <button id="hintBtn" class="booster-btn" type="button" title="Υπόδειξη"></button>
      <button id="shuffleBtn" class="booster-btn" type="button" title="Ανακάτεμα"></button>
    </div>
    </div>

    <section id="spotGame" class="spot-game" hidden aria-label="Βρες τη Διαφορά"></section>

    <section id="drawGame" class="draw-game" hidden aria-label="Σκίτσο-Μάντεψε"></section>

    <section id="arrowsGame" class="arrows-game" hidden aria-label="Βέλη"></section>

    <section id="quizGame" class="quiz-game" hidden aria-label="Κουίζ"></section>

    <section id="lingoGame" class="lingo-game" hidden aria-label="Lingo"></section>

    <section id="blocksGame" class="blocks-game" hidden aria-label="Μπλοκάκια"></section>

    <section id="solitaireGame" class="solitaire-game" hidden aria-label="Πασιέντζα"></section>

    <section id="necklaceGame" class="necklace-game" hidden aria-label="Το Κολιέ της Νεράιδας"></section>

    <section id="detectiveGame" class="detective-game" hidden aria-label="Ο Φάκελος του Αγνώστου"></section>
  </div>

  <div id="overlay" class="overlay" hidden>
    <div class="dialog" role="dialog" aria-modal="true" aria-labelledby="dialogTitle">
      <h2 id="dialogTitle"></h2>
      <div id="dialogBody"></div>
      <div id="dialogActions" class="dialog-actions"></div>
    </div>
  </div>

  <div id="endCard" hidden></div>

  <div id="toast" class="toast" hidden></div>
`;

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const boardEl = $('board');
const trayEl = $('tray');
const overlayEl = $('overlay');
const toastEl = $('toast');

let progress: Progress = loadProgress();
let tileArt: TileArt = 'illustrated';
try { tileArt = readTileArt(localStorage); } catch { /* storage unavailable */ }
let state: GameState = createLevel(progress.currentLevel);
let hintTileId: number | null = null;
let lastPickedId: number | null = null;
let elapsedMs = 0;
let timerStartedAt: number | null = null;
let clearTimer: number | null = null;
let comboStreak = 0;
let lastMatchAt = 0;

/** Non-null while a battle board is on screen. Solo progress, boosters and
 * level controls are locked; the board is the seeded battle board. */
interface BattleMode {
  battleId: string;
  level: number;
  totalTiles: number;
  locked: boolean;
}
let battleMode: BattleMode | null = null;

/** Which top-level screen is visible: home picker or one of the games. */
type Screen =
  | 'home'
  | 'gameHome'
  | 'tiles'
  | 'spot'
  | 'draw'
  | 'arrows'
  | 'quiz'
  | 'lingo'
  | 'blocks'
  | 'solitaire'
  | 'necklace'
  | 'detective';
let activeScreen: Screen = 'home';
/** Game whose home page is shown (screen === 'gameHome'). */
let currentGameHome: GameId = 'tiles';
let gameHomePanel: 'help' | 'records' = 'records';
let spotGame: SpotGame | null = null;
let drawGame: DrawGame | null = null;
let arrowsGame: ArrowsGame | null = null;
let quizGame: QuizGame | null = null;
let lingoGame: LingoGame | null = null;
let blocksGame: BlocksGame | null = null;
let solitaireGame: SolitaireGame | null = null;
let necklaceGame: NecklaceGame | null = null;
let detectiveGame: DetectiveGame | null = null;

/** Solo-only games: no battle, no leaderboard, no open battles. */
const SOLO_ONLY_GAMES: GameId[] = ['necklace', 'detective'];
function isSoloOnly(game: GameId): boolean {
  return SOLO_ONLY_GAMES.includes(game);
}
let applyingCloudProgress = false;

function currentTheme() {
  return getTheme(progress.theme);
}

function symbolFor(symbolIndex: number) {
  const symbols = currentTheme().symbols;
  return symbols[symbolIndex % symbols.length] as (typeof symbols)[number];
}

function play(effect: SoundEffect): void {
  if (progress.sound) sounds[effect](progress.theme);
}

function persist(): void {
  if (!battleMode) progress.currentLevel = state.level;
  saveProgress(progress);
  if (!applyingCloudProgress) cloudUi?.queueProgressSoon();
}

function formatTime(ms: number): string {
  const totalSeconds = Math.floor(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

function currentElapsed(): number {
  // In battles the timer starts at the server-provided starts_at, which may
  // be slightly in the future during the countdown; clamp at zero.
  return Math.max(
    0,
    elapsedMs + (timerStartedAt === null ? 0 : Date.now() - timerStartedAt),
  );
}

function battleSnapshot(): BattleSnapshot {
  const remaining = state.board.length + state.tray.length;
  return {
    score: state.score,
    moves: state.moves,
    tilesCleared: battleMode ? Math.max(0, battleMode.totalTiles - remaining) : 0,
    tilesRemaining: remaining,
  };
}

function startTimer(): void {
  if (timerStartedAt === null) timerStartedAt = Date.now();
}

function stopTimer(): void {
  elapsedMs = currentElapsed();
  timerStartedAt = null;
}

function tileStyle(tile: Tile): string {
  const left = (tile.x / BOARD_W) * 100;
  const top = (tile.y / BOARD_H) * 100;
  const width = (2 / BOARD_W) * 100;
  const height = (2 / BOARD_H) * 100;
  const hue = symbolFor(tile.symbol).hue;
  return `left:${left}%;top:${top}%;width:${width}%;height:${height}%;z-index:${tile.layer * 100 + tile.y};--hue:${hue};--layer:${tile.layer}`;
}

/**
 * Keyed DOM reuse for board + tray: re-rendering must NOT recreate tile
 * elements. Recreating ~108 shadowed/filtered buttons on every tap made
 * the whole board flicker, and any lingering animation class on the board
 * (e.g. the shuffle wiggle) replayed on every freshly created tile, so
 * all tiles appeared to tremble on each pick. Only tiles whose state
 * actually changed are touched; untouched tiles never move or re-animate.
 */
const tileEls = new Map<number, HTMLButtonElement>();

function renderBoard(): void {
  const freeIds = new Set(freeTiles(state.board).map((t) => t.id));
  const hintSymbol =
    hintTileId === null
      ? null
      : (state.board.find((t) => t.id === hintTileId)?.symbol ?? null);
  const seen = new Set<number>();
  for (const tile of state.board) {
    seen.add(tile.id);
    const symbol = symbolFor(tile.symbol);
    const free = freeIds.has(tile.id);
    const classes = [
      'tile',
      free ? 'free' : 'covered',
      tile.id === hintTileId
        ? 'hinted'
        : free && hintSymbol !== null && tile.symbol === hintSymbol
          ? 'hinted-soft'
          : '',
    ]
      .filter(Boolean)
      .join(' ');
    const label = free
      ? `Πλακίδιο ${symbol.name}`
      : `Πλακίδιο ${symbol.name}, καλυμμένο`;
    const selectable = free && state.status === 'playing';
    const style = tileStyle(tile);

    let el = tileEls.get(tile.id);
    if (!el) {
      el = document.createElement('button');
      el.type = 'button';
      el.dataset.tileId = String(tile.id);
      const face = document.createElement('span');
      face.className = 'tile-face';
      face.setAttribute('aria-hidden', 'true');
      el.appendChild(face);
      tileEls.set(tile.id, el);
      boardEl.appendChild(el);
    }
    // Preserve a transient 'invalid' shake already running on this tile.
    const nextClasses = el.classList.contains('invalid') ? `${classes} invalid` : classes;
    if (el.className !== nextClasses) el.className = nextClasses;
    if (el.getAttribute('style') !== style) el.setAttribute('style', style);
    if (el.getAttribute('aria-label') !== label) el.setAttribute('aria-label', label);
    const ariaDisabled = selectable ? 'false' : 'true';
    if (el.getAttribute('aria-disabled') !== ariaDisabled) {
      el.setAttribute('aria-disabled', ariaDisabled);
    }
    if (selectable) {
      if (el.hasAttribute('tabindex')) el.removeAttribute('tabindex');
    } else if (el.getAttribute('tabindex') !== '-1') {
      el.setAttribute('tabindex', '-1');
    }
    const face = el.firstElementChild as HTMLElement;
    renderTileFace(face, symbol.emoji, tileArtPath(progress.theme, tileArt, symbol.emoji));
  }
  for (const [id, el] of tileEls) {
    if (!seen.has(id)) {
      el.remove();
      tileEls.delete(id);
    }
  }
}

const traySlotEls: HTMLDivElement[] = [];

function renderTray(): void {
  if (traySlotEls.length === 0) {
    for (let i = 0; i < TRAY_CAPACITY; i++) {
      const slot = document.createElement('div');
      const face = document.createElement('span');
      face.setAttribute('aria-hidden', 'true');
      slot.appendChild(face);
      traySlotEls.push(slot);
      trayEl.appendChild(slot);
    }
  }
  for (let i = 0; i < TRAY_CAPACITY; i++) {
    const slot = traySlotEls[i] as HTMLDivElement;
    const face = slot.firstElementChild as HTMLElement;
    const tile = state.tray[i];
    if (!tile) {
      if (slot.className !== 'tray-slot empty') slot.className = 'tray-slot empty';
      clearTileFace(face);
      slot.setAttribute('aria-hidden', 'true');
      slot.removeAttribute('role');
      slot.removeAttribute('aria-label');
      slot.removeAttribute('style');
      continue;
    }
    const symbol = symbolFor(tile.symbol);
    const clearing = state.clearingIds.includes(tile.id);
    const justPicked = tile.id === lastPickedId;
    const classes =
      `tray-slot filled${clearing ? ' clearing' : ''}${justPicked ? ' just-picked' : ''}`;
    // Only a class change (re)starts the pop/clear animation, and only on
    // the slot that actually changed.
    if (slot.className !== classes) slot.className = classes;
    const style = `--hue:${symbol.hue}`;
    if (slot.getAttribute('style') !== style) slot.setAttribute('style', style);
    renderTileFace(face, symbol.emoji, tileArtPath(progress.theme, tileArt, symbol.emoji));
    slot.removeAttribute('aria-hidden');
    slot.setAttribute('role', 'img');
    if (slot.getAttribute('aria-label') !== symbol.name) {
      slot.setAttribute('aria-label', symbol.name);
    }
  }
  trayEl.classList.toggle('danger', state.tray.length >= TRAY_CAPACITY - 1 && state.status === 'playing');
}

function renderStats(): void {
  $('levelPill').textContent = `🧩 Επίπεδο ${state.level}`;
  setRollingNumber($('scoreVal'), state.score);
  $('leftVal').textContent = String(state.board.length + state.tray.length);
  $('timeVal').textContent = formatTime(currentElapsed());
  $<HTMLButtonElement>('restartBtn').disabled = battleMode !== null;
}

function renderBoosters(): void {
  const undoBtn = $<HTMLButtonElement>('undoBtn');
  const shuffleBtn = $<HTMLButtonElement>('shuffleBtn');
  const hintBtn = $<HTMLButtonElement>('hintBtn');
  undoBtn.innerHTML = `<span class="booster-icon" aria-hidden="true"><span class="booster-emoji">↩️</span><svg class="booster-art-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M9 5 3 11l6 6M3 11h11a6 6 0 0 1 0 12" /></svg></span><span class="badge">${state.boosters.undo}</span>`;
  shuffleBtn.innerHTML = `<span class="booster-icon" aria-hidden="true"><span class="booster-emoji">🔀</span><svg class="booster-art-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M3 5h2c5 0 8 14 13 14h3m-4-4 4 4-4 4M3 19h2c2.4 0 4.4-3.1 6-7m3-5c1.2-1.6 2.4-2 4-2h3m-4-4 4 4-4 4"/></svg></span><span class="badge">${state.boosters.shuffle}</span>`;
  hintBtn.innerHTML = `<span class="booster-icon" aria-hidden="true"><span class="booster-emoji">✨</span><svg class="booster-art-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2c1.3 6 3.8 8.5 9.5 10-5.7 1.5-8.2 4-9.5 10-1.3-6-3.8-8.5-9.5-10C8.2 10.5 10.7 8 12 2Z" fill="currentColor" stroke="none"/><path d="M20 2v5m-2.5-2.5h5M4 17v4m-2-2h4" stroke-width="1.8"/></svg></span><span class="badge">${state.boosters.hint}</span>`;
  const boostersLocked = battleMode !== null;
  $('boostersBar').classList.toggle('locked', boostersLocked);
  undoBtn.disabled =
    boostersLocked ||
    state.boosters.undo <= 0 || state.history.length === 0 || state.status === 'clearing' || state.status === 'won';
  shuffleBtn.disabled = boostersLocked || state.boosters.shuffle <= 0 || state.status !== 'playing';
  hintBtn.disabled = boostersLocked || state.boosters.hint <= 0 || state.status !== 'playing';
  undoBtn.setAttribute('aria-label', `Αναίρεση, απομένουν ${state.boosters.undo}`);
  shuffleBtn.setAttribute('aria-label', `Ανακάτεμα, απομένουν ${state.boosters.shuffle}`);
  hintBtn.setAttribute('aria-label', `Υπόδειξη, απομένουν ${state.boosters.hint}`);
}

/** Level selector lives on the Τριάδες game page now, not over the board. */
function tilesLevelPickerHtml(): string {
  const highestShown = Math.max(progress.unlockedLevel, state.level);
  const options: string[] = [];
  for (let level = 1; level <= highestShown; level++) {
    const unavailable = level > progress.unlockedLevel && level !== state.level;
    options.push(
      `<option value="${level}"${level === state.level ? ' selected' : ''}${unavailable ? ' disabled' : ''}>${level}</option>`,
    );
  }
  const locked = battleMode !== null;
  return `<div class="tiles-level-picker">
      <button type="button" class="tiles-level-nav" data-game-home="level-prev"
        aria-label="Προηγούμενο επίπεδο" ${locked || state.level <= 1 ? 'disabled' : ''}>‹</button>
      <label class="tiles-level-label">🧩 Επίπεδο
        <select id="tilesLevelSelect" aria-label="Επιλογή επιπέδου" ${locked ? 'disabled' : ''}>${options.join('')}</select>
      </label>
      <button type="button" class="tiles-level-nav" data-game-home="level-next"
        aria-label="Επόμενο επίπεδο" ${locked || state.level >= progress.unlockedLevel ? 'disabled' : ''}>›</button>
      <span class="tiles-level-unlocked">ξεκλείδωτο έως ${progress.unlockedLevel}</span>
    </div>`;
}


/** Level selector lives on the Βέλη game page, not over the board. */
function arrowsLevelPickerHtml(): string {
  const profileId = cloudUi?.currentProfile?.id ?? null;
  const progress = loadArrowsSoloProgress(profileId);
  const current = arrowsGame?.soloLevel ?? progress.currentLevel;
  const unlocked = Math.max(progress.unlockedLevel, arrowsGame?.soloUnlockedLevel ?? 1);
  const options: string[] = [];
  for (let level = 1; level <= unlocked; level++) {
    options.push(
      `<option value="${level}"${level === current ? ' selected' : ''}>${level}</option>`,
    );
  }
  const locked = arrowsGame?.battleActive ?? false;
  return `<div class="tiles-level-picker">
      <button type="button" class="tiles-level-nav" data-game-home="arrows-level-prev"
        aria-label="Προηγούμενο επίπεδο" ${locked || current <= 1 ? 'disabled' : ''}>‹</button>
      <label class="tiles-level-label">🏹 Επίπεδο
        <select id="arrowsLevelSelect" aria-label="Επιλογή επιπέδου" ${locked ? 'disabled' : ''}>${options.join('')}</select>
      </label>
      <button type="button" class="tiles-level-nav" data-game-home="arrows-level-next"
        aria-label="Επόμενο επίπεδο" ${locked || current >= unlocked ? 'disabled' : ''}>›</button>
      <span class="tiles-level-unlocked">ξεκλείδωτο έως ${unlocked}</span>
    </div>`;
}

let themeSelectorSignature = '';

function renderThemeSelector(): void {
  const selector = document.getElementById('themeSelector');
  if (!selector) {
    themeSelectorSignature = '';
    return;
  }
  // render() runs on every tile pick; rebuilding the (hidden) selector
  // each time is pure churn. Rebuild only when the theme actually changed.
  if (themeSelectorSignature === progress.theme && selector.childElementCount > 0) return;
  themeSelectorSignature = progress.theme;
  selector.innerHTML = THEMES.map((theme) => {
    const active = theme.id === progress.theme;
    return `<button type="button" class="theme-btn${active ? ' active' : ''}" data-theme-id="${theme.id}"
      aria-pressed="${active}" aria-label="Θέμα ${theme.label}">
      <span aria-hidden="true">${themeIconHtml(theme.id, theme.icon)}</span> ${theme.label}
    </button>`;
  }).join('');
}

function applyTheme(): void {
  const theme = currentTheme();
  document.documentElement.dataset.theme = theme.id;
  document.documentElement.dataset.tileArt = tileArt;
  renderTileArtSelector();
  document
    .querySelector<HTMLMetaElement>('meta[name="theme-color"]')
    ?.setAttribute('content', theme.themeColor);
  renderThemeSelector();
  // Symbol indices in board/tray/history stay untouched: only their visual
  // mapping changes, so score, moves, timer and progress are preserved.
  renderBoard();
  renderTray();
}

function renderTileArtSelector(): void {
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-tile-art-mode]')) {
    const active = button.dataset.tileArtMode === tileArt;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
  }
}

function renderToggles(): void {
  const states: Array<[string, boolean]> = [
    ['music', progress.music],
    ['sound', progress.sound],
    ['vibration', progress.vibration],
  ];
  for (const [key, on] of states) {
    const btn = document.querySelector<HTMLButtonElement>(`[data-setting="${key}"]`);
    if (!btn) continue;
    btn.textContent = on ? 'Ενεργό' : 'Ανενεργό';
    btn.setAttribute('aria-pressed', String(on));
    btn.classList.toggle('on', on);
  }
}

function render(): void {
  renderThemeSelector();
  renderBoard();
  renderTray();
  renderStats();
  renderBoosters();
  renderToggles();
}

interface DialogAction {
  label: string;
  primary?: boolean;
  onClick: () => void;
}

function showDialog(title: string, bodyHtml: string, actions: DialogAction[]): void {
  $('dialogTitle').textContent = title;
  $('dialogBody').innerHTML = bodyHtml;
  const actionsEl = $('dialogActions');
  actionsEl.innerHTML = '';
  for (const action of actions) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = action.primary ? 'dialog-btn primary' : 'dialog-btn';
    button.textContent = action.label;
    button.addEventListener('click', () => {
      play('button');
      action.onClick();
    });
    actionsEl.appendChild(button);
  }
  overlayEl.hidden = false;
  const first = actionsEl.querySelector<HTMLButtonElement>('.primary') ?? actionsEl.querySelector('button');
  first?.focus();
}

function hideDialog(): void {
  overlayEl.hidden = true;
}

/** Solo end-of-game card (shared design with the other games). */
function showEndCard(
  options: Omit<EndCardOptions, 'buttons'>,
  actions: DialogAction[],
): void {
  const container = $('endCard');
  container.innerHTML = endCardHtml({
    ...options,
    buttons: actions.map((action, i) => ({
      label: action.label,
      actionAttr: `data-endcard-btn="${i}"`,
      primary: action.primary,
    })),
  });
  container.hidden = false;
  container.querySelectorAll<HTMLButtonElement>('[data-endcard-btn]').forEach((button) => {
    button.addEventListener('click', () => {
      play('button');
      const action = actions[Number(button.dataset.endcardBtn)];
      hideEndCard();
      action?.onClick();
    });
  });
  container.querySelector<HTMLButtonElement>('.endcard-btn.primary')?.focus();
}

function hideEndCard(): void {
  const container = $('endCard');
  container.hidden = true;
  container.innerHTML = '';
}

let toastTimer: number | null = null;
function showToast(message: string, action?: { label: string; onClick: () => void }): void {
  toastEl.innerHTML = '';
  const text = document.createElement('span');
  text.textContent = message;
  toastEl.appendChild(text);
  if (action) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'toast-btn';
    button.textContent = action.label;
    button.addEventListener('click', () => {
      toastEl.hidden = true;
      action.onClick();
    });
    toastEl.appendChild(button);
  }
  toastEl.hidden = false;
  if (toastTimer !== null) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toastEl.hidden = true;
  }, action ? 12000 : 3500);
}

function startLevel(level: number): void {
  if (battleMode) return; // Level controls are locked during a battle.
  if (clearTimer !== null) window.clearTimeout(clearTimer);
  state = createLevel(level);
  hintTileId = null;
  lastPickedId = null;
  comboStreak = 0;
  lastMatchAt = 0;
  elapsedMs = 0;
  timerStartedAt = null;
  hideDialog();
  hideEndCard();
  persist();
  render();
}

function prepareBattle(battle: Battle): void {
  if (clearTimer !== null) window.clearTimeout(clearTimer);
  // A tile battle is starting (e.g. resumed/invited): its board must be
  // on screen, never hidden behind home or the other game.
  showScreen('tiles', true);
  state = createLevel(battle.level, battle.seed);
  battleMode = {
    battleId: battle.id,
    level: battle.level,
    totalTiles: state.board.length,
    locked: true,
  };
  hintTileId = null;
  lastPickedId = null;
  comboStreak = 0;
  lastMatchAt = 0;
  elapsedMs = 0;
  // Approximate synchronised start: count from the server starts_at using
  // the local clock. Device clock skew shifts the effective start by the
  // skew amount; there is no server-time endpoint in the contract.
  const startsAtMs = battle.startsAt ? Date.parse(battle.startsAt) : NaN;
  timerStartedAt = Number.isFinite(startsAtMs) ? startsAtMs : null;
  hideDialog();
  render();
  updateNav();
}

function exitBattle(): void {
  if (!battleMode) return;
  battleMode = null;
  setBattleBar(null);
  state = createLevel(progress.currentLevel);
  hintTileId = null;
  lastPickedId = null;
  comboStreak = 0;
  lastMatchAt = 0;
  elapsedMs = 0;
  timerStartedAt = null;
  hideDialog();
  render();
  updateNav();
}

function setBattleBar(barState: BattleBarState | null): void {
  const bar = $('battleBar');
  document.body.classList.toggle('in-battle', barState !== null);
  if (!barState) {
    bar.hidden = true;
    return;
  }
  bar.hidden = false;
  $('battleStatusLabel').textContent = barState.statusText;
  const container = $('battleOpponents');
  container.innerHTML = '';
  if (barState.opponents.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'battle-opponent-row';
    empty.textContent = 'Αναμονή αντιπάλων…';
    container.appendChild(empty);
    return;
  }
  for (const opponent of barState.opponents) {
    const row = document.createElement('div');
    row.className = 'battle-opponent-row';
    const name = document.createElement('span');
    name.className = 'battle-opponent-name';
    name.textContent = opponent.label;
    const progress = document.createElement('span');
    progress.className = 'battle-progress';
    progress.setAttribute('role', 'progressbar');
    progress.setAttribute('aria-valuemin', '0');
    progress.setAttribute('aria-valuemax', '100');
    const percent = Math.round(opponent.ratio * 100);
    progress.setAttribute('aria-valuenow', String(percent));
    progress.setAttribute('aria-label', `Πρόοδος ${opponent.label}`);
    const fill = document.createElement('span');
    fill.className = 'battle-progress-fill';
    fill.style.width = `${percent}%`;
    progress.appendChild(fill);
    const detail = document.createElement('span');
    detail.className = 'battle-opponent-detail';
    detail.textContent =
      opponent.remaining === null
        ? opponent.statusText
        : `${opponent.statusText} · Μένουν ${opponent.remaining} · Σκορ ${opponent.score ?? 0}`;
    row.append(name, progress, detail);
    container.appendChild(row);
  }
}

function onWin(): void {
  stopTimer();
  play('win');
  vibrate([60, 40, 60, 40, 120], progress.vibration);
  if (battleMode) {
    // Battle results are reported to the battle RPCs only; they never
    // touch solo progress or the solo total score.
    render();
    cloudUi?.onBattleGameEnd('won', battleSnapshot());
    return;
  }
  const key = String(state.level);
  const previousBest = progress.bestScores[key] ?? 0;
  const isRecord = state.score > previousBest;
  if (isRecord) progress.bestScores[key] = state.score;
  const previousBestTime = progress.bestTimesMs[key];
  if (previousBestTime === undefined || elapsedMs < previousBestTime) {
    progress.bestTimesMs[key] = Math.round(elapsedMs);
  }
  progress.unlockedLevel = Math.max(progress.unlockedLevel, state.level + 1);
  persist();
  void cloudUi?.handleSoloWin({
    level: state.level,
    score: state.score,
    elapsedMs: Math.round(elapsedMs),
    moves: state.moves,
  });
  cloudUi?.handleGameScore({
    game: 'triades',
    difficulty: 'solo',
    score: Object.values(progress.bestScores).reduce((sum, value) => sum + value, 0),
    won: true,
  });
  render();
  const initialBoosters = levelConfig(state.level).boosters;
  const boostersTotal =
    initialBoosters.undo + initialBoosters.shuffle + initialBoosters.hint;
  const boostersLeft =
    state.boosters.undo + state.boosters.shuffle + state.boosters.hint;
  showEndCard(
    {
      title: '🎉 Μπράβο!',
      stars: tilesStars(boostersTotal - boostersLeft, boostersTotal),
      stats: [
        `Ολοκλήρωσες το επίπεδο <strong>${state.level}</strong>!`,
        `Σκορ <strong>${state.score}</strong> · ⏱️ <strong>${formatTime(elapsedMs)}</strong> · Κινήσεις <strong>${state.moves}</strong>`,
        ...(isRecord ? [] : [`Ρεκόρ επιπέδου: <strong>${previousBest}</strong>`]),
      ],
      record: isRecord && previousBest > 0 ? '🏆 Νέο ρεκόρ!' : undefined,
    },
    [
      {
        label: `▶️ Επίπεδο ${state.level + 1}`,
        primary: true,
        onClick: () => startLevel(state.level + 1),
      },
      { label: '↻ Ξανά', onClick: () => startLevel(state.level) },
      { label: '🏠 Αρχική', onClick: () => showScreen('home') },
    ],
  );
}

function onLose(): void {
  stopTimer();
  play('lose');
  vibrate([120, 60, 180], progress.vibration);
  render();
  if (battleMode) {
    cloudUi?.onBattleGameEnd('lost', battleSnapshot());
    return;
  }
  cloudUi?.handleGameScore({
    game: 'triades',
    difficulty: 'solo',
    score: Object.values(progress.bestScores).reduce((sum, value) => sum + value, 0),
    won: false,
  });
  const actions: DialogAction[] = [
    { label: '↻ Δοκίμασε ξανά', primary: true, onClick: () => startLevel(state.level) },
  ];
  if (state.boosters.undo > 0 && state.history.length > 0) {
    actions.push({
      label: `↩️ Αναίρεση (${state.boosters.undo})`,
      onClick: () => {
        state = undo(state);
        play('undo');
        hideDialog();
        startTimer();
        render();
      },
    });
  }
  actions.push({ label: '🏠 Αρχική', onClick: () => showScreen('home') });
  showEndCard(
    {
      title: '💪 Κόντεψες!',
      stats: [
        `Ο δίσκος γέμισε στο επίπεδο <strong>${state.level}</strong>.`,
        `Σκορ <strong>${state.score}</strong> · Κινήσεις <strong>${state.moves}</strong>`,
        'Συμβουλή: προτίμησε πλακίδια που συμπληρώνουν ζευγάρια στον δίσκο.',
      ],
    },
    actions,
  );
}

let comboTimer: number | null = null;
function showComboPop(streak: number, points: number): void {
  const pop = $('comboPop');
  pop.textContent =
    streak >= 2 ? `🔥 COMBO ×${streak}! +${points}` : `✨ Τριάδα! +${points}`;
  pop.hidden = false;
  pop.classList.remove('show');
  void pop.offsetWidth; // restart animation
  pop.classList.add('show');
  if (comboTimer !== null) window.clearTimeout(comboTimer);
  comboTimer = window.setTimeout(() => {
    pop.hidden = true;
    pop.classList.remove('show');
  }, 1100);
}

boardEl.addEventListener('click', (event) => {
  const target = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-tile-id]');
  if (!target) return;
  if (battleMode?.locked) return; // Countdown: board visible, input locked.
  const tileId = Number(target.dataset.tileId);
  const result = selectTile(state, tileId);
  if (result.event.type === 'ignored') {
    play('invalid');
    vibrate(25, progress.vibration);
    target.classList.remove('invalid');
    void target.offsetWidth;
    target.classList.add('invalid');
    window.setTimeout(() => target.classList.remove('invalid'), 260);
    return;
  }
  const scoreBefore = state.score;
  state = result.state;
  hintTileId = null;
  lastPickedId = tileId;
  startTimer();
  if (battleMode) cloudUi?.reportBattleProgress(battleSnapshot());

  if (result.event.type === 'match') {
    const now = Date.now();
    comboStreak = now - lastMatchAt < 5000 ? comboStreak + 1 : 1;
    lastMatchAt = now;
    showComboPop(comboStreak, Math.max(0, state.score - scoreBefore));
    play('match');
    vibrate(45, progress.vibration);
    render();
    clearTimer = window.setTimeout(() => {
      state = resolveClear(state);
      lastPickedId = null;
      if (battleMode && state.status === 'playing') {
        cloudUi?.reportBattleProgress(battleSnapshot());
      }
      if (state.status === 'won') onWin();
      else if (state.status === 'lost') onLose();
      else render();
    }, 340);
  } else if (result.event.type === 'lost') {
    render();
    window.setTimeout(onLose, 420);
  } else {
    play('pick');
    render();
  }
});

$<HTMLButtonElement>('undoBtn').addEventListener('click', () => {
  if (battleMode) return; // Boosters are disabled in battles.
  const before = state;
  state = undo(state);
  if (state === before) {
    play('invalid');
    return;
  }
  play('undo');
  hintTileId = null;
  lastPickedId = null;
  render();
});

$<HTMLButtonElement>('shuffleBtn').addEventListener('click', () => {
  if (battleMode) return; // Boosters are disabled in battles.
  const before = state;
  state = shuffleBoard(state, Date.now() % 2147483647);
  if (state === before) {
    play('invalid');
    return;
  }
  hintTileId = null;
  play('shuffle');
  vibrate(30, progress.vibration);
  render();
  // Wiggle once, then remove the class: leaving it on made every later
  // re-render replay the wiggle on all tiles (the "trembling board" bug).
  boardEl.classList.remove('shuffling');
  void boardEl.offsetWidth; // restart animation
  boardEl.classList.add('shuffling');
  window.setTimeout(() => boardEl.classList.remove('shuffling'), 500);
});

$<HTMLButtonElement>('hintBtn').addEventListener('click', () => {
  if (battleMode) return; // Boosters are disabled in battles.
  const result = useHint(state);
  state = result.state;
  hintTileId = result.tileId;
  if (hintTileId === null) play('invalid');
  else play('hint');
  render();
  if (hintTileId !== null) {
    window.setTimeout(() => {
      if (hintTileId === result.tileId) {
        hintTileId = null;
        renderBoard();
      }
    }, 2200);
  }
});

$<HTMLButtonElement>('restartBtn').addEventListener('click', () => {
  play('button');
  startLevel(state.level);
});
function showSettings(): void {
  showDialog(
    '⚙️ Ρυθμίσεις',
    `<div class="settings-section">
       <h3>Προφίλ & βαθμολογία</h3>
       <div class="settings-row"><span>${cloudUi?.currentProfile ? `${escapeHtml(cloudUi.currentProfile.avatar)} ${escapeHtml(cloudUi.currentProfile.displayName)}` : '👤 Επισκέπτης'}</span><button type="button" class="dialog-btn settings-help" data-open-profile>Προφίλ</button></div>
       <div class="settings-row"><span>🏆 Βαθμολογία οικογένειας</span><button type="button" class="dialog-btn settings-help" data-open-leaderboard>Άνοιγμα</button></div>
     </div>
     <div class="settings-section">
       <h3>Θέμα</h3>
       <div id="themeSelector" class="theme-selector" role="group" aria-label="Επιλογή θέματος"></div>
       <div class="tile-art-setting">
         <h3>Γραφικά παιχνιδιών</h3>
         <div class="tile-art-options" role="group" aria-label="Γραφικά παιχνιδιών">
           <button type="button" class="theme-btn" data-tile-art-mode="illustrated">Εικονογράφηση</button>
           <button type="button" class="theme-btn" data-tile-art-mode="emoji">Emoji</button>
         </div>
         <p class="settings-note">Η επιλογή ισχύει για όλα τα παιχνίδια σε αυτή τη συσκευή.</p>
       </div>
     </div>
     <div class="settings-section">
       <h3>Ήχος & δόνηση</h3>
       <div class="settings-row"><span>🎵 Μουσική</span><button type="button" class="setting-toggle" data-setting="music"></button></div>
       <div class="settings-row"><span>🔊 Ηχητικά εφέ</span><button type="button" class="setting-toggle" data-setting="sound"></button></div>
       <div class="settings-row"><span>📳 Δόνηση</span><button type="button" class="setting-toggle" data-setting="vibration"></button></div>
     </div>
     <div class="settings-section">
       <p class="settings-note">📖 Οδηγίες και ρεκόρ θα βρεις στη σελίδα κάθε παιχνιδιού.</p>
       <button type="button" class="dialog-btn settings-help" data-open-help>ℹ️ Πληροφορίες</button>
     </div>`,
    [{ label: 'Κλείσιμο', primary: true, onClick: hideDialog }],
  );
  renderThemeSelector();
  renderTileArtSelector();
  renderToggles();
}

$<HTMLButtonElement>('settingsBtn').addEventListener('click', () => {
  play('button');
  showSettings();
});

function showHelp(): void {
  const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
  showDialog(
    'ℹ️ Πληροφορίες',
    `<ul class="help-list">
       <li>📖 Διάλεξε ένα παιχνίδι από την αρχική για να δεις <strong>πώς παίζεται</strong> και τα <strong>ρεκόρ</strong> σου.</li>
       <li>👤 Με <strong>προφίλ</strong> η πρόοδος συγχρονίζεται ανάμεσα σε συσκευές, βλέπεις τη βαθμολογία της οικογένειας και παίζεις <strong>μάχες</strong> με όλη την οικογένεια.</li>
       <li>⚙️ Από τις ρυθμίσεις αλλάζεις θέμα, μουσική, ήχο και δόνηση.</li>
     </ul>
     <p>📴 Μετά την πρώτη φόρτωση, τα παιχνίδια παίζονται και <strong>offline</strong>. Ως επισκέπτης η πρόοδος μένει σε αυτή τη συσκευή· με προφίλ συγχρονίζεται όταν υπάρξει σύνδεση.</p>
     ${isIos ? '<p>📱 Για εγκατάσταση σε iPhone/iPad: πάτα <strong>Κοινή χρήση</strong> στο Safari και μετά <strong>«Προσθήκη στην αφετηρία»</strong>.</p>' : ''}`,
    [{ label: 'Κατάλαβα!', primary: true, onClick: hideDialog }],
  );
}
$('dialogBody').addEventListener('click', (event) => {
  const target = event.target as HTMLElement;
  if (target.closest('[data-open-profile]')) {
    play('button');
    hideDialog();
    cloudUi.openProfile();
    return;
  }
  if (target.closest('[data-open-leaderboard]')) {
    play('button');
    hideDialog();
    cloudUi.openLeaderboard();
    return;
  }
  if (target.closest('[data-open-help]')) {
    play('button');
    showHelp();
    return;
  }
  const artButton = target.closest<HTMLButtonElement>('[data-tile-art-mode]');
  if (artButton) {
    const mode = artButton.dataset.tileArtMode;
    if (mode === 'illustrated' || mode === 'emoji') {
      tileArt = mode;
      try { saveTileArt(localStorage, mode); } catch { /* storage unavailable */ }
      applyTheme();
      play('button');
    }
    return;
  }
  const settingBtn = target.closest<HTMLButtonElement>('[data-setting]');
  if (settingBtn) {
    const key = settingBtn.dataset.setting;
    if (key === 'music') {
      progress.music = !progress.music;
      syncMusic();
    } else if (key === 'sound') {
      progress.sound = !progress.sound;
      if (progress.sound) play('button');
    } else if (key === 'vibration') {
      progress.vibration = !progress.vibration;
      vibrate(40, progress.vibration);
    }
    persist();
    renderToggles();
    return;
  }
  const themeBtn = target.closest<HTMLButtonElement>('[data-theme-id]');
  if (!themeBtn) return;
  const themeId = themeBtn.dataset.themeId as ThemeId;
  if (themeId === progress.theme) {
    play('button');
    return;
  }
  progress.theme = themeId;
  persist();
  applyTheme();
  if (activeScreen !== 'detective') setMusicTheme(progress.theme);
  play('themeChange');
  vibrate(30, progress.vibration);
});

// Background music plays ONLY inside actual gameplay (solo/battle/
// practice) — never on the home hub, per-game pages, setup or lobby
// screens. syncMusic() is the single gate: every start/stop path
// (entering/leaving play, exit/back/home, battle leave, game switch,
// settings toggle, visibility) goes through it, and a short interval
// backstops in-game phase changes (setup -> play, lobby -> countdown,
// finish). It can only start after a user gesture (autoplay rules).
let musicGestureDone = false;

function gameplayActive(): boolean {
  // An open dialog/modal (settings, profile, battle lobby, leaderboard)
  // is not gameplay, even over a board.
  if (!overlayEl.hidden || (cloudUi?.isModalOpen ?? false)) return false;
  switch (activeScreen) {
    case 'tiles':
      return true;
    case 'spot':
      return spotGame?.isPlaying ?? false;
    case 'draw':
      return drawGame?.isPlaying ?? false;
    case 'arrows':
      return arrowsGame?.isPlaying ?? false;
    case 'quiz':
      return quizGame?.isPlaying ?? false;
    case 'lingo':
      return lingoGame?.isPlaying ?? false;
    case 'blocks':
      return blocksGame?.isPlaying ?? false;
    case 'solitaire':
      return solitaireGame?.isPlaying ?? false;
    case 'necklace':
      return necklaceGame?.isPlaying ?? false;
    case 'detective':
      return detectiveGame?.isPlaying ?? false;
    default:
      return false; // home hub + per-game pages
  }
}

function syncMusic(): void {
  const detectiveMusicOn = detectiveGame?.musicOn ?? true;
  if (
    progress.music &&
    musicGestureDone &&
    !document.hidden &&
    gameplayActive() &&
    (activeScreen !== 'detective' || detectiveMusicOn)
  ) {
    // The detective game has its own mysterious loop; every other game
    // follows the selected theme.
    startMusic(activeScreen === 'detective' ? 'detective' : progress.theme);
  } else {
    stopMusic();
  }
}

window.addEventListener('pointerdown', () => {
  musicGestureDone = true;
  syncMusic();
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    stopMusic();
    stopSpeaking();
  } else {
    syncMusic();
  }
});
window.setInterval(syncMusic, 250);

// --- PWA install prompt -------------------------------------------------
interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}
let deferredInstall: BeforeInstallPromptEvent | null = null;
const installBtn = $<HTMLButtonElement>('installBtn');
/** Install is offered on the home hub only, never inside a game. */
let installAvailable = false;
function syncInstallButton(): void {
  installBtn.hidden = !(installAvailable && activeScreen === 'home');
}
const isStandalone =
  window.matchMedia('(display-mode: standalone)').matches ||
  (navigator as Navigator & { standalone?: boolean }).standalone === true;
const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);

window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  deferredInstall = event as BeforeInstallPromptEvent;
  installAvailable = true;
  syncInstallButton();
});
window.addEventListener('appinstalled', () => {
  installAvailable = false;
  syncInstallButton();
  deferredInstall = null;
  showToast('🎉 Το παιχνίδι εγκαταστάθηκε!');
});
if (isIos && !isStandalone) { installAvailable = true; syncInstallButton(); }

installBtn.addEventListener('click', async () => {
  play('button');
  if (deferredInstall) {
    await deferredInstall.prompt();
    const choice = await deferredInstall.userChoice;
    if (choice.outcome === 'accepted') { installAvailable = false; syncInstallButton(); }
    deferredInstall = null;
  } else {
    showHelp();
  }
});

// --- Service worker: offline + update handling --------------------------
const updateSW = registerSW({
  onOfflineReady() {
    showToast('📴 Έτοιμο! Τώρα παίζεται και offline.');
  },
  onNeedRefresh() {
    showToast('✨ Υπάρχει νέα έκδοση του παιχνιδιού.', {
      label: 'Ανανέωση',
      onClick: () => void updateSW(true),
    });
  },
});

// Timer display tick.
window.setInterval(() => {
  if (timerStartedAt !== null) $('timeVal').textContent = formatTime(currentElapsed());
}, 500);

applyTheme();
render();

// --- Screens: home picker | Τριάδες | Βρες τη Διαφορά -------------------
// Home is the landing screen; each game then gets the full height with
// only one slim top bar. A live battle locks navigation so its board can
// never be hidden accidentally.
function battleLocked(): boolean {
  return (
    battleMode !== null ||
    (spotGame?.battleActive ?? false) ||
    (drawGame?.battleActive ?? false) ||
    (arrowsGame?.battleActive ?? false) ||
    (quizGame?.battleActive ?? false) ||
    (lingoGame?.battleActive ?? false) ||
    (blocksGame?.battleActive ?? false) ||
    (solitaireGame?.battleActive ?? false)
  );
}

function updateNav(): void {
  const exitBtn = $<HTMLButtonElement>('exitBtn');
  // 🚪 Έξοδος is always visible outside the home picker: game page →
  // home, game → its page (ending the solo run), battle → leave flow.
  const onHome = activeScreen === 'home';
  exitBtn.hidden = onHome;
  // Outside the home hub the topbar is just 🚪 Έξοδος + ⚙️: no game
  // name, no profile chip, no 🏆, no ⬇️ install. Profile/leaderboard
  // live in settings (and 🏆 on the home hub + game-page records).
  document.querySelector<HTMLElement>('.logo')!.hidden = !onHome;
  $<HTMLButtonElement>('leaderboardBtn').hidden = !onHome;
  $<HTMLButtonElement>('profileBtn').hidden = !onHome;
  syncInstallButton();
  exitBtn.setAttribute(
    'aria-label',
    battleLocked() ? 'Έξοδος από τη μάχη' : 'Έξοδος',
  );
}

// --- Android/browser back button -----------------------------------------
// History entries mirror the screen hierarchy (home → game page → game)
// so system back walks up inside the app instead of leaving to the
// previous page. Only at home does back exit. Dialogs close first;
// during a battle back runs the same leave flow (with confirm) as 🚪.
let navDepthCurrent = 0;
let navSyncMode: 'auto' | 'push' | 'replace' = 'auto';

function syncNavHistory(screen: Screen): void {
  const depth = navDepth(screen);
  const mode = navSyncMode;
  navSyncMode = 'auto';
  try {
    if (mode === 'push' || (mode === 'auto' && depth > navDepthCurrent)) {
      window.history.pushState(navState(screen), '');
    } else {
      window.history.replaceState(navState(screen), '');
    }
  } catch {
    // History can throw in odd embeds; navigation still works in-app.
  }
  navDepthCurrent = depth;
}

async function requestLeaveCurrentBattle(): Promise<void> {
  switch (activeScreen) {
    case 'tiles':
      await cloudUi.leaveCurrentBattle();
      break;
    case 'spot':
      await spotGame?.requestLeaveBattle();
      break;
    case 'draw':
      await drawGame?.requestLeaveBattle();
      break;
    case 'arrows':
      await arrowsGame?.requestLeaveBattle();
      break;
    case 'quiz':
      await quizGame?.requestLeaveBattle();
      break;
    case 'lingo':
      await lingoGame?.requestLeaveBattle();
      break;
    case 'blocks':
      await blocksGame?.requestLeaveBattle();
      break;
    case 'solitaire':
      await solitaireGame?.requestLeaveBattle();
      break;
    default:
      break;
  }
}

window.addEventListener('popstate', (event) => {
  const popped = isNavState(event.state) ? event.state : null;
  // Forward button into a deeper entry we created: go there.
  if (popped && popped.depth > navDepthCurrent && !battleLocked()) {
    navSyncMode = 'replace';
    if (popped.screen === 'gameHome') openGameHome(currentGameHome);
    else showScreen(popped.screen, true);
    return;
  }
  const dialogOpen = !overlayEl.hidden || (cloudUi?.closeModalIfOpen() ?? false);
  const action = decideBack({
    screen: activeScreen,
    dialogOpen,
    battleActive: battleLocked(),
  });
  if (action === 'close-dialog') {
    hideDialog();
    // The back press consumed an entry; restore it so the next back
    // still walks up the hierarchy instead of exiting.
    try {
      window.history.pushState(navState(activeScreen), '');
    } catch { /* ignore */ }
    return;
  }
  if (action === 'leave-battle') {
    const game = activeScreen as GameId;
    try {
      window.history.pushState(navState(activeScreen), '');
    } catch { /* ignore */ }
    void requestLeaveCurrentBattle().then(() => {
      if (!battleLocked()) {
        navSyncMode = 'replace';
        openGameHome(game);
      }
    });
    return;
  }
  if (action === 'go-parent') {
    // If the popped entry is shallower than the parent screen (invite
    // link landed straight in a game), push the parent so home stays
    // underneath it in the stack.
    const parentDepth = navDepthCurrent - 1;
    navSyncMode = popped && popped.depth < parentDepth ? 'push' : 'replace';
    if (activeScreen === 'gameHome') showScreen('home', true);
    else openGameHome(activeScreen as GameId);
    return;
  }
  // Home: keep unwinding our own entries until the browser leaves to
  // the previous page (or closes the installed PWA).
  if (popped) window.history.back();
});

function showScreen(screen: Screen, force = false): void {
  if (screen === activeScreen && !force) {
    navSyncMode = 'auto';
    updateNav();
    return;
  }
  if (!force && battleLocked()) {
    showToast('⚔️ Τελείωσε πρώτα τη μάχη!');
    updateNav();
    return;
  }
  // Leaving a screen always silences the narrator (quiz question, Lingo
  // word, draw combo, help text) — including to a game page.
  stopSpeaking();
  if (activeScreen === 'tiles' && screen !== 'tiles' && !battleMode) {
    stopTimer();
  }
  activeScreen = screen;
  document.body.classList.toggle('screen-home', screen === 'home');
  document.body.classList.toggle('screen-game-home', screen === 'gameHome');
  document.body.classList.toggle('screen-tiles', screen === 'tiles');
  document.body.classList.toggle('screen-spot', screen === 'spot');
  document.body.classList.toggle('spot-mode', screen === 'spot');
  document.body.classList.toggle('screen-draw', screen === 'draw');
  document.body.classList.toggle('screen-arrows', screen === 'arrows');
  document.body.classList.toggle('screen-quiz', screen === 'quiz');
  document.body.classList.toggle('screen-lingo', screen === 'lingo');
  document.body.classList.toggle('screen-blocks', screen === 'blocks');
  document.body.classList.toggle('screen-solitaire', screen === 'solitaire');
  document.body.classList.toggle('screen-necklace', screen === 'necklace');
  document.body.classList.toggle('screen-detective', screen === 'detective');
  $('homeScreen').hidden = screen !== 'home';
  $('gameHomeScreen').hidden = screen !== 'gameHome';
  $('tileGame').hidden = screen !== 'tiles';
  $('spotGame').hidden = screen !== 'spot';
  $('drawGame').hidden = screen !== 'draw';
  $('arrowsGame').hidden = screen !== 'arrows';
  $('quizGame').hidden = screen !== 'quiz';
  $('lingoGame').hidden = screen !== 'lingo';
  $('blocksGame').hidden = screen !== 'blocks';
  $('solitaireGame').hidden = screen !== 'solitaire';
  $('necklaceGame').hidden = screen !== 'necklace';
  $('detectiveGame').hidden = screen !== 'detective';
  if (screen !== 'tiles') $('battleBar').hidden = true;
  else if (battleMode) $('battleBar').hidden = false;
  if (screen === 'spot') spotGame?.show();
  else spotGame?.hide();
  if (screen === 'draw') drawGame?.show();
  else drawGame?.hide();
  if (screen === 'arrows') arrowsGame?.show();
  else arrowsGame?.hide();
  if (screen === 'quiz') quizGame?.show();
  else quizGame?.hide();
  if (screen === 'lingo') lingoGame?.show();
  else lingoGame?.hide();
  if (screen === 'blocks') blocksGame?.show();
  else blocksGame?.hide();
  if (screen === 'solitaire') solitaireGame?.show();
  else solitaireGame?.hide();
  if (screen === 'necklace') necklaceGame?.show();
  else necklaceGame?.hide();
  if (screen === 'detective') detectiveGame?.show();
  else detectiveGame?.hide();
  if (screen === 'home') { renderHomeResume(); staggerRise(Array.from(document.querySelectorAll<HTMLElement>('.home-card'))); }
  if (screen === 'gameHome') renderGameHome();
  if (screen === 'home' || screen === 'gameHome') void refreshOpenBattles();
  syncMusic();
  syncNavHistory(screen);
  updateNav();
}

$<HTMLButtonElement>('exitBtn').addEventListener('click', () => {
  play('button');
  exitCurrentScreen();
});

/** 🚪 Έξοδος: one consistent exit on every screen. Solo exits are
 * immediate (kid-simple, no confirm) and end the run via each game's
 * hide(); a live battle runs the same leave-with-confirm flow as its
 * in-game 🚪 button. */
function exitCurrentScreen(): void {
  stopSpeaking();
  if (activeScreen === 'home') return;
  if (activeScreen === 'gameHome') {
    showScreen('home');
    return;
  }
  const game = activeScreen as GameId;
  if (battleLocked()) {
    void requestLeaveCurrentBattle().then(() => {
      if (!battleLocked()) openGameHome(game);
    });
    return;
  }
  openGameHome(game);
}
$<HTMLButtonElement>('homeTilesBtn').addEventListener('click', () => {
  play('button');
  openGameHome('tiles');
});
$<HTMLButtonElement>('homeSpotBtn').addEventListener('click', () => {
  play('button');
  openGameHome('spot');
});
$<HTMLButtonElement>('homeDrawBtn').addEventListener('click', () => {
  play('button');
  openGameHome('draw');
});
$<HTMLButtonElement>('homeArrowsBtn').addEventListener('click', () => {
  play('button');
  openGameHome('arrows');
});
$<HTMLButtonElement>('homeQuizBtn').addEventListener('click', () => {
  play('button');
  openGameHome('quiz');
});
$<HTMLButtonElement>('homeLingoBtn').addEventListener('click', () => {
  play('button');
  openGameHome('lingo');
});
$<HTMLButtonElement>('homeBlocksBtn').addEventListener('click', () => {
  play('button');
  openGameHome('blocks');
});
$<HTMLButtonElement>('homeSolitaireBtn').addEventListener('click', () => {
  play('button');
  openGameHome('solitaire');
});
$<HTMLButtonElement>('homeNecklaceBtn').addEventListener('click', () => {
  play('button');
  openGameHome('necklace');
});
$<HTMLButtonElement>('homeDetectiveBtn').addEventListener('click', () => {
  play('button');
  openGameHome('detective');
});


// --- Per-game home pages -------------------------------------------------
// Tapping a hub card opens the game's page: ▶️ Παίξε, ⚔️ Μάχη,
// 📖 Πώς παίζεται (with 🔊 speech) and 📊 Τα ρεκόρ μου. Invite links and
// the resume banner still go straight into the game/battle.
function openGameHome(game: GameId): void {
  stopSpeaking();
  currentGameHome = game;
  gameHomePanel = 'records';
  showScreen('gameHome', activeScreen === 'gameHome');
  if (activeScreen === 'gameHome') renderGameHome();
}

function gameRecordRows(game: GameId): RecordRow[] {
  const profileId = cloudUi?.currentProfile?.id ?? null;
  switch (game) {
    case 'tiles':
      return tilesRecordRows(progress);
    case 'spot':
      return spotRecordRows(loadSpotBests(profileId));
    case 'draw':
      return drawRecordRows();
    case 'arrows':
      return arrowsRecordRows(loadArrowsSoloProgress(profileId));
    case 'quiz':
      return quizRecordRows(loadQuizBest(profileId));
    case 'lingo':
      return lingoRecordRows(lingoStatsSummary(profileId));
    case 'blocks':
      return blocksRecordRows(loadBlocksBests(profileId));
    case 'solitaire':
      return solitaireRecordRows(loadSolitaireBests(profileId));
    case 'necklace':
      return necklaceRecordRows(progress.necklace);
    case 'detective':
      return detectiveRecordRows(progress.detective);
  }
}

function renderGameHome(): void {
  const game = GAMES[currentGameHome];
  const profile = cloudUi?.currentProfile ?? null;
  const panelHtml =
    gameHomePanel === 'help'
      ? `<ul class="game-home-help">
           ${game.help
             .map((line) => `<li><span class="game-home-help-icon" aria-hidden="true">${line.icon}</span><span>${line.text}</span></li>`)
             .join('')}
         </ul>
         <button type="button" class="game-home-speak" data-game-home="speak">🔊 Άκουσέ τα</button>`
      : `<p class="game-home-records-who">${profile ? `${escapeHtml(profile.avatar)} ${escapeHtml(profile.displayName)}` : '👤 Επισκέπτης (αυτή η συσκευή)'}</p>
         <dl class="game-home-records">
           ${gameRecordRows(currentGameHome)
             .map((row) => `<div class="game-home-record"><dt>${row.label}</dt><dd>${row.value}</dd></div>`)
             .join('')}
         </dl>
         ${isSoloOnly(currentGameHome) ? '' : '<button type="button" class="game-home-speak" data-game-home="leaderboard">🏆 Βαθμολογία οικογένειας</button>'}`;
  $('gameHomeScreen').innerHTML = `
    <div class="game-home-header ${game.cardClass}">
      <span class="game-home-art" aria-hidden="true">${gameCoverHtml(currentGameHome, game.art)}</span>
      <span class="game-home-name">${game.name}</span>
      <span class="game-home-sub">${game.sub}</span>
    </div>
    <button type="button" class="game-home-play" data-game-home="play">▶️ Παίξε</button>
    ${
      currentGameHome === 'necklace'
        ? `<button type="button" class="game-home-collection" data-game-home="collection">💎 Η συλλογή μου</button>
           ${profile?.role === 'parent' ? '<button type="button" class="game-home-parent" data-game-home="parent">👨‍👩‍👧 Πρόοδος (γονείς)</button>' : ''}`
        : currentGameHome === 'detective'
          ? `<button type="button" class="game-home-collection game-home-detective-files" data-game-home="detective-files">🗂️ Οι φάκελοί μου</button>
             <button type="button" class="game-home-parent game-home-detective-report" data-game-home="detective-report">📊 Αναφορά προόδου</button>`
          : `<button type="button" class="game-home-battle" data-game-home="battle">⚔️ Μάχη</button>
             <div id="gameHomeOpenBattles" class="open-battles" hidden></div>`
    }
    ${currentGameHome === 'tiles' ? tilesLevelPickerHtml() : ''}
    ${currentGameHome === 'arrows' ? arrowsLevelPickerHtml() : ''}
    <div class="game-home-row">
      <button type="button" class="game-home-tab${gameHomePanel === 'help' ? ' active' : ''}"
        data-game-home="help" aria-pressed="${gameHomePanel === 'help'}">📖 Πώς παίζεται</button>
      <button type="button" class="game-home-tab${gameHomePanel === 'records' ? ' active' : ''}"
        data-game-home="records" aria-pressed="${gameHomePanel === 'records'}">📊 Τα ρεκόρ μου</button>
    </div>
    <div class="game-home-panel">${panelHtml}</div>`;
  renderOpenBattles();
}

function playFromGameHome(): void {
  stopSpeaking();
  switch (currentGameHome) {
    case 'tiles':
      showScreen('tiles');
      break;
    case 'spot':
      showScreen('spot');
      spotGame?.openSolo();
      break;
    case 'draw':
      showScreen('draw');
      drawGame?.openSolo();
      break;
    case 'arrows':
      showScreen('arrows');
      arrowsGame?.openSolo();
      break;
    case 'quiz':
      showScreen('quiz');
      quizGame?.openSolo();
      break;
    case 'lingo':
      showScreen('lingo');
      lingoGame?.openSolo();
      break;
    case 'blocks':
      showScreen('blocks');
      blocksGame?.openSolo();
      break;
    case 'solitaire':
      showScreen('solitaire');
      solitaireGame?.openSolo();
      break;
    case 'necklace':
      showScreen('necklace');
      necklaceGame?.openSolo();
      break;
    case 'detective':
      showScreen('detective');
      detectiveGame?.openSolo();
      break;
  }
}

function battleFromGameHome(): void {
  stopSpeaking();
  switch (currentGameHome) {
    case 'tiles':
      showScreen('tiles');
      cloudUi.openBattle();
      break;
    case 'spot':
      showScreen('spot');
      spotGame?.openBattle();
      break;
    case 'draw':
      showScreen('draw');
      drawGame?.openBattle();
      break;
    case 'arrows':
      showScreen('arrows');
      arrowsGame?.openBattle();
      break;
    case 'quiz':
      showScreen('quiz');
      quizGame?.openBattle();
      break;
    case 'lingo':
      showScreen('lingo');
      lingoGame?.openBattle();
      break;
    case 'blocks':
      showScreen('blocks');
      blocksGame?.openBattle();
      break;
    case 'solitaire':
      showScreen('solitaire');
      solitaireGame?.openBattle();
      break;
    case 'necklace':
    case 'detective':
      // Solo-only games: no battle entry exists on their pages.
      break;
  }
}

$('gameHomeScreen').addEventListener('click', (event) => {
  const btn = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-game-home]');
  if (!btn) return;
  play('button');
  switch (btn.dataset.gameHome) {
    case 'play':
      playFromGameHome();
      break;
    case 'battle':
      battleFromGameHome();
      break;
    case 'collection':
      showScreen('necklace');
      necklaceGame?.openCollection();
      break;
    case 'parent':
      showScreen('necklace');
      necklaceGame?.openParent();
      break;
    case 'detective-files':
      showScreen('detective');
      detectiveGame?.openFiles();
      break;
    case 'detective-report':
      showScreen('detective');
      detectiveGame?.openReport();
      break;
    case 'help':
      gameHomePanel = 'help';
      renderGameHome();
      break;
    case 'records':
      stopSpeaking();
      gameHomePanel = 'records';
      renderGameHome();
      break;
    case 'leaderboard':
      if (!isSoloOnly(currentGameHome)) {
        cloudUi.openLeaderboard(gameScoreGameOf(currentGameHome as Exclude<GameId, 'necklace' | 'detective'>));
      }
      break;
    case 'speak':
      speakHelp(GAMES[currentGameHome]);
      break;
    case 'level-prev':
      if (state.level > 1) {
        startLevel(state.level - 1);
        renderGameHome();
      }
      break;
    case 'level-next':
      if (state.level < progress.unlockedLevel) {
        startLevel(state.level + 1);
        renderGameHome();
      }
      break;
    case 'arrows-level-prev':
      arrowsGame?.selectSoloLevel((arrowsGame?.soloLevel ?? 1) - 1);
      renderGameHome();
      break;
    case 'arrows-level-next':
      arrowsGame?.selectSoloLevel((arrowsGame?.soloLevel ?? 1) + 1);
      renderGameHome();
      break;
  }
});

$('gameHomeScreen').addEventListener('change', (event) => {
  const tilesSelect = (event.target as HTMLElement).closest<HTMLSelectElement>('#tilesLevelSelect');
  if (tilesSelect) {
    play('button');
    startLevel(Number(tilesSelect.value));
    renderGameHome();
    return;
  }
  const arrowsSelect = (event.target as HTMLElement).closest<HTMLSelectElement>('#arrowsLevelSelect');
  if (!arrowsSelect) return;
  play('button');
  arrowsGame?.selectSoloLevel(Number(arrowsSelect.value));
  renderGameHome();
});

// --- Cloud profiles / leaderboard / battles ------------------------------
// A ?battle=CODE share link is stored as a pending battle so it survives
// the sign-in flow, then removed from the address bar.
const battleParam = new URLSearchParams(window.location.search).get('battle');
if (battleParam) {
  setPendingBattleCode(normalizeCode(battleParam));
  const url = new URL(window.location.href);
  url.searchParams.delete('battle');
  window.history.replaceState(null, '', url.toString());
}

const spotParam = new URLSearchParams(window.location.search).get('spot');
if (spotParam) {
  setPendingSpotCode(normalizeCode(spotParam));
  const url = new URL(window.location.href);
  url.searchParams.delete('spot');
  window.history.replaceState(null, '', url.toString());
}

const drawParam = new URLSearchParams(window.location.search).get('draw');
if (drawParam) {
  setPendingDrawCode(normalizeCode(drawParam));
  const url = new URL(window.location.href);
  url.searchParams.delete('draw');
  window.history.replaceState(null, '', url.toString());
}

const arrowsParam = new URLSearchParams(window.location.search).get('arrows');
if (arrowsParam) {
  setPendingArrowsCode(normalizeCode(arrowsParam));
  const url = new URL(window.location.href);
  url.searchParams.delete('arrows');
  window.history.replaceState(null, '', url.toString());
}

const quizParam = new URLSearchParams(window.location.search).get('quiz');
if (quizParam) {
  setPendingQuizCode(normalizeCode(quizParam));
  const url = new URL(window.location.href);
  url.searchParams.delete('quiz');
  window.history.replaceState(null, '', url.toString());
}

const lingoParam = new URLSearchParams(window.location.search).get('lingo');
if (lingoParam) {
  setPendingLingoCode(normalizeCode(lingoParam));
  const url = new URL(window.location.href);
  url.searchParams.delete('lingo');
  window.history.replaceState(null, '', url.toString());
}

const blocksParam = new URLSearchParams(window.location.search).get('blocks');
if (blocksParam) {
  setPendingBlocksCode(normalizeCode(blocksParam));
  const url = new URL(window.location.href);
  url.searchParams.delete('blocks');
  window.history.replaceState(null, '', url.toString());
}

const solitaireParam =
  new URLSearchParams(window.location.search).get('pasientza') ??
  new URLSearchParams(window.location.search).get('solitaire');
if (solitaireParam) {
  setPendingSolitaireCode(normalizeCode(solitaireParam));
  const url = new URL(window.location.href);
  url.searchParams.delete('pasientza');
  url.searchParams.delete('solitaire');
  window.history.replaceState(null, '', url.toString());
}

const cloudUi = new CloudUi({
  getProgress: () => progress,
  applyProgress: (merged) => {
    applyingCloudProgress = true;
    try {
      const levelChanged = merged.currentLevel !== state.level;
      progress = merged;
      saveProgress(progress);
      necklaceGame?.refreshFromProgress();
      detectiveGame?.refreshFromProgress();
      applyTheme();
      render();
      if (levelChanged && !battleMode) startLevel(progress.currentLevel);
    } finally {
      applyingCloudProgress = false;
    }
  },
  toast: (message) => showToast(message),
  prepareBattle,
  setBattleLocked: (locked) => {
    if (battleMode) {
      battleMode.locked = locked;
      if (!locked && timerStartedAt === null) timerStartedAt = Date.now();
    }
  },
  setBattleBar,
  exitBattle,
  getBattleSnapshot: () => (battleMode ? battleSnapshot() : null),
  shouldAutoResumeBattle: () => Boolean(battleParam),
});
void cloudUi.init();
$<HTMLButtonElement>('leaveBattleBarBtn').addEventListener('click', () => {
  void cloudUi.leaveCurrentBattle();
});
window.addEventListener('online', () => void cloudUi.handleOnline());

spotGame = new SpotGame($('spotGame'), {
  getProfile: () => cloudUi.currentProfile,
  openProfile: () => cloudUi.openProfile(),
  toast: (message) => showToast(message),
  play,
  vibrate: (pattern) => vibrate(pattern, progress.vibration),
  onBattleActiveChange: () => updateNav(),
  onGameScore: (submission) => cloudUi.handleGameScore(submission),
  goHome: () => showScreen('home'),
});
bindSpotJoinForm($('spotGame'), spotGame);

drawGame = new DrawGame($('drawGame'), {
  getProfile: () => cloudUi.currentProfile,
  openProfile: () => cloudUi.openProfile(),
  toast: (message) => showToast(message),
  play,
  vibrate: (pattern) => vibrate(pattern, progress.vibration),
  onBattleActiveChange: () => updateNav(),
  onGameScore: (submission) => cloudUi.handleGameScore(submission),
});
bindDrawJoinForm($('drawGame'), drawGame);

arrowsGame = new ArrowsGame($('arrowsGame'), {
  getProfile: () => cloudUi.currentProfile,
  openProfile: () => cloudUi.openProfile(),
  toast: (message) => showToast(message),
  play,
  vibrate: (pattern) => vibrate(pattern, progress.vibration),
  onBattleActiveChange: () => updateNav(),
  onGameScore: (submission) => cloudUi.handleGameScore(submission),
  goHome: () => showScreen('home'),
});
bindArrowsJoinForm($('arrowsGame'), arrowsGame);

quizGame = new QuizGame($('quizGame'), {
  getProfile: () => cloudUi.currentProfile,
  openProfile: () => cloudUi.openProfile(),
  toast: (message) => showToast(message),
  play,
  vibrate: (pattern) => vibrate(pattern, progress.vibration),
  onBattleActiveChange: () => updateNav(),
  onGameScore: (submission) => cloudUi.handleGameScore(submission),
  goHome: () => showScreen('home'),
});
bindQuizJoinForm($('quizGame'), quizGame);

lingoGame = new LingoGame($('lingoGame'), {
  getProfile: () => cloudUi.currentProfile,
  openProfile: () => cloudUi.openProfile(),
  toast: (message) => showToast(message),
  play,
  vibrate: (pattern) => vibrate(pattern, progress.vibration),
  onBattleActiveChange: () => updateNav(),
  onGameScore: (submission) => cloudUi.handleGameScore(submission),
  goHome: () => showScreen('home'),
});
bindLingoJoinForm($('lingoGame'), lingoGame);

blocksGame = new BlocksGame($('blocksGame'), {
  getProfile: () => cloudUi.currentProfile,
  openProfile: () => cloudUi.openProfile(),
  toast: (message) => showToast(message),
  play,
  vibrate: (pattern) => vibrate(pattern, progress.vibration),
  onBattleActiveChange: () => updateNav(),
  onGameScore: (submission) => cloudUi.handleGameScore(submission),
  goHome: () => showScreen('home'),
});
bindBlocksJoinForm($('blocksGame'), blocksGame);

solitaireGame = new SolitaireGame($('solitaireGame'), {
  getProfile: () => cloudUi.currentProfile,
  openProfile: () => cloudUi.openProfile(),
  toast: (message) => showToast(message),
  play,
  vibrate: (pattern) => vibrate(pattern, progress.vibration),
  onBattleActiveChange: () => updateNav(),
  onGameScore: (submission) => cloudUi.handleGameScore(submission),
  goHome: () => showScreen('home'),
});
bindSolitaireJoinForm($('solitaireGame'), solitaireGame);

necklaceGame = new NecklaceGame($('necklaceGame'), {
  getProfile: () => cloudUi.currentProfile,
  getState: () => progress.necklace,
  saveState: (state) => {
    progress.necklace = state;
    persist();
  },
  play,
  vibrate: (pattern) => vibrate(pattern, progress.vibration),
  toast: (message) => showToast(message),
  goGameHome: () => openGameHome('necklace'),
});

detectiveGame = new DetectiveGame($('detectiveGame'), {
  getProfile: () => cloudUi.currentProfile,
  getState: () => progress.detective,
  saveState: (state) => {
    progress.detective = state;
    persist();
  },
  play,
  vibrate: (pattern) => vibrate(pattern, progress.vibration),
  toast: (message) => showToast(message),
  goGameHome: () => openGameHome('detective'),
});

// Landing screen: always the home game-picker, except when an invite
// link was opened in this load (goes straight to its game). A pending
// code or active battle from an earlier session only shows a resume
// prompt on home — it must not hijack the launch screen.
const inviteScreen: Screen | null = battleParam
  ? 'tiles'
  : spotParam
    ? 'spot'
    : drawParam
      ? 'draw'
      : arrowsParam
        ? 'arrows'
        : quizParam
          ? 'quiz'
          : lingoParam
            ? 'lingo'
            : blocksParam
              ? 'blocks'
              : solitaireParam
                ? 'solitaire'
                : null;

interface ResumeEntry {
  screen: Screen;
  label: string;
  code: string;
  clear: () => void;
  join: () => void;
}

function resumeEntries(): ResumeEntry[] {
  const entries: ResumeEntry[] = [];
  const add = (
    screen: Screen,
    label: string,
    active: { code: string } | null,
    pending: string | null,
    invited: boolean,
    clear: () => void,
    joinPending: (code: string) => void,
  ): void => {
    if (invited || (!active && !pending)) return;
    entries.push({
      screen,
      label,
      code: active?.code ?? pending ?? '',
      clear,
      join: () => {
        showScreen(screen);
        if (pending && !active) joinPending(pending);
      },
    });
  };
  add('tiles', '🧩 Τριάδες', activeBattleRef(), pendingBattleCode(), Boolean(battleParam),
    () => { setActiveBattleRef(null); setPendingBattleCode(null); },
    () => cloudUi.openBattle());
  // Tiles resume opens the battle menu (with its resume button) too.
  const tilesEntry = entries.find((entry) => entry.screen === 'tiles');
  if (tilesEntry) {
    const join = tilesEntry.join;
    tilesEntry.join = () => { join(); cloudUi.openBattle(); };
  }
  add('spot', '🔍 Βρες τη Διαφορά', activeSpotRef(), pendingSpotCode(), Boolean(spotParam),
    () => { setActiveSpotRef(null); setPendingSpotCode(null); },
    (code) => spotGame?.handlePendingCode(code));
  add('draw', '🎨 Σκίτσο-Μάντεψε', activeDrawRef(), pendingDrawCode(), Boolean(drawParam),
    () => { setActiveDrawRef(null); setPendingDrawCode(null); },
    (code) => drawGame?.handlePendingCode(code));
  add('arrows', '🏹 Βέλη', activeArrowsRef(), pendingArrowsCode(), Boolean(arrowsParam),
    () => { setActiveArrowsRef(null); setPendingArrowsCode(null); },
    (code) => arrowsGame?.handlePendingCode(code));
  add('quiz', '❓ Κουίζ', activeQuizRef(), pendingQuizCode(), Boolean(quizParam),
    () => { setActiveQuizRef(null); setPendingQuizCode(null); },
    (code) => quizGame?.handlePendingCode(code));
  add('lingo', '🔤 Lingo', activeLingoRef(), pendingLingoCode(), Boolean(lingoParam),
    () => { setActiveLingoRef(null); setPendingLingoCode(null); },
    (code) => lingoGame?.handlePendingCode(code));
  add('blocks', '🧱 Μπλοκάκια', activeBlocksRef(), pendingBlocksCode(), Boolean(blocksParam),
    () => { setActiveBlocksRef(null); setPendingBlocksCode(null); },
    (code) => blocksGame?.handlePendingCode(code));
  add('solitaire', '🃏 Πασιέντζα', activeSolitaireRef(), pendingSolitaireCode(), Boolean(solitaireParam),
    () => { setActiveSolitaireRef(null); setPendingSolitaireCode(null); },
    (code) => solitaireGame?.handlePendingCode(code));
  return entries;
}

function renderHomeResume(): void {
  const box = $('homeResume');
  const entries = resumeEntries();
  box.hidden = entries.length === 0;
  box.innerHTML = entries
    .map(
      (entry, index) => `<div class="home-resume-row">
        <span class="home-resume-text">⚔️ Έχεις μάχη στο ${entry.label}${entry.code ? ` · ${entry.code}` : ''}</span>
        <button type="button" class="home-resume-btn primary" data-resume-join="${index}">▶️ Συνέχεια</button>
        <button type="button" class="home-resume-btn" data-resume-dismiss="${index}" aria-label="Απόρριψη μάχης ${entry.label}">✕</button>
      </div>`,
    )
    .join('');
  box.querySelectorAll<HTMLButtonElement>('[data-resume-join]').forEach((btn) => {
    btn.addEventListener('click', () => {
      play('button');
      entries[Number(btn.dataset.resumeJoin)]?.join();
    });
  });
  box.querySelectorAll<HTMLButtonElement>('[data-resume-dismiss]').forEach((btn) => {
    btn.addEventListener('click', () => {
      play('button');
      entries[Number(btn.dataset.resumeDismiss)]?.clear();
      renderHomeResume();
    });
  });
}

// --- Open family battles («⚔️ Διαθέσιμες μάχες») -------------------------
// Lobby battles created by family members, joinable with one tap (no
// code). Shown on the home hub (all games) and on each game page
// (filtered). Refreshed on screen entry, on focus/visibility return
// and every 5s while home / a game page is visible. Code entry stays
// in each game's battle menu as fallback.
let openBattlesCache: OpenBattle[] = [];
let openBattlesRefreshing = false;

function gameScoreGameOf(game: Exclude<GameId, 'necklace' | 'detective'>): GameScoreGame {
  return game === 'tiles' ? 'triades' : game;
}

async function refreshOpenBattles(): Promise<void> {
  if (openBattlesRefreshing) return;
  if (!cloudUi?.currentProfile) {
    openBattlesCache = [];
    renderOpenBattles();
    return;
  }
  openBattlesRefreshing = true;
  try {
    openBattlesCache = await fetchOpenFamilyBattles();
  } catch {
    // Offline / transient: keep the last known list.
  } finally {
    openBattlesRefreshing = false;
  }
  renderOpenBattles();
}

function openBattlesHtml(battles: OpenBattle[]): string {
  if (battles.length === 0) return '';
  const rows = battles
    .map((battle) => {
      const info = openBattleInfoLabel(battle);
      return `<div class="open-battle-row">
        <span class="open-battle-text">
          <strong>${openBattleGameLabel(battle.game)}</strong>
          <span>${escapeHtml(battle.hostAvatar)} ${escapeHtml(battle.hostName)} · 👥 ${battle.playersJoined}/${battle.maxPlayers}${info ? ` · ${escapeHtml(info)}` : ''}</span>
        </span>
        <button type="button" class="home-resume-btn primary" data-open-battle="${battle.game}:${battle.battleId}">${battle.isMine ? '▶️ Η μάχη σου' : '⚔️ Μπες'}</button>
      </div>`;
    })
    .join('');
  return `<p class="open-battles-title">⚔️ Διαθέσιμες μάχες</p>${rows}`;
}

function renderOpenBattles(): void {
  const home = document.getElementById('homeOpenBattles');
  if (home) {
    const battles = visibleOpenBattles(openBattlesCache);
    home.hidden = battles.length === 0;
    home.innerHTML = openBattlesHtml(battles);
  }
  const gameHome = document.getElementById('gameHomeOpenBattles');
  if (gameHome && !isSoloOnly(currentGameHome)) {
    const battles = visibleOpenBattles(openBattlesCache, gameScoreGameOf(currentGameHome as Exclude<GameId, 'necklace' | 'detective'>));
    gameHome.hidden = battles.length === 0;
    gameHome.innerHTML = openBattlesHtml(battles);
  }
}

function joinOpenBattle(battle: OpenBattle): void {
  if (!battle.isMine && (battleLocked() || resumeEntries().length > 0)) {
    showToast('⚔️ Έχεις ήδη μάχη — τελείωσέ την ή αποχώρησε πρώτα.');
    return;
  }
  play('button');
  switch (battle.game) {
    case 'triades':
      showScreen('tiles');
      cloudUi.joinBattleFromDiscovery(battle.code);
      break;
    case 'spot':
      showScreen('spot');
      spotGame?.handlePendingCode(battle.code);
      break;
    case 'draw':
      showScreen('draw');
      drawGame?.handlePendingCode(battle.code);
      break;
    case 'arrows':
      showScreen('arrows');
      arrowsGame?.handlePendingCode(battle.code);
      break;
    case 'quiz':
      showScreen('quiz');
      quizGame?.handlePendingCode(battle.code);
      break;
    case 'lingo':
      showScreen('lingo');
      lingoGame?.handlePendingCode(battle.code);
      break;
    case 'blocks':
      showScreen('blocks');
      blocksGame?.handlePendingCode(battle.code);
      break;
    case 'solitaire':
      showScreen('solitaire');
      solitaireGame?.handlePendingCode(battle.code);
      break;
  }
}

document.addEventListener('click', (event) => {
  const btn = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-open-battle]');
  if (!btn) return;
  const [game, battleId] = (btn.dataset.openBattle ?? '').split(':');
  const battle = openBattlesCache.find((b) => b.game === game && b.battleId === battleId);
  if (battle) joinOpenBattle(battle);
});

window.setInterval(() => {
  if (document.hidden) return;
  if (activeScreen === 'home' || activeScreen === 'gameHome') void refreshOpenBattles();
}, 5000);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && (activeScreen === 'home' || activeScreen === 'gameHome')) {
    void refreshOpenBattles();
  }
});
window.addEventListener('focus', () => {
  if (activeScreen === 'home' || activeScreen === 'gameHome') void refreshOpenBattles();
});

try {
  window.history.replaceState(navState('home'), '');
  // Guard entry above home so back at home (e.g. with a dialog open)
  // reaches our handler instead of leaving immediately; the handler
  // re-pushes it for dialogs and unwinds past it to exit otherwise.
  window.history.pushState(navState('home'), '');
} catch { /* ignore */ }
navDepthCurrent = 0;
installAnimTokens();
installPressFeedback();
installEndCardAnimation();
showScreen(inviteScreen ?? 'home', true);
if (spotParam) spotGame.handlePendingCode(normalizeCode(spotParam));
if (drawParam) drawGame.handlePendingCode(normalizeCode(drawParam));
if (arrowsParam) arrowsGame.handlePendingCode(normalizeCode(arrowsParam));
if (quizParam) quizGame.handlePendingCode(normalizeCode(quizParam));
if (lingoParam) lingoGame.handlePendingCode(normalizeCode(lingoParam));
if (blocksParam) blocksGame.handlePendingCode(normalizeCode(blocksParam));
if (solitaireParam) solitaireGame.handlePendingCode(normalizeCode(solitaireParam));
