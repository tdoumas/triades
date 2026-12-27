import type { SoundEffect } from '../audio';
import { stopSpeaking } from '../speech';
import { endCardHtml, spotStars } from '../endCard';
import {
  emptySpotBest,
  emptySpotBests,
  mergeSpotBest,
  type SpotBest,
  type SpotBests,
} from '../gameHome';
import { friendlyError, isCloudConfigured } from '../cloud/client';
import { countdownSeconds, escapeHtml, medalForRank, normalizeCode } from '../cloud/helpers';
import {
  SPOT_ROUNDS,
  activeSpotRef,
  claimSpotDifference,
  claimsForRound,
  createSpotBattle,
  fetchSpotBattleState,
  joinSpotBattle,
  leaveSpotBattle,
  pendingSpotCode,
  rematchSpotBattle,
  setActiveSpotRef,
  setPendingSpotCode,
  setSpotReady,
  spotShareUrl,
  subscribeSpotBattle,
} from '../cloud/spotBattle';
import type { Profile, SpotBattleState, SpotPlayer } from '../cloud/types';
import {
  SPOT_DIFFICULTIES,
  createSpotScene,
  hitDifference,
  isSpotDifficulty,
  rankSpotPlayers,
  spotDifficultyConfig,
  spotDifficultyForCount,
  type SpotDifficulty,
  type SpotScene,
} from './scene';
import {
  IDENTITY_VIEW,
  panBy,
  screenToBoard,
  zoomAt,
  type CanvasView,
} from '../draw/zoom';

export interface SpotGameDeps {
  getProfile(): Profile | null;
  openProfile(): void;
  toast(message: string): void;
  play(effect: SoundEffect): void;
  vibrate(pattern: number | number[]): void;
  /** Lets the shell lock the game picker during a live spot battle. */
  onBattleActiveChange(active: boolean): void;
  /** Back to the home game picker (end-of-game card). */
  goHome(): void;
}

type SpotMode = 'setup' | 'solo' | 'menu' | 'battle';

interface SpotSession {
  battleId: string;
  state: SpotBattleState | null;
  unsubscribe: () => void;
  pollTimer: number;
  countdownTimer: number | null;
  /** Scene currently on screen: `${battleId}:${round}`. */
  sceneKey: string;
  scene: SpotScene | null;
  unlocked: boolean;
  wrongLockUntil: number;
  pendingClaim: number | null;
  notifiedClaims: Set<string>;
  resultShown: boolean;
}

const SLOT_COLORS = ['#2f9e6e', '#e8590c', '#1971c2', '#a61e4d'];
const WRONG_LOCK_BATTLE_MS = 2000;
const WRONG_LOCK_SOLO_MS = 800;
const BEST_KEY = 'triades-spot-best-v1';
const DIFFICULTY_KEY = 'triades-spot-difficulty-v1';
const SPOT_MAX_ZOOM = 3;

function loadStoredDifficulty(): SpotDifficulty {
  try {
    const raw = localStorage.getItem(DIFFICULTY_KEY);
    return isSpotDifficulty(raw) ? raw : 'kids';
  } catch {
    return 'kids';
  }
}

function storeDifficulty(difficulty: SpotDifficulty): void {
  try {
    localStorage.setItem(DIFFICULTY_KEY, difficulty);
  } catch {
    // Storage unavailable; difficulty still applies this session.
  }
}

/** Solo bests per profile + difficulty on this device (guest included).
 * The original flat shape is migrated as the kids difficulty. */
function readAllSpotBests(): Record<string, Partial<SpotBests> & Partial<SpotBest>> {
  try {
    const raw = localStorage.getItem(BEST_KEY);
    return raw ? (JSON.parse(raw) as Record<string, Partial<SpotBests> & Partial<SpotBest>>) : {};
  } catch {
    return {};
  }
}

export function loadSpotBests(profileId: string | null): SpotBests {
  const entry = readAllSpotBests()[profileId ?? 'guest'];
  const bests = emptySpotBests();
  if (!entry) return bests;
  if (entry.kids || entry.family || entry.hard) {
    for (const difficulty of ['kids', 'family', 'hard'] as const) {
      if (entry[difficulty]) bests[difficulty] = { ...emptySpotBest(), ...entry[difficulty] };
    }
  } else if (entry.rounds !== undefined) {
    // Pre-difficulty flat record: it was all 5-difference rounds.
    bests.kids = { ...emptySpotBest(), ...entry };
  }
  return bests;
}

export function loadSpotBest(
  profileId: string | null,
  difficulty: SpotDifficulty = 'kids',
): SpotBest {
  return loadSpotBests(profileId)[difficulty];
}

function saveSpotBest(profileId: string | null, difficulty: SpotDifficulty, best: SpotBest): void {
  try {
    const all = readAllSpotBests() as Record<string, SpotBests>;
    const bests = loadSpotBests(profileId);
    bests[difficulty] = best;
    all[profileId ?? 'guest'] = bests;
    localStorage.setItem(BEST_KEY, JSON.stringify(all));
  } catch {
    // Storage unavailable; solo still works for this session.
  }
}

/**
 * «Βρες τη Διαφορά» — picture-first spot-the-difference for the whole
 * family. Solo rounds work for guests; battles reuse the family profiles.
 * Minimal text, big tap targets, generous tap radius, no typing in play.
 */
export class SpotGame {
  private mode: SpotMode = 'solo';
  private visible = false;
  private profileWatchTimer: number | null = null;
  private lastProfileId: string | null = null;

  // Solo state
  private soloDifficulty: SpotDifficulty = loadStoredDifficulty();
  private battleDifficulty: SpotDifficulty = this.soloDifficulty;
  private soloStarted = false;
  private soloRound = 1;
  private soloSeed = Math.floor(Math.random() * 2147483647);
  private soloScene: SpotScene = createSpotScene(
    this.soloSeed,
    this.soloRound,
    this.soloDifficulty,
  );
  private soloFound = new Set<number>();
  private soloScore = 0;
  private soloLockUntil = 0;
  private soloHintIndex: number | null = null;
  private soloHintTimer: number | null = null;
  private wrongMark: { panel: 'A' | 'B'; x: number; y: number } | null = null;
  private wrongTimer: number | null = null;
  /** Most recently found difference, for the one-shot ring pop. */
  private lastFound: { index: number; at: number } | null = null;

  // Synced pinch-zoom/pan for both panels (fractions, see draw/zoom).
  private view: CanvasView = { ...IDENTITY_VIEW };
  private pointers = new Map<number, { x: number; y: number; panel: HTMLElement }>();
  private gesture: {
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    startAt: number;
    dragged: boolean;
    pinchDist: number;
    pinchMidX: number;
    pinchMidY: number;
  } | null = null;
  private pendingMiss: {
    panel: 'A' | 'B';
    x: number;
    y: number;
    clientX: number;
    clientY: number;
    timer: number;
  } | null = null;
  private soloMistakes = 0;
  private soloHintsUsed = 0;
  private soloStartedAt = Date.now();
  private soloHiddenAt: number | null = null;
  private soloElapsedMs = 0;
  /** End card appears after a beat so the last circle shows. */
  private soloCardVisible = false;
  private soloCardTimer: number | null = null;

  private session: SpotSession | null = null;
  private menuError = '';
  private busy = false;

  constructor(
    private readonly root: HTMLElement,
    private readonly deps: SpotGameDeps,
  ) {
    this.root.addEventListener('click', (event) => this.onClick(event));
    this.root.addEventListener('pointerdown', (event) => this.onPointerDown(event));
    this.root.addEventListener('pointermove', (event) => this.onPointerMove(event));
    this.root.addEventListener('pointerup', (event) => this.onPointerUp(event));
    this.root.addEventListener('pointercancel', (event) => this.onPointerCancel(event));
    this.root.addEventListener(
      'wheel',
      (event) => this.onWheel(event),
      { passive: false },
    );
    this.render();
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
    if (this.soloHiddenAt !== null) {
      // Solo clock was paused while hidden.
      this.soloStartedAt += Date.now() - this.soloHiddenAt;
      this.soloHiddenAt = null;
    }
    this.lastProfileId = this.deps.getProfile()?.id ?? null;
    if (this.profileWatchTimer === null) {
      // The profile may change via the profile modal while we are visible.
      this.profileWatchTimer = window.setInterval(() => this.tick(), 500);
    }
    void this.maybeAutoJoin();
    this.render();
  }

