import type { SoundEffect } from '../audio';
import { stopSpeaking } from '../speech';
import { endCardHtml, spotStars } from '../endCard';
import { emptySpotBest, mergeSpotBest, type SpotBest } from '../gameHome';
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
  SPOT_DIFFERENCES,
  createSpotScene,
  hitDifference,
  rankSpotPlayers,
  type SpotScene,
} from './scene';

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

type SpotMode = 'solo' | 'menu' | 'battle';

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

/** Solo bests per profile on this device (guest included). */
export function loadSpotBest(profileId: string | null): SpotBest {
  try {
    const raw = localStorage.getItem(BEST_KEY);
    if (!raw) return emptySpotBest();
    const all = JSON.parse(raw) as Record<string, Partial<SpotBest>>;
    const entry = all[profileId ?? 'guest'];
    if (!entry) return emptySpotBest();
    return { ...emptySpotBest(), ...entry };
  } catch {
    return emptySpotBest();
  }
}

function saveSpotBest(profileId: string | null, best: SpotBest): void {
  try {
    const raw = localStorage.getItem(BEST_KEY);
    const all = raw ? (JSON.parse(raw) as Record<string, SpotBest>) : {};
    all[profileId ?? 'guest'] = best;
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
  private soloRound = 1;
  private soloSeed = Math.floor(Math.random() * 2147483647);
  private soloScene: SpotScene = createSpotScene(this.soloSeed, this.soloRound);
  private soloFound = new Set<number>();
  private soloScore = 0;
  private soloLockUntil = 0;
  private soloHintIndex: number | null = null;
  private soloHintTimer: number | null = null;
  private shakePanel: 'A' | 'B' | null = null;
  private shakeTimer: number | null = null;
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
    this.render();
  }

  get battleActive(): boolean {
    const status = this.session?.state?.battle.status;
    return status === 'countdown' || status === 'playing';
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
      this.profileWatchTimer = window.setInterval(() => this.watchProfile(), 1000);
    }
    void this.maybeAutoJoin();
    this.render();
  }

  hide(): void {
    this.visible = false;
    stopSpeaking();
    if (this.soloHiddenAt === null && this.soloFound.size < SPOT_DIFFERENCES) {
      this.soloHiddenAt = Date.now();
    }
    if (this.profileWatchTimer !== null) {
      window.clearInterval(this.profileWatchTimer);
      this.profileWatchTimer = null;
    }
  }

  /** A ?spot=CODE link was opened: remember it and try to join. */
  /** From the game home page: straight into solo play. */
  openSolo(): void {
    if (this.battleActive) {
      this.deps.toast('⚔️ Τελείωσε πρώτα τη μάχη!');
      return;
    }
    this.mode = 'solo';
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
    if (this.mode === 'solo') body = this.soloHtml();
    else if (this.mode === 'menu') body = this.menuHtml(profile);
    else body = this.battleHtml(profile);
    // Menu/lobby/result may scroll; during play everything is fixed-height
    // and the panels flex to fill the rest, so no scrolling mid-game.
    const scrollable =
      this.mode === 'menu' ||
      (this.mode === 'battle' &&
        this.session?.state?.battle.status !== 'countdown' &&
        this.session?.state?.battle.status !== 'playing');
    this.root.classList.toggle('spot-scroll', scrollable);
    this.root.innerHTML = body;
  }

  private starsHtml(found: number): string {
    const stars = Array.from({ length: SPOT_DIFFERENCES }, (_, i) =>
      i < found ? '⭐' : '☆',
    ).join(' ');
    return `<span class="spot-stars" aria-label="Βρέθηκαν ${found} από ${SPOT_DIFFERENCES}">${stars}</span>`;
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

  private panelHtml(
    scene: SpotScene,
    panel: 'A' | 'B',
    found: Map<number, { color: string; badge: string }>,
    hintIndex: number | null,
  ): string {
    const objects = panel === 'A' ? scene.objectsA : scene.objectsB;
    const objectHtml = objects
      .map(
        (object) =>
          `<span class="spot-object" aria-hidden="true"
            style="left:${object.x}%;top:${object.y}%;font-size:${object.size}cqw">${object.emoji}</span>`,
      )
      .join('');
    const circleHtml = scene.differences
      .filter((difference) => found.has(difference.index))
      .map((difference) => {
        const mark = found.get(difference.index) as { color: string; badge: string };
        const x = panel === 'A' ? difference.xA : difference.xB;
        const y = panel === 'A' ? difference.yA : difference.yB;
        return `<span class="spot-circle" aria-hidden="true"
          style="left:${x}%;top:${y}%;border-color:${mark.color}">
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
    const shake = this.shakePanel === panel ? ' shake' : '';
    return `<div class="spot-panel spot-theme-${escapeHtml(scene.themeId)}${shake}"
      data-spot-panel="${panel}" role="button" tabindex="0"
      aria-label="Εικόνα ${panel === 'A' ? '1' : '2'}: πάτα εκεί που βλέπεις διαφορά">
      ${objectHtml}${circleHtml}${hint}
    </div>`;
  }

  private panelsHtml(
    scene: SpotScene,
    found: Map<number, { color: string; badge: string }>,
    hintIndex: number | null,
  ): string {
    return `<div class="spot-panels">
      ${this.panelHtml(scene, 'A', found, hintIndex)}
      ${this.panelHtml(scene, 'B', found, hintIndex)}
    </div>`;
  }

  private soloHtml(): string {
    const found = new Map<number, { color: string; badge: string }>();
    for (const index of this.soloFound) {
      found.set(index, { color: SLOT_COLORS[0] as string, badge: '⭐' });
    }
    const complete = this.soloFound.size >= SPOT_DIFFERENCES;
    return `
      <div class="spot-toolbar">
        <span class="spot-round" aria-label="Γύρος ${this.soloRound}">${this.soloScene.themeIcon} ${this.soloRound}</span>
        ${this.starsHtml(this.soloFound.size)}
        <span class="spot-score">🏆 ${this.soloScore}</span>
        ${this.modeChipsHtml()}
        ${
          complete
            ? `<button type="button" class="spot-icon-btn primary" data-spot-action="solo-next"
                 aria-label="Επόμενος γύρος" title="Επόμενος γύρος">▶️</button>`
            : `<button type="button" class="spot-icon-btn" data-spot-action="solo-hint"
                 aria-label="Βοήθεια" title="Βοήθεια">💡</button>
               <button type="button" class="spot-icon-btn" data-spot-action="solo-new"
                 aria-label="Άλλη εικόνα" title="Άλλη εικόνα">🔀</button>`
        }
      </div>
      <div class="spot-stage">
        ${this.panelsHtml(this.soloScene, found, this.soloHintIndex)}
      </div>
      ${complete && this.soloCardVisible ? this.soloEndCardHtml() : ''}`;
  }

  private soloEndCardHtml(): string {
    const totalSeconds = Math.floor(this.soloElapsedMs / 1000);
    const time = `${Math.floor(totalSeconds / 60)}:${String(totalSeconds % 60).padStart(2, '0')}`;
    return endCardHtml({
      title: '🎉 Μπράβο!',
      stars: spotStars(this.soloMistakes, this.soloHintsUsed),
      stats: [
        `Βρήκες και τις <strong>${SPOT_DIFFERENCES}</strong> διαφορές!`,
        `⏱️ Χρόνος <strong>${time}</strong> · ❌ Λάθη <strong>${this.soloMistakes}</strong>${this.soloHintsUsed > 0 ? ` · 💡 Βοήθειες <strong>${this.soloHintsUsed}</strong>` : ''}`,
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
          <span class="spot-round" aria-label="Γύρος ${battle.currentRound} από ${SPOT_ROUNDS}">${scene ? `${scene.themeIcon} ` : ''}${battle.currentRound}/${SPOT_ROUNDS}</span>
          ${this.starsHtml(roundClaims.size)}
          ${this.modeChipsHtml()}
          <button type="button" class="spot-icon-btn" data-spot-action="leave"
            aria-label="Αποχώρηση" title="Αποχώρηση">🚪</button>
        </div>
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
        ? `<div class="spot-stage">${this.panelsHtml(session.scene, found, null)}${bottom}</div>`
        : bottom;
    return `${top}${sceneHtml}
      ${this.menuError ? `<p class="spot-error" role="alert">${escapeHtml(this.menuError)}</p>` : ''}`;
  }

  // -------------------------------------------------------------- actions

  private onClick(event: Event): void {
    const target = event.target as HTMLElement;
    const panel = target.closest<HTMLElement>('[data-spot-panel]');
    if (panel) {
      this.onPanelTap(panel, event as MouseEvent);
      return;
    }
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
        this.mode = 'solo';
        this.render();
        break;
      case 'mode-battle':
        this.mode = this.session ? 'battle' : 'menu';
        this.render();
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
    this.soloScene = createSpotScene(this.soloSeed, round);
    this.soloFound = new Set();
    this.soloHintIndex = null;
    this.shakePanel = null;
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
    this.soloHintIndex = missing.index;
    this.render();
    if (this.soloHintTimer !== null) window.clearTimeout(this.soloHintTimer);
    this.soloHintTimer = window.setTimeout(() => {
      this.soloHintIndex = null;
      if (this.mode === 'solo') this.render();
    }, 1800);
  }

  private shake(panel: 'A' | 'B'): void {
    this.shakePanel = panel;
    this.render();
    if (this.shakeTimer !== null) window.clearTimeout(this.shakeTimer);
    this.shakeTimer = window.setTimeout(() => {
      this.shakePanel = null;
      this.render();
    }, 450);
  }

  private onPanelTap(panelEl: HTMLElement, event: MouseEvent): void {
    const rect = panelEl.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    const x = ((event.clientX - rect.left) / rect.width) * 100;
    const y = ((event.clientY - rect.top) / rect.height) * 100;
    const panel = panelEl.dataset.spotPanel as 'A' | 'B';
    if (this.mode === 'solo') this.soloTap(panel, x, y);
    else if (this.mode === 'battle') void this.battleTap(panel, x, y);
  }

  private soloTap(panel: 'A' | 'B', x: number, y: number): void {
    if (Date.now() < this.soloLockUntil) return;
    if (this.soloFound.size >= SPOT_DIFFERENCES) return;
    const index = hitDifference(this.soloScene, panel, x, y, this.soloFound);
    if (index === null) {
      // Tapping an already-found difference is not a mistake.
      const already = hitDifference(this.soloScene, panel, x, y, new Set());
      if (already !== null && this.soloFound.has(already)) return;
      this.soloMistakes += 1;
      this.soloLockUntil = Date.now() + WRONG_LOCK_SOLO_MS;
      this.deps.play('invalid');
      this.deps.vibrate(25);
      this.shake(panel);
      return;
    }
    this.soloFound.add(index);
    this.soloHintIndex = null;
    this.soloScore += 20;
    this.deps.play('match');
    this.deps.vibrate(45);
    if (this.soloFound.size >= SPOT_DIFFERENCES) {
      this.soloScore += 50;
      this.soloElapsedMs = Date.now() - this.soloStartedAt;
      const profileId = this.deps.getProfile()?.id ?? null;
      saveSpotBest(
        profileId,
        mergeSpotBest(loadSpotBest(profileId), {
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
      const state = await createSpotBattle();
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
        session.scene = createSpotScene(seed, battle.currentRound);
        session.sceneKey = key;
        session.unlocked = false;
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
      this.shake(panel);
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
