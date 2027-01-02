import { defaultProgress, type Progress } from '../storage';
import {
  activeBattleRef,
  cachedProfile,
  createFamilyProfile,
  createFamily,
  currentProfile,
  fetchFamilyProfiles,
  forgetFamilyCode,
  listProfilesForCode,
  loginWithPin,
  pendingBattleCode,
  regenerateFamilyCode,
  rememberedFamilyCode,
  resetChildPin,
  setActiveBattleRef,
  setPendingBattleCode,
  signOut,
} from './auth';
import {
  createBattle,
  failBattle,
  fetchBattleState,
  finishBattle,
  joinBattle,
  leaveBattle,
  rematchBattle,
  setBattleReady,
  subscribeBattle,
  updateBattleProgress,
} from './battle';
import {
  BACKUP_MAX_BYTES,
  BackupError,
  backupFilename,
  backupSummary,
  mergeBackupProgress,
  parseBackup,
  serializeBackup,
  type BackupProfile,
  type ProgressBackup,
} from './backup';
import { friendlyError, getSupabase, isCloudConfigured } from './client';
import {
  AVATARS,
  MAX_BATTLE_PLAYERS,
  activePlayers,
  battleOutcome,
  battleProgressRatio,
  battleShareUrl,
  cloudRowToProgress,
  countdownSeconds,
  escapeHtml,
  formatDuration,
  isResolved,
  isValidDisplayName,
  isValidPin,
  medalForRank,
  meOf,
  normalizeCode,
  opponentsOf,
  rankPlayers,
  sanitizeDisplayName,
} from './helpers';
import {
  GAME_SCORE_GAMES,
  difficultyLabel,
  fetchGameLeaderboard,
  gameScoreMeta,
  type GameLeaderboardRow,
  type GameScoreGame,
  type GameScoreSubmission,
} from './gameScores';
import {
  claimGuestProgress,
  guestProgressClaimed,
  loadGuestSnapshot,
  loadProfileSnapshot,
  saveGuestSnapshot,
  saveProfileSnapshot,
} from './localProgress';
import {
  flushSyncQueue,
  pendingSyncCount,
  queueProgressSync,
  recordGameScore,
  recordSoloWin,
  syncOnLogin,
  type LoginSyncResult,
  type SoloWinEvent,
} from './sync';
import {
  ProfileGeneration,
  SingleFlight,
  completeGuardedSync,
} from './syncGuard';
import type { Battle, BattlePlayer, BattleState, Profile } from './types';

export interface BattleSnapshot {
  score: number;
  moves: number;
  tilesCleared: number;
  tilesRemaining: number;
}

export interface BattleBarOpponent {
  label: string;
  ratio: number;
  remaining: number | null;
  score: number | null;
  statusText: string;
  rank: number | null;
}

export interface BattleBarState {
  opponents: BattleBarOpponent[];
  statusText: string;
}

export interface CloudUiDeps {
  getProgress(): Progress;
  /** Applies merged cloud progress locally (theme, level, settings). */
  applyProgress(progress: Progress): void;
  toast(message: string): void;
  /** Creates the seeded battle board and locks solo controls/boosters. */
  prepareBattle(battle: Battle): void;
  setBattleLocked(locked: boolean): void;
  setBattleBar(state: BattleBarState | null): void;
  /** Restores the solo game after leaving/finishing a battle. */
  exitBattle(): void;
  getBattleSnapshot(): BattleSnapshot | null;
  /**
   * Whether init may auto-join/resume a battle (invite link opened this
   * load). Otherwise the app lands on home and offers a resume prompt.
   */
  shouldAutoResumeBattle?: () => boolean;
}

const ROLE_LABEL: Record<Profile['role'], string> = {
  parent: 'Προφίλ γονέα',
  child: 'Προφίλ παιδιού',
};

const BATTLE_STATUS_LABEL: Record<Battle['status'], string> = {
  waiting: 'Αναμονή για παίκτες',
  countdown: 'Ετοιμάσου…',
  playing: 'Η μάχη παίζεται',
  finished: 'Η μάχη τελείωσε',
  cancelled: 'Η μάχη ακυρώθηκε',
  expired: 'Η μάχη έληξε',
};

const PLAYER_STATUS_LABEL: Record<BattlePlayer['status'], string> = {
  joined: 'Μπήκε',
  ready: 'Έτοιμος/η',
  playing: 'Παίζει',
  finished: 'Τελείωσε',
  failed: 'Δεν τα κατάφερε',
  left: 'Έφυγε',
};

interface BattleSession {
  battleId: string;
  state: BattleState | null;
  unsubscribe: () => void;
  pollTimer: number;
  reportTimer: number;
  countdownTimer: number | null;
  preparedBattleId: string | null;
  unlocked: boolean;
  localEnd: { kind: 'won' | 'lost'; snapshot: BattleSnapshot; sent: boolean } | null;
  notifiedResolved: Set<string>;
  lastReportAt: number;
  reportQueued: boolean;
  resultShown: boolean;
}

export class CloudUi {
  private profile: Profile | null = null;
  private overlay: HTMLDivElement;
  private titleEl: HTMLHeadingElement;
  private bodyEl: HTMLDivElement;
  private lastOpener: HTMLElement | null = null;
  private guestTab: 'create' | 'join' = 'join';
  private joinCode = '';
  private joinProfiles: Profile[] = [];
  private selectedJoinProfile: Profile | null = null;
  private createdFamilyCode = '';
  private familyProfiles: Profile[] = [];
  private battleSession: BattleSession | null = null;
  private battlePanelKey = '';
  private battlePanelSignature = '';
  private lastCountdownShown = -1;
  private syncTimer: number | null = null;
  private initialized = false;
  /** Bumped on every profile transition; syncs capture it at start and
   * may only apply their result while it is still current. */
  private readonly profileGeneration = new ProfileGeneration();
  private readonly syncFlight = new SingleFlight<LoginSyncResult>();