  hide(): void {
    this.visible = false;
    stopSpeaking();
    this.clearPendingMiss();
    this.pointers.clear();
    this.gesture = null;
    if (
      this.soloHiddenAt === null &&
      this.soloFound.size < this.soloScene.differenceCount
    ) {
      this.soloHiddenAt = Date.now();
    }
    if (this.profileWatchTimer !== null) {
      window.clearInterval(this.profileWatchTimer);
      this.profileWatchTimer = null;
    }
  }

  /** A ?spot=CODE link was opened: remember it and try to join. */
  /** From the game home page: difficulty setup, then solo play. */
  openSolo(): void {
    if (this.battleActive) {
      this.deps.toast('⚔️ Τελείωσε πρώτα τη μάχη!');
      return;
    }
    this.mode = 'setup';
    this.resetZoom();
    this.render();
  }

  /** From the game home page: battle creation/join menu (or live battle). */
  openBattle(): void {
    this.mode = this.session ? 'battle' : 'menu';
    this.render();
  }

  handlePendingCode(code: string): void {
    setPendingSpotCode(code);
    this.mode = 'menu';
    void this.maybeAutoJoin();
    this.render();
  }

  private tick(): void {
    this.watchProfile();
    if (this.mode === 'solo') {
      const el = this.root.querySelector('[data-spot-timer]');
      if (el) el.textContent = `⏱️ ${this.soloTimeText()}`;
    }
  }

  private soloTimeText(): string {
    const elapsed =
      this.soloFound.size >= this.soloScene.differenceCount
        ? this.soloElapsedMs
        : Date.now() - this.soloStartedAt;
    const totalSeconds = Math.max(0, Math.floor(elapsed / 1000));
    return `${Math.floor(totalSeconds / 60)}:${String(totalSeconds % 60).padStart(2, '0')}`;
  }

  private watchProfile(): void {
    const profileId = this.deps.getProfile()?.id ?? null;
    if (profileId === this.lastProfileId) return;
    this.lastProfileId = profileId;
    if (this.mode === 'menu') void this.maybeAutoJoin();
    this.render();
  }

  private async maybeAutoJoin(): Promise<void> {
    const profile = this.deps.getProfile();
    const pending = pendingSpotCode();
    if (!profile || !pending || this.session || this.busy) return;
    this.busy = true;
    try {
      const state = await joinSpotBattle(pending);
      setPendingSpotCode(null);
      this.enterBattle(state);
    } catch (error) {
      this.menuError = friendlyError(error);
      this.mode = 'menu';
      this.render();
    } finally {
      this.busy = false;
    }
  }

  // ------------------------------------------------------------ rendering

  private render(): void {
    const profile = this.deps.getProfile();
    let body = '';
    if (this.mode === 'setup') body = this.setupHtml();
    else if (this.mode === 'solo') body = this.soloHtml();
    else if (this.mode === 'menu') body = this.menuHtml(profile);
    else body = this.battleHtml(profile);
    // Menu/lobby/result may scroll; during play everything is fixed-height
    // and the panels flex to fill the rest, so no scrolling mid-game.
    const scrollable =
      this.mode === 'setup' ||
      this.mode === 'menu' ||
      (this.mode === 'battle' &&
        this.session?.state?.battle.status !== 'countdown' &&
        this.session?.state?.battle.status !== 'playing');
    this.root.classList.toggle('spot-scroll', scrollable);
    this.root.innerHTML = body;
  }

  /** Progress row of circles: green ✓ found, blue ? remaining. */
  private progressHtml(found: number, total: number): string {
    const dots = Array.from({ length: total }, (_, i) =>
      i < found
        ? '<span class="spot-dot found" aria-hidden="true">✓</span>'
        : '<span class="spot-dot" aria-hidden="true">?</span>',
    ).join('');
    return `<div class="spot-progress" role="img"
      aria-label="Βρέθηκαν ${found} από ${total} διαφορές">${dots}</div>`;
  }

  private difficultyChipsHtml(
    selected: SpotDifficulty,
    action: string,
  ): string {
    return `<div class="spot-difficulty-chips" role="group" aria-label="Δυσκολία">
      ${SPOT_DIFFICULTIES.map(
        (d) => `<button type="button"
          class="spot-difficulty-chip${d.id === selected ? ' active' : ''}"
          data-spot-action="${action}" data-difficulty="${d.id}"
          aria-pressed="${d.id === selected}">
          ${d.icon} ${d.label}<small>${d.differences} διαφορές</small>
        </button>`,
      ).join('')}
    </div>`;
  }

  /** Zoom controls shared by solo/battle bottom bars. */
  private zoomBarHtml(extra = ''): string {
    const percent = Math.round(this.view.scale * 100);
    return `<div class="spot-bottom-bar">
      ${extra}
      <span class="spot-zoom-controls" role="group" aria-label="Ζουμ εικόνας">
        <button type="button" class="spot-zoom-btn" data-spot-action="zoom-out"
          aria-label="Μικρότερο ζουμ" title="Μικρότερο ζουμ">🔍−</button>
        <button type="button" class="spot-zoom-label" data-spot-action="zoom-reset"
          data-spot-zoom-label aria-label="Επαναφορά ζουμ"
          title="Επαναφορά ζουμ">${percent}%</button>
        <button type="button" class="spot-zoom-btn" data-spot-action="zoom-in"
          aria-label="Μεγαλύτερο ζουμ" title="Μεγαλύτερο ζουμ">🔍+</button>
      </span>
    </div>`;
  }

  /** Compact 👤/⚔️ mode chips, merged into the status toolbar. */
  private modeChipsHtml(): string {
    return `<span class="spot-mode-chips" role="group" aria-label="Τρόπος παιχνιδιού">
      <button type="button" class="spot-mode-chip${this.mode === 'solo' ? ' active' : ''}"
        data-spot-action="mode-solo" aria-pressed="${this.mode === 'solo'}"
        aria-label="Μόνος μου" title="Μόνος μου">👤</button>
      <button type="button" class="spot-mode-chip${this.mode !== 'solo' ? ' active' : ''}"
        data-spot-action="mode-battle" aria-pressed="${this.mode !== 'solo'}"
        aria-label="Μάχη" title="Μάχη">⚔️</button>
    </span>`;
  }

