import { registerSW } from 'virtual:pwa-register';
import {
  BOARD_H,
  BOARD_W,
  TRAY_CAPACITY,
  createLevel,
  freeTiles,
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
import { sounds, vibrate, type SoundEffect } from './audio';
import './style.css';

const app = document.getElementById('app') as HTMLDivElement;

app.innerHTML = `
  <div class="app">
    <header class="topbar">
      <h1 class="logo"><span aria-hidden="true">🧩</span> Τριάδες</h1>
      <div class="top-actions">
        <button id="installBtn" class="icon-btn install-btn" type="button" hidden>⬇️ Εγκατάσταση</button>
        <button id="soundBtn" class="icon-btn" type="button" aria-label="Ήχος"></button>
        <button id="vibrationBtn" class="icon-btn" type="button" aria-label="Δόνηση"></button>
        <button id="helpBtn" class="icon-btn" type="button" aria-label="Οδηγίες">?</button>
      </div>
    </header>

    <div class="levelbar">
      <button id="prevLevelBtn" class="nav-btn" type="button" aria-label="Προηγούμενο επίπεδο">‹</button>
      <label class="level-label" for="levelSelect">Επίπεδο</label>
      <select id="levelSelect" aria-label="Επιλογή επιπέδου"></select>
      <button id="nextLevelBtn" class="nav-btn" type="button" aria-label="Επόμενο επίπεδο">›</button>
      <button id="restartBtn" class="restart-btn" type="button">↻ Ξανά</button>
    </div>

    <div class="themebar" role="group" aria-label="Επιλογή θέματος">
      <span class="theme-label" aria-hidden="true">Θέμα</span>
      <div id="themeSelector" class="theme-selector"></div>
    </div>

    <div class="stats" aria-live="off">
      <div class="stat"><span class="stat-label">Σκορ</span><strong id="scoreVal">0</strong></div>
      <div class="stat"><span class="stat-label">Χρόνος</span><strong id="timeVal">0:00</strong></div>
      <div class="stat"><span class="stat-label">Κινήσεις</span><strong id="movesVal">0</strong></div>
      <div class="stat"><span class="stat-label">Μένουν</span><strong id="leftVal">0</strong></div>
    </div>

    <main class="board-wrap">
      <div id="board" class="board" role="group" aria-label="Πίνακας πλακιδίων"></div>
    </main>

    <div id="tray" class="tray" aria-label="Δίσκος πλακιδίων"></div>

    <div class="boosters">
      <button id="undoBtn" class="booster-btn" type="button"></button>
      <button id="shuffleBtn" class="booster-btn" type="button"></button>
      <button id="hintBtn" class="booster-btn" type="button"></button>
    </div>

    <p class="tagline">Μάζεψε τρία ίδια πλακίδια για να εξαφανιστούν. Πρόσεξε μη γεμίσει ο δίσκος!</p>
  </div>

  <div id="overlay" class="overlay" hidden>
    <div class="dialog" role="dialog" aria-modal="true" aria-labelledby="dialogTitle">
      <h2 id="dialogTitle"></h2>
      <div id="dialogBody"></div>
      <div id="dialogActions" class="dialog-actions"></div>
    </div>
  </div>

  <div id="toast" class="toast" hidden></div>
`;

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const boardEl = $('board');
const trayEl = $('tray');
const overlayEl = $('overlay');
const toastEl = $('toast');

let progress: Progress = loadProgress();
let state: GameState = createLevel(progress.currentLevel);
let hintTileId: number | null = null;
let lastPickedId: number | null = null;
let elapsedMs = 0;
let timerStartedAt: number | null = null;
let clearTimer: number | null = null;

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
  progress.currentLevel = state.level;
  saveProgress(progress);
}