  constructor(private readonly deps: CloudUiDeps) {
    this.overlay = document.createElement('div');
    this.overlay.className = 'overlay cloud-overlay';
    this.overlay.hidden = true;
    this.overlay.innerHTML = `
      <div class="dialog cloud-dialog" role="dialog" aria-modal="true" aria-labelledby="cloudDialogTitle">
        <button type="button" class="cloud-close" id="cloudCloseBtn" aria-label="Κλείσιμο">✕</button>
        <h2 id="cloudDialogTitle"></h2>
        <div id="cloudDialogBody"></div>
      </div>`;
    document.body.appendChild(this.overlay);
    this.titleEl = this.overlay.querySelector('#cloudDialogTitle') as HTMLHeadingElement;
    this.bodyEl = this.overlay.querySelector('#cloudDialogBody') as HTMLDivElement;
    (this.overlay.querySelector('#cloudCloseBtn') as HTMLButtonElement).addEventListener(
      'click',
      () => this.closeModal(),
    );
    this.overlay.addEventListener('click', (event) => {
      if (event.target === this.overlay) this.closeModal();
    });
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && !this.overlay.hidden) this.closeModal();
    });
  }

  get currentProfile(): Profile | null {
    return this.profile;
  }

  get inBattle(): boolean {
    return this.battleSession !== null;
  }

  async init(): Promise<void> {
    this.bindTopButtons();
    this.updateProfileButton();
    if (!isCloudConfigured()) {
      this.initialized = true;
      return;
    }
    // Show the cached profile immediately; verify against the session next.
    const generation = this.profileGeneration.current();
    this.profile = cachedProfile();
    this.updateProfileButton();
    try {
      const verified = await currentProfile();
      // A sign-in/out during verification wins over the session check.
      if (!this.profileGeneration.isCurrent(generation)) {
        this.initialized = true;
        return;
      }
      this.profile = verified;
    } catch {
      // Keep the cached profile; cloud calls will report errors in Greek.
      if (!this.profileGeneration.isCurrent(generation)) {
        this.initialized = true;
        return;
      }
    }
    this.updateProfileButton();
    this.initialized = true;
    if (this.profile) {
      const snapshot = loadProfileSnapshot(this.profile.id);
      if (snapshot) this.deps.applyProgress(snapshot);
    }

    const pending = pendingBattleCode();
    if (this.profile) {
      void this.backgroundSync();
      if (pending && this.deps.shouldAutoResumeBattle?.()) {
        this.openBattle();
        void this.joinPendingBattle(pending);
        return;
      }
      const active = activeBattleRef();
      if (active && active.profileId === this.profile.id && this.deps.shouldAutoResumeBattle?.()) {
        void this.resumeActiveBattle(active.battleId);
      }
    } else if (pending && this.deps.shouldAutoResumeBattle?.()) {
      this.deps.toast('Συνδέσου με το προφίλ σου για να μπεις στη μάχη.');
      this.openProfile();
    }
  }

  /** Called by the game after local progress changes (settings/level). */
  queueProgressSoon(): void {
    if (!this.initialized) return;
    const profile = this.profile;
    if (!profile) {
      saveGuestSnapshot(this.deps.getProgress());
      return;
    }
    saveProfileSnapshot(profile.id, this.deps.getProgress());
    queueProgressSync(profile, this.deps.getProgress());
    if (this.syncTimer !== null) window.clearTimeout(this.syncTimer);
    this.syncTimer = window.setTimeout(() => {
      this.syncTimer = null;
      void this.flushQueueQuietly();
    }, 1500);
  }

  async handleSoloWin(win: SoloWinEvent): Promise<void> {
    const profile = this.profile;
    if (!profile) {
      saveGuestSnapshot(this.deps.getProgress());
      return;
    }
    saveProfileSnapshot(profile.id, this.deps.getProgress());
    try {
      await recordSoloWin(profile, this.deps.getProgress(), win);
    } catch {
      // recordSoloWin queues before flushing, so the win is not lost.
    }
  }

  /** Records a finished run for the per-game family leaderboard.
   * Guests keep local records only; signed-in profiles queue + flush. */
  handleGameScore(submission: GameScoreSubmission): void {
    const profile = this.profile;
    if (!profile) return;
    void recordGameScore(profile, submission).catch(() => {
      // recordGameScore queues before flushing, so the result is not lost.
    });
  }

  async handleOnline(): Promise<void> {
    const profile = this.profile;
    if (!profile) return;
    const sent = await this.flushQueueQuietly();
    if (sent > 0 && this.profile?.id === profile.id) {
      this.deps.toast('☁️ Η πρόοδός σου συγχρονίστηκε.');
    }
    if (this.battleSession) void this.refreshBattle();
  }

  // ------------------------------------------------------------------ top

  private bindTopButtons(): void {
    document
      .getElementById('profileBtn')
      ?.addEventListener('click', () => this.openProfile());
    document
      .getElementById('leaderboardBtn')
      ?.addEventListener('click', () => this.openLeaderboard());
  }

  private updateProfileButton(): void {
    const button = document.getElementById('profileBtn');
    if (!button) return;
    if (this.profile) {
      button.textContent = `${this.profile.avatar} ${this.profile.displayName}`;
      button.setAttribute('aria-label', `Προφίλ: ${this.profile.displayName}`);
    } else {
      button.textContent = '👤 Προφίλ';
      button.setAttribute('aria-label', 'Προφίλ');
    }
  }

  // ---------------------------------------------------------------- modal

  private openModal(title: string): void {
    this.lastOpener = document.activeElement as HTMLElement | null;
    this.titleEl.textContent = title;
    this.overlay.hidden = false;
  }

  private closeModal(): void {
    this.overlay.hidden = true;
    this.lastOpener?.focus?.();
  }

  private get modalOpen(): boolean {
    return !this.overlay.hidden;
  }

  /** Lobby/profile/leaderboard modal visible (music gate). */
  get isModalOpen(): boolean {
    return this.modalOpen;
  }

  /** Android back button: close the cloud modal if one is open. */
  closeModalIfOpen(): boolean {
    if (!this.modalOpen) return false;
    this.closeModal();
    return true;
  }

  private q<T extends HTMLElement>(selector: string): T | null {
    return this.bodyEl.querySelector<T>(selector);
  }

  private setBody(html: string, focus = true): void {
    this.bodyEl.innerHTML = html;
    if (!focus) return;
    const focusTarget =
      this.bodyEl.querySelector<HTMLElement>('[data-autofocus]') ??
      this.bodyEl.querySelector<HTMLElement>('input, select, button');
    focusTarget?.focus();
  }

  private errorHtml(): string {
    return '<p class="cloud-error" role="alert" aria-live="polite" hidden></p>';
  }

  private showError(message: string): void {
    const el = this.q<HTMLParagraphElement>('.cloud-error');
    if (el) {
      el.textContent = message;
      el.hidden = false;
    } else {
      this.deps.toast(message);
    }
  }

  private async withBusy<T>(
    button: HTMLButtonElement | null,
    work: () => Promise<T>,
  ): Promise<T | undefined> {
    const original = button?.textContent ?? '';
    if (button) {
      button.disabled = true;
      button.textContent = 'Περίμενε…';
    }
    try {
      return await work();
    } catch (error) {
      this.showError(friendlyError(error));
      return undefined;
    } finally {
      if (button && button.isConnected) {
        button.disabled = false;
        button.textContent = original;
      }
    }
  }

  private avatarPickerHtml(selected: string): string {
    return `
      <fieldset class="avatar-picker">
        <legend>Εικονίδιο</legend>
        <div class="avatar-grid" role="group" aria-label="Επιλογή εικονιδίου">
          ${AVATARS.map(
            (avatar) => `<button type="button" class="avatar-btn${avatar === selected ? ' active' : ''}"
              data-avatar="${escapeHtml(avatar)}" aria-pressed="${avatar === selected}"
              aria-label="Εικονίδιο ${escapeHtml(avatar)}">${escapeHtml(avatar)}</button>`,
          ).join('')}
        </div>
        <input type="hidden" name="avatar" value="${escapeHtml(selected)}" />
      </fieldset>`;
  }

  private bindAvatarPicker(form: HTMLFormElement): void {
    const hidden = form.querySelector<HTMLInputElement>('input[name="avatar"]');
    form.querySelectorAll<HTMLButtonElement>('.avatar-btn').forEach((button) => {
      button.addEventListener('click', () => {
        form.querySelectorAll('.avatar-btn').forEach((other) => {
          other.classList.toggle('active', other === button);
          other.setAttribute('aria-pressed', String(other === button));
        });
        if (hidden) hidden.value = button.dataset.avatar ?? '⭐';
      });
    });
  }

  private async copyText(text: string, successMessage: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
      this.deps.toast(successMessage);
    } catch {
      const area = document.createElement('textarea');
      area.value = text;
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      try {
        document.execCommand('copy');
        this.deps.toast(successMessage);
      } catch {
        this.deps.toast(`Αντίγραψέ το χειροκίνητα: ${text}`);
      }
      area.remove();
    }
  }

  // -------------------------------------------------------------- profile

  openProfile(): void {
    this.openModal('👤 Προφίλ');
    if (!isCloudConfigured()) {
      this.setBody(`
        <p>Τα προφίλ δεν είναι διαθέσιμα αυτή τη στιγμή.</p>
        <p>Μπορείς να παίζεις κανονικά ως επισκέπτης· η πρόοδος μένει σε αυτή τη συσκευή.</p>
        ${this.backupSectionHtml('guest')}
        <div class="dialog-actions"><button type="button" class="dialog-btn primary" data-close>Εντάξει</button></div>
        ${this.errorHtml()}`);
      this.bindCloseButtons();
      this.bindBackupSection('guest');
      return;
    }
    if (this.createdFamilyCode && this.profile) {
      this.renderCreatedFamily();
    } else if (this.profile) {
      this.renderLoggedInProfile();
    } else {
      this.renderGuestProfile();
    }
  }

  private bindCloseButtons(): void {
    this.bodyEl.querySelectorAll<HTMLButtonElement>('[data-close]').forEach((button) => {
      button.addEventListener('click', () => this.closeModal());
    });
  }

  private renderGuestProfile(): void {
    const pending = pendingBattleCode();
    const remembered = rememberedFamilyCode();
    if (!this.joinCode && remembered) this.joinCode = remembered;
    this.setBody(`
      ${pending ? `<p class="cloud-note">⚔️ Έχεις πρόσκληση για μάχη με κωδικό <strong>${escapeHtml(pending)}</strong>. Συνδέσου πρώτα και θα μπεις αυτόματα.</p>` : ''}
      <p>Με προφίλ, η πρόοδος και τα ρεκόρ σου ακολουθούν σε κάθε συσκευή και μπορείς να παίζεις μάχες. Ως επισκέπτης παίζεις offline, μόνο σε αυτή τη συσκευή.</p>
      <div class="cloud-tabs" role="tablist" aria-label="Σύνδεση ή δημιουργία οικογένειας">
        <button type="button" role="tab" data-tab="join" aria-selected="${this.guestTab === 'join'}"
          class="cloud-tab${this.guestTab === 'join' ? ' active' : ''}">Έχω κωδικό οικογένειας</button>
        <button type="button" role="tab" data-tab="create" aria-selected="${this.guestTab === 'create'}"
          class="cloud-tab${this.guestTab === 'create' ? ' active' : ''}">Νέα οικογένεια</button>
      </div>
      <div id="guestTabBody"></div>
      ${this.backupSectionHtml('guest')}
      ${this.errorHtml()}`);
    this.bindBackupSection('guest');
    this.bodyEl.querySelectorAll<HTMLButtonElement>('[data-tab]').forEach((button) => {
      button.addEventListener('click', () => {
        this.guestTab = button.dataset.tab === 'create' ? 'create' : 'join';
        this.selectedJoinProfile = null;
        this.renderGuestProfile();
      });
    });
    if (this.guestTab === 'create') this.renderCreateFamilyForm();
    else this.renderJoinFamilyForm();
  }

  private renderCreateFamilyForm(): void {
    const container = this.q<HTMLDivElement>('#guestTabBody');
    if (!container) return;
    container.innerHTML = `
      <form id="createFamilyForm" class="cloud-form" novalidate>
        <label>Το όνομά σου
          <input name="displayName" type="text" maxlength="24" autocomplete="off"
            placeholder="π.χ. Μαρία" data-autofocus required />
        </label>
        ${this.avatarPickerHtml('🦊')}
        <label>PIN γονέα (6 ψηφία)
          <input name="pin" type="password" inputmode="numeric" pattern="[0-9]*"
            maxlength="6" autocomplete="new-password" required />
        </label>
        <label>Ξανά το PIN
          <input name="pinConfirm" type="password" inputmode="numeric" pattern="[0-9]*"
            maxlength="6" autocomplete="new-password" required />
        </label>
        <p class="cloud-hint">Θα πάρεις έναν κωδικό οικογένειας για να συνδέεις άλλες συσκευές. Το PIN γονέα χρειάζεται για διαχείριση προφίλ.</p>
        <button type="submit" class="dialog-btn primary cloud-submit">Δημιουργία οικογένειας</button>
      </form>`;
    const form = container.querySelector<HTMLFormElement>('#createFamilyForm') as HTMLFormElement;
    this.bindAvatarPicker(form);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const data = new FormData(form);
      const displayName = sanitizeDisplayName(String(data.get('displayName') ?? ''));
      const avatar = String(data.get('avatar') ?? '⭐');
      const pin = String(data.get('pin') ?? '');
      const pinConfirm = String(data.get('pinConfirm') ?? '');
      if (!isValidDisplayName(displayName)) {
        this.showError('Γράψε ένα όνομα 1–24 χαρακτήρων.');
        return;
      }
      if (!isValidPin(pin, 6)) {
        this.showError('Το PIN γονέα πρέπει να έχει 6 ψηφία.');
        return;
      }
      if (pin !== pinConfirm) {
        this.showError('Τα δύο PIN δεν ταιριάζουν.');
        return;
      }
      const submit = form.querySelector<HTMLButtonElement>('.cloud-submit');
      void this.withBusy(submit, async () => {
        const result = await createFamily({ displayName, avatar, pin });
        this.createdFamilyCode = result.familyCode;
        if (await this.afterAuth(result.profile)) this.renderCreatedFamily();
      });
    });
  }

  private renderJoinFamilyForm(): void {
    const container = this.q<HTMLDivElement>('#guestTabBody');
    if (!container) return;
    if (this.selectedJoinProfile) {
      const profile = this.selectedJoinProfile;
      const pinLength = profile.role === 'parent' ? 6 : 4;
      container.innerHTML = `
        <form id="pinForm" class="cloud-form" novalidate>
          <p class="cloud-selected-profile"><span aria-hidden="true">${escapeHtml(profile.avatar)}</span>
            <strong>${escapeHtml(profile.displayName)}</strong>
            <span class="cloud-chip">${ROLE_LABEL[profile.role]}</span></p>
          <label>PIN (${pinLength} ψηφία)
            <input name="pin" type="password" inputmode="numeric" pattern="[0-9]*"
              maxlength="${pinLength}" autocomplete="current-password" data-autofocus required />
          </label>
          <button type="submit" class="dialog-btn primary cloud-submit">Σύνδεση</button>
          <button type="button" class="dialog-btn" id="backToProfilesBtn">‹ Άλλο προφίλ</button>
        </form>`;
      const form = container.querySelector<HTMLFormElement>('#pinForm') as HTMLFormElement;
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        const pin = String(new FormData(form).get('pin') ?? '');
        if (!isValidPin(pin, pinLength)) {
          this.showError(`Το PIN πρέπει να έχει ${pinLength} ψηφία.`);
          return;
        }
        const submit = form.querySelector<HTMLButtonElement>('.cloud-submit');
        void this.withBusy(submit, async () => {
          const loggedIn = await loginWithPin({
            familyCode: this.joinCode,
            profileId: profile.id,
            pin,
          });
          this.selectedJoinProfile = null;
          if (await this.afterAuth(loggedIn)) this.continueAfterLogin();
        });
      });
      container
        .querySelector<HTMLButtonElement>('#backToProfilesBtn')
        ?.addEventListener('click', () => {
          this.selectedJoinProfile = null;
          this.renderJoinFamilyForm();
        });
      return;
    }

    container.innerHTML = `
      <form id="joinCodeForm" class="cloud-form" novalidate>
        <label>Κωδικός οικογένειας
          <input name="familyCode" type="text" autocomplete="off" autocapitalize="characters"
            spellcheck="false" placeholder="π.χ. AB12-CD34" value="${escapeHtml(this.joinCode)}"
            data-autofocus required />
        </label>
        <button type="submit" class="dialog-btn primary cloud-submit">Εμφάνιση προφίλ</button>
      </form>
      <div id="joinProfileList" aria-live="polite"></div>`;
    const form = container.querySelector<HTMLFormElement>('#joinCodeForm') as HTMLFormElement;
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const code = normalizeCode(String(new FormData(form).get('familyCode') ?? ''));
      if (!code) {
        this.showError('Γράψε τον κωδικό οικογένειας.');
        return;
      }
      this.joinCode = code;
      const submit = form.querySelector<HTMLButtonElement>('.cloud-submit');
      void this.withBusy(submit, async () => {
        const { profiles } = await listProfilesForCode(code);
        this.joinProfiles = profiles;
        this.renderJoinProfileList();
      });
    });
    if (this.joinProfiles.length > 0 && this.joinCode) {
      this.renderJoinProfileList();
    } else if (this.joinCode) {
      // A remembered code: load the profile list right away for switching.
      void listProfilesForCode(this.joinCode)
        .then(({ profiles }) => {
          this.joinProfiles = profiles;
          if (this.modalOpen && !this.profile) this.renderJoinProfileList();
        })
        .catch(() => undefined);
    }
  }

  private renderJoinProfileList(): void {
    const list = this.q<HTMLDivElement>('#joinProfileList');
    if (!list) return;
    if (this.joinProfiles.length === 0) {
      list.innerHTML = '<p class="cloud-hint">Δεν βρέθηκαν προφίλ για αυτόν τον κωδικό.</p>';
      return;
    }
    list.innerHTML = `
      <p class="cloud-hint">Διάλεξε προφίλ:</p>
      <div class="profile-list">
        ${this.joinProfiles
          .map(
            (profile) => `<button type="button" class="profile-card" data-profile-id="${escapeHtml(profile.id)}">
              <span class="profile-avatar" aria-hidden="true">${escapeHtml(profile.avatar)}</span>
              <span class="profile-name">${escapeHtml(profile.displayName)}</span>
              <span class="cloud-chip">${ROLE_LABEL[profile.role]}</span>
            </button>`,
          )
          .join('')}
      </div>`;
    list.querySelectorAll<HTMLButtonElement>('[data-profile-id]').forEach((button) => {
      button.addEventListener('click', () => {
        this.selectedJoinProfile =
          this.joinProfiles.find((profile) => profile.id === button.dataset.profileId) ?? null;
        this.renderJoinFamilyForm();
      });
    });
  }

  private renderCreatedFamily(): void {
    const code = this.createdFamilyCode;
    this.setBody(`
      <p>🎉 Η οικογένεια δημιουργήθηκε!</p>
      <p>Ο κωδικός οικογένειας είναι:</p>
      <p class="family-code" aria-label="Κωδικός οικογένειας">${escapeHtml(code)}</p>
      <p class="cloud-hint">Χρησιμοποίησέ τον για να συνδέσεις άλλες συσκευές. Κράτησέ τον κάπου ασφαλή — μαζί με το PIN, δίνει πρόσβαση στα προφίλ.</p>
      <div class="dialog-actions">
        <button type="button" class="dialog-btn" id="copyFamilyCodeBtn">📋 Αντιγραφή κωδικού</button>
        <button type="button" class="dialog-btn primary" id="createdContinueBtn">Συνέχεια</button>
      </div>
      ${this.errorHtml()}`);
    this.q<HTMLButtonElement>('#copyFamilyCodeBtn')?.addEventListener('click', () => {
      void this.copyText(code, '📋 Ο κωδικός αντιγράφηκε.');
    });
    this.q<HTMLButtonElement>('#createdContinueBtn')?.addEventListener('click', () => {
      this.createdFamilyCode = '';
      this.continueAfterLogin();
    });
  }

  private renderLoggedInProfile(): void {
    const profile = this.profile as Profile;
    const remembered = rememberedFamilyCode();
    const pending = pendingSyncCount(profile.id);
    const isParent = profile.role === 'parent';
    this.setBody(`
      <p class="cloud-selected-profile">
        <span class="profile-avatar big" aria-hidden="true">${escapeHtml(profile.avatar)}</span>
        <strong>${escapeHtml(profile.displayName)}</strong>
        <span class="cloud-chip">${ROLE_LABEL[profile.role]}</span>
      </p>
      <p class="cloud-hint" id="syncStatus">${pending > 0
        ? `☁️ ${pending} αλλαγές περιμένουν συγχρονισμό (θα σταλούν όταν υπάρξει σύνδεση).`
        : '☁️ Η πρόοδός σου είναι συγχρονισμένη.'}</p>
      <div class="cloud-actions">
        <button type="button" class="dialog-btn" id="syncNowBtn">☁️ Συγχρονισμός τώρα</button>
        <button type="button" class="dialog-btn" id="switchProfileBtn">🔄 Αλλαγή προφίλ</button>
        <button type="button" class="dialog-btn" id="signOutBtn">Αποσύνδεση</button>
      </div>
      <section class="cloud-section" aria-label="Κωδικός οικογένειας">
        <h3>Κωδικός οικογένειας</h3>
        ${remembered
          ? `<p class="family-code small">${escapeHtml(remembered)}</p>
             <div class="cloud-actions">
               <button type="button" class="dialog-btn" id="copyFamilyCodeBtn">📋 Αντιγραφή</button>
               <button type="button" class="dialog-btn" id="forgetCodeBtn">Ξέχνα τον σε αυτή τη συσκευή</button>
             </div>
             <p class="cloud-hint">Ο κωδικός θυμάται σε αυτή τη συσκευή για γρήγορη αλλαγή προφίλ. Όποιος έχει τη συσκευή βλέπει τα προφίλ, αλλά χρειάζεται το PIN για σύνδεση.</p>`
          : `<p class="cloud-hint">Ο κωδικός δεν είναι αποθηκευμένος σε αυτή τη συσκευή.${isParent ? ' Μπορείς να εκδώσεις νέο παρακάτω.' : ' Ζήτησέ τον από προφίλ γονέα.'}</p>`}
      </section>
      ${this.backupSectionHtml(isParent ? 'parent' : 'child')}
      ${isParent ? this.parentSectionHtml() : '<p class="cloud-hint">Η διαχείριση προφίλ γίνεται από προφίλ γονέα.</p>'}
      ${this.errorHtml()}`);
    this.bindBackupSection(isParent ? 'parent' : 'child');

    this.q<HTMLButtonElement>('#syncNowBtn')?.addEventListener('click', (event) => {
      const profileId = profile.id;
      void this.withBusy(event.currentTarget as HTMLButtonElement, async () => {
        await this.backgroundSync(true);
        if (this.profile?.id === profileId) this.renderLoggedInProfile();
      });
    });
    this.q<HTMLButtonElement>('#switchProfileBtn')?.addEventListener('click', () => {
      void this.switchProfile();
    });
    this.q<HTMLButtonElement>('#signOutBtn')?.addEventListener('click', () => {
      void this.doSignOut();
    });
    this.q<HTMLButtonElement>('#copyFamilyCodeBtn')?.addEventListener('click', () => {
      void this.copyText(remembered, '📋 Ο κωδικός αντιγράφηκε.');
    });
    this.q<HTMLButtonElement>('#forgetCodeBtn')?.addEventListener('click', () => {
      forgetFamilyCode();
      this.joinCode = '';
      this.joinProfiles = [];
      this.renderLoggedInProfile();
    });
    if (isParent) this.bindParentSection();
  }

  private parentSectionHtml(): string {
    return `
      <section class="cloud-section" aria-label="Διαχείριση προφίλ">
        <h3>Διαχείριση προφίλ</h3>
        <div id="familyProfileList" aria-live="polite"><p class="cloud-hint">Φόρτωση προφίλ…</p></div>
        <form id="addChildForm" class="cloud-form" novalidate>
          <h4>Νέο προφίλ</h4>
          <label>Ρόλος
            <select name="role" id="addProfileRole">
              <option value="child" selected>🧒 Παιδί</option>
              <option value="parent">👨‍👩‍👧 Γονέας (διαχειριστής)</option>
            </select>
          </label>
          <label>Όνομα
            <input name="displayName" type="text" maxlength="24" autocomplete="off" required />
          </label>
          ${this.avatarPickerHtml('🐼')}
          <label><span id="addProfilePinLabel">PIN παιδιού (4 ψηφία)</span>
            <input name="pin" id="addProfilePin" type="password" inputmode="numeric" pattern="[0-9]*"
              maxlength="4" autocomplete="new-password" required />
          </label>
          <p class="cloud-hint">Ο γονέας μπορεί να προσθέτει προφίλ, να αλλάζει PIN και να εκδίδει νέο κωδικό οικογένειας.</p>
          <button type="submit" class="dialog-btn primary cloud-submit">Προσθήκη προφίλ</button>
        </form>
        <form id="resetPinForm" class="cloud-form" novalidate>
          <h4>Αλλαγή PIN προφίλ</h4>
          <label>Προφίλ
            <select name="profileId" id="resetPinSelect" required></select>
          </label>
          <label><span id="resetPinLabel">Νέο PIN (4 ψηφία)</span>
            <input name="pin" id="resetPinInput" type="password" inputmode="numeric" pattern="[0-9]*"
              maxlength="6" autocomplete="new-password" required />
          </label>
          <button type="submit" class="dialog-btn cloud-submit">Αλλαγή PIN</button>
        </form>
        <div class="cloud-actions">
          <button type="button" class="dialog-btn danger" id="regenCodeBtn">Νέος κωδικός οικογένειας</button>
        </div>
        <p class="cloud-hint">Ο νέος κωδικός ακυρώνει τον παλιό· οι άλλες συσκευές θα χρειαστούν τον νέο για αλλαγή προφίλ.</p>
      </section>`;
  }

  private bindParentSection(): void {
    const profile = this.profile as Profile;
    void fetchFamilyProfiles(profile.familyId)
      .then((profiles) => {
        this.familyProfiles = profiles;
        if (this.modalOpen && this.profile?.id === profile.id) {
          this.renderFamilyProfileList();
        }
      })
      .catch((error: unknown) => this.showError(friendlyError(error)));

    const addForm = this.q<HTMLFormElement>('#addChildForm');
    if (addForm) {
      this.bindAvatarPicker(addForm);
      const roleSelect = this.q<HTMLSelectElement>('#addProfileRole');
      roleSelect?.addEventListener('change', () => {
        const isParentRole = roleSelect.value === 'parent';
        const pinInput = this.q<HTMLInputElement>('#addProfilePin');
        const pinLabel = this.q<HTMLSpanElement>('#addProfilePinLabel');
        if (pinInput) {
          pinInput.maxLength = isParentRole ? 6 : 4;
          pinInput.value = '';
        }
        if (pinLabel) {
          pinLabel.textContent = isParentRole ? 'PIN γονέα (6 ψηφία)' : 'PIN παιδιού (4 ψηφία)';
        }
      });
      addForm.addEventListener('submit', (event) => {
        event.preventDefault();
        const data = new FormData(addForm);
        const displayName = sanitizeDisplayName(String(data.get('displayName') ?? ''));
        const avatar = String(data.get('avatar') ?? '⭐');
        const pin = String(data.get('pin') ?? '');
        const role = data.get('role') === 'parent' ? 'parent' : 'child';
        const pinLength = role === 'parent' ? 6 : 4;
        if (!isValidDisplayName(displayName)) {
          this.showError('Γράψε ένα όνομα 1–24 χαρακτήρων.');
          return;
        }
        if (!isValidPin(pin, pinLength)) {
          this.showError(`Το PIN ${role === 'parent' ? 'γονέα' : 'παιδιού'} πρέπει να έχει ${pinLength} ψηφία.`);
          return;
        }
        const submit = addForm.querySelector<HTMLButtonElement>('.cloud-submit');
        void this.withBusy(submit, async () => {
          const created = await createFamilyProfile({ displayName, avatar, pin, role });
          this.familyProfiles = [...this.familyProfiles, created];
          addForm.reset();
          this.renderFamilyProfileList();
          this.deps.toast(`🎉 Το προφίλ «${created.displayName}» δημιουργήθηκε.`);
        });
      });
    }

    const resetForm = this.q<HTMLFormElement>('#resetPinForm');
    resetForm?.addEventListener('submit', (event) => {
      event.preventDefault();
      const data = new FormData(resetForm);
      const profileId = String(data.get('profileId') ?? '');
      const pin = String(data.get('pin') ?? '');
      if (!profileId) {
        this.showError('Διάλεξε προφίλ.');
        return;
      }
      if (!isValidPin(pin, 4)) {
        this.showError('Το PIN παιδιού πρέπει να έχει 4 ψηφία.');
        return;
      }
      const submit = resetForm.querySelector<HTMLButtonElement>('.cloud-submit');
      void this.withBusy(submit, async () => {
        await resetChildPin(profileId, pin);
        resetForm.reset();
        this.deps.toast('🔑 Το PIN άλλαξε.');
      });
    });

    this.q<HTMLButtonElement>('#regenCodeBtn')?.addEventListener('click', (event) => {
      if (!window.confirm('Να εκδοθεί νέος κωδικός οικογένειας; Ο παλιός θα πάψει να ισχύει.')) {
        return;
      }
      void this.withBusy(event.currentTarget as HTMLButtonElement, async () => {
        const code = await regenerateFamilyCode();
        this.joinCode = code;
        this.deps.toast(`🔑 Νέος κωδικός οικογένειας: ${code}`);
        this.renderLoggedInProfile();
      });
    });
  }

  private renderFamilyProfileList(): void {
    const list = this.q<HTMLDivElement>('#familyProfileList');
    if (list) {
      list.innerHTML = `
        <div class="profile-list">
          ${this.familyProfiles
            .map(
              (profile) => `<div class="profile-card static">
                <span class="profile-avatar" aria-hidden="true">${escapeHtml(profile.avatar)}</span>
                <span class="profile-name">${escapeHtml(profile.displayName)}</span>
                <span class="cloud-chip">${ROLE_LABEL[profile.role]}</span>
              </div>`,
            )
            .join('')}
        </div>`;
    }
    const select = this.q<HTMLSelectElement>('#resetPinSelect');
    if (select) {
      const others = this.familyProfiles.filter((item) => item.id !== this.profile?.id);
      select.innerHTML = others
        .map(
          (item) =>
            `<option value="${escapeHtml(item.id)}">${escapeHtml(item.avatar)} ${escapeHtml(item.displayName)} (${ROLE_LABEL[item.role]})</option>`,
        )
        .join('');
      select.disabled = others.length === 0;
      const updateResetLabel = () => {
        const target = this.familyProfiles.find((item) => item.id === select.value);
        const pinLength = target?.role === 'parent' ? 6 : 4;
        const label = this.q<HTMLSpanElement>('#resetPinLabel');
        const input = this.q<HTMLInputElement>('#resetPinInput');
        if (label) label.textContent = `Νέο PIN (${pinLength} ψηφία)`;
        if (input) input.maxLength = pinLength;
      };
      select.onchange = updateResetLabel;
      updateResetLabel();
    }
  }

  // ------------------------------------------------- backup / export

  private backupSectionHtml(kind: 'guest' | 'parent' | 'child'): string {
    const hint =
      kind === 'parent'
        ? 'Κατέβασε ένα αρχείο με την πρόοδο όλων των προφίλ της οικογένειας, ή εισήγαγε ένα παλιότερο αντίγραφο. Η εισαγωγή συγχωνεύει την πρόοδο και δεν διαγράφει τίποτα.'
        : kind === 'child'
          ? 'Κατέβασε ένα αρχείο με την πρόοδό σου, ή εισήγαγε ένα παλιότερο αντίγραφο. Η εισαγωγή συγχωνεύει την πρόοδο και δεν διαγράφει τίποτα.'
          : 'Κατέβασε ένα αρχείο με την πρόοδο αυτής της συσκευής, ή εισήγαγε ένα παλιότερο αντίγραφο. Η εισαγωγή συγχωνεύει την πρόοδο και δεν διαγράφει τίποτα.';
    return `
      <section class="cloud-section" aria-label="Αντίγραφο προόδου">
        <h3>💾 Αντίγραφο προόδου</h3>
        <p class="cloud-hint">${hint}</p>
        <div class="cloud-actions">
          <button type="button" class="dialog-btn" id="backupExportBtn">⬇️ Κατέβασμα αντιγράφου</button>
          <input type="file" id="backupImportInput" class="backup-file-input"
            accept="application/json,.json" aria-label="Επιλογή αρχείου αντιγράφου προόδου" />
          <label class="dialog-btn backup-import-label" for="backupImportInput">⬆️ Εισαγωγή από αρχείο</label>
        </div>
        <p class="cloud-hint">Το αρχείο περιέχει στατιστικά προόδου (επίπεδα, σκορ, κολιέ, υποθέσεις) — κράτησέ το κάπου ασφαλή.</p>
      </section>`;
  }

  private bindBackupSection(kind: 'guest' | 'parent' | 'child'): void {
    this.q<HTMLButtonElement>('#backupExportBtn')?.addEventListener('click', (event) => {
      const button = event.currentTarget as HTMLButtonElement;
      void this.withBusy(button, async () => {
        if (kind === 'parent') await this.exportFamilyBackup();
        else this.exportOwnBackup(kind);
      });
    });
    const input = this.q<HTMLInputElement>('#backupImportInput');
    input?.addEventListener('change', () => {
      const file = input.files?.[0];
      input.value = '';
      if (file) void this.onBackupFileChosen(file, kind);
    });
  }

  private downloadBackup(profiles: BackupProfile[]): void {
    const blob = new Blob([serializeBackup(profiles)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = backupFilename();
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
    this.deps.toast('💾 Το αντίγραφο προόδου κατέβηκε.');
  }

  /** Guest: this device's progress. Child: own profile's progress. */
  private exportOwnBackup(kind: 'guest' | 'child'): void {
    const profile = kind === 'child' ? this.profile : null;
    this.downloadBackup([
      profile
        ? {
            profileId: profile.id,
            displayName: profile.displayName,
            role: profile.role,
            progress: this.deps.getProgress(),
          }
        : { displayName: 'Επισκέπτης', progress: this.deps.getProgress() },
    ]);
  }

  /**
   * Parent: every family profile. Cloud progress rows are
   * family-readable; each is merged (monotonically) with this device's
   * snapshot for that profile, so a not-yet-synced import is included
   * too. Profiles without a row fall back to snapshot/default. If the
   * cloud cannot be read, the file is still produced from this device
   * and the parent is told so.
   */
  private async exportFamilyBackup(): Promise<void> {
    const me = this.profile as Profile;
    let profiles = this.familyProfiles;
    let cloudRows = new Map<string, Progress>();
    let cloudRead = false;
    try {
      const fetched = await fetchFamilyProfiles(me.familyId);
      if (fetched.length > 0) profiles = fetched;
      const supabase = getSupabase();
      if (supabase) {
        const { data, error } = await supabase
          .from('progress')
          .select('*')
          .eq('family_id', me.familyId);
        if (error) throw error;
        cloudRows = new Map(
          (Array.isArray(data) ? data : [])
            .map((row) => row as Record<string, unknown>)
            .filter((row) => typeof row.profile_id === 'string')
            .map((row) => [row.profile_id as string, cloudRowToProgress(row)] as const)
            .filter((entry): entry is readonly [string, Progress] => entry[1] !== null),
        );
        cloudRead = true;
      }
    } catch {
      cloudRead = false;
    }
    if (profiles.length === 0) profiles = [me];
    this.familyProfiles = profiles;
    const entries: BackupProfile[] = profiles.map((profile) => {
      const snapshot =
        profile.id === me.id
          ? this.deps.getProgress()
          : loadProfileSnapshot(profile.id);
      const cloud = cloudRows.get(profile.id) ?? null;
      const progress = snapshot
        ? mergeBackupProgress(snapshot, cloud ?? defaultProgress())
        : (cloud ?? defaultProgress());
      return {
        profileId: profile.id,
        displayName: profile.displayName,
        role: profile.role,
        progress,
      };
    });
    this.downloadBackup(entries);
    if (!cloudRead) {
      this.deps.toast(
        '⚠️ Δεν μπόρεσα να διαβάσω το cloud· το αντίγραφο έγινε μόνο από αυτή τη συσκευή.',
      );
    }
  }

  private async onBackupFileChosen(
    file: File,
    kind: 'guest' | 'parent' | 'child',
  ): Promise<void> {
    let backup: ProgressBackup;
    try {
      if (file.size > BACKUP_MAX_BYTES) {
        throw new BackupError(
          'Το αρχείο είναι πολύ μεγάλο για αντίγραφο προόδου. Έλεγξε ότι διάλεξες το σωστό αρχείο.',
        );
      }
      backup = parseBackup(await file.text());
    } catch (error) {
      this.showError(
        error instanceof BackupError ? error.message : friendlyError(error),
      );
      return;
    }
    // Import targets: guest/child can only write their own progress;
    // a parent picks a destination profile per entry.
    let targets: Array<{ id: string | null; displayName: string; isCurrent: boolean }>;
    if (kind === 'guest' || !this.profile) {
      targets = [{ id: null, displayName: 'Επισκέπτης (αυτή η συσκευή)', isCurrent: true }];
    } else if (kind === 'child') {
      targets = [
        { id: this.profile.id, displayName: this.profile.displayName, isCurrent: true },
      ];
    } else {
      const me = this.profile;
      let profiles = this.familyProfiles;
      try {
        const fetched = await fetchFamilyProfiles(me.familyId);
        if (fetched.length > 0) profiles = fetched;
      } catch {
        // Fall back to the cached list; the import itself is local.
      }
      if (!profiles.some((profile) => profile.id === me.id)) profiles = [me, ...profiles];
      this.familyProfiles = profiles;
      targets = profiles.map((profile) => ({
        id: profile.id,
        displayName: profile.displayName,
        isCurrent: profile.id === me.id,
      }));
    }
    this.renderBackupImportConfirm(backup, kind, targets);
  }

  private renderBackupImportConfirm(
    backup: ProgressBackup,
    kind: 'guest' | 'parent' | 'child',
    targets: Array<{ id: string | null; displayName: string; isCurrent: boolean }>,
  ): void {
    const summary = backupSummary(backup);
    const exported = Date.parse(backup.exportedAt);
    const exportedText = Number.isFinite(exported)
      ? `Αντίγραφο από ${new Date(exported).toLocaleString('el-GR')}`
      : 'Αντίγραφο χωρίς ημερομηνία.';
    const defaultTarget = (entry: BackupProfile): string => {
      const byId = entry.profileId
        ? targets.find((target) => target.id === entry.profileId)
        : undefined;
      if (byId) return byId.id ?? '';
      const byName = targets.find(
        (target) =>
          target.displayName.trim().toLocaleLowerCase('el') ===
          entry.displayName.trim().toLocaleLowerCase('el'),
      );
      if (byName) return byName.id ?? '';
      // Single-target flows (guest/child) default to that target; a
      // parent must choose explicitly for an unmatched entry.
      return targets.length === 1 ? (targets[0]?.id ?? '') : '__skip__';
    };
    this.setBody(`
      <h3>⬆️ Εισαγωγή αντιγράφου</h3>
      <p class="cloud-hint">${escapeHtml(exportedText)}</p>
      <p class="cloud-note">Το αρχείο περιέχει στατιστικά προόδου. Η εισαγωγή κάνει
        <strong>συγχώνευση</strong>: κρατάει πάντα την καλύτερη πρόοδο (επίπεδα, σκορ,
        χρόνοι, κολιέ, κλειστές υποθέσεις) και δεν διαγράφει τίποτα. Οι ρυθμίσεις
        αυτής της συσκευής δεν αλλάζουν.</p>
      ${kind === 'parent'
        ? `<p class="cloud-hint">Για άλλο προφίλ, η εισαγωγή αποθηκεύεται σε αυτή τη
            συσκευή και θα συγχρονιστεί στο cloud όταν συνδεθεί εκείνο το προφίλ
            εδώ. Για το δικό σου προφίλ συγχρονίζεται αμέσως.</p>`
        : ''}
      ${summary.profiles
        .map((entry, index) => {
          const backupEntry = backup.profiles[index] as BackupProfile;
          const selected = defaultTarget(backupEntry);
          const detail = [
            `Επίπεδο ${entry.unlockedLevel}`,
            `${entry.scoredLevels} επίπεδα με σκορ`,
            entry.necklaceTotalMissions > 0
              ? `🧚 ${entry.necklaceCompleted} κολιέ · ${entry.necklaceTotalMissions} αποστολές`
              : '',
            entry.detectiveClosedCases > 0
              ? `🕵️ ${entry.detectiveClosedCases} κλειστές υποθέσεις`
              : '',
          ]
            .filter(Boolean)
            .join(' · ');
          return `
          <div class="backup-entry">
            <strong>${escapeHtml(entry.displayName)}</strong>
            <span class="cloud-hint">${escapeHtml(detail)}</span>
            <label>Να εισαχθεί σε:
              <select data-backup-target="${index}" aria-label="Προορισμός για ${escapeHtml(entry.displayName)}">
                ${targets
                  .map(
                    (target) => `<option value="${escapeHtml(target.id ?? '')}"${
                      selected === (target.id ?? '') ? ' selected' : ''
                    }>${escapeHtml(target.displayName)}${target.isCurrent && kind !== 'guest' ? ' (εσύ)' : ''}</option>`,
                  )
                  .join('')}
                <option value="__skip__"${selected === '__skip__' ? ' selected' : ''}>— Να μην εισαχθεί —</option>
              </select>
            </label>
          </div>`;
        })
        .join('')}
      <div class="dialog-actions">
        <button type="button" class="dialog-btn" id="backupImportCancelBtn">Άκυρο</button>
        <button type="button" class="dialog-btn primary" id="backupImportConfirmBtn">Εισαγωγή</button>
      </div>
      ${this.errorHtml()}`);
    this.q<HTMLButtonElement>('#backupImportCancelBtn')?.addEventListener('click', () => {
      this.openProfile();
    });
    this.q<HTMLButtonElement>('#backupImportConfirmBtn')?.addEventListener(
      'click',
      (event) => {
        void this.withBusy(event.currentTarget as HTMLButtonElement, async () => {
          await this.applyBackupImport(backup);
        });
      },
    );
  }

  /**
   * Applies the confirmed import. Current profile / guest: merge, apply
   * live, snapshot, and (signed in) queue + flush the cloud sync.
   * Another family profile: RLS only lets a profile write its own
   * progress row, so the merge lands in that profile's local snapshot
   * on this device and syncs when that profile signs in here (the
   * login merge is monotonic, so nothing is lost either way).
   */
  private async applyBackupImport(backup: ProgressBackup): Promise<void> {
    const me = this.profile;
    // Accumulate per destination first, so several entries aimed at the
    // same profile merge in file order and apply once.
    const byTarget = new Map<string, Progress[]>();
    backup.profiles.forEach((entry, index) => {
      const select = this.q<HTMLSelectElement>(`[data-backup-target="${index}"]`);
      const targetId = select?.value ?? '__skip__';
      if (targetId === '__skip__') return;
      const list = byTarget.get(targetId) ?? [];
      list.push(entry.progress);
      byTarget.set(targetId, list);
    });
    if (byTarget.size === 0) {
      this.showError('Διάλεξε τουλάχιστον ένα προφίλ προορισμού.');
      return;
    }
    const localOnlyNames: string[] = [];
    let appliedCurrent = false;
    for (const [targetId, importedList] of byTarget) {
      const isGuestTarget = targetId === '' || !me;
      const isCurrent = !!me && targetId === me.id;
      let merged = isCurrent || isGuestTarget
        ? this.deps.getProgress()
        : (loadProfileSnapshot(targetId) ?? defaultProgress());
      for (const imported of importedList) {
        merged = mergeBackupProgress(merged, imported);
      }
      if (isGuestTarget) {
        this.deps.applyProgress(merged);
        saveGuestSnapshot(merged);
        appliedCurrent = true;
      } else if (isCurrent && me) {
        this.deps.applyProgress(merged);
        saveProfileSnapshot(me.id, merged);
        queueProgressSync(me, merged);
        await this.flushQueueQuietly();
        appliedCurrent = true;
      } else {
        saveProfileSnapshot(targetId, merged);
        const target = this.familyProfiles.find((profile) => profile.id === targetId);
        if (target) localOnlyNames.push(target.displayName);
      }
    }
    if (localOnlyNames.length > 0) {
      this.deps.toast(
        `💾 Η πρόοδος για ${localOnlyNames.join(', ')} αποθηκεύτηκε σε αυτή τη συσκευή· θα συγχρονιστεί όταν συνδεθεί το προφίλ εδώ.`,
      );
    }
    if (appliedCurrent) {
      const pending = me ? pendingSyncCount(me.id) : 0;
      this.deps.toast(
        pending > 0
          ? '💾 Το αντίγραφο εισήχθη· θα συγχρονιστεί όταν υπάρξει σύνδεση.'
          : '💾 Το αντίγραφο εισήχθη και η πρόοδος συγχωνεύτηκε.',
      );
    }
    this.openProfile();
  }

  private async switchProfile(): Promise<void> {
    const generation = this.profileGeneration.bump();
    this.clearSyncTimer();
    this.cleanupBattleSession(true);
    const profile = this.profile;
    if (profile) saveProfileSnapshot(profile.id, this.deps.getProgress());
    await signOut();
    // A newer sign-in during sign-out owns the screen now.
    if (!this.profileGeneration.isCurrent(generation)) return;
    this.deps.applyProgress(loadGuestSnapshot());
    this.profile = null;
    this.familyProfiles = [];
    this.selectedJoinProfile = null;
    this.guestTab = 'join';
    this.joinCode = rememberedFamilyCode();
    this.joinProfiles = [];
    this.updateProfileButton();
    this.renderGuestProfile();
  }

  private async doSignOut(): Promise<void> {
    const generation = this.profileGeneration.bump();
    this.clearSyncTimer();
    this.cleanupBattleSession(true);
    const profile = this.profile;
    if (profile) saveProfileSnapshot(profile.id, this.deps.getProgress());
    await signOut();
    if (!this.profileGeneration.isCurrent(generation)) return;
    this.deps.applyProgress(loadGuestSnapshot());
    this.profile = null;
    this.familyProfiles = [];
    this.updateProfileButton();
    this.deps.toast('Αποσυνδέθηκες. Παίζεις ως επισκέπτης.');
    this.renderGuestProfile();
  }

  private clearSyncTimer(): void {
    if (this.syncTimer !== null) {
      window.clearTimeout(this.syncTimer);
      this.syncTimer = null;
    }
  }

  private isCurrentProfile(profile: Profile, generation: number): boolean {
    return (
      this.profileGeneration.isCurrent(generation) &&
      this.profile?.id === profile.id
    );
  }

  /** Single-flight login/background sync per profile + generation:
   * a manual sync joins the running one instead of racing it. */
  private runProfileSync(
    profile: Profile,
    baseline: Progress,
    generation: number,
  ): Promise<LoginSyncResult> {
    return this.syncFlight.run(`${profile.id}:${generation}`, () =>
      syncOnLogin(profile, baseline),
    );
  }

  /** Returns true when the sync result was applied to the UI (the
   * profile is still active); false when a profile transition during
   * the sync made the result stale for the screen. */
  private async afterAuth(profile: Profile): Promise<boolean> {
    const generation = this.profileGeneration.bump();
    this.profile = profile;
    this.updateProfileButton();
    // Baseline is this profile's own device snapshot. Guest progress is
    // merged only into the first profile that signs in on this device;
    // later profiles must not inherit another profile's local progress.
    const snapshot = loadProfileSnapshot(profile.id);
    const claimGuest = !snapshot && !guestProgressClaimed();
    const baseline = snapshot ?? (claimGuest ? this.deps.getProgress() : defaultProgress());
    const startLocal = this.deps.getProgress();
    const complete = (synced: Progress): boolean =>
      completeGuardedSync({
        isCurrent: () => this.isCurrentProfile(profile, generation),
        startLocal,
        baseline,
        synced,
        getLocalProgress: () => this.deps.getProgress(),
        loadSnapshot: () => loadProfileSnapshot(profile.id),
        saveSnapshot: (progress) => saveProfileSnapshot(profile.id, progress),
        applyProgress: (progress) => this.deps.applyProgress(progress),
      });
    try {
      const result = await this.runProfileSync(profile, baseline, generation);
      const applied = complete(result.progress);
      if (!applied) return false;
      if (claimGuest) claimGuestProgress();
      if (result.pending > 0) {
        this.deps.toast('☁️ Μερικές αλλαγές θα συγχρονιστούν όταν υπάρξει σύνδεση.');
      }
      return true;
    } catch (error) {
      const applied = complete(baseline);
      if (applied) this.deps.toast(friendlyError(error));
      return applied;
    }
  }

  private continueAfterLogin(): void {
    const pending = pendingBattleCode();
    if (pending && this.profile) {
      this.openBattle();
      void this.joinPendingBattle(pending);
      return;
    }
    if (this.profile) {
      this.deps.toast(`👋 Γεια σου, ${this.profile.displayName}!`);
      this.renderLoggedInProfile();
    }
  }

  private async backgroundSync(manual = false): Promise<void> {
    const profile = this.profile;
    if (!profile) return;
    const generation = this.profileGeneration.current();
    const startLocal = this.deps.getProgress();
    const baseline = loadProfileSnapshot(profile.id) ?? startLocal;
    try {
      const result = await this.runProfileSync(profile, baseline, generation);
      const applied = completeGuardedSync({
        isCurrent: () => this.isCurrentProfile(profile, generation),
        startLocal,
        baseline,
        synced: result.progress,
        getLocalProgress: () => this.deps.getProgress(),
        loadSnapshot: () => loadProfileSnapshot(profile.id),
        saveSnapshot: (progress) => saveProfileSnapshot(profile.id, progress),
        applyProgress: (progress) => this.deps.applyProgress(progress),
      });
      if (manual && applied) this.deps.toast('☁️ Συγχρονίστηκε!');
    } catch (error) {
      if (manual && this.isCurrentProfile(profile, generation)) throw error;
    }
  }

  private async flushQueueQuietly(): Promise<number> {
    const profile = this.profile;
    if (!profile) return 0;
    try {
      const { sent } = await flushSyncQueue(profile);
      return sent;
    } catch {
      return 0;
    }
  }

  // ---------------------------------------------------------- leaderboard

  private leaderboardGame: GameScoreGame = 'triades';

  /** Per-game family leaderboard. `game` preselects the tab (game page
   * records button); home/settings open on Τριάδες. */
  openLeaderboard(game: GameScoreGame = 'triades'): void {
    this.leaderboardGame = game;
    this.openModal('🏆 Βαθμολογία οικογένειας');
    if (!this.profile) {
      this.setBody(`
        <p>Η βαθμολογία είναι ιδιωτική για την οικογένειά σου, χωριστά για κάθε παιχνίδι.</p>
        <p>Συνδέσου με προφίλ για να δεις καλύτερα σκορ, παιχνίδια και νίκες ανά παιχνίδι.</p>
        <div class="dialog-actions">
          <button type="button" class="dialog-btn primary" id="leaderboardLoginBtn">👤 Προφίλ</button>
          <button type="button" class="dialog-btn" data-close>Κλείσιμο</button>
        </div>`);
      this.bindCloseButtons();
      this.q<HTMLButtonElement>('#leaderboardLoginBtn')?.addEventListener('click', () => {
        this.openProfile();
      });
      return;
    }
    this.loadLeaderboard();
  }

  private leaderboardTabsHtml(): string {
    return `<div class="leaderboard-tabs" role="tablist" aria-label="Παιχνίδι">
      ${GAME_SCORE_GAMES.map(
        (meta) => `<button type="button" role="tab" class="leaderboard-tab${
          meta.game === this.leaderboardGame ? ' active' : ''
        }" data-leaderboard-game="${meta.game}" aria-selected="${
          meta.game === this.leaderboardGame
        }">${meta.icon} ${meta.name}</button>`,
      ).join('')}
    </div>`;
  }

  private bindLeaderboardTabs(): void {
    this.bodyEl
      .querySelectorAll<HTMLButtonElement>('[data-leaderboard-game]')
      .forEach((btn) => {
        btn.addEventListener('click', () => {
          const game = btn.dataset.leaderboardGame as GameScoreGame;
          if (game === this.leaderboardGame) return;
          this.leaderboardGame = game;
          this.loadLeaderboard();
        });
      });
  }

  private loadLeaderboard(): void {
    const game = this.leaderboardGame;
    const meta = gameScoreMeta(game);
    this.setBody(
      `${this.leaderboardTabsHtml()}
       <p class="cloud-hint">${meta.icon} ${meta.name} · ${meta.scoreLabel}</p>
       <p class="cloud-hint" aria-live="polite">Φόρτωση βαθμολογίας…</p>`,
      false,
    );
    this.bindLeaderboardTabs();
    void fetchGameLeaderboard(game)
      .then((rows) => {
        if (this.modalOpen && this.leaderboardGame === game) {
          this.renderLeaderboard(rows);
        }
      })
      .catch((error: unknown) => {
        if (!this.modalOpen || this.leaderboardGame !== game) return;
        this.setBody(`
          ${this.leaderboardTabsHtml()}
          <p>${escapeHtml(friendlyError(error))}</p>
          <div class="dialog-actions">
            <button type="button" class="dialog-btn primary" id="leaderboardRetryBtn">Δοκίμασε ξανά</button>
            <button type="button" class="dialog-btn" data-close>Κλείσιμο</button>
          </div>`, false);
        this.bindLeaderboardTabs();
        this.bindCloseButtons();
        this.q<HTMLButtonElement>('#leaderboardRetryBtn')?.addEventListener('click', () => {
          this.loadLeaderboard();
        });
      });
  }

  private renderLeaderboard(rows: GameLeaderboardRow[]): void {
    const meta = gameScoreMeta(this.leaderboardGame);
    const medals = ['🥇', '🥈', '🥉'];
    const anyPlayed = rows.some((row) => row.plays > 0);
    this.setBody(`
      ${this.leaderboardTabsHtml()}
      <p class="cloud-hint">${meta.icon} ${meta.name} · ${meta.scoreLabel}</p>
      ${anyPlayed ? '' : '<p>Δεν υπάρχουν ακόμα αποτελέσματα σε αυτό το παιχνίδι. Παίξε ένα παιχνίδι για να ξεκινήσεις!</p>'}
      <ol class="leaderboard-list">
        ${rows
          .map((row, index) => {
            const isMe = this.profile?.id === row.profileId;
            const rank = row.plays > 0 ? (medals[index] ?? index + 1) : '—';
            const detail =
              row.plays > 0
                ? `🎮 ${row.plays} παιχνίδια · 🏆 ${row.wins} νίκες${
                    row.bestDifficulty
                      ? ` · καλύτερο: ${difficultyLabel(row.bestDifficulty)}`
                      : ''
                  }`
                : 'Δεν έχει παίξει ακόμα';
            return `<li class="leaderboard-row${isMe ? ' me' : ''}">
              <span class="leaderboard-rank" aria-label="Θέση ${index + 1}">${rank}</span>
              <span class="profile-avatar" aria-hidden="true">${escapeHtml(row.avatar)}</span>
              <span class="leaderboard-main">
                <strong>${escapeHtml(row.displayName)}${isMe ? ' (εσύ)' : ''}</strong>
                <span class="cloud-hint">${detail}</span>
              </span>
              <span class="leaderboard-score">${row.plays > 0 ? row.bestScore : '—'}</span>
            </li>`;
          })
          .join('')}
      </ol>
      <p class="cloud-hint">Μετράνε solo παιχνίδια και μάχες, μόνο με συνδεδεμένο προφίλ. Ως επισκέπτης τα ρεκόρ μένουν στη συσκευή.</p>
      <div class="dialog-actions">
        <button type="button" class="dialog-btn" id="leaderboardRefreshBtn">↻ Ανανέωση</button>
        <button type="button" class="dialog-btn primary" data-close>Κλείσιμο</button>
      </div>
      ${this.errorHtml()}`, false);
    this.bindLeaderboardTabs();
    this.bindCloseButtons();
    this.q<HTMLButtonElement>('#leaderboardRefreshBtn')?.addEventListener('click', () => {
      this.loadLeaderboard();
    });
  }

  // ---------------------------------------------------------------- battle

  /** One-tap join from «⚔️ Διαθέσιμες μάχες» (family discovery). */
  joinBattleFromDiscovery(code: string): void {
    setPendingBattleCode(code);
    this.openBattle();
    if (this.profile && !this.battleSession) void this.joinPendingBattle(code);
  }

  openBattle(): void {
    this.openModal('⚔️ Μάχη');
    if (!this.profile) {
      const pending = pendingBattleCode();
      this.setBody(`
        <p>Οι μάχες παίζονται με προφίλ, ανάμεσα σε μέλη της ίδιας οικογένειας, στο ίδιο επίπεδο και με την ίδια πίστα.</p>
        ${pending ? `<p class="cloud-note">Ο κωδικός μάχης <strong>${escapeHtml(pending)}</strong> κρατήθηκε· θα μπεις μόλις συνδεθείς.</p>` : ''}
        <div class="dialog-actions">
          <button type="button" class="dialog-btn primary" id="battleLoginBtn">👤 Προφίλ</button>
          <button type="button" class="dialog-btn" data-close>Κλείσιμο</button>
        </div>`);
      this.bindCloseButtons();
      this.q<HTMLButtonElement>('#battleLoginBtn')?.addEventListener('click', () => {
        this.openProfile();
      });
      return;
    }
    if (this.battleSession) {
      this.battlePanelSignature = '';
      if (this.battleSession.state) this.renderBattlePanel();
      else this.setBody('<p class="cloud-hint" aria-live="polite">Φόρτωση μάχης…</p>');
      return;
    }
    this.renderBattleMenu();
  }

  private renderBattleMenu(): void {
    const currentLevel = Math.min(30, Math.max(1, this.deps.getProgress().currentLevel));
    const pending = pendingBattleCode();
    const active = activeBattleRef();
    const levelOptions = Array.from({ length: 30 }, (_, i) => i + 1)
      .map(
        (level) =>
          `<option value="${level}"${level === currentLevel ? ' selected' : ''}>Επίπεδο ${level}</option>`,
      )
      .join('');
    this.setBody(`
      <p>2–4 παίκτες, ίδια πίστα, κατάταξη για όλους! Στις μάχες τα βοηθήματα είναι απενεργοποιημένα και το σκορ δεν προστίθεται στο solo σύνολο.</p>
      ${active && this.profile && active.profileId === this.profile.id
        ? `<div class="cloud-actions"><button type="button" class="dialog-btn primary" id="resumeBattleBtn">↩️ Συνέχεια μάχης ${escapeHtml(active.code)}</button></div>`
        : ''}
      <form id="createBattleForm" class="cloud-form" novalidate>
        <h3>Νέα μάχη</h3>
        <label>Επίπεδο
          <select name="level">${levelOptions}</select>
        </label>
        <button type="submit" class="dialog-btn primary cloud-submit">⚔️ Δημιουργία μάχης</button>
      </form>
      <form id="joinBattleForm" class="cloud-form" novalidate>
        <h3>Μπες σε μάχη</h3>
        <label>Κωδικός μάχης
          <input name="code" type="text" autocomplete="off" autocapitalize="characters"
            spellcheck="false" placeholder="π.χ. K7X2" value="${escapeHtml(pending)}" required />
        </label>
        <button type="submit" class="dialog-btn cloud-submit">Μπες στη μάχη</button>
      </form>
      ${this.errorHtml()}`);

    this.q<HTMLButtonElement>('#resumeBattleBtn')?.addEventListener('click', (event) => {
      if (active) {
        void this.withBusy(event.currentTarget as HTMLButtonElement, async () => {
          await this.resumeActiveBattle(active.battleId, true);
        });
      }
    });

    const createForm = this.q<HTMLFormElement>('#createBattleForm') as HTMLFormElement;
    createForm.addEventListener('submit', (event) => {
      event.preventDefault();
      const level = Number(new FormData(createForm).get('level') ?? currentLevel);
      const submit = createForm.querySelector<HTMLButtonElement>('.cloud-submit');
      void this.withBusy(submit, async () => {
        const battle = await createBattle(level);
        await this.enterBattle(battle.id);
      });
    });

    const joinForm = this.q<HTMLFormElement>('#joinBattleForm') as HTMLFormElement;
    joinForm.addEventListener('submit', (event) => {
      event.preventDefault();
      const code = normalizeCode(String(new FormData(joinForm).get('code') ?? ''));
      if (!code) {
        this.showError('Γράψε τον κωδικό μάχης.');
        return;
      }
      const submit = joinForm.querySelector<HTMLButtonElement>('.cloud-submit');
      void this.withBusy(submit, async () => {
        await this.joinBattleByCode(code);
      });
    });
  }

  private async joinPendingBattle(code: string): Promise<void> {
    try {
      await this.joinBattleByCode(code);
    } catch (error) {
      this.showError(friendlyError(error));
    }
  }

  private async joinBattleByCode(code: string): Promise<void> {
    const battle = await joinBattle(code);
    setPendingBattleCode(null);
    await this.enterBattle(battle.id);
  }

  private async resumeActiveBattle(battleId: string, explicit = false): Promise<void> {
    try {
      const state = await fetchBattleState(battleId, this.profile?.familyId);
      if (!state || ['finished', 'cancelled', 'expired'].includes(state.battle.status)) {
        setActiveBattleRef(null);
        if (explicit && this.modalOpen) this.renderBattleMenu();
        return;
      }
      this.openModal('⚔️ Μάχη');
      await this.enterBattle(battleId);
      this.deps.toast('↩️ Συνεχίζεις τη μάχη σου.');
    } catch {
      if (explicit) this.showError('Δεν ήταν δυνατή η επανασύνδεση στη μάχη.');
    }
  }

  private async enterBattle(battleId: string): Promise<void> {
    this.cleanupBattleSession(false);
    const session: BattleSession = {
      battleId,
      state: null,
      unsubscribe: subscribeBattle(battleId, () => void this.refreshBattle()),
      pollTimer: window.setInterval(() => void this.refreshBattle(), 2500),
      reportTimer: window.setInterval(() => {
        const snapshot = this.deps.getBattleSnapshot();
        if (snapshot) this.reportBattleProgress(snapshot);
      }, 5000),
      countdownTimer: null,
      preparedBattleId: null,
      unlocked: false,
      localEnd: null,
      notifiedResolved: new Set<string>(),
      lastReportAt: 0,
      reportQueued: false,
      resultShown: false,
    };
    this.battleSession = session;
    if (this.profile) {
      setActiveBattleRef({ battleId, code: '', profileId: this.profile.id });
    }
    this.setBody('<p class="cloud-hint" aria-live="polite">Φόρτωση μάχης…</p>');
    await this.refreshBattle();
  }

  private cleanupBattleSession(exitToSolo: boolean): void {
    const session = this.battleSession;
    if (!session) return;
    session.unsubscribe();
    window.clearInterval(session.pollTimer);
    window.clearInterval(session.reportTimer);
    if (session.countdownTimer !== null) window.clearInterval(session.countdownTimer);
    this.battleSession = null;
    this.deps.setBattleBar(null);
    if (exitToSolo) this.deps.exitBattle();
  }

  private async refreshBattle(): Promise<void> {
    const session = this.battleSession;
    if (!session || !this.profile) return;
    let state: BattleState | null;
    try {
      state = await fetchBattleState(session.battleId, this.profile.familyId);
    } catch {
      return; // Polling/realtime will retry; keep the last known state.
    }
    if (this.battleSession !== session) return;
    if (!state) {
      setActiveBattleRef(null);
      this.cleanupBattleSession(true);
      this.deps.toast('Η μάχη δεν βρέθηκε.');
      if (this.modalOpen) this.renderBattleMenu();
      return;
    }
    session.state = state;
    setActiveBattleRef({
      battleId: state.battle.id,
      code: state.battle.code,
      profileId: this.profile.id,
    });
    this.handleBattleState(state);
  }

  private handleBattleState(state: BattleState): void {
    const session = this.battleSession;
    const profile = this.profile;
    if (!session || !profile) return;
    const { battle, players } = state;
    const me = meOf(players, profile.id);
    const opponents = opponentsOf(players, profile.id);

    if (battle.status === 'cancelled' || battle.status === 'expired') {
      setActiveBattleRef(null);
      this.cleanupBattleSession(true);
      this.deps.toast(
        battle.status === 'expired' ? 'Η μάχη έληξε.' : 'Η μάχη ακυρώθηκε.',
      );
      if (this.modalOpen) this.renderBattleMenu();
      return;
    }

    // Prepare the seeded board as soon as the countdown/playing begins so
    // every player sees the identical board.
    if (
      (battle.status === 'countdown' || battle.status === 'playing') &&
      session.preparedBattleId !== battle.id
    ) {
      session.preparedBattleId = battle.id;
      this.deps.prepareBattle(battle);
    }

    if (battle.status === 'countdown' || battle.status === 'playing') {
      const remaining = countdownSeconds(battle.startsAt, Date.now());
      if (!session.localEnd && (remaining === null || remaining <= 0)) {
        // The server row stays in 'countdown' until a progress/finish RPC
        // moves it to 'playing', so an elapsed countdown must unlock here
        // on every refresh, not only the first time.
        const firstUnlock = !session.unlocked;
        session.unlocked = true;
        this.deps.setBattleLocked(false);
        if (this.modalOpen) this.closeModal();
        if (firstUnlock) {
          this.deps.toast('⚔️ Ξεκίνα!');
          const snapshot = this.deps.getBattleSnapshot();
          if (snapshot) this.reportBattleProgress(snapshot);
        }
      } else if (!session.localEnd) {
        this.deps.setBattleLocked(true);
        this.startCountdownTicker();
      }
    }

    if (battle.status === 'playing' && me && !isResolved(me) && !session.localEnd) {
      for (const opponent of opponents) {
        if (!isResolved(opponent) || session.notifiedResolved.has(opponent.profileId)) {
          continue;
        }
        session.notifiedResolved.add(opponent.profileId);
        const name = opponent.displayName ?? 'Αντίπαλος';
        if (opponent.status === 'finished') {
          this.deps.toast(
            opponent.rank === 1
              ? `🏁 Ο/Η ${name} τερμάτισε πρώτος/η — συνέχισε για την κατάταξη!`
              : `🏁 Ο/Η ${name} τερμάτισε (${opponent.rank ?? ''}η θέση) — συνέχισε!`,
          );
        } else if (opponent.status === 'failed') {
          this.deps.toast(`💪 Ο/Η ${name} δεν τα κατάφερε — συνέχισε!`);
        } else {
          this.deps.toast(`👋 Ο/Η ${name} αποχώρησε από τη μάχη.`);
        }
      }
    }

    // Retry sending our finish/fail if the first attempt hit a network error.
    if (session.localEnd && !session.localEnd.sent) {
      void this.sendLocalEnd();
    }

    this.updateBattleBar(state);

    if (battle.status === 'finished') {
      if (session.localEnd) session.localEnd.sent = true;
      setActiveBattleRef(null);
      if (!session.resultShown) {
        session.resultShown = true;
        const me = this.profile
          ? meOf(players, this.profile.id)
          : null;
        if (this.profile && me && me.status !== 'left') {
          this.handleGameScore({
            game: 'triades',
            difficulty: 'battle',
            score: me.score,
            won: battle.winnerProfileId === this.profile.id || me.rank === 1,
            clientEventId: `battle:triades:${battle.id}:${this.profile.id}`,
          });
        }
        this.openModal('⚔️ Αποτέλεσμα μάχης');
      }
      if (this.modalOpen) this.renderBattlePanel();
      return;
    }

    if (this.modalOpen) this.renderBattlePanel();
  }

  private startCountdownTicker(): void {
    const session = this.battleSession;
    if (!session || session.countdownTimer !== null) return;
    const tick = () => {
      const current = this.battleSession;
      if (!current?.state) return;
      const remaining = countdownSeconds(current.state.battle.startsAt, Date.now());
      if (remaining !== null && remaining <= 0) {
        if (current.countdownTimer !== null) {
          window.clearInterval(current.countdownTimer);
          current.countdownTimer = null;
        }
        // Unlock locally right away; the server state catches up on poll.
        if (!current.localEnd) {
          const firstUnlock = !current.unlocked;
          current.unlocked = true;
          this.deps.setBattleLocked(false);
          if (this.modalOpen) this.closeModal();
          if (firstUnlock) {
            this.deps.toast('⚔️ Ξεκίνα!');
            const snapshot = this.deps.getBattleSnapshot();
            if (snapshot) this.reportBattleProgress(snapshot);
          }
        }
        void this.refreshBattle();
        return;
      }
      const shown = remaining !== null ? Math.ceil(remaining) : -1;
      if (shown !== this.lastCountdownShown) {
        this.lastCountdownShown = shown;
        if (this.modalOpen) this.renderBattlePanel();
      }
      if (current.state) this.updateBattleBar(current.state);
    };
    session.countdownTimer = window.setInterval(tick, 250);
    tick();
  }

  private updateBattleBar(state: BattleState): void {
    const profile = this.profile;
    if (!profile) return;
    const opponents = opponentsOf(state.players, profile.id);
    const me = meOf(state.players, profile.id);
    const remaining = countdownSeconds(state.battle.startsAt, Date.now());
    let statusText = BATTLE_STATUS_LABEL[state.battle.status];
    if (state.battle.status === 'countdown' && remaining !== null && remaining > 0) {
      statusText = `Ξεκινά σε ${Math.ceil(remaining)}…`;
    } else if (state.battle.status === 'countdown') {
      statusText = 'Παίζεται!';
    } else if (state.battle.status === 'waiting') {
      const active = activePlayers(state.players);
      const ready = active.filter((player) => player.ready).length;
      statusText = `Παίκτες ${active.length}/${MAX_BATTLE_PLAYERS} · Έτοιμοι ${ready}/${active.length}`;
    } else if (state.battle.status === 'playing') {
      const finished = state.players.filter((player) => player.status === 'finished').length;
      const stillPlaying = state.players.filter(
        (player) => player.status === 'playing' || player.status === 'ready',
      ).length;
      statusText =
        me?.status === 'finished'
          ? `Τερμάτισες ${me.rank ?? ''}ος/η · περιμένουμε ${stillPlaying}`
          : finished > 0
            ? `Τερμάτισαν ${finished} · παίζουν ακόμα ${stillPlaying}`
            : 'Η μάχη παίζεται!';
    }
    this.deps.setBattleBar({
      opponents: opponents.map((opponent) => ({
        label: `${opponent.avatar ?? '⭐'} ${opponent.displayName ?? 'Αντίπαλος'}`,
        ratio: battleProgressRatio(opponent),
        remaining: opponent.tilesRemaining,
        score: opponent.score,
        statusText:
          opponent.status === 'finished'
            ? `${medalForRank(opponent.rank)} Τερμάτισε${opponent.elapsedMs !== null ? ` · ${formatDuration(opponent.elapsedMs)}` : ''}`
            : PLAYER_STATUS_LABEL[opponent.status],
        rank: opponent.rank,
      })),
      statusText,
    });
  }


  /** Called by the game after every move/clear; throttled with trailing send. */
  reportBattleProgress(snapshot: BattleSnapshot): void {
    const session = this.battleSession;
    if (!session?.state || session.localEnd) return;
    const battle = session.state.battle;
    const remaining = countdownSeconds(battle.startsAt, Date.now());
    const started =
      battle.status === 'playing' ||
      (battle.status === 'countdown' && (remaining === null || remaining <= 0));
    if (!started) return;
    const now = Date.now();
    const send = () => {
      session.lastReportAt = Date.now();
      session.reportQueued = false;
      void updateBattleProgress(session.battleId, snapshot).catch(() => undefined);
    };
    if (now - session.lastReportAt >= 1200) {
      send();
    } else if (!session.reportQueued) {
      session.reportQueued = true;
      window.setTimeout(() => {
        if (this.battleSession === session && !session.localEnd) {
          const latest = this.deps.getBattleSnapshot() ?? snapshot;
          session.lastReportAt = Date.now();
          session.reportQueued = false;
          void updateBattleProgress(session.battleId, latest).catch(() => undefined);
        }
      }, 1200 - (now - session.lastReportAt));
    }
  }

  /** Called by the game when the local board is won or lost. */
  onBattleGameEnd(kind: 'won' | 'lost', snapshot: BattleSnapshot): void {
    const session = this.battleSession;
    if (!session || session.localEnd) return;
    session.localEnd = { kind, snapshot, sent: false };
    this.deps.setBattleLocked(true);
    void this.sendLocalEnd().then(() => this.refreshBattle());
    this.openModal('⚔️ Μάχη');
    if (session.state) this.renderBattlePanel();
  }

  private async sendLocalEnd(): Promise<void> {
    const session = this.battleSession;
    if (!session?.localEnd || session.localEnd.sent) return;
    const { kind, snapshot } = session.localEnd;
    try {
      if (kind === 'won') {
        await finishBattle(session.battleId, snapshot);
      } else {
        await failBattle(session.battleId, snapshot);
      }
      session.localEnd.sent = true;
    } catch {
      // Retried on the next poll via handleBattleState.
    }
  }

  private playerRowHtml(player: BattlePlayer, isMe: boolean): string {
    const ratio = Math.round(battleProgressRatio(player) * 100);
    return `<li class="battle-player${isMe ? ' me' : ''}">
      ${player.rank !== null ? `<span class="battle-rank" aria-label="Θέση ${player.rank}">${medalForRank(player.rank) || player.rank}</span>` : ''}
      <span class="profile-avatar" aria-hidden="true">${escapeHtml(player.avatar ?? '⭐')}</span>
      <span class="battle-player-main">
        <strong>${escapeHtml(player.displayName ?? 'Προφίλ')}${isMe ? ' (εσύ)' : ''}</strong>
        <span class="cloud-hint">${PLAYER_STATUS_LABEL[player.status]}${player.ready && player.status === 'joined' ? ' · Έτοιμος/η' : ''}</span>
        <span class="battle-progress" role="progressbar" aria-valuemin="0" aria-valuemax="100"
          aria-valuenow="${ratio}" aria-label="Πρόοδος ${escapeHtml(player.displayName ?? 'παίκτη')}">
          <span class="battle-progress-fill" style="width:${ratio}%"></span>
        </span>
        <span class="cloud-hint">Μένουν ${player.tilesRemaining} · Σκορ ${player.score} · Κινήσεις ${player.moves}${player.elapsedMs !== null ? ` · Χρόνος ${formatDuration(player.elapsedMs)}` : ''}</span>
      </span>
    </li>`;
  }

  /** Leaves the current tile battle from anywhere (panel or battle bar).
   * Asks for confirmation while the battle is actually being played.
   * Returns true when the player left (or there was nothing to leave). */
  async leaveCurrentBattle(): Promise<boolean> {
    const session = this.battleSession;
    if (!session) return true;
    const status = session.state?.battle.status;
    const me = this.profile
      ? session.state?.players.find(
          (player) => player.profileId === this.profile?.id,
        )
      : undefined;
    const resolved = session.localEnd !== null || (me ? isResolved(me) : false);
    if (
      (status === 'countdown' || status === 'playing') &&
      !resolved &&
      !window.confirm('Να αποχωρήσεις από τη μάχη;')
    ) {
      return false;
    }
    try {
      await leaveBattle(session.battleId);
    } catch {
      // Leaving locally regardless; the server expires stale battles.
    }
    setActiveBattleRef(null);
    this.cleanupBattleSession(true);
    return true;
  }

  private renderBattlePanel(): void {
    const session = this.battleSession;
    const profile = this.profile;
    if (!session?.state || !profile) return;
    const { battle, players } = session.state;
    const me = meOf(players, profile.id);
    const active = activePlayers(players);
    const readyCount = active.filter((player) => player.ready).length;
    const remaining = countdownSeconds(battle.startsAt, Date.now());
    // Skip re-rendering identical panels on every poll so focus and button
    // states are not disturbed; only meaningful changes redraw.
    const signature = JSON.stringify([
      battle.id,
      battle.status,
      battle.winnerProfileId,
      session.localEnd?.kind ?? '',
      battle.status === 'countdown' && remaining !== null && remaining > 0 ? Math.ceil(remaining) : 0,
      players.map((player) => [
        player.profileId,
        player.ready,
        player.status,
        player.tilesCleared,
        player.tilesRemaining,
        player.score,
        player.moves,
        player.elapsedMs,
        player.rank,
      ]),
    ]);
    if (signature === this.battlePanelSignature) return;
    this.battlePanelSignature = signature;
    const shareUrl = battleShareUrl(window.location.href, battle.code);

    let headline = '';
    let actions = '';
    if (battle.status === 'waiting') {
      headline =
        active.length < 2
          ? '<p>Περιμένουμε παίκτες (2–4). Μοιράσου τον κωδικό ή τον σύνδεσμο:</p>'
          : me?.ready
            ? `<p>Είσαι έτοιμος/η. Περιμένουμε τους υπόλοιπους (${readyCount}/${active.length} έτοιμοι)…</p>`
            : `<p>Παίκτες ${active.length}/${MAX_BATTLE_PLAYERS} · έτοιμοι ${readyCount}/${active.length}. Η μάχη ξεκινά όταν είναι όλοι έτοιμοι.</p>`;
      actions = `
        <p class="family-code" aria-label="Κωδικός μάχης">${escapeHtml(battle.code)}</p>
        <div class="cloud-actions">
          <button type="button" class="dialog-btn" id="copyBattleCodeBtn">📋 Κωδικός</button>
          <button type="button" class="dialog-btn" id="shareBattleBtn">🔗 Σύνδεσμος πρόσκλησης</button>
        </div>
        <div class="dialog-actions">
          <button type="button" class="dialog-btn primary" id="readyBtn" ${active.length < 2 ? 'disabled' : ''}>
            ${me?.ready ? '⏳ Περιμένω τους υπόλοιπους…' : '✅ Έτοιμος!'}
          </button>
          <button type="button" class="dialog-btn" id="leaveBattleBtn">🚪 Αποχώρηση</button>
        </div>`;
    } else if ((battle.status === 'countdown' || battle.status === 'playing') && remaining !== null && remaining > 0 && !session.unlocked) {
      headline = `<p class="battle-countdown" aria-live="assertive">${remaining !== null && remaining > 0 ? Math.ceil(remaining) : '…'}</p>
        <p>Ίδια πίστα για όλους. Καλή τύχη!</p>`;
      actions = `<div class="dialog-actions">
          <button type="button" class="dialog-btn" id="leaveBattleBtn">🚪 Αποχώρηση</button>
        </div>`;
    } else if (battle.status === 'playing' || battle.status === 'countdown') {
      const stillPlaying = players.filter(
        (player) => player.status === 'playing' || player.status === 'ready',
      ).length;
      const finishedCount = players.filter((player) => player.status === 'finished').length;
      if (session.localEnd?.kind === 'won' || me?.status === 'finished') {
        headline = `<p>🎉 Τερμάτισες${me?.rank ? ` στη θέση ${me.rank}` : ''}! Περιμένουμε να ολοκληρώσουν και οι υπόλοιποι (${stillPlaying} παίζουν ακόμα) για την τελική κατάταξη.</p>`;
      } else if (session.localEnd?.kind === 'lost' || me?.status === 'failed') {
        headline = `<p>😢 Ο δίσκος γέμισε. Περιμένουμε τους υπόλοιπους (${stillPlaying} παίζουν ακόμα) για την τελική κατάταξη.</p>`;
      } else if (finishedCount > 0) {
        headline = `<p>🏁 Τερμάτισαν ήδη ${finishedCount}. Συνέχισε για την καλύτερη δυνατή θέση!</p>`;
      } else {
        headline = '<p>Η μάχη παίζεται!</p>';
      }
      actions = `<div class="dialog-actions">
          ${session.localEnd || (me && isResolved(me)) ? '' : '<button type="button" class="dialog-btn primary" data-close>Συνέχεια παιχνιδιού</button>'}
          <button type="button" class="dialog-btn" id="leaveBattleBtn">${session.localEnd || (me && isResolved(me)) ? 'Κλείσιμο' : '🚪 Αποχώρηση'}</button>
        </div>`;
    } else if (battle.status === 'finished') {
      const outcome = battleOutcome(battle, players, profile.id);
      headline =
        outcome === 'win'
          ? '<p class="battle-result">🏆 Κέρδισες!</p>'
          : outcome === 'draw'
            ? '<p class="battle-result">🤝 Ισοπαλία — κανείς δεν τερμάτισε.</p>'
            : `<p class="battle-result">${medalForRank(me?.rank ?? null)} Θέση ${me?.rank ?? '—'}</p>`;
      actions = `<div class="dialog-actions">
          <button type="button" class="dialog-btn primary" id="rematchBtn">🔁 Ρεβάνς για όλους</button>
          <button type="button" class="dialog-btn" id="closeBattleBtn">Κλείσιμο</button>
        </div>`;
    }

    const panelKey = `${battle.id}:${battle.status}:${session.localEnd?.kind ?? ''}`;
    const focusPanel = panelKey !== this.battlePanelKey;
    this.battlePanelKey = panelKey;
    this.setBody(`
      <p class="cloud-hint">Επίπεδο ${battle.level} · Κωδικός ${escapeHtml(battle.code)} · ${BATTLE_STATUS_LABEL[battle.status]}</p>
      ${headline}
      <ul class="battle-players">
        ${(battle.status === 'finished' ? rankPlayers(players) : players)
          .map((player) => this.playerRowHtml(player, player.profileId === profile.id))
          .join('')}
        ${battle.status === 'waiting'
          ? Array.from({ length: Math.max(0, MAX_BATTLE_PLAYERS - active.length) }, () =>
              '<li class="battle-player empty"><span class="profile-avatar" aria-hidden="true">❓</span><span class="battle-player-main"><strong>Ελεύθερη θέση</strong></span></li>',
            ).join('')
          : ''}
      </ul>
      <p class="cloud-hint">Το σκορ της μάχης δεν προστίθεται στο solo σύνολο· η 1η θέση μετρά ως νίκη, οι υπόλοιπες ως ήττα, και χωρίς τερματισμό είναι ισοπαλία.</p>
      ${actions}
      ${this.errorHtml()}`, focusPanel);
    this.bindCloseButtons();

    this.q<HTMLButtonElement>('#copyBattleCodeBtn')?.addEventListener('click', () => {
      void this.copyText(battle.code, '📋 Ο κωδικός μάχης αντιγράφηκε.');
    });
    this.q<HTMLButtonElement>('#shareBattleBtn')?.addEventListener('click', () => {
      const shareData = {
        title: 'Τριάδες — Μάχη',
        text: `Μπες στη μάχη μου στις Τριάδες! Κωδικός: ${battle.code}`,
        url: shareUrl,
      };
      if (navigator.share) {
        void navigator.share(shareData).catch(() => undefined);
      } else {
        void this.copyText(shareUrl, '🔗 Ο σύνδεσμος αντιγράφηκε.');
      }
    });
    this.q<HTMLButtonElement>('#readyBtn')?.addEventListener('click', (event) => {
      void this.withBusy(event.currentTarget as HTMLButtonElement, async () => {
        await setBattleReady(battle.id, !(me?.ready ?? false));
        await this.refreshBattle();
      });
    });
    this.q<HTMLButtonElement>('#leaveBattleBtn')?.addEventListener('click', (event) => {
      void this.withBusy(event.currentTarget as HTMLButtonElement, async () => {
        if (await this.leaveCurrentBattle()) this.renderBattleMenu();
      });
    });
    this.q<HTMLButtonElement>('#rematchBtn')?.addEventListener('click', (event) => {
      void this.withBusy(event.currentTarget as HTMLButtonElement, async () => {
        const next = await rematchBattle(battle.id);
        this.cleanupBattleSession(true);
        await this.enterBattle(next.id);
      });
    });
    this.q<HTMLButtonElement>('#closeBattleBtn')?.addEventListener('click', () => {
      this.cleanupBattleSession(true);
      this.closeModal();
    });
  }
}