  /** Layered original scenery behind the emoji props, per theme. */
  private sceneryHtml(themeId: string, panel: 'A' | 'B'): string {
    const gid = `spot-sky-${themeId}-${panel}`;
    const palettes: Record<
      string,
      { sky: [string, string]; hillFar: string; hillNear: string; ground: string; extras: string }
    > = {
      garden: {
        sky: ['#8fd8ff', '#e6fbff'], hillFar: '#8fe388', hillNear: '#5cc46a', ground: '#43a047',
        extras:
          '<circle cx="52" cy="48" r="26" fill="#ffd93b"/><g fill="#ffffff" opacity="0.9"><ellipse cx="120" cy="52" rx="42" ry="15"/><ellipse cx="300" cy="40" rx="52" ry="17"/></g>' +
          '<g stroke="#a9744f" stroke-width="5"><path d="M0 238h400M20 224v28M80 224v28M140 224v28M200 224v28M260 224v28M320 224v28M380 224v28"/></g>' +
          '<g><circle cx="40" cy="282" r="6" fill="#ff6b9d"/><circle cx="120" cy="292" r="6" fill="#ffd93b"/><circle cx="250" cy="284" r="6" fill="#ff8a5c"/><circle cx="350" cy="292" r="6" fill="#c77dff"/></g>',
      },
      beach: {
        sky: ['#7fd4ff', '#e0f7ff'], hillFar: '#38b6e8', hillNear: '#1e9bd8', ground: '#ffe3a3',
        extras:
          '<circle cx="348" cy="46" r="27" fill="#ffd93b"/><g fill="#ffffff" opacity="0.9"><ellipse cx="90" cy="48" rx="46" ry="15"/><ellipse cx="220" cy="34" rx="36" ry="12"/></g>' +
          '<g fill="none" stroke="#ffffff" stroke-width="4" opacity="0.75"><path d="M0 196q25-12 50 0t50 0 50 0 50 0 50 0 50 0 50 0 50 0"/><path d="M0 226q25-12 50 0t50 0 50 0 50 0 50 0 50 0 50 0 50 0"/></g>' +
          '<path d="M318 150l26-38v38z" fill="#ffffff"/><path d="M348 150l-20-30v30z" fill="#ff8a5c"/><path d="M306 152h54l-8 12h-38z" fill="#8a5a33"/>',
      },
      space: {
        sky: ['#10163d', '#2b2d6b'], hillFar: '#3d3f7d', hillNear: '#2e2f5e', ground: '#23234a',
        extras:
          '<g fill="#ffffff"><circle cx="40" cy="40" r="3"/><circle cx="120" cy="80" r="2.4"/><circle cx="200" cy="34" r="3"/><circle cx="280" cy="90" r="2.4"/><circle cx="360" cy="52" r="3"/><circle cx="80" cy="130" r="2"/><circle cx="330" cy="140" r="2"/><circle cx="170" cy="120" r="2.2"/></g>' +
          '<circle cx="52" cy="56" r="24" fill="#f4f1de"/><circle cx="44" cy="48" r="5" fill="#ddd8c4"/><circle cx="60" cy="64" r="4" fill="#ddd8c4"/>' +
          '<circle cx="330" cy="86" r="30" fill="#c77dff"/><ellipse cx="330" cy="86" rx="52" ry="13" fill="none" stroke="#ffd93b" stroke-width="6" transform="rotate(-14 330 86)"/>' +
          '<g fill="#191940"><ellipse cx="90" cy="282" rx="34" ry="9"/><ellipse cx="280" cy="292" rx="44" ry="10"/></g>',
      },
      farm: {
        sky: ['#9fe0ff', '#fff6d8'], hillFar: '#a5dd7a', hillNear: '#7cc24f', ground: '#e8c85a',
        extras:
          '<circle cx="52" cy="48" r="26" fill="#ffd93b"/><g fill="#ffffff" opacity="0.9"><ellipse cx="150" cy="46" rx="48" ry="15"/><ellipse cx="320" cy="60" rx="40" ry="13"/></g>' +
          '<g><rect x="292" y="150" width="84" height="66" fill="#c0392b"/><path d="M284 152l50-34 50 34z" fill="#8e2f24"/><rect x="322" y="180" width="26" height="36" fill="#7a4a21"/><path d="M322 180l26 36M348 180l-26 36" stroke="#ffffff" stroke-width="4"/></g>' +
          '<g stroke="#b98a2e" stroke-width="5"><path d="M0 268l400-14M0 288l400-14"/></g>',
      },
      winter: {
        sky: ['#bfe3ff', '#f2faff'], hillFar: '#dcefff', hillNear: '#ffffff', ground: '#eef7ff',
        extras:
          '<circle cx="348" cy="44" r="24" fill="#fff3b0"/><g fill="#ffffff"><circle cx="50" cy="50" r="3.4"/><circle cx="130" cy="90" r="3"/><circle cx="220" cy="44" r="3.4"/><circle cx="300" cy="110" r="3"/><circle cx="90" cy="150" r="2.6"/><circle cx="370" cy="150" r="2.6"/></g>' +
          '<g fill="#2e7d5b"><path d="M36 218l22-58 22 58z"/><path d="M44 188l14-38 14 38z"/><path d="M330 224l20-52 20 52z"/><path d="M337 198l13-34 13 34z"/></g>' +
          '<g fill="#ffffff"><path d="M36 218l22-58 22 58h-10l-12-32-12 32z" opacity="0.55"/></g>',
      },
    };
    const palette = palettes[themeId] ?? (palettes.garden as (typeof palettes)['garden']);
    return `<svg class="spot-scenery" viewBox="0 0 400 300" preserveAspectRatio="none" aria-hidden="true">
      <defs><linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="${palette.sky[0]}"/>
        <stop offset="1" stop-color="${palette.sky[1]}"/>
      </linearGradient></defs>
      <rect width="400" height="300" fill="url(#${gid})"/>
      ${palette.extras}
      <path d="M0 205 Q100 160 210 198 T400 190 V300 H0 Z" fill="${palette.hillFar}" opacity="0.85"/>
      <path d="M0 242 Q120 205 240 238 T400 232 V300 H0 Z" fill="${palette.hillNear}"/>
      <path d="M0 272 Q140 248 400 266 V300 H0 Z" fill="${palette.ground}"/>
    </svg>`;
  }

  private panelHtml(
    scene: SpotScene,
    panel: 'A' | 'B',
    found: Map<number, { color: string; badge: string }>,
    hintIndex: number | null,
  ): string {
    const objects = panel === 'A' ? scene.objectsA : scene.objectsB;
    const objectHtml = objects
      .map((object) => {
        // Composed-scene depth: props lower in the picture are nearer,
        // so they render bigger, in front, with a ground shadow; props
        // near the horizon are smaller. Same object = same depth in both
        // panels, so a "size" difference keeps its clear ratio.
        const depth = 0.84 + (object.y / 100) * 0.4;
        const size = Math.min(21, object.size * depth);
        const tilt = ((object.id * 37) % 9) - 4;
        const shadow =
          object.y > 52
            ? `<span class="spot-object-shadow" aria-hidden="true"
                style="left:${object.x}%;top:${object.y + size * 0.42}%;width:${size * 0.95}cqw;z-index:${Math.round(object.y) - 1}"></span>`
            : '';
        return `${shadow}<span class="spot-object" aria-hidden="true"
            style="left:${object.x}%;top:${object.y}%;font-size:${size.toFixed(2)}cqw;z-index:${Math.round(object.y)};transform:translate(-50%,-50%) rotate(${tilt}deg)">${object.emoji}</span>`;
      })
      .join('');
    const circleHtml = scene.differences
      .filter((difference) => found.has(difference.index))
      .map((difference) => {
        const mark = found.get(difference.index) as { color: string; badge: string };
        const x = panel === 'A' ? difference.xA : difference.xB;
        const y = panel === 'A' ? difference.yA : difference.yB;
        const pop =
          this.lastFound?.index === difference.index &&
          Date.now() - this.lastFound.at < 500
            ? ' pop'
            : '';
        return `<span class="spot-circle${pop}" aria-hidden="true"
          style="left:${x}%;top:${y}%">
          ${mark.badge ? `<span class="spot-circle-badge" style="background:${mark.color}">${mark.badge}</span>` : ''}
        </span>`;
      })
      .join('');
    const hint =
      hintIndex === null
        ? ''
        : (() => {
            const difference = scene.differences[hintIndex];
            if (!difference) return '';
            const x = panel === 'A' ? difference.xA : difference.xB;
            const y = panel === 'A' ? difference.yA : difference.yB;
            return `<span class="spot-hint-pulse" aria-hidden="true" style="left:${x}%;top:${y}%"></span>`;
          })();
    const wrong =
      this.wrongMark?.panel === panel
        ? `<span class="spot-wrong-x" aria-hidden="true"
            style="left:${this.wrongMark.x}%;top:${this.wrongMark.y}%">✕</span>`
        : '';
    const transform = `translate(${(this.view.tx * 100).toFixed(3)}%,${(this.view.ty * 100).toFixed(3)}%) scale(${this.view.scale.toFixed(4)})`;
    return `<div class="spot-panel spot-theme-${escapeHtml(scene.themeId)}"
      data-spot-panel="${panel}" role="button" tabindex="0"
      aria-label="Εικόνα ${panel === 'A' ? '1' : '2'}: πάτα εκεί που βλέπεις διαφορά">
      <div class="spot-scene" data-spot-scene style="transform:${transform}">
        ${this.sceneryHtml(scene.themeId, panel)}
        ${objectHtml}${circleHtml}${hint}${wrong}
      </div>
    </div>`;
  }