function formatTime(ms: number): string {
  const totalSeconds = Math.floor(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

function currentElapsed(): number {
  return elapsedMs + (timerStartedAt === null ? 0 : Date.now() - timerStartedAt);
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

function renderBoard(): void {
  const freeIds = new Set(freeTiles(state.board).map((t) => t.id));
  boardEl.innerHTML = state.board
    .map((tile) => {
      const symbol = symbolFor(tile.symbol);
      const free = freeIds.has(tile.id);
      const classes = ['tile', free ? 'free' : 'covered', tile.id === hintTileId ? 'hinted' : '']
        .filter(Boolean)
        .join(' ');
      const label = free
        ? `Πλακίδιο ${symbol.name}`
        : `Πλακίδιο ${symbol.name}, καλυμμένο`;
      const selectable = free && state.status === 'playing';
      return `<button type="button" class="${classes}" data-tile-id="${tile.id}" style="${tileStyle(tile)}"
        aria-label="${label}" aria-disabled="${selectable ? 'false' : 'true'}" ${selectable ? '' : 'tabindex="-1"'}>
        <span class="tile-face" aria-hidden="true">${symbol.emoji}</span>
      </button>`;
    })
    .join('');
}

function renderTray(): void {
  const slots: string[] = [];
  for (let i = 0; i < TRAY_CAPACITY; i++) {
    const tile = state.tray[i];
    if (!tile) {
      slots.push('<div class="tray-slot empty" aria-hidden="true"></div>');
      continue;
    }
    const symbol = symbolFor(tile.symbol);
    const clearing = state.clearingIds.includes(tile.id);
    const justPicked = tile.id === lastPickedId;
    slots.push(
      `<div class="tray-slot filled${clearing ? ' clearing' : ''}${justPicked ? ' just-picked' : ''}"
        style="--hue:${symbol.hue}" role="img" aria-label="${symbol.name}">
        <span aria-hidden="true">${symbol.emoji}</span>
      </div>`,
    );
  }
  trayEl.innerHTML = slots.join('');
  trayEl.classList.toggle('danger', state.tray.length >= TRAY_CAPACITY - 1 && state.status === 'playing');
}

function renderStats(): void {
  $('scoreVal').textContent = String(state.score);
  $('movesVal').textContent = String(state.moves);
  $('leftVal').textContent = String(state.board.length + state.tray.length);
  $('timeVal').textContent = formatTime(currentElapsed());
}

function renderBoosters(): void {
  const undoBtn = $<HTMLButtonElement>('undoBtn');
  const shuffleBtn = $<HTMLButtonElement>('shuffleBtn');
  const hintBtn = $<HTMLButtonElement>('hintBtn');
  undoBtn.innerHTML = `↩️ Αναίρεση <span class="badge">${state.boosters.undo}</span>`;
  shuffleBtn.innerHTML = `🔀 Ανακάτεμα <span class="badge">${state.boosters.shuffle}</span>`;
  hintBtn.innerHTML = `💡 Υπόδειξη <span class="badge">${state.boosters.hint}</span>`;
  undoBtn.disabled =
    state.boosters.undo <= 0 || state.history.length === 0 || state.status === 'clearing' || state.status === 'won';
  shuffleBtn.disabled = state.boosters.shuffle <= 0 || state.status !== 'playing';
  hintBtn.disabled = state.boosters.hint <= 0 || state.status !== 'playing';
  undoBtn.setAttribute('aria-label', `Αναίρεση, απομένουν ${state.boosters.undo}`);
  shuffleBtn.setAttribute('aria-label', `Ανακάτεμα, απομένουν ${state.boosters.shuffle}`);
  hintBtn.setAttribute('aria-label', `Υπόδειξη, απομένουν ${state.boosters.hint}`);
}

function renderLevelBar(): void {
  const select = $<HTMLSelectElement>('levelSelect');
  const options: string[] = [];
  for (let level = 1; level <= progress.unlockedLevel; level++) {
    options.push(`<option value="${level}"${level === state.level ? ' selected' : ''}>${level}</option>`);
  }
  select.innerHTML = options.join('');
  $<HTMLButtonElement>('prevLevelBtn').disabled = state.level <= 1;
  $<HTMLButtonElement>('nextLevelBtn').disabled = state.level >= progress.unlockedLevel;
}

function renderThemeSelector(): void {
  const selector = $('themeSelector');
  selector.innerHTML = THEMES.map((theme) => {
    const active = theme.id === progress.theme;
    return `<button type="button" class="theme-btn${active ? ' active' : ''}" data-theme-id="${theme.id}"
      aria-pressed="${active}" aria-label="Θέμα ${theme.label}">
      <span aria-hidden="true">${theme.icon}</span> ${theme.label}
    </button>`;
  }).join('');
}

function applyTheme(): void {
  const theme = currentTheme();
  document.documentElement.dataset.theme = theme.id;
  document
    .querySelector<HTMLMetaElement>('meta[name="theme-color"]')
    ?.setAttribute('content', theme.themeColor);
  renderThemeSelector();
  // Symbol indices in board/tray/history stay untouched: only their visual
  // mapping changes, so score, moves, timer and progress are preserved.
  renderBoard();
  renderTray();
}

function renderToggles(): void {
  const soundBtn = $<HTMLButtonElement>('soundBtn');
  const vibrationBtn = $<HTMLButtonElement>('vibrationBtn');
  soundBtn.textContent = progress.sound ? '🔊' : '🔇';
  soundBtn.setAttribute('aria-pressed', String(progress.sound));
  soundBtn.setAttribute('aria-label', progress.sound ? 'Απενεργοποίηση ήχου' : 'Ενεργοποίηση ήχου');
  vibrationBtn.textContent = progress.vibration ? '📳' : '📴';
  vibrationBtn.setAttribute('aria-pressed', String(progress.vibration));
  vibrationBtn.setAttribute('aria-label', progress.vibration ? 'Απενεργοποίηση δόνησης' : 'Ενεργοποίηση δόνησης');
}

function render(): void {
  renderThemeSelector();
  renderBoard();
  renderTray();
  renderStats();
  renderBoosters();
  renderLevelBar();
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
  if (clearTimer !== null) window.clearTimeout(clearTimer);
  state = createLevel(level);
  hintTileId = null;
  lastPickedId = null;
  elapsedMs = 0;
  timerStartedAt = null;
  hideDialog();
  persist();
  render();
}

function onWin(): void {
  stopTimer();
  play('win');
  vibrate([60, 40, 60, 40, 120], progress.vibration);
  const key = String(state.level);
  const previousBest = progress.bestScores[key] ?? 0;
  const isRecord = state.score > previousBest;
  if (isRecord) progress.bestScores[key] = state.score;
  progress.unlockedLevel = Math.max(progress.unlockedLevel, state.level + 1);
  persist();
  render();
  showDialog(
    '🎉 Μπράβο!',
    `<p>Ολοκλήρωσες το επίπεδο ${state.level}!</p>
     <p class="dialog-stats">Σκορ <strong>${state.score}</strong> · Χρόνος <strong>${formatTime(elapsedMs)}</strong> · Κινήσεις <strong>${state.moves}</strong></p>
     ${isRecord ? '<p>🏆 Νέο ρεκόρ για αυτό το επίπεδο!</p>' : `<p>Ρεκόρ επιπέδου: <strong>${previousBest}</strong></p>`}`,
    [
      { label: `Επίπεδο ${state.level + 1} ›`, primary: true, onClick: () => startLevel(state.level + 1) },
      { label: '↻ Ξανά', onClick: () => startLevel(state.level) },
    ],
  );
}

function onLose(): void {
  stopTimer();
  play('lose');
  vibrate([120, 60, 180], progress.vibration);
  render();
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
  showDialog(
    '😢 Ο δίσκος γέμισε!',
    `<p>Δεν χώρεσαν άλλα πλακίδια στο επίπεδο ${state.level}.</p>
     <p class="dialog-stats">Σκορ <strong>${state.score}</strong> · Κινήσεις <strong>${state.moves}</strong></p>
     <p>Συμβουλή: προτίμησε πλακίδια που συμπληρώνουν ζευγάρια στον δίσκο.</p>`,
    actions,
  );
}

boardEl.addEventListener('click', (event) => {
  const target = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-tile-id]');
  if (!target) return;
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
  state = result.state;
  hintTileId = null;
  lastPickedId = tileId;
  startTimer();

  if (result.event.type === 'match') {
    play('match');
    vibrate(45, progress.vibration);
    render();
    clearTimer = window.setTimeout(() => {
      state = resolveClear(state);
      lastPickedId = null;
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
  const before = state;
  state = shuffleBoard(state, Date.now() % 2147483647);
  if (state === before) {
    play('invalid');
    return;
  }
  hintTileId = null;
  play('shuffle');
  vibrate(30, progress.vibration);
  boardEl.classList.remove('shuffling');
  void boardEl.offsetWidth; // restart animation
  boardEl.classList.add('shuffling');
  render();
});

$<HTMLButtonElement>('hintBtn').addEventListener('click', () => {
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
$<HTMLButtonElement>('prevLevelBtn').addEventListener('click', () => {
  if (state.level > 1) {
    play('button');
    startLevel(state.level - 1);
  }
});
$<HTMLButtonElement>('nextLevelBtn').addEventListener('click', () => {
  if (state.level < progress.unlockedLevel) {
    play('button');
    startLevel(state.level + 1);
  }
});
$<HTMLSelectElement>('levelSelect').addEventListener('change', (event) => {
  play('button');
  startLevel(Number((event.target as HTMLSelectElement).value));
});

$<HTMLButtonElement>('soundBtn').addEventListener('click', () => {
  progress.sound = !progress.sound;
  persist();
  renderToggles();
  if (progress.sound) play('button');
});
$<HTMLButtonElement>('vibrationBtn').addEventListener('click', () => {
  progress.vibration = !progress.vibration;
  persist();
  renderToggles();
  play('button');
  vibrate(40, progress.vibration);
});

function showHelp(): void {
  const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
  showDialog(
    'Πώς παίζεται',
    `<ul class="help-list">
       <li>Πάτα ένα <strong>ελεύθερο</strong> πλακίδιο για να πάει στον δίσκο. Τα καλυμμένα πλακίδια είναι θαμπά και δεν επιλέγονται.</li>
       <li>Όταν μαζευτούν <strong>τρία ίδια</strong> στον δίσκο, εξαφανίζονται.</li>
       <li>Ο δίσκος χωράει <strong>7 πλακίδια</strong>. Αν γεμίσει χωρίς τριάδα, χάνεις.</li>
       <li>Καθάρισε όλα τα πλακίδια για να περάσεις στο επόμενο επίπεδο.</li>
       <li>Χρησιμοποίησε <strong>Αναίρεση</strong>, <strong>Ανακάτεμα</strong> και <strong>Υπόδειξη</strong> όταν κολλήσεις.</li>
       <li>Διάλεξε <strong>θέμα</strong> από τα κουμπιά πάνω από τον πίνακα· η αλλαγή γίνεται αμέσως χωρίς να χάσεις την πρόοδο της πίστας.</li>
     </ul>
     <p>📴 Μετά την πρώτη φόρτωση, το παιχνίδι παίζεται και <strong>offline</strong>. Η πρόοδός σου αποθηκεύεται μόνο σε αυτή τη συσκευή.</p>
     ${isIos ? '<p>📱 Για εγκατάσταση σε iPhone/iPad: πάτα <strong>Κοινή χρήση</strong> στο Safari και μετά <strong>«Προσθήκη στην αφετηρία»</strong>.</p>' : ''}`,
    [{ label: 'Κατάλαβα!', primary: true, onClick: hideDialog }],
  );
}
$<HTMLButtonElement>('helpBtn').addEventListener('click', () => {
  play('button');
  showHelp();
});

$('themeSelector').addEventListener('click', (event) => {
  const target = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-theme-id]');
  if (!target) return;
  const themeId = target.dataset.themeId as ThemeId;
  if (themeId === progress.theme) {
    play('button');
    return;
  }
  progress.theme = themeId;
  persist();
  applyTheme();
  play('themeChange');
  vibrate(30, progress.vibration);
});

// --- PWA install prompt -------------------------------------------------
interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}
let deferredInstall: BeforeInstallPromptEvent | null = null;
const installBtn = $<HTMLButtonElement>('installBtn');
const isStandalone =
  window.matchMedia('(display-mode: standalone)').matches ||
  (navigator as Navigator & { standalone?: boolean }).standalone === true;
const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);

window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  deferredInstall = event as BeforeInstallPromptEvent;
  installBtn.hidden = false;
});
window.addEventListener('appinstalled', () => {
  installBtn.hidden = true;
  deferredInstall = null;
  showToast('🎉 Το παιχνίδι εγκαταστάθηκε!');
});
if (isIos && !isStandalone) installBtn.hidden = false;

installBtn.addEventListener('click', async () => {
  play('button');
  if (deferredInstall) {
    await deferredInstall.prompt();
    const choice = await deferredInstall.userChoice;
    if (choice.outcome === 'accepted') installBtn.hidden = true;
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