  private panelsHtml(
    scene: SpotScene,
    found: Map<number, { color: string; badge: string }>,
    hintIndex: number | null,
  ): string {
    return `<div class="spot-panels${this.view.scale > 1 ? ' zoomed' : ''}">
      ${this.panelHtml(scene, 'A', found, hintIndex)}
      ${this.panelHtml(scene, 'B', found, hintIndex)}
    </div>`;
  }

  private setupHtml(): string {
    const config = spotDifficultyConfig(this.soloDifficulty);
    const canContinue =
      this.soloStarted &&
      this.soloScene.difficulty === this.soloDifficulty &&
      this.soloFound.size < this.soloScene.differenceCount;
    return `
      <div class="spot-toolbar">${this.modeChipsHtml()}</div>
      <p class="spot-prompt">🔍 Διάλεξε δυσκολία!</p>
      ${this.difficultyChipsHtml(this.soloDifficulty, 'solo-difficulty')}
      <p class="spot-note">${config.icon} ${config.label}: βρες ${config.differences} διαφορές σε κάθε εικόνα. Με δύο δάχτυλα κάνεις ζουμ!</p>
      <div class="spot-controls">
        <button type="button" class="spot-big-btn primary spot-play-btn" data-spot-action="solo-play">
          ▶️ ${canContinue ? 'Συνέχεια' : 'Παίξε'}
        </button>
      </div>`;
  }

  private soloHtml(): string {
    const found = new Map<number, { color: string; badge: string }>();
    for (const index of this.soloFound) {
      found.set(index, { color: SLOT_COLORS[0] as string, badge: '' });
    }
    const total = this.soloScene.differenceCount;
    const complete = this.soloFound.size >= total;
    const config = spotDifficultyConfig(this.soloDifficulty);
    return `
      <div class="spot-toolbar">
        <span class="spot-pill" aria-label="Γύρος ${this.soloRound}">${this.soloScene.themeIcon} ${this.soloRound}</span>
        <span class="spot-pill" data-spot-timer aria-label="Χρόνος">⏱️ ${this.soloTimeText()}</span>
        <span class="spot-pill">🏆 ${this.soloScore}</span>
        ${this.modeChipsHtml()}
      </div>
      ${this.progressHtml(this.soloFound.size, total)}
      <div class="spot-stage">
        ${this.panelsHtml(this.soloScene, found, this.soloHintIndex)}
      </div>
      ${this.zoomBarHtml(
        complete
          ? `<button type="button" class="spot-hint-btn primary" data-spot-action="solo-next"
               aria-label="Επόμενος γύρος" title="Επόμενος γύρος">▶️</button>`
          : `<button type="button" class="spot-hint-btn" data-spot-action="solo-hint"
               aria-label="Βοήθεια" title="Βοήθεια">💡</button>
             <button type="button" class="spot-new-btn" data-spot-action="solo-new"
               aria-label="Άλλη εικόνα (${config.label})" title="Άλλη εικόνα">🔀</button>`,
      )}
      ${complete && this.soloCardVisible ? this.soloEndCardHtml() : ''}`;
  }

  private soloEndCardHtml(): string {
    const config = spotDifficultyConfig(this.soloDifficulty);
    return endCardHtml({
      title: '🎉 Μπράβο!',
      stars: spotStars(this.soloMistakes, this.soloHintsUsed),
      stats: [
        `Βρήκες και τις <strong>${this.soloScene.differenceCount}</strong> διαφορές! (${config.icon} ${config.label})`,
        `⏱️ Χρόνος <strong>${this.soloTimeText()}</strong> · ❌ Λάθη <strong>${this.soloMistakes}</strong>${this.soloHintsUsed > 0 ? ` · 💡 Βοήθειες <strong>${this.soloHintsUsed}</strong>` : ''}`,
        `🏆 Σκορ <strong>${this.soloScore}</strong>`,
      ],
      buttons: [
        { label: '▶️ Νέα εικόνα', actionAttr: 'data-spot-action="solo-next"', primary: true },
        { label: '🏠 Αρχική', actionAttr: 'data-spot-action="solo-home"' },
      ],
    });
  }

  private menuHtml(profile: Profile | null): string {
    if (!isCloudConfigured()) {
      return `<div class="spot-toolbar">${this.modeChipsHtml()}</div>
        <p class="spot-prompt">Οι μάχες δεν είναι διαθέσιμες αυτή τη στιγμή.</p>`;
    }
    if (!profile) {
      const pending = pendingSpotCode();
      return `
        <div class="spot-toolbar">${this.modeChipsHtml()}</div>
        <p class="spot-prompt">⚔️ Οι μάχες παίζονται με προφίλ, με όλη την οικογένεια!</p>
        ${pending ? `<p class="spot-note">Ο κωδικός <strong>${escapeHtml(pending)}</strong> κρατήθηκε· θα μπεις μόλις συνδεθείς.</p>` : ''}
        <div class="spot-controls">
          <button type="button" class="spot-big-btn primary" data-spot-action="open-profile">👤 Προφίλ</button>
        </div>`;
    }
    const pending = pendingSpotCode();
    const active = activeSpotRef();
    return `
      <div class="spot-toolbar">${this.modeChipsHtml()}</div>
      <p class="spot-prompt">⚔️ 2–4 παίκτες · 3 γύροι · ποιος θα βρει τις διαφορές πρώτος;</p>
      ${this.difficultyChipsHtml(this.battleDifficulty, 'battle-difficulty')}
      ${
        active && active.profileId === profile.id
          ? `<div class="spot-controls">
               <button type="button" class="spot-big-btn primary" data-spot-action="resume" ${this.busy ? 'disabled' : ''}>
                 ↩️ Συνέχεια μάχης ${escapeHtml(active.code)}
               </button>
             </div>`
          : ''
      }
      <div class="spot-controls">
        <button type="button" class="spot-big-btn primary" data-spot-action="create" ${this.busy ? 'disabled' : ''}>
          ⚔️ Νέα μάχη
        </button>
      </div>
      <form class="spot-join" data-spot-join-form>
        <label class="spot-join-label" for="spotJoinCode">Κωδικός μάχης</label>
        <div class="spot-join-row">
          <input id="spotJoinCode" name="code" type="text" autocomplete="off"
            autocapitalize="characters" spellcheck="false" placeholder="π.χ. K7X2P9"
            value="${escapeHtml(pending)}" required />
          <button type="submit" class="spot-big-btn" ${this.busy ? 'disabled' : ''}>▶️ Μπες</button>
        </div>
      </form>
      ${this.menuError ? `<p class="spot-error" role="alert">${escapeHtml(this.menuError)}</p>` : ''}`;
  }

  private scoreboardHtml(state: SpotBattleState, profile: Profile | null): string {
    const ranked = rankSpotPlayers(state.players);
    const chips = ranked
      .map((player) => {
        const color = SLOT_COLORS[(player.slot - 1) % SLOT_COLORS.length] as string;
        const isMe = profile !== null && player.profileId === profile.id;
        const medal =
          state.battle.status === 'finished' ? medalForRank(player.rank) : '';
        return `<span class="spot-chip${isMe ? ' me' : ''}${player.status === 'left' ? ' left' : ''}"
          style="border-color:${color}">
          ${medal} ${escapeHtml(player.avatar ?? '⭐')} ${escapeHtml(player.displayName ?? 'Παίκτης')}
          <strong>${player.score}</strong>${player.status === 'left' ? ' 👋' : ''}
        </span>`;
      })
      .join('');
    return `<div class="spot-scoreboard" aria-label="Βαθμολογία">${chips}</div>`;
  }

  private battleHtml(profile: Profile | null): string {
    const session = this.session;
    if (!session?.state) {
      return `<div class="spot-toolbar">${this.modeChipsHtml()}</div>
        <p class="spot-prompt" aria-live="polite">⏳ Φόρτωση μάχης…</p>`;
    }
    const { battle, players, claims } = session.state;
    const me = players.find((player) => player.profileId === profile?.id) ?? null;
    const active = players.filter((player) => player.status !== 'left');
    const readyCount = active.filter((player) => player.ready).length;
    const roundClaims = claimsForRound(claims, battle.currentRound);
    const byId = new Map(players.map((player) => [player.profileId, player]));
    const found = new Map<number, { color: string; badge: string }>();
    for (const [index, profileId] of roundClaims) {
      const claimer = byId.get(profileId);
      found.set(index, {
        color: SLOT_COLORS[((claimer?.slot ?? 1) - 1) % SLOT_COLORS.length] as string,
        badge: claimer?.avatar ?? '⭐',
      });
    }
    const remaining = countdownSeconds(
      battle.status === 'countdown' ? battle.startsAt : battle.roundStartsAt,
      Date.now(),
    );
    const countingDown = remaining !== null && remaining > 0 && !session.unlocked;

    let top = '';
    let bottom = '';
    if (battle.status === 'waiting') {
      top = `
        <div class="spot-toolbar">${this.modeChipsHtml()}</div>
        <p class="spot-prompt">${active.length < 2 ? '👥 Περιμένουμε παίκτες (2–4)!' : me?.ready ? '⏳ Περιμένουμε τους υπόλοιπους…' : '✅ Πάτα «Έτοιμος» όταν είστε όλοι εδώ!'}</p>
        <p class="spot-code" aria-label="Κωδικός μάχης">${escapeHtml(battle.code)}</p>
        <p class="spot-note">${spotDifficultyConfig(spotDifficultyForCount(battle.differenceCount)).icon} ${spotDifficultyConfig(spotDifficultyForCount(battle.differenceCount)).label} · ${battle.differenceCount} διαφορές σε κάθε γύρο</p>
        <div class="spot-controls">
          <button type="button" class="spot-big-btn" data-spot-action="copy-code">📋 Κωδικός</button>
          <button type="button" class="spot-big-btn" data-spot-action="share">🔗 Πρόσκληση</button>
        </div>
        <ul class="spot-players">
          ${players
            .map(
              (player) => `<li class="spot-player${player.profileId === profile?.id ? ' me' : ''}">
                <span aria-hidden="true">${escapeHtml(player.avatar ?? '⭐')}</span>
                <strong>${escapeHtml(player.displayName ?? 'Παίκτης')}${player.profileId === profile?.id ? ' (εσύ)' : ''}</strong>
                <span>${player.ready ? '✅ Έτοιμος/η' : '⏳ Περιμένει'}</span>
              </li>`,
            )
            .join('')}
          ${Array.from(
            { length: Math.max(0, 4 - active.length) },
            () =>
              '<li class="spot-player empty"><span aria-hidden="true">❓</span><strong>Ελεύθερη θέση</strong></li>',
          ).join('')}
        </ul>`;
      bottom = `
        <div class="spot-controls">
          <button type="button" class="spot-big-btn primary" data-spot-action="ready"
            ${active.length < 2 || this.busy ? 'disabled' : ''}>
            ${me?.ready ? `⏳ Έτοιμοι ${readyCount}/${active.length}` : '✅ Έτοιμος!'}
          </button>
          <button type="button" class="spot-big-btn" data-spot-action="leave">🚪 Αποχώρηση</button>
        </div>`;
    } else if (battle.status === 'finished') {
      const ranked = rankSpotPlayers(players);
      const myRank = ranked.find((player) => player.profileId === profile?.id)?.rank;
      top = `
        <div class="spot-toolbar">${this.modeChipsHtml()}</div>
        <p class="spot-result">${myRank === 1 ? '🏆 Κέρδισες!' : `${medalForRank(myRank ?? null)} Θέση ${myRank ?? '—'}`}</p>
        ${this.scoreboardHtml(session.state, profile)}`;
      bottom = `
        <div class="spot-controls">
          <button type="button" class="spot-big-btn primary" data-spot-action="rematch" ${this.busy ? 'disabled' : ''}>🔁 Ρεβάνς για όλους</button>
          <button type="button" class="spot-big-btn" data-spot-action="close-battle">🏠 Τέλος</button>
        </div>`;
    } else {
      // countdown / playing: one compact toolbar + scoreboard, panels fill
      // the rest. The prompt line is gone; countdown shows as an overlay.
      const scene = session.scene;
      top = `
        <div class="spot-toolbar">
          <span class="spot-pill" aria-label="Γύρος ${battle.currentRound} από ${SPOT_ROUNDS}">${scene ? `${scene.themeIcon} ` : ''}${battle.currentRound}/${SPOT_ROUNDS}</span>
          <span class="spot-pill">${spotDifficultyConfig(spotDifficultyForCount(battle.differenceCount)).icon} ${battle.differenceCount}</span>
          ${this.modeChipsHtml()}
          <button type="button" class="spot-icon-btn" data-spot-action="leave"
            aria-label="Αποχώρηση" title="Αποχώρηση">🚪</button>
        </div>
        ${this.progressHtml(roundClaims.size, battle.differenceCount)}
        ${this.scoreboardHtml(session.state, profile)}`;
      bottom = countingDown
        ? `<div class="spot-countdown-overlay" aria-live="assertive">
             <span class="spot-countdown" data-spot-countdown>${Math.ceil(remaining as number)}</span>
             <span class="spot-countdown-label">${battle.currentRound > 1 ? '🎉 Επόμενος γύρος!' : '🔍 Ετοιμάσου…'}</span>
           </div>`
        : '';
    }

    const sceneHtml =
      battle.status !== 'waiting' && session.scene
        ? `<div class="spot-stage">${this.panelsHtml(session.scene, found, null)}${
            battle.status === 'countdown' || battle.status === 'playing' ? bottom : ''
          }</div>
           ${battle.status === 'finished' ? bottom : this.zoomBarHtml()}`
        : bottom;
    return `${top}${sceneHtml}
      ${this.menuError ? `<p class="spot-error" role="alert">${escapeHtml(this.menuError)}</p>` : ''}`;
  }

  // -------------------------------------------------------------- actions

  private onClick(event: Event): void {
    const target = event.target as HTMLElement;
    // Panel taps are handled by pointer events (tap vs pinch/pan).
    if (target.closest('[data-spot-panel]')) return;
    const button = target.closest<HTMLElement>('[data-spot-action]');
    if (!button || (button as HTMLButtonElement).disabled) return;
    const action = button.dataset.spotAction;
    this.deps.play('button');
    switch (action) {
      case 'mode-solo':
        if (this.battleActive) {
          this.deps.toast('⚔️ Τελείωσε πρώτα τη μάχη!');
          return;
        }
        this.mode = 'setup';
        this.resetZoom();
        this.render();
        break;
      case 'mode-battle':
        this.mode = this.session ? 'battle' : 'menu';
        this.resetZoom();
        this.render();
        break;
      case 'solo-difficulty': {
        const difficulty = button.dataset.difficulty;
        if (isSpotDifficulty(difficulty)) {
          this.soloDifficulty = difficulty;
          storeDifficulty(difficulty);
          this.render();
        }
        break;
      }
      case 'battle-difficulty': {
        const difficulty = button.dataset.difficulty;
        if (isSpotDifficulty(difficulty)) {
          this.battleDifficulty = difficulty;
          storeDifficulty(difficulty);
          this.render();
        }
        break;
      }
      case 'solo-play': {
        const canContinue =
          this.soloStarted &&
          this.soloScene.difficulty === this.soloDifficulty &&
          this.soloFound.size < this.soloScene.differenceCount;
        this.mode = 'solo';
        if (canContinue) this.render();
        else this.newSoloRound(1);
        break;
      }
      case 'zoom-in':
        this.applyZoom(1.4);
        break;
      case 'zoom-out':
        this.applyZoom(1 / 1.4);
        break;
      case 'zoom-reset':
        this.resetZoom();
        this.updateZoomDom();
        break;
      case 'open-profile':
        this.deps.openProfile();
        break;
      case 'solo-hint':
        this.soloHint();
        break;
      case 'solo-new':
        this.newSoloRound(this.soloRound);
        break;
      case 'solo-next':
        this.newSoloRound(this.soloRound + 1);
        break;
      case 'solo-home':
        this.deps.goHome();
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
        this.resetZoom();
        this.mode = 'menu';
        this.render();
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
    const url = spotShareUrl(window.location.href, code);
    const shareData = {
      title: 'Βρες τη Διαφορά — Μάχη',
      text: `Μπες στη μάχη «Βρες τη Διαφορά»! Κωδικός: ${code}`,
      url,
    };
    if (navigator.share) {
      await navigator.share(shareData).catch(() => undefined);
    } else {
      await this.copyText(url, '🔗 Ο σύνδεσμος αντιγράφηκε.');
    }
  }

  // ----------------------------------------------------------------- solo

  private newSoloRound(round: number): void {
    this.soloRound = round;
    this.soloSeed = Math.floor(Math.random() * 2147483647);
    this.soloScene = createSpotScene(this.soloSeed, round, this.soloDifficulty);
    this.soloStarted = true;
    this.mode = 'solo';
    this.soloFound = new Set();
    this.soloHintIndex = null;
    this.wrongMark = null;
    this.lastFound = null;
    this.clearPendingMiss();
    this.resetZoom();
    this.soloMistakes = 0;
    this.soloHintsUsed = 0;
    this.soloStartedAt = Date.now();
    this.soloElapsedMs = 0;
    this.soloCardVisible = false;
    if (this.soloCardTimer !== null) {
      window.clearTimeout(this.soloCardTimer);
      this.soloCardTimer = null;
    }
    this.render();
  }

  private soloHint(): void {
    const missing = this.soloScene.differences.find(
      (difference) => !this.soloFound.has(difference.index),
    );
    if (!missing) return;
    this.soloHintsUsed += 1;
    this.deps.play('hint');
    this.resetZoom();
    this.soloHintIndex = missing.index;
    this.render();
    if (this.soloHintTimer !== null) window.clearTimeout(this.soloHintTimer);
    this.soloHintTimer = window.setTimeout(() => {
      this.soloHintIndex = null;
      if (this.mode === 'solo') this.render();
    }, 1800);
  }

  /** Red ✕ at the wrong tap point (scene coordinates, so it zooms too). */
  private markWrong(panel: 'A' | 'B', x: number, y: number): void {
    this.wrongMark = { panel, x, y };
    this.render();
    if (this.wrongTimer !== null) window.clearTimeout(this.wrongTimer);
    this.wrongTimer = window.setTimeout(() => {
      this.wrongMark = null;
      this.wrongTimer = null;
      if (this.visible) this.render();
    }, 650);
  }

  // ------------------------------------------------------ zoom / gestures

  private resetZoom(): void {
    this.view = { ...IDENTITY_VIEW };
  }

  private clampSpotView(view: CanvasView): CanvasView {
    const scale = Math.min(SPOT_MAX_ZOOM, Math.max(1, view.scale));
    const lo = 1 - scale;
    return {
      scale,
      tx: Math.min(0, Math.max(lo, view.tx)),
      ty: Math.min(0, Math.max(lo, view.ty)),
    };
  }

  /** Apply the view to both panel scenes + zoom label without re-render. */
  private updateZoomDom(): void {
    const transform = `translate(${(this.view.tx * 100).toFixed(3)}%,${(this.view.ty * 100).toFixed(3)}%) scale(${this.view.scale.toFixed(4)})`;
    for (const el of this.root.querySelectorAll<HTMLElement>('[data-spot-scene]')) {
      el.style.transform = transform;
    }
    const panels = this.root.querySelector('.spot-panels');
    panels?.classList.toggle('zoomed', this.view.scale > 1);
    const label = this.root.querySelector('[data-spot-zoom-label]');
    if (label) label.textContent = `${Math.round(this.view.scale * 100)}%`;
  }

  private applyZoom(factor: number, focalX = 0.5, focalY = 0.5): void {
    const capped = Math.min(factor, SPOT_MAX_ZOOM / this.view.scale);
    this.view = this.clampSpotView(zoomAt(this.view, focalX, focalY, capped));
    this.updateZoomDom();
  }

  private clearPendingMiss(): void {
    if (this.pendingMiss) {
      window.clearTimeout(this.pendingMiss.timer);
      this.pendingMiss = null;
    }
  }

  private panelOf(event: PointerEvent | WheelEvent): HTMLElement | null {
    return (event.target as HTMLElement).closest<HTMLElement>('[data-spot-panel]');
  }

  private onPointerDown(event: PointerEvent): void {
    const panel = this.panelOf(event);
    if (!panel) return;
    event.preventDefault();
    try {
      panel.setPointerCapture(event.pointerId);
    } catch {
      // Capture is a nicety; gestures still work without it.
    }
    this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY, panel });
    if (this.pointers.size === 1) {
      this.gesture = {
        startX: event.clientX,
        startY: event.clientY,
        lastX: event.clientX,
        lastY: event.clientY,
        startAt: Date.now(),
        dragged: false,
        pinchDist: 0,
        pinchMidX: event.clientX,
        pinchMidY: event.clientY,
      };
    } else if (this.pointers.size === 2 && this.gesture) {
      const pts = [...this.pointers.values()];
      const a = pts[0] as { x: number; y: number };
      const b = pts[1] as { x: number; y: number };
      this.gesture.pinchDist = Math.hypot(a.x - b.x, a.y - b.y);
      this.gesture.pinchMidX = (a.x + b.x) / 2;
      this.gesture.pinchMidY = (a.y + b.y) / 2;
      this.gesture.dragged = true; // a pinch is never a tap
      this.clearPendingMiss();
    }
  }

  private onPointerMove(event: PointerEvent): void {
    const track = this.pointers.get(event.pointerId);
    const gesture = this.gesture;
    if (!track || !gesture) return;
    const rect = track.panel.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    track.x = event.clientX;
    track.y = event.clientY;

    if (this.pointers.size >= 2) {
      const pts = [...this.pointers.values()];
      const a = pts[0] as { x: number; y: number };
      const b = pts[1] as { x: number; y: number };
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      const midX = (a.x + b.x) / 2;
      const midY = (a.y + b.y) / 2;
      if (gesture.pinchDist > 0 && dist > 0) {
        const focalX = (midX - rect.left) / rect.width;
        const focalY = (midY - rect.top) / rect.height;
        this.applyZoom(dist / gesture.pinchDist, focalX, focalY);
        this.view = this.clampSpotView(
          panBy(
            this.view,
            (midX - gesture.pinchMidX) / rect.width,
            (midY - gesture.pinchMidY) / rect.height,
          ),
        );
        this.updateZoomDom();
      }
      gesture.pinchDist = dist;
      gesture.pinchMidX = midX;
      gesture.pinchMidY = midY;
      return;
    }

    const dx = event.clientX - gesture.lastX;
    const dy = event.clientY - gesture.lastY;
    gesture.lastX = event.clientX;
    gesture.lastY = event.clientY;
    if (
      Math.hypot(event.clientX - gesture.startX, event.clientY - gesture.startY) > 10
    ) {
      gesture.dragged = true;
    }
    if (gesture.dragged && this.view.scale > 1) {
      this.view = this.clampSpotView(panBy(this.view, dx / rect.width, dy / rect.height));
      this.updateZoomDom();
    }
  }

  private onPointerUp(event: PointerEvent): void {
    const track = this.pointers.get(event.pointerId);
    const gesture = this.gesture;
    this.pointers.delete(event.pointerId);
    if (!track || !gesture) return;
    if (this.pointers.size === 1) {
      // Pinch -> one finger left: restart pan tracking from it, no jump,
      // and the remaining finger cannot become a tap.
      const remaining = [...this.pointers.values()][0] as { x: number; y: number };
      gesture.startX = remaining.x;
      gesture.startY = remaining.y;
      gesture.lastX = remaining.x;
      gesture.lastY = remaining.y;
      gesture.dragged = true;
      gesture.pinchDist = 0;
      return;
    }
    if (this.pointers.size > 0) return;
    this.gesture = null;
    if (gesture.dragged || Date.now() - gesture.startAt > 600) return;
    this.handlePanelTap(track.panel, event.clientX, event.clientY);
  }

  private onPointerCancel(event: PointerEvent): void {
    this.pointers.delete(event.pointerId);
    if (this.pointers.size === 0) this.gesture = null;
  }

  private onWheel(event: WheelEvent): void {
    const panel = this.panelOf(event);
    if (!panel) return;
    event.preventDefault();
    const rect = panel.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    this.applyZoom(
      event.deltaY < 0 ? 1.15 : 1 / 1.15,
      (event.clientX - rect.left) / rect.width,
      (event.clientY - rect.top) / rect.height,
    );
  }

  /** Would this tap hit an unfound difference? null = not playable now
   * (locked/complete/already found), so no double-tap delay is needed. */
  private peekHit(panel: 'A' | 'B', x: number, y: number): boolean | null {
    if (this.mode === 'solo') {
      if (Date.now() < this.soloLockUntil) return null;
      if (this.soloFound.size >= this.soloScene.differenceCount) return null;
      if (hitDifference(this.soloScene, panel, x, y, this.soloFound) !== null) return true;
      const already = hitDifference(this.soloScene, panel, x, y, new Set());
      return already !== null && this.soloFound.has(already) ? null : false;
    }
    if (this.mode === 'battle') {
      const session = this.session;
      if (!session?.state || !session.scene || !session.unlocked) return null;
      if (Date.now() < session.wrongLockUntil || session.pendingClaim !== null) return null;
      const foundSet = new Set(
        claimsForRound(session.state.claims, session.state.battle.currentRound).keys(),
      );
      if (hitDifference(session.scene, panel, x, y, foundSet) !== null) return true;
      const already = hitDifference(session.scene, panel, x, y, new Set());
      return already !== null && foundSet.has(already) ? null : false;
    }
    return null;
  }

  private handlePanelTap(panelEl: HTMLElement, clientX: number, clientY: number): void {
    const rect = panelEl.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    // Screen fraction -> scene fraction through the zoom/pan view, so
    // taps land on the same difference at any zoom, in both panels.
    const [bx, by] = screenToBoard(
      this.view,
      (clientX - rect.left) / rect.width,
      (clientY - rect.top) / rect.height,
    );
    const x = bx * 100;
    const y = by * 100;
    if (x < 0 || x > 100 || y < 0 || y > 100) return;
    const panel = panelEl.dataset.spotPanel as 'A' | 'B';

    const hit = this.peekHit(panel, x, y);
    if (hit === false && this.view.scale > 1) {
      // A miss while zoomed might be the first half of a double-tap
      // reset: hold the penalty briefly. A second nearby tap resets
      // the zoom instead of counting as a mistake.
      const pending = this.pendingMiss;
      if (
        pending &&
        Math.hypot(clientX - pending.clientX, clientY - pending.clientY) < 48
      ) {
        this.clearPendingMiss();
        this.resetZoom();
        this.updateZoomDom();
        return;
      }
      this.clearPendingMiss();
      const timer = window.setTimeout(() => {
        this.pendingMiss = null;
        this.dispatchTap(panel, x, y);
      }, 300);
      this.pendingMiss = { panel, x, y, clientX, clientY, timer };
      return;
    }
    this.clearPendingMiss();
    this.dispatchTap(panel, x, y);
  }

  private dispatchTap(panel: 'A' | 'B', x: number, y: number): void {
    if (this.mode === 'solo') this.soloTap(panel, x, y);
    else if (this.mode === 'battle') void this.battleTap(panel, x, y);
  }

  private soloTap(panel: 'A' | 'B', x: number, y: number): void {
    if (Date.now() < this.soloLockUntil) return;
    if (this.soloFound.size >= this.soloScene.differenceCount) return;
    const index = hitDifference(this.soloScene, panel, x, y, this.soloFound);
    if (index === null) {
      // Tapping an already-found difference is not a mistake.
      const already = hitDifference(this.soloScene, panel, x, y, new Set());
      if (already !== null && this.soloFound.has(already)) return;
      this.soloMistakes += 1;
      this.soloLockUntil = Date.now() + WRONG_LOCK_SOLO_MS;
      this.deps.play('invalid');
      this.deps.vibrate(25);
      this.markWrong(panel, x, y);
      return;
    }
    this.soloFound.add(index);
    this.lastFound = { index, at: Date.now() };
    this.soloHintIndex = null;
    this.soloScore += 20;
    this.deps.play('match');
    this.deps.vibrate(45);
    if (this.soloFound.size >= this.soloScene.differenceCount) {
      this.soloScore += 50;
      this.soloElapsedMs = Date.now() - this.soloStartedAt;
      const profileId = this.deps.getProfile()?.id ?? null;
      saveSpotBest(
        profileId,
        this.soloDifficulty,
        mergeSpotBest(loadSpotBest(profileId, this.soloDifficulty), {
          elapsedMs: this.soloElapsedMs,
          mistakes: this.soloMistakes,
        }),
      );
      this.deps.play('win');
      this.deps.vibrate([60, 40, 60, 40, 120]);
      if (this.soloCardTimer !== null) window.clearTimeout(this.soloCardTimer);
      this.soloCardTimer = window.setTimeout(() => {
        this.soloCardTimer = null;
        this.soloCardVisible = true;
        if (this.mode === 'solo') this.render();
      }, 700);
    }
    this.render();
  }

  // --------------------------------------------------------------- battle

  private async createBattle(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.menuError = '';
    this.render();
    try {
      const state = await createSpotBattle(
        spotDifficultyConfig(this.battleDifficulty).differences,
      );
      this.enterBattle(state);
    } catch (error) {
      this.menuError = friendlyError(error);
      this.render();
    } finally {
      this.busy = false;
      this.render();
    }
  }

  /** Join a battle by its 6-character code (menu form / share link). */
  async joinWithCode(code: string): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.menuError = '';
    this.render();
    try {
      const state = await joinSpotBattle(code);
      setPendingSpotCode(null);
      this.enterBattle(state);
    } catch (error) {
      this.menuError = friendlyError(error);
      this.render();
    } finally {
      this.busy = false;
      this.render();
    }
  }

  private async resumeBattle(): Promise<void> {
    const active = activeSpotRef();
    const profile = this.deps.getProfile();
    if (!active || !profile || this.busy) return;
    this.busy = true;
    try {
      const state = await fetchSpotBattleState(active.battleId, profile.familyId);
      if (!state || ['finished', 'cancelled', 'expired'].includes(state.battle.status)) {
        setActiveSpotRef(null);
        this.menuError = 'Η μάχη δεν είναι πια ενεργή.';
        this.render();
        return;
      }
      this.enterBattle(state);
    } catch (error) {
      this.menuError = friendlyError(error);
      this.render();
    } finally {
      this.busy = false;
      this.render();
    }
  }

  private enterBattle(state: SpotBattleState): void {
    this.cleanupSession();
    const session: SpotSession = {
      battleId: state.battle.id,
      state,
      unsubscribe: subscribeSpotBattle(state.battle.id, () => void this.refreshBattle()),
      pollTimer: window.setInterval(() => void this.refreshBattle(), 2500),
      countdownTimer: null,
      sceneKey: '',
      scene: null,
      unlocked: false,
      wrongLockUntil: 0,
      pendingClaim: null,
      notifiedClaims: new Set(
        state.claims.map((claim) => `${claim.round}:${claim.differenceIndex}`),
      ),
      resultShown: state.battle.status === 'finished',
    };
    this.session = session;
    this.mode = 'battle';
    this.menuError = '';
    const profile = this.deps.getProfile();
    if (profile) {
      setActiveSpotRef({
        battleId: state.battle.id,
        code: state.battle.code,
        profileId: profile.id,
      });
    }
    this.handleState(state);
    this.render();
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
    let state: SpotBattleState | null;
    try {
      state = await fetchSpotBattleState(session.battleId, profile.familyId);
    } catch {
      return; // Polling/realtime will retry.
    }
    if (this.session !== session) return;
    if (!state) {
      setActiveSpotRef(null);
      this.cleanupSession();
      this.mode = 'menu';
      this.deps.toast('Η μάχη δεν βρέθηκε.');
      this.render();
      return;
    }
    this.handleState(state);
    this.render();
  }

  private handleState(state: SpotBattleState): void {
    const session = this.session;
    const profile = this.deps.getProfile();
    if (!session || !profile) return;
    session.state = state;
    const { battle, players, claims } = state;
    setActiveSpotRef({ battleId: battle.id, code: battle.code, profileId: profile.id });

    if (battle.status === 'cancelled' || battle.status === 'expired') {
      setActiveSpotRef(null);
      this.cleanupSession();
      this.mode = 'menu';
      this.deps.toast(battle.status === 'expired' ? 'Η μάχη έληξε.' : 'Η μάχη ακυρώθηκε.');
      return;
    }

    // Scene for the current round (same seed on every device).
    if (battle.status === 'countdown' || battle.status === 'playing' || battle.status === 'finished') {
      const key = `${battle.id}:${battle.currentRound}`;
      if (session.sceneKey !== key) {
        const seed = battle.seeds[battle.currentRound - 1] ?? 0;
        session.scene = createSpotScene(
          seed,
          battle.currentRound,
          spotDifficultyForCount(battle.differenceCount),
        );
        session.sceneKey = key;
        session.unlocked = false;
        this.resetZoom();
        this.clearPendingMiss();
        this.wrongMark = null;
        this.lastFound = null;
        if (battle.currentRound > 1 && battle.status === 'playing') {
          this.deps.toast(`🎉 Γύρος ${battle.currentRound}!`);
          this.deps.play('themeChange');
        }
      }
    }

    if (battle.status === 'countdown' || battle.status === 'playing') {
      const startAt = battle.status === 'countdown' ? battle.startsAt : battle.roundStartsAt;
      const remaining = countdownSeconds(startAt, Date.now());
      if (remaining === null || remaining <= 0) {
        // The server row may stay in 'countdown' until the first claim, so
        // an elapsed countdown must unlock on every refresh.
        const firstUnlock = !session.unlocked;
        session.unlocked = true;
        if (firstUnlock) {
          this.deps.toast('🔍 Ξεκίνα!');
          this.deps.play('match');
        }
      } else {
        session.unlocked = false;
        this.startCountdownTicker();
      }
    }

    // Announce differences claimed by others.
    const byId = new Map(players.map((player) => [player.profileId, player]));
    for (const claim of claims) {
      const key = `${claim.round}:${claim.differenceIndex}`;
      if (session.notifiedClaims.has(key)) continue;
      session.notifiedClaims.add(key);
      if (claim.round === battle.currentRound) {
        this.lastFound = { index: claim.differenceIndex, at: Date.now() };
      }
      if (claim.profileId !== profile.id && battle.status === 'playing') {
        const claimer = byId.get(claim.profileId);
        this.deps.toast(
          `${claimer?.avatar ?? '⭐'} Ο/Η ${claimer?.displayName ?? 'παίκτης'} βρήκε μία!`,
        );
        this.deps.play('pick');
      }
    }

    if (battle.status === 'finished') {
      setActiveSpotRef(null);
      if (!session.resultShown) {
        session.resultShown = true;
        const ranked = rankSpotPlayers(players);
        const myRank = ranked.find((player) => player.profileId === profile.id)?.rank;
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
      const startAt = battle.status === 'countdown' ? battle.startsAt : battle.roundStartsAt;
      const remaining = countdownSeconds(startAt, Date.now());
      if (remaining === null || remaining <= 0) {
        if (current.countdownTimer !== null) {
          window.clearInterval(current.countdownTimer);
          current.countdownTimer = null;
        }
        const firstUnlock = !current.unlocked;
        current.unlocked = true;
        if (firstUnlock) {
          this.deps.toast('🔍 Ξεκίνα!');
          this.deps.play('match');
        }
        this.render();
        void this.refreshBattle();
        return;
      }
      const el = this.root.querySelector('[data-spot-countdown]');
      if (el) el.textContent = String(Math.ceil(remaining));
    };
    session.countdownTimer = window.setInterval(tick, 250);
    tick();
  }

  private async battleTap(panel: 'A' | 'B', x: number, y: number): Promise<void> {
    const session = this.session;
    const profile = this.deps.getProfile();
    if (!session?.state || !session.scene || !profile) return;
    const { battle, claims } = session.state;
    if (battle.status !== 'playing' && battle.status !== 'countdown') return;
    if (!session.unlocked) return;
    if (Date.now() < session.wrongLockUntil) return;
    if (session.pendingClaim !== null) return;

    const roundClaims = claimsForRound(claims, battle.currentRound);
    const foundSet = new Set(roundClaims.keys());
    const index = hitDifference(session.scene, panel, x, y, foundSet);
    if (index === null) {
      const already = hitDifference(session.scene, panel, x, y, new Set());
      if (already !== null && foundSet.has(already)) {
        const claimerId = roundClaims.get(already);
        const claimer = session.state.players.find(
          (player) => player.profileId === claimerId,
        );
        this.deps.toast(
          claimerId === profile.id
            ? '⭐ Αυτή την βρήκες εσύ!'
            : `${claimer?.avatar ?? '⭐'} Αυτή την πήρε ο/η ${claimer?.displayName ?? 'άλλος'}!`,
        );
        return;
      }
      session.wrongLockUntil = Date.now() + WRONG_LOCK_BATTLE_MS;
      this.deps.play('invalid');
      this.deps.vibrate(25);
      this.markWrong(panel, x, y);
      return;
    }

    session.pendingClaim = index;
    try {
      const result = await claimSpotDifference(battle.id, battle.currentRound, index);
      if (this.session !== session) return;
      session.pendingClaim = null;
      if (result.claimed) {
        this.deps.play('match');
        this.deps.vibrate(45);
        this.deps.toast('⭐ Την βρήκες!');
      } else {
        this.deps.toast('🏃 Σε πρόλαβαν!');
      }
      // Merge names/avatars we already know; claim state rows are bare.
      const known = new Map(
        (session.state?.players ?? []).map((player) => [player.profileId, player]),
      );
      for (const player of result.state.players) {
        const previous = known.get(player.profileId);
        if (previous?.displayName && !player.displayName) {
          player.displayName = previous.displayName;
          if (previous.avatar) player.avatar = previous.avatar;
        }
      }
      this.handleState(result.state);
      this.render();
    } catch (error) {
      session.pendingClaim = null;
      // A claim that loses the race for the very last difference arrives
      // after finalization and errors instead of returning state; refetch
      // and only surface the error if the battle is still running.
      await this.refreshBattle();
      if (this.session?.state?.battle.status === 'playing') {
        this.menuError = friendlyError(error);
        this.render();
      }
    }
  }

  private async toggleReady(): Promise<void> {
    const session = this.session;
    const profile = this.deps.getProfile();
    if (!session?.state || !profile || this.busy) return;
    const me = session.state.players.find((player) => player.profileId === profile.id);
    this.busy = true;
    try {
      const state = await setSpotReady(session.battleId, !(me?.ready ?? false));
      this.mergeKnownPlayers(state);
      this.handleState(state);
    } catch (error) {
      this.menuError = friendlyError(error);
    } finally {
      this.busy = false;
      this.render();
    }
  }

  private mergeKnownPlayers(state: SpotBattleState): void {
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
      await leaveSpotBattle(session.battleId);
    } catch {
      // Leaving locally regardless; the server expires stale battles.
    } finally {
      this.busy = false;
    }
    setActiveSpotRef(null);
    this.cleanupSession();
    this.mode = 'menu';
    this.render();
  }

  private async rematch(): Promise<void> {
    const session = this.session;
    if (!session || this.busy) return;
    this.busy = true;
    try {
      const state = await rematchSpotBattle(session.battleId);
      this.busy = false;
      this.enterBattle(state);
    } catch (error) {
      this.menuError = friendlyError(error);
      this.busy = false;
      this.render();
    }
  }
}

/** Wires the join-by-code form (submit is not a click on a button). */
export function bindSpotJoinForm(root: HTMLElement, game: SpotGame): void {
  root.addEventListener('submit', (event) => {
    const form = (event.target as HTMLElement).closest('[data-spot-join-form]');
    if (!form) return;
    event.preventDefault();
    const code = normalizeCode(
      String(new FormData(form as HTMLFormElement).get('code') ?? ''),
    );
    if (code) void game.joinWithCode(code);
  });
}
