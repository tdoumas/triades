import { symbolArtHtml } from '../game/gameArt';
import { escapeHtml } from '../cloud/helpers';
import { fetchDetectiveFamily, type DetectiveFamilyEntry } from '../cloud/detectiveParent';
import type { Profile } from '../cloud/types';
import { speakGreek, stopSpeaking } from '../speech';
import type { SoundEffect } from '../audio';
import { CASES, caseById, type Clue, type DetectiveCase } from './cases';
import {
  ActiveTimer,
  AVATAR_ACCESSORIES,
  AVATAR_HAIR,
  AVATAR_HAIR_COLORS,
  AVATAR_OUTFITS,
  AVATAR_SKINS,
  buildReport,
  CATEGORY_LABELS,
  closedCaseIds,
  DETECTIVE_STAGES,
  emptyStageStat,
  firstTryRate,
  freshAttemptStages,
  normalizeCurrent,
  rankFor,
  STAGE_LABELS,
  type CaseAttempt,
  type DetectiveAvatar,
  type DetectiveCategory,
  type DetectiveCurrent,
  type DetectiveScratch,
  type DetectiveStage,
  type DetectiveState,
  type MistakeRecord,
  type StageStat,
} from './engine';

/**
 * «Ο Φάκελος του Αγνώστου» UI: dark comic detective cases, solo only.
 * Clues arrive one at a time; each clue is worked in stages
 * (unknown → data → plan → solve → check) with structured answers,
 * graduated hints, a scratchpad and a calculator that unlocks only
 * after the plan is set. No score, no stars, no visible timer —
 * active time is measured invisibly for the shared progress report.
 * State is owned by main.ts (inside Progress) via deps.
 */

export interface DetectiveDeps {
  getProfile: () => Profile | null;
  getState: () => DetectiveState;
  saveState: (state: DetectiveState) => void;
  play: (effect: SoundEffect) => void;
  vibrate: (pattern: number | number[]) => void;
  toast: (message: string) => void;
  goGameHome: () => void;
}

type View = 'files' | 'avatar' | 'intro' | 'clue' | 'recap' | 'conclusion' | 'closed' | 'report';

const STAGE_ORDER: DetectiveStage[] = [...DETECTIVE_STAGES];
const STAGE_TITLES: Record<DetectiveStage, string> = {
  unknown: '🔎 Τι ψάχνουμε;',
  data: '🧩 Ποια δεδομένα χρειάζονται;',
  plan: '🗺️ Το σχέδιο',
  solve: '✏️ Λύσε το',
  check: '✅ Έλεγχος',
};

export function avatarSvg(avatar: DetectiveAvatar, size = 92): string {
  const hairBack =
    avatar.hair === 'long'
      ? `<path d="M28 38 Q24 84 34 96 L86 96 Q96 84 92 38 Q90 14 60 12 Q30 14 28 38Z" fill="${avatar.hairColor}"/>`
      : avatar.hair === 'curly'
        ? `<circle cx="34" cy="34" r="15" fill="${avatar.hairColor}"/><circle cx="52" cy="24" r="16" fill="${avatar.hairColor}"/><circle cx="70" cy="24" r="16" fill="${avatar.hairColor}"/><circle cx="87" cy="36" r="14" fill="${avatar.hairColor}"/><circle cx="30" cy="52" r="12" fill="${avatar.hairColor}"/><circle cx="90" cy="52" r="12" fill="${avatar.hairColor}"/>`
        : '';
  const hairTop =
    avatar.hair === 'bun'
      ? `<circle cx="60" cy="14" r="12" fill="${avatar.hairColor}"/><path d="M34 44 Q34 18 60 17 Q86 18 86 44 Q74 30 60 30 Q46 30 34 44Z" fill="${avatar.hairColor}"/>`
      : avatar.hair === 'bob'
        ? `<path d="M32 70 Q28 20 60 16 Q92 20 88 70 L76 70 Q80 38 60 34 Q40 38 44 70Z" fill="${avatar.hairColor}"/>`
        : avatar.hair === 'short'
          ? `<path d="M35 42 Q36 17 60 16 Q84 17 85 42 Q72 29 60 29 Q48 29 35 42Z" fill="${avatar.hairColor}"/>`
          : avatar.hair === 'curly'
            ? ''
            : `<path d="M34 46 Q36 18 60 16 Q84 18 86 46 Q74 31 60 31 Q46 31 34 46Z" fill="${avatar.hairColor}"/>`;
  const accessory =
    avatar.accessory === 'glasses'
      ? `<g fill="none" stroke="#1c1c28" stroke-width="3"><circle cx="48" cy="52" r="10"/><circle cx="72" cy="52" r="10"/><line x1="58" y1="52" x2="62" y2="52"/></g>`
      : avatar.accessory === 'hat'
        ? `<ellipse cx="60" cy="26" rx="34" ry="8" fill="#2e2a3a"/><path d="M42 26 Q44 6 60 5 Q76 6 78 26Z" fill="#3a3550"/><rect x="42" y="20" width="36" height="6" fill="#8c2f39"/>`
        : avatar.accessory === 'scarf'
          ? `<path d="M42 84 Q60 94 78 84 L80 96 Q60 104 40 96Z" fill="#8c2f39"/><rect x="68" y="92" width="12" height="24" rx="4" fill="#a63a47"/>`
          : avatar.accessory === 'badge'
            ? `<circle cx="82" cy="104" r="8" fill="#ffd43b" stroke="#b8860b" stroke-width="2"/><text x="82" y="109" text-anchor="middle" font-size="10" font-weight="900" fill="#5c4300">★</text>`
            : '';
  return `<svg class="dt-avatar" width="${size}" height="${size}" viewBox="0 0 120 120" role="img" aria-label="Η ντετέκτιβ ${escapeHtml(avatar.name || '')}">
    ${hairBack}
    <path d="M28 120 Q32 92 60 90 Q88 92 92 120Z" fill="${avatar.outfit}"/>
    <path d="M48 92 L60 108 L72 92 L66 90 L60 98 L54 90Z" fill="#f3ead8"/>
    <ellipse cx="60" cy="54" rx="25" ry="28" fill="${avatar.skin}"/>
    ${hairTop}
    <circle cx="50" cy="54" r="2.6" fill="#241d16"/><circle cx="70" cy="54" r="2.6" fill="#241d16"/>
    <path d="M44 46 Q50 43 55 46 M65 46 Q70 43 76 46" fill="none" stroke="#241d16" stroke-width="2" stroke-linecap="round"/>
    <path d="M52 68 Q60 73 68 68" fill="none" stroke="#8c4a3a" stroke-width="2.4" stroke-linecap="round"/>
    <circle cx="42" cy="63" r="4" fill="rgba(240,140,140,0.45)"/><circle cx="78" cy="63" r="4" fill="rgba(240,140,140,0.45)"/>
    ${accessory}
  </svg>`;
}

function formatMinutes(ms: number | null): string {
  if (ms === null) return '—';
  const seconds = Math.round(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

function formatAnswer(value: number, decimals: number): string {
  return value.toFixed(decimals).replace('.', ',');
}

export class DetectiveGame {
  private view: View = 'files';
  private caseId: string | null = null;
  private clueIndex = 0;
  private stage: DetectiveStage = 'unknown';
  private dataSelected = new Set<string>();
  private input = '';
  private feedback = '';
  private feedbackKind: 'ok' | 'warn' | 'hint' | '' = '';
  private hintLevel = 0;
  private stageMistakes = 0;
  private stageHints = 0;
  private planDone = false;
  private combined = false;
  private conclusionSel = new Map<string, string>();
  private evidenceSel = new Set<string>();
  private tool: 'none' | 'scratch' | 'calc' = 'none';
  private calcExpr = '';
  private calcResult = '';
  private note = '';
  private scratchByClue: Record<string, DetectiveScratch> = {};
  private pendingConfirm: { kind: 'restart' | 'switch'; caseId: string } | null =
    null;
  private leftCaseToastShown = false;
  private noteSaveTimer: number | null = null;
  private timer = new ActiveTimer();
  private attemptStages: Record<DetectiveStage, StageStat> = this.freshStages();
  private attemptCategories: Partial<Record<DetectiveCategory, StageStat>> = {};
  private attemptMistakes: MistakeRecord[] = [];
  private attemptHints = 0;
  private cluesSolved: string[] = [];
  private lastAttempt: CaseAttempt | null = null;
  private promoted = false;
  private reportEntries: DetectiveFamilyEntry[] | null = null;
  private reportProfileId: string | null = null;
  private avatarDraft: DetectiveAvatar | null = null;

  constructor(
    private readonly root: HTMLElement,
    private readonly deps: DetectiveDeps,
  ) {
    this.root.addEventListener('click', (event) => this.onClick(event));
    this.root.addEventListener('pointerdown', () => this.timer.interact());
    this.root.addEventListener('keydown', () => this.timer.interact());
    document.addEventListener('visibilitychange', () => {
      this.timer.setHidden(document.hidden);
    });
  }

  get isPlaying(): boolean {
    return (
      this.caseId !== null &&
      (this.view === 'intro' ||
        this.view === 'clue' ||
        this.view === 'recap' ||
        this.view === 'conclusion')
    );
  }

  get musicOn(): boolean {
    return this.deps.getState().musicOn;
  }

  show(): void {
    if (this.isPlaying) {
      this.timer.resume();
      this.timer.setHidden(document.hidden);
      this.leftCaseToastShown = false;
    }
    this.render();
  }

  hide(): void {
    stopSpeaking();
    // Back / exit / leaving the screen: everything is already
    // autosaved, so just fold the clock and say where she left off.
    if (this.isPlaying) {
      this.autosave();
      this.timer.pause();
      if (!this.leftCaseToastShown) {
        this.leftCaseToastShown = true;
        this.deps.toast('💾 Ο φάκελος έμεινε ανοιχτός εκεί που ήσουν.');
      }
    } else {
      this.timer.pause();
    }
    this.tool = 'none';
  }

  openSolo(): void {
    this.timer.pause();
    this.view = 'files';
    this.render();
  }

  openFiles(): void {
    this.timer.pause();
    this.view = 'files';
    this.render();
  }

  openReport(): void {
    this.timer.pause();
    this.view = 'report';
    this.reportEntries = null;
    this.reportProfileId = this.deps.getProfile()?.id ?? null;
    this.render();
    void this.loadReport();
  }

  refreshFromProgress(): void {
    if (!this.root.hidden && !this.isPlaying) this.render();
  }

  private freshStages(): Record<DetectiveStage, StageStat> {
    return freshAttemptStages();
  }

  /**
   * Autosave the whole half-finished case. Called on every render
   * while a case is open (every tap, key, hint, mistake, stage
   * change), so back / exit / app close never loses work and the
   * attempt statistics continue instead of resetting.
   */
  private autosave(): void {
    if (!this.caseId || !this.isPlaying) return;
    const timing = this.timer.snapshot();
    const current: DetectiveCurrent = {
      caseId: this.caseId,
      clueIndex: this.clueIndex,
      updatedAt: Date.now(),
      view: this.view as DetectiveCurrent['view'],
      stage: this.stage,
      dataSelected: [...this.dataSelected],
      input: this.input,
      planDone: this.planDone,
      combined: this.combined,
      hintLevel: this.hintLevel,
      stageMistakes: this.stageMistakes,
      stageHints: this.stageHints,
      attemptStages: this.attemptStages,
      attemptCategories: this.attemptCategories,
      attemptMistakes: this.attemptMistakes,
      attemptHints: this.attemptHints,
      cluesSolved: this.cluesSolved,
      conclusionSel: Object.fromEntries(this.conclusionSel),
      evidenceSel: [...this.evidenceSel],
      scratch: this.scratchByClue,
      activeMs: timing.activeMs,
      totalMs: timing.totalMs,
    };
    this.save((state) => ({ ...state, current, currentUpdatedAt: current.updatedAt }));
  }

  private get currentCase(): DetectiveCase | null {
    return this.caseId ? caseById(this.caseId) : null;
  }

  private get clue(): Clue | null {
    return this.currentCase?.clues[this.clueIndex] ?? null;
  }

  private save(mutator: (state: DetectiveState) => DetectiveState): void {
    this.deps.saveState(mutator(this.deps.getState()));
  }

  // -------------------------------------------------------------- actions

  private onClick(event: Event): void {
    const target = event.target as HTMLElement;
    const btn = target.closest<HTMLButtonElement>('[data-dt]');
    if (!btn || btn.disabled) return;
    const action = btn.dataset.dt ?? '';
    const value = btn.dataset.value ?? '';
    if (action !== 'hint') this.deps.play('button');
    switch (action) {
      case 'open-case': {
        const current = normalizeCurrent(this.deps.getState().current);
        if (current?.caseId === value) {
          // The open case's card continues it — never restarts it.
          this.resumeCurrent();
        } else if (current) {
          // Opening another case must not silently drop progress.
          this.pendingConfirm = { kind: 'switch', caseId: value };
          this.view = 'files';
          this.render();
        } else {
          this.startCase(value);
        }
        break;
      }
      case 'resume-case':
        this.resumeCurrent();
        break;
      case 'restart-case':
        this.pendingConfirm = { kind: 'restart', caseId: value };
        this.view = 'files';
        this.render();
        break;
      case 'confirm-pending': {
        const pending = this.pendingConfirm;
        this.pendingConfirm = null;
        if (pending) this.startCase(pending.caseId);
        break;
      }
      case 'cancel-pending':
        this.pendingConfirm = null;
        this.render();
        break;
      case 'avatar':
        this.avatarDraft = { ...this.deps.getState().avatar };
        if (!this.avatarDraft.name) {
          this.avatarDraft.name = this.deps.getProfile()?.displayName ?? '';
        }
        this.view = 'avatar';
        this.render();
        break;
      case 'avatar-hair':
        if (this.avatarDraft) this.avatarDraft.hair = value as DetectiveAvatar['hair'];
        this.render();
        break;
      case 'avatar-hair-color':
        if (this.avatarDraft) this.avatarDraft.hairColor = value;
        this.render();
        break;
      case 'avatar-skin':
        if (this.avatarDraft) this.avatarDraft.skin = value;
        this.render();
        break;
      case 'avatar-outfit':
        if (this.avatarDraft) this.avatarDraft.outfit = value;
        this.render();
        break;
      case 'avatar-accessory':
        if (this.avatarDraft) {
          this.avatarDraft.accessory = value as DetectiveAvatar['accessory'];
        }
        this.render();
        break;
      case 'avatar-save': {
        const nameInput = this.root.querySelector<HTMLInputElement>('#dtNameInput');
        const draft = this.avatarDraft ?? { ...this.deps.getState().avatar };
        draft.name = (nameInput?.value ?? draft.name).trim().slice(0, 24);
        draft.updatedAt = Date.now();
        this.save((state) => ({ ...state, avatar: draft }));
        this.avatarDraft = null;
        this.view = 'files';
        this.deps.toast('🕵️ Η ντετέκτιβ είναι έτοιμη!');
        this.render();
        break;
      }
      case 'files':
        stopSpeaking();
        this.timer.pause();
        this.view = 'files';
        this.render();
        break;
      case 'report':
        this.openReport();
        break;
      case 'report-profile':
        this.reportProfileId = value;
        this.render();
        break;
      case 'game-home':
        stopSpeaking();
        this.timer.pause();
        this.deps.goGameHome();
        break;
      case 'begin-clues':
        this.beginClue(this.clueIndex);
        break;
      case 'choice':
        this.answerChoice(value);
        break;
      case 'data-toggle':
        if (this.dataSelected.has(value)) this.dataSelected.delete(value);
        else this.dataSelected.add(value);
        this.render();
        break;
      case 'data-check':
        this.checkData();
        break;
      case 'combine':
        this.combined = true;
        this.deps.play('clue');
        this.render();
        break;
      case 'key':
        this.pressKey(value);
        break;
      case 'solve-check':
        this.checkSolve();
        break;
      case 'hint':
        this.useHint();
        break;
      case 'speak': {
        const clue = this.clue;
        if (clue) speakGreek(`${clue.panel.line} ${clue.story}`, 0.95);
        break;
      }
      case 'tool-scratch':
        this.tool = this.tool === 'scratch' ? 'none' : 'scratch';
        this.render();
        this.bindScratchpad();
        break;
      case 'tool-calc':
        if (!this.planDone) {
          this.deps.toast('🧮 Το κομπιουτεράκι ξεκλειδώνει αφού στήσεις το σχέδιο.');
          break;
        }
        this.tool = this.tool === 'calc' ? 'none' : 'calc';
        this.render();
        break;
      case 'tool-close':
        this.tool = 'none';
        this.render();
        break;
      case 'scratch-clear': {
        const canvas = this.root.querySelector<HTMLCanvasElement>('#dtScratch');
        const ctx = canvas?.getContext('2d');
        if (canvas && ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
        this.storeScratch('');
        this.autosave();
        break;
      }
      case 'calc-key':
        this.pressCalc(value);
        break;
      case 'music-toggle': {
        const state = this.deps.getState();
        this.save((s) => ({ ...s, musicOn: !state.musicOn, musicUpdatedAt: Date.now() }));
        this.render();
        break;
      }
      case 'next-clue':
        this.beginClue(this.clueIndex + 1);
        break;
      case 'to-conclusion':
        this.view = 'conclusion';
        this.conclusionSel.clear();
        this.evidenceSel.clear();
        this.feedback = '';
        this.render();
        break;
      case 'conclusion-field': {
        const [field, option] = value.split(':');
        if (field && option) this.conclusionSel.set(field, option);
        this.render();
        break;
      }
      case 'evidence-toggle':
        if (this.evidenceSel.has(value)) this.evidenceSel.delete(value);
        else this.evidenceSel.add(value);
        this.render();
        break;
      case 'conclusion-check':
        this.checkConclusion();
        break;
      case 'next-case': {
        const next = CASES.find(
          (c) => c.number === (this.currentCase?.number ?? 0) + 1,
        );
        if (next) this.startCase(next.id);
        else {
          this.view = 'files';
          this.render();
        }
        break;
      }
      default:
        break;
    }
  }

  /** Start a case from scratch (explicit restart / new case only). */
  private startCase(caseId: string): void {
    const detectiveCase = caseById(caseId);
    if (!detectiveCase) return;
    stopSpeaking();
    this.caseId = caseId;
    this.clueIndex = 0;
    this.stage = 'unknown';
    this.resetStage();
    this.planDone = false;
    this.combined = false;
    this.conclusionSel.clear();
    this.evidenceSel.clear();
    this.scratchByClue = {};
    this.note = '';
    this.attemptStages = this.freshStages();
    this.attemptCategories = {};
    this.attemptMistakes = [];
    this.attemptHints = 0;
    this.cluesSolved = [];
    this.lastAttempt = null;
    this.promoted = false;
    this.pendingConfirm = null;
    this.leftCaseToastShown = false;
    this.timer.start();
    this.view = 'intro';
    this.feedback = '';
    this.feedbackKind = '';
    this.render(); // autosaves the fresh open case
  }

  /** Continue the autosaved case exactly where she left it. */
  private resumeCurrent(): void {
    const current = normalizeCurrent(this.deps.getState().current);
    if (!current) return;
    const detectiveCase = caseById(current.caseId);
    if (!detectiveCase) return;
    stopSpeaking();
    this.caseId = current.caseId;
    this.clueIndex = Math.min(current.clueIndex, detectiveCase.clues.length - 1);
    this.stage = current.stage;
    this.dataSelected = new Set(current.dataSelected);
    this.input = current.input;
    this.planDone = current.planDone;
    this.combined = current.combined;
    this.hintLevel = current.hintLevel;
    this.stageMistakes = current.stageMistakes;
    this.stageHints = current.stageHints;
    this.attemptStages = current.attemptStages;
    this.attemptCategories = current.attemptCategories;
    this.attemptMistakes = current.attemptMistakes;
    this.attemptHints = current.attemptHints;
    this.cluesSolved =
      current.cluesSolved.length > 0
        ? current.cluesSolved
        : detectiveCase.clues.slice(0, this.clueIndex).map((clue) => clue.id);
    this.conclusionSel = new Map(Object.entries(current.conclusionSel));
    this.evidenceSel = new Set(current.evidenceSel);
    this.scratchByClue = current.scratch;
    this.note = this.scratchByClue[this.clue?.id ?? '']?.note ?? '';
    this.lastAttempt = null;
    this.promoted = false;
    this.pendingConfirm = null;
    this.leftCaseToastShown = false;
    this.tool = 'none';
    this.feedback = '';
    this.feedbackKind = '';
    this.timer.start(current.activeMs, current.totalMs);
    this.view = current.view;
    this.render();
  }

  private beginClue(index: number): void {
    const detectiveCase = this.currentCase;
    if (!detectiveCase) return;
    if (index >= detectiveCase.clues.length) {
      this.view = 'conclusion';
      this.render(); // autosaves
      return;
    }
    this.clueIndex = index;
    this.stage = 'unknown';
    this.resetStage();
    this.planDone = false;
    this.combined = false;
    this.note = this.scratchByClue[this.clue?.id ?? '']?.note ?? '';
    this.view = 'clue';
    this.timer.resume();
    this.deps.play('clue');
    this.render(); // autosaves
  }

  private resetStage(): void {
    this.dataSelected.clear();
    this.input = '';
    this.feedback = '';
    this.feedbackKind = '';
    this.hintLevel = 0;
    this.stageMistakes = 0;
    this.stageHints = 0;
  }

  private recordMistake(chosen: string): void {
    const clue = this.clue;
    if (!clue || !this.caseId) return;
    this.stageMistakes += 1;
    this.attemptMistakes.push({
      caseId: this.caseId,
      clueId: clue.id,
      stage: this.stage,
      category: clue.category,
      chosen: chosen.slice(0, 80),
      at: Date.now(),
    });
    this.deps.play('wrong');
    this.deps.vibrate(60);
    if (this.stageMistakes >= 2 && this.hintLevel < 2) {
      this.hintLevel = 2;
      this.stageHints += 1;
      this.attemptHints += 1;
    }
  }

  private completeStage(): void {
    const clue = this.clue;
    if (!clue) return;
    const firstTry = this.stageMistakes === 0 && this.stageHints === 0;
    const stageStat = this.attemptStages[this.stage];
    stageStat.done += 1;
    stageStat.mistakes += this.stageMistakes;
    stageStat.hints += this.stageHints;
    if (firstTry) stageStat.firstTry += 1;
    const categoryStat =
      this.attemptCategories[clue.category] ?? emptyStageStat();
    categoryStat.done += 1;
    categoryStat.mistakes += this.stageMistakes;
    categoryStat.hints += this.stageHints;
    if (firstTry) categoryStat.firstTry += 1;
    this.attemptCategories[clue.category] = categoryStat;
    if (this.stage === 'plan') this.planDone = true;
    this.deps.play('correct');
    const nextIndex = STAGE_ORDER.indexOf(this.stage) + 1;
    if (nextIndex >= STAGE_ORDER.length) {
      if (!this.cluesSolved.includes(clue.id)) this.cluesSolved.push(clue.id);
      this.view = 'recap';
      this.feedback = '';
      this.render();
      return;
    }
    this.stage = STAGE_ORDER[nextIndex] as DetectiveStage;
    this.resetStage();
    this.feedback = '✔️ Σωστά! Συνεχίζουμε.';
    this.feedbackKind = 'ok';
    this.render();
  }

  private answerChoice(id: string): void {
    const clue = this.clue;
    if (!clue) return;
    const stageData =
      this.stage === 'unknown'
        ? clue.unknown
        : this.stage === 'plan'
          ? clue.plan
          : this.stage === 'check'
            ? clue.check
            : null;
    if (!stageData) return;
    if (id === stageData.correctId) {
      this.completeStage();
      return;
    }
    const chosen = stageData.options.find((option) => option.id === id);
    this.recordMistake(chosen?.label ?? id);
    this.feedback =
      this.stage === 'unknown'
        ? '🤔 Όχι αυτό ψάχνουμε εδώ. Ξαναδιάβασε το στοιχείο: τι ακριβώς μας λείπει;'
        : this.stage === 'plan'
          ? '🤔 Αυτό το σχέδιο δεν ταιριάζει στα δεδομένα. Σκέψου τη σχέση ανάμεσα στους αριθμούς.'
          : '🤔 Ο έλεγχος δεν βγαίνει έτσι. Βάλε την απάντησή σου πίσω στο πρόβλημα.';
    this.feedbackKind = 'warn';
    this.render();
  }

  private checkData(): void {
    const clue = this.clue;
    if (!clue) return;
    const useful = new Set(clue.data.filter((d) => d.useful).map((d) => d.id));
    const exact =
      this.dataSelected.size === useful.size &&
      [...this.dataSelected].every((id) => useful.has(id));
    if (exact) {
      this.completeStage();
      return;
    }
    const wrongLabels = clue.data
      .filter((d) => this.dataSelected.has(d.id) !== d.useful)
      .map((d) => d.label)
      .join(' · ');
    this.recordMistake(wrongLabels || '—');
    this.feedback =
      '🤔 Κάτι δεν ταιριάζει: ή λείπει χρήσιμο δεδομένο ή μπήκε άσχετο. Ρώτα για κάθε κάρτα: «με βοηθάει να βρω τον άγνωστο;»';
    this.feedbackKind = 'warn';
    this.render();
  }

  private pressKey(key: string): void {
    if (key === 'back') this.input = this.input.slice(0, -1);
    else if (key === ',') {
      if (!this.input.includes(',')) this.input += this.input ? ',' : '0,';
    } else if (this.input.replace(',', '').length < 9) {
      this.input += key;
    }
    this.render();
  }

  private checkSolve(): void {
    const clue = this.clue;
    if (!clue) return;
    const value = Number(this.input.replace(',', '.'));
    if (!this.input || !Number.isFinite(value)) {
      this.deps.toast('✏️ Γράψε πρώτα την απάντησή σου.');
      return;
    }
    const tolerance = clue.solve.decimals > 0 ? 0.001 : 0.0001;
    if (Math.abs(value - clue.solve.answer) <= tolerance) {
      this.completeStage();
      return;
    }
    this.recordMistake(`${this.input} ${clue.solve.unit}`);
    this.feedback = `🤔 Το ${this.input} ${clue.solve.unit} δεν βγαίνει. Έλεγξε το σχέδιό σου βήμα βήμα — μπορείς να ανοίξεις το πρόχειρο.`;
    this.feedbackKind = 'warn';
    this.render();
  }

  private useHint(): void {
    if (this.hintLevel >= 3) {
      this.deps.toast('💡 Αυτή ήταν η τελευταία βοήθεια για αυτό το στάδιο.');
      return;
    }
    this.hintLevel += 1;
    this.stageHints += 1;
    this.attemptHints += 1;
    this.deps.play('hint');
    this.render();
  }

  private checkConclusion(): void {
    const detectiveCase = this.currentCase;
    if (!detectiveCase) return;
    const fieldsOk = detectiveCase.conclusion.fields.every(
      (field) => this.conclusionSel.get(field.key) === field.correctId,
    );
    const evidenceOk =
      this.evidenceSel.size === detectiveCase.conclusion.correctEvidenceIds.length &&
      detectiveCase.conclusion.correctEvidenceIds.every((id) =>
        this.evidenceSel.has(id),
      );
    if (fieldsOk && evidenceOk) {
      this.closeCase();
      return;
    }
    this.stage = 'check';
    const chosen = detectiveCase.conclusion.fields
      .map((field) => {
        const option = field.options.find(
          (o) => o.id === this.conclusionSel.get(field.key),
        );
        return option?.label ?? '—';
      })
      .join(' · ');
    this.recordMistake(`Συμπέρασμα: ${chosen}`);
    this.feedback = !fieldsOk
      ? '🤔 Το συμπέρασμα δεν συμφωνεί με όλα τα στοιχεία. Ξαναδές την ανακεφαλαίωση κάθε στοιχείου.'
      : '🤔 Το συμπέρασμα είναι σωστό, αλλά η τεκμηρίωση θέλει τα στοιχεία που πραγματικά το αποδεικνύουν.';
    this.feedbackKind = 'warn';
    this.render();
  }

  private closeCase(): void {
    const detectiveCase = this.currentCase;
    if (!detectiveCase) return;
    const timing = this.timer.finish();
    const before = closedCaseIds(this.deps.getState()).length;
    const attempt: CaseAttempt = {
      id: `att-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      caseId: detectiveCase.id,
      finishedAt: Date.now(),
      activeMs: timing.activeMs,
      totalMs: timing.totalMs,
      hints: this.attemptHints,
      mistakes: this.attemptMistakes,
      stages: this.attemptStages,
      categories: this.attemptCategories,
      cluesSolved: this.cluesSolved,
    };
    this.lastAttempt = attempt;
    this.save((state) => ({
      ...state,
      history: [...state.history, attempt].slice(-40),
      current: null,
      currentUpdatedAt: Date.now(),
    }));
    const after = closedCaseIds(this.deps.getState()).length;
    this.promoted = rankFor(after).title !== rankFor(before).title;
    this.view = 'closed';
    this.tool = 'none';
    this.deps.play('caseClose');
    this.deps.vibrate([60, 40, 90]);
    this.render();
  }

  // ---------------------------------------------------------------- tools

  private storeScratch(drawing: string): void {
    const clueId = this.clue?.id;
    if (!clueId) return;
    const entry = this.scratchByClue[clueId] ?? { note: '', drawing: '' };
    entry.note = this.note;
    entry.drawing = drawing;
    if (entry.note || entry.drawing) this.scratchByClue[clueId] = entry;
    else delete this.scratchByClue[clueId];
  }

  private bindScratchpad(): void {
    const canvas = this.root.querySelector<HTMLCanvasElement>('#dtScratch');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const savedDrawing = this.scratchByClue[this.clue?.id ?? '']?.drawing;
    if (savedDrawing) {
      const img = new Image();
      img.onload = () => ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      img.src = savedDrawing;
    }
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#26355e';
    let drawing = false;
    let last: { x: number; y: number } | null = null;
    const pos = (event: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      return {
        x: ((event.clientX - rect.left) / rect.width) * canvas.width,
        y: ((event.clientY - rect.top) / rect.height) * canvas.height,
      };
    };
    canvas.addEventListener('pointerdown', (event) => {
      drawing = true;
      last = pos(event);
      canvas.setPointerCapture(event.pointerId);
    });
    canvas.addEventListener('pointermove', (event) => {
      if (!drawing || !last) return;
      const next = pos(event);
      ctx.beginPath();
      ctx.moveTo(last.x, last.y);
      ctx.lineTo(next.x, next.y);
      ctx.stroke();
      last = next;
    });
    const stop = () => {
      if (drawing) {
        this.storeScratch(canvas.toDataURL('image/png'));
        this.autosave();
      }
      drawing = false;
      last = null;
    };
    canvas.addEventListener('pointerup', stop);
    canvas.addEventListener('pointercancel', stop);
  }

  private pressCalc(key: string): void {
    if (key === 'C') {
      this.calcExpr = '';
      this.calcResult = '';
    } else if (key === '=') {
      const value = evaluateExpression(this.calcExpr);
      this.calcResult =
        value === null ? '⚠️' : String(Math.round(value * 1000) / 1000).replace('.', ',');
    } else if (key === 'back') {
      this.calcExpr = this.calcExpr.slice(0, -1);
    } else if (this.calcExpr.length < 24) {
      this.calcExpr += key;
    }
    this.render();
  }

  private async loadReport(): Promise<void> {
    const profile = this.deps.getProfile();
    if (!profile || profile.role !== 'parent') return;
    try {
      this.reportEntries = await fetchDetectiveFamily(profile.familyId);
    } catch {
      this.reportEntries = null;
    }
    if (this.view === 'report') this.render();
  }

  // -------------------------------------------------------------- render

  private render(): void {
    this.autosave();
    switch (this.view) {
      case 'files':
        this.root.innerHTML = this.filesHtml();
        break;
      case 'avatar':
        this.root.innerHTML = this.avatarHtml();
        break;
      case 'intro':
        this.root.innerHTML = this.introHtml();
        break;
      case 'clue':
        this.root.innerHTML = this.clueHtml();
        break;
      case 'recap':
        this.root.innerHTML = this.recapHtml();
        break;
      case 'conclusion':
        this.root.innerHTML = this.conclusionHtml();
        break;
      case 'closed':
        this.root.innerHTML = this.closedHtml();
        break;
      case 'report':
        this.root.innerHTML = this.reportHtml();
        break;
    }
    if (this.tool === 'scratch') this.bindScratchpad();
    const noteEl = this.root.querySelector<HTMLTextAreaElement>('#dtNote');
    if (noteEl) {
      noteEl.value = this.note;
      noteEl.addEventListener('input', () => {
        this.note = noteEl.value;
        const clueId = this.clue?.id;
        if (clueId) {
          const entry = this.scratchByClue[clueId] ?? { note: '', drawing: '' };
          entry.note = this.note;
          if (entry.note || entry.drawing) this.scratchByClue[clueId] = entry;
          else delete this.scratchByClue[clueId];
        }
        if (this.noteSaveTimer !== null) window.clearTimeout(this.noteSaveTimer);
        this.noteSaveTimer = window.setTimeout(() => {
          this.noteSaveTimer = null;
          this.autosave();
        }, 400);
      });
    }
  }

  private toolbarHtml(): string {
    const detectiveCase = this.currentCase;
    const state = this.deps.getState();
    const dots = detectiveCase
      ? detectiveCase.clues
          .map(
            (_, i) =>
              `<span class="dt-dot${i < this.clueIndex || this.view === 'conclusion' ? ' done' : i === this.clueIndex ? ' now' : ''}"></span>`,
          )
          .join('')
      : '';
    return `<div class="dt-toolbar">
      <span class="dt-case-chip">🗂️ ${detectiveCase ? `Φάκελος ${String(detectiveCase.number).padStart(3, '0')}` : ''}</span>
      <span class="dt-dots" aria-hidden="true">${dots}</span>
      <span class="dt-tools">
        <button type="button" class="dt-tool" data-dt="tool-scratch" aria-label="Πρόχειρο">✏️</button>
        <button type="button" class="dt-tool${this.planDone ? '' : ' locked'}" data-dt="tool-calc" aria-label="Κομπιουτεράκι">🧮</button>
        <button type="button" class="dt-tool" data-dt="music-toggle" aria-label="Μουσική">${state.musicOn ? '🎵' : '🔇'}</button>
      </span>
    </div>
    ${this.toolHtml()}`;
  }

  private toolHtml(): string {
    if (this.tool === 'scratch') {
      return `<div class="dt-tool-panel">
        <div class="dt-tool-head"><strong>✏️ Πρόχειρο</strong>
          <span>
            <button type="button" class="dt-mini" data-dt="scratch-clear">Καθαρισμός</button>
            <button type="button" class="dt-mini" data-dt="tool-close">Κλείσιμο</button>
          </span>
        </div>
        <canvas id="dtScratch" class="dt-scratch" width="640" height="360"></canvas>
        <textarea id="dtNote" class="dt-note" rows="2" placeholder="Σημείωση ντετέκτιβ (προαιρετική)…"></textarea>
      </div>`;
    }
    if (this.tool === 'calc') {
      const keys = ['7', '8', '9', '÷', '4', '5', '6', '×', '1', '2', '3', '−', '0', ',', 'back', '+'];
      return `<div class="dt-tool-panel">
        <div class="dt-tool-head"><strong>🧮 Κομπιουτεράκι</strong>
          <button type="button" class="dt-mini" data-dt="tool-close">Κλείσιμο</button>
        </div>
        <div class="dt-calc-display">${escapeHtml(this.calcExpr || '0')}${this.calcResult ? ` <strong>= ${escapeHtml(this.calcResult)}</strong>` : ''}</div>
        <div class="dt-calc-keys">
          ${keys.map((key) => `<button type="button" class="dt-key" data-dt="calc-key" data-value="${key}">${key === 'back' ? '⌫' : key}</button>`).join('')}
          <button type="button" class="dt-key" data-dt="calc-key" data-value="C">C</button>
          <button type="button" class="dt-key dt-key-wide" data-dt="calc-key" data-value="=">=</button>
        </div>
      </div>`;
    }
    return '';
  }

  private resumeLabel(current: DetectiveCurrent): string {
    const detectiveCase = caseById(current.caseId);
    if (!detectiveCase) return '';
    const where =
      current.view === 'conclusion'
        ? 'στο συμπέρασμα'
        : current.view === 'recap'
          ? `στοιχείο ${current.clueIndex + 1} από ${detectiveCase.clues.length} · ανακεφαλαίωση`
          : current.view === 'intro'
            ? 'στην αρχή της υπόθεσης'
            : `στοιχείο ${current.clueIndex + 1} από ${detectiveCase.clues.length} · ${STAGE_TITLES[current.stage]}`;
    return `Φάκελος ${String(detectiveCase.number).padStart(3, '0')} — ${detectiveCase.title} · ${where}`;
  }

  private filesHtml(): string {
    const state = this.deps.getState();
    const closed = new Set(closedCaseIds(state));
    const report = buildReport(state);
    const name = state.avatar.name || this.deps.getProfile()?.displayName || 'Ντετέκτιβ';
    const current = normalizeCurrent(state.current);
    const openCase = current ? caseById(current.caseId) : null;
    const cards = CASES.map((detectiveCase, index) => {
      const previous = CASES[index - 1];
      const unlocked =
        index === 0 || closed.has(detectiveCase.id) || (previous ? closed.has(previous.id) : false);
      const done = closed.has(detectiveCase.id);
      const isOpen = current?.caseId === detectiveCase.id;
      return `<div class="dt-file${done ? ' done' : ''}${unlocked ? '' : ' locked'}${isOpen ? ' open' : ''}">
        <button type="button" class="dt-file-open" data-dt="open-case" data-value="${detectiveCase.id}" ${unlocked ? '' : 'disabled'}>
          <span class="dt-file-icon" aria-hidden="true">${unlocked ? symbolArtHtml(detectiveCase.icon) : '🔒'}</span>
          <span class="dt-file-main">
            <strong>Φάκελος ${String(detectiveCase.number).padStart(3, '0')} — ${escapeHtml(detectiveCase.title)}</strong>
            <small>${escapeHtml(detectiveCase.setting)} · ${detectiveCase.clues.length} στοιχεία${detectiveCase.challenge ? ' · ⭐ Φάκελος πρόκλησης' : ''}${isOpen && current ? ` · 💾 ανοιχτός: ${escapeHtml(this.resumeLabel(current).split('· ').slice(1).join('· '))}` : ''}</small>
          </span>
          <span class="dt-file-stamp">${isOpen ? '💾 ΑΝΟΙΧΤΟΣ' : done ? '✔️ ΚΛΕΙΣΤΟΣ' : unlocked ? '▶️' : ''}</span>
        </button>
        ${isOpen ? `<button type="button" class="dt-file-restart" data-dt="restart-case" data-value="${detectiveCase.id}">↺ Από την αρχή</button>` : ''}
      </div>`;
    }).join('');
    const pending = this.pendingConfirm;
    const pendingCase = pending ? caseById(pending.caseId) : null;
    const confirmHtml =
      pending && pendingCase
        ? `<div class="dt-confirm" role="alertdialog" aria-label="Επιβεβαίωση">
            <p>${
              pending.kind === 'restart'
                ? `⚠️ Να ξεκινήσει ο «${escapeHtml(pendingCase.title)}» από την αρχή; Η πρόοδος στον ανοιχτό φάκελο θα χαθεί.`
                : `⚠️ Έχεις ανοιχτό τον φάκελο «${escapeHtml(openCase?.title ?? '')}» (${current ? escapeHtml(this.resumeLabel(current).split('· ').slice(1).join('· ')) : ''}). Αν ανοίξεις τον «${escapeHtml(pendingCase.title)}», η πρόοδος του ανοιχτού θα χαθεί.`
            }</p>
            <div class="dt-confirm-actions">
              <button type="button" class="dt-big" data-dt="cancel-pending">${pending.kind === 'restart' ? 'Όχι, συνέχισε εκεί που ήμουν' : 'Μείνε στον ανοιχτό φάκελο'}</button>
              <button type="button" class="dt-big dt-danger" data-dt="confirm-pending">${pending.kind === 'restart' ? 'Ναι, από την αρχή' : 'Άνοιξε τον νέο φάκελο'}</button>
            </div>
          </div>`
        : '';
    return `<div class="dt-stage">
      <div class="dt-office">
        ${avatarSvg(state.avatar, 86)}
        <div class="dt-office-main">
          <h2>${escapeHtml(name)}</h2>
          <p>${report.rank.icon} ${report.rank.title} · 🗂️ ${report.closedCases} κλεισμένοι φάκελοι</p>
          <div class="dt-office-actions">
            <button type="button" class="dt-mini" data-dt="avatar">🎨 Η εμφάνισή μου</button>
            <button type="button" class="dt-mini" data-dt="report">📊 Αναφορά προόδου</button>
          </div>
        </div>
      </div>
      ${confirmHtml}
      ${
        current && openCase
          ? `<div class="dt-resume-wrap">
              <button type="button" class="dt-resume" data-dt="resume-case">▶️ Συνέχισε τον ανοιχτό φάκελο<br/><small>${escapeHtml(this.resumeLabel(current))}</small></button>
              <button type="button" class="dt-file-restart" data-dt="restart-case" data-value="${openCase.id}">↺ Από την αρχή</button>
            </div>`
          : ''
      }
      <div class="dt-files">${cards}</div>
    </div>`;
  }

  private avatarHtml(): string {
    const draft = this.avatarDraft ?? this.deps.getState().avatar;
    const swatches = (colors: string[], action: string, current: string) =>
      colors
        .map(
          (color) =>
            `<button type="button" class="dt-swatch${color === current ? ' active' : ''}" data-dt="${action}" data-value="${color}" style="background:${color}" aria-label="${color}"></button>`,
        )
        .join('');
    return `<div class="dt-stage dt-scroll">
      <h2 class="dt-title">🎨 Η ντετέκτιβ</h2>
      <div class="dt-avatar-preview">${avatarSvg(draft, 150)}</div>
      <label class="dt-name-label">Το όνομά σου
        <input id="dtNameInput" class="dt-name" type="text" maxlength="24" value="${escapeHtml(draft.name)}" placeholder="Γράψε το όνομά σου" />
      </label>
      <p class="dt-group-label">Μαλλιά</p>
      <div class="dt-chip-row">${AVATAR_HAIR.map((h) => `<button type="button" class="dt-chip${draft.hair === h.id ? ' active' : ''}" data-dt="avatar-hair" data-value="${h.id}">${h.label}</button>`).join('')}</div>
      <p class="dt-group-label">Χρώμα μαλλιών</p>
      <div class="dt-chip-row">${swatches(AVATAR_HAIR_COLORS, 'avatar-hair-color', draft.hairColor)}</div>
      <p class="dt-group-label">Δέρμα</p>
      <div class="dt-chip-row">${swatches(AVATAR_SKINS, 'avatar-skin', draft.skin)}</div>
      <p class="dt-group-label">Ρούχα</p>
      <div class="dt-chip-row">${swatches(AVATAR_OUTFITS, 'avatar-outfit', draft.outfit)}</div>
      <p class="dt-group-label">Αξεσουάρ</p>
      <div class="dt-chip-row">${AVATAR_ACCESSORIES.map((a) => `<button type="button" class="dt-chip${draft.accessory === a.id ? ' active' : ''}" data-dt="avatar-accessory" data-value="${a.id}">${a.label}</button>`).join('')}</div>
      <button type="button" class="dt-big primary" data-dt="avatar-save">✔️ Έτοιμη!</button>
      <button type="button" class="dt-big" data-dt="files">🗂️ Πίσω στους φακέλους</button>
    </div>`;
  }

  private introHtml(): string {
    const detectiveCase = this.currentCase;
    if (!detectiveCase) return this.filesHtml();
    const state = this.deps.getState();
    const name = state.avatar.name || 'Ντετέκτιβ';
    const list = (title: string, items: string[]) =>
      items.length
        ? `<div class="dt-list"><h3>${title}</h3><ul>${items.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul></div>`
        : '';
    return `<div class="dt-stage dt-scroll">
      ${this.toolbarHtml()}
      <div class="dt-panel dt-panel-hero">
        <span class="dt-panel-scene" aria-hidden="true">${symbolArtHtml(detectiveCase.icon)}</span>
        <div>
          <p class="dt-case-kicker">Φάκελος ${String(detectiveCase.number).padStart(3, '0')}${detectiveCase.challenge ? ' · ⭐ Πρόκληση' : ''} · ${escapeHtml(detectiveCase.setting)}</p>
          <h2 class="dt-case-title">${escapeHtml(detectiveCase.title)}</h2>
        </div>
      </div>
      ${detectiveCase.intro
        .map(
          (line) =>
            `<div class="dt-bubble-row">${line.speaker === name || line.speaker === 'Εσύ' ? avatarSvg(state.avatar, 44) : '<span class="dt-bubble-avatar" aria-hidden="true">🗣️</span>'}<p class="dt-bubble"><strong>${escapeHtml(line.speaker)}:</strong> ${escapeHtml(line.line)}</p></div>`,
        )
        .join('')}
      <div class="dt-lists">
        ${list('👥 Πρόσωπα', detectiveCase.suspects)}
        ${list('📍 Χώροι', detectiveCase.places)}
        ${list('🧳 Αντικείμενα', detectiveCase.objects)}
      </div>
      <button type="button" class="dt-big primary" data-dt="begin-clues">${this.clueIndex > 0 ? `🔎 Συνέχισε την έρευνα — στοιχείο ${this.clueIndex + 1}` : '🔎 Ξεκίνα την έρευνα'}</button>
    </div>`;
  }

  private hintHtml(): string {
    const clue = this.clue;
    if (!clue || this.hintLevel === 0) return '';
    const hints = clue.hints.slice(0, this.hintLevel);
    return `<div class="dt-hints">${hints
      .map((hint, i) => `<p>💡 <strong>Βοήθεια ${i + 1}:</strong> ${escapeHtml(hint)}</p>`)
      .join('')}</div>`;
  }

  private feedbackHtml(): string {
    return this.feedback
      ? `<p class="dt-feedback ${this.feedbackKind}" role="status">${escapeHtml(this.feedback)}</p>`
      : '';
  }

  private likeTermsHtml(clue: Clue): string {
    const like = clue.plan.likeTerms;
    if (!like || like.support === 'none') return '';
    const symbol = clue.symbol;
    const bar = (coeff: number, label: string) =>
      `<div class="dt-bar-row"><span class="dt-bar-label">${escapeHtml(label)}</span><span class="dt-bar">${Array.from(
        { length: coeff },
        () => `<span class="dt-bar-cell">${symbol}</span>`,
      ).join('')}</span><span class="dt-bar-coeff">${coeff === 1 ? symbol : `${coeff}${symbol}`}</span></div>`;
    const coeffSum = like.terms.reduce((sum, term) => sum + term.coeff, 0);
    return `<div class="dt-bars" aria-label="Μοντέλο μπάρας">
      ${like.terms.map((term) => bar(term.coeff, term.label)).join('')}
      ${like.constant > 0 ? `<div class="dt-bar-row"><span class="dt-bar-label">Επιπλέον</span><span class="dt-bar"><span class="dt-bar-cell const">+${like.constant}</span></span><span class="dt-bar-coeff">+${like.constant}</span></div>` : ''}
      <p class="dt-bars-total">Όλα μαζί: <strong>${like.total}</strong></p>
      ${
        like.support === 'full'
          ? this.combined
            ? `<div class="dt-combined">⚖️ Ίδια κομμάτια μαζί: ${like.terms.map((t) => (t.coeff === 1 ? symbol : `${t.coeff}${symbol}`)).join(' + ')} = <strong>${coeffSum}${symbol}</strong>${like.constant > 0 ? `, άρα ${coeffSum}${symbol} + ${like.constant} = ${like.total}` : `, άρα ${coeffSum}${symbol} = ${like.total}`}</div>`
            : `<button type="button" class="dt-big" data-dt="combine">🧩 Βάλε τα ίδια κομμάτια μαζί</button>`
          : ''
      }
    </div>`;
  }

  private clueHtml(): string {
    const detectiveCase = this.currentCase;
    const clue = this.clue;
    if (!detectiveCase || !clue) return this.filesHtml();
    let stageBody = '';
    if (this.stage === 'unknown') {
      stageBody = `<p class="dt-question">${escapeHtml(clue.unknown.question)}</p>
        <div class="dt-options">${clue.unknown.options
          .map(
            (option) =>
              `<button type="button" class="dt-option" data-dt="choice" data-value="${option.id}">${escapeHtml(option.label)}</button>`,
          )
          .join('')}</div>`;
    } else if (this.stage === 'data') {
      stageBody = `<p class="dt-question">Πάτα μόνο τις κάρτες που χρειάζεσαι για να βρεις <strong>${escapeHtml(clue.symbol)} = ${escapeHtml(clue.unknown.label)}</strong> (${escapeHtml(clue.unknown.unit)}). Μία κάρτα είναι άσχετη επίτηδες!</p>
        <div class="dt-data-cards">${clue.data
          .map(
            (card) =>
              `<button type="button" class="dt-data-card${this.dataSelected.has(card.id) ? ' selected' : ''}" data-dt="data-toggle" data-value="${card.id}" aria-pressed="${this.dataSelected.has(card.id)}">${this.dataSelected.has(card.id) ? '✔️ ' : ''}${escapeHtml(card.label)}</button>`,
          )
          .join('')}</div>
        <button type="button" class="dt-big primary" data-dt="data-check">✔️ Αυτά χρειάζομαι</button>`;
    } else if (this.stage === 'plan') {
      stageBody = `${this.likeTermsHtml(clue)}
        <p class="dt-question">${escapeHtml(clue.plan.question)}</p>
        <div class="dt-options">${clue.plan.options
          .map(
            (option) =>
              `<button type="button" class="dt-option dt-equation" data-dt="choice" data-value="${option.id}">${escapeHtml(option.label)}</button>`,
          )
          .join('')}</div>`;
    } else if (this.stage === 'solve') {
      const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', clue.solve.decimals > 0 ? ',' : '', '0', 'back'];
      stageBody = `<p class="dt-question">${escapeHtml(clue.solve.question)}</p>
        <div class="dt-answer-display">${escapeHtml(clue.symbol)} = <strong>${escapeHtml(this.input || '?')}</strong> ${escapeHtml(clue.solve.unit)}</div>
        <div class="dt-keypad">${keys
          .map((key) =>
            key
              ? `<button type="button" class="dt-key" data-dt="key" data-value="${key}">${key === 'back' ? '⌫' : key}</button>`
              : '<span></span>',
          )
          .join('')}</div>
        <button type="button" class="dt-big primary" data-dt="solve-check">✔️ Αυτή είναι η απάντηση</button>`;
    } else {
      stageBody = `<p class="dt-question">${escapeHtml(clue.check.question)}</p>
        <div class="dt-options">${clue.check.options
          .map(
            (option) =>
              `<button type="button" class="dt-option" data-dt="choice" data-value="${option.id}">${escapeHtml(option.label)}</button>`,
          )
          .join('')}</div>`;
    }
    const stageIndex = STAGE_ORDER.indexOf(this.stage);
    return `<div class="dt-stage dt-scroll">
      ${this.toolbarHtml()}
      <div class="dt-panel">
        <span class="dt-panel-scene" aria-hidden="true">${clue.panel.scene}</span>
        <p class="dt-bubble"><strong>${escapeHtml(clue.panel.speaker)}:</strong> ${escapeHtml(clue.panel.line)}</p>
        <button type="button" class="dt-speak" data-dt="speak" aria-label="Άκου το στοιχείο">🔊</button>
      </div>
      <div class="dt-clue-card">
        <p class="dt-clue-kicker">Στοιχείο ${this.clueIndex + 1} από ${detectiveCase.clues.length} · ${escapeHtml(CATEGORY_LABELS[clue.category])}</p>
        <h3>${escapeHtml(clue.title)}</h3>
        <p class="dt-story">${escapeHtml(clue.story)}</p>
      </div>
      <div class="dt-stage-steps" aria-hidden="true">${STAGE_ORDER.map(
        (stage, i) =>
          `<span class="dt-stage-step${i < stageIndex ? ' done' : i === stageIndex ? ' now' : ''}">${STAGE_TITLES[stage].split(' ')[0]}</span>`,
      ).join('')}</div>
      <h3 class="dt-stage-title">${STAGE_TITLES[this.stage]}</h3>
      ${this.feedbackHtml()}
      ${stageBody}
      ${this.hintHtml()}
      <button type="button" class="dt-big dt-hint-btn" data-dt="hint">💡 Βοήθεια${this.hintLevel > 0 ? ` (${this.hintLevel}/3)` : ''}</button>
    </div>`;
  }

  private recapHtml(): string {
    const detectiveCase = this.currentCase;
    const clue = this.clue;
    if (!detectiveCase || !clue) return this.filesHtml();
    const last = this.clueIndex >= detectiveCase.clues.length - 1;
    return `<div class="dt-stage dt-scroll">
      ${this.toolbarHtml()}
      <div class="dt-evidence-stamp">✔️ ΣΤΟΙΧΕΙΟ ΚΑΤΑΧΩΡΗΘΗΚΕ</div>
      <div class="dt-recap">
        <h3>📌 Τι ξέρουμε</h3>
        <p>${escapeHtml(clue.recapKnow)}</p>
        <p class="dt-evidence">🧾 ${escapeHtml(clue.evidence)}</p>
        <h3>🔎 Τι ψάχνουμε ακόμα</h3>
        <p>${escapeHtml(clue.recapSeek)}</p>
      </div>
      ${
        last
          ? `<button type="button" class="dt-big primary" data-dt="to-conclusion">🕵️ Ώρα για το συμπέρασμα</button>`
          : `<button type="button" class="dt-big primary" data-dt="next-clue">➡️ Επόμενο στοιχείο</button>`
      }
    </div>`;
  }

  private conclusionHtml(): string {
    const detectiveCase = this.currentCase;
    if (!detectiveCase) return this.filesHtml();
    const fields = detectiveCase.conclusion.fields
      .map(
        (field) => `<p class="dt-group-label">${escapeHtml(field.label)}</p>
          <div class="dt-chip-row">${field.options
            .map(
              (option) =>
                `<button type="button" class="dt-chip${this.conclusionSel.get(field.key) === option.id ? ' active' : ''}" data-dt="conclusion-field" data-value="${field.key}:${option.id}">${escapeHtml(option.label)}</button>`,
            )
            .join('')}</div>`,
      )
      .join('');
    return `<div class="dt-stage dt-scroll">
      ${this.toolbarHtml()}
      <h2 class="dt-title">🕵️ Το συμπέρασμα</h2>
      <p class="dt-question">${escapeHtml(detectiveCase.conclusion.question)}</p>
      ${this.feedbackHtml()}
      ${fields}
      <p class="dt-group-label">🧾 Τεκμηρίωση: πάτα τα στοιχεία που το αποδεικνύουν</p>
      <div class="dt-data-cards">${detectiveCase.conclusion.evidenceOptions
        .map(
          (option) =>
            `<button type="button" class="dt-data-card${this.evidenceSel.has(option.id) ? ' selected' : ''}" data-dt="evidence-toggle" data-value="${option.id}" aria-pressed="${this.evidenceSel.has(option.id)}">${this.evidenceSel.has(option.id) ? '✔️ ' : ''}${escapeHtml(option.label)}</button>`,
        )
        .join('')}</div>
      <button type="button" class="dt-big primary" data-dt="conclusion-check">🔒 Κλείσε τον φάκελο</button>
    </div>`;
  }

  private closedHtml(): string {
    const detectiveCase = this.currentCase;
    const state = this.deps.getState();
    const report = buildReport(state);
    const hasNext = CASES.some((c) => c.number === (detectiveCase?.number ?? 0) + 1);
    return `<div class="dt-stage dt-scroll dt-closed">
      <div class="dt-closed-stamp">✔️ ΦΑΚΕΛΟΣ ΕΚΛΕΙΣΕ</div>
      ${avatarSvg(state.avatar, 110)}
      <h2 class="dt-title">${escapeHtml(detectiveCase?.title ?? '')}</h2>
      <p class="dt-reveal">${escapeHtml(detectiveCase?.conclusion.reveal ?? '')}</p>
      <p class="dt-rank">${report.rank.icon} ${report.rank.title} · 🗂️ ${report.closedCases} κλεισμένοι φάκελοι</p>
      ${this.promoted ? `<p class="dt-promotion">🎉 Νέος βαθμός: ${report.rank.icon} ${report.rank.title}!</p>` : ''}
      ${hasNext ? `<button type="button" class="dt-big primary" data-dt="next-case">➡️ Επόμενος φάκελος</button>` : '<p class="dt-reveal">👑 Έκλεισες όλους τους φακέλους! Μπορείς να τους ξαναπαίξεις όποτε θέλεις.</p>'}
      <button type="button" class="dt-big" data-dt="files">🗂️ Οι φάκελοί μου</button>
      <button type="button" class="dt-big" data-dt="report">📊 Αναφορά προόδου</button>
      <button type="button" class="dt-big" data-dt="game-home">🏠 Σελίδα παιχνιδιού</button>
    </div>`;
  }

  private reportHtml(): string {
    const profile = this.deps.getProfile();
    const entries = this.reportEntries;
    let state = this.deps.getState();
    let who = profile
      ? `${profile.avatar} ${profile.displayName}`
      : '👤 Επισκέπτης (αυτή η συσκευή)';
    if (entries && this.reportProfileId) {
      const entry = entries.find((e) => e.profile.id === this.reportProfileId);
      if (entry) {
        state = entry.state;
        who = `${entry.profile.avatar} ${entry.profile.displayName}`;
      }
    }
    const report = buildReport(state);
    const bar = (stat: StageStat) => {
      const rate = firstTryRate(stat);
      return rate === null
        ? '<span class="dt-report-none">—</span>'
        : `<span class="dt-bar-track"><span class="dt-bar-fill" style="width:${Math.round(rate * 100)}%"></span></span><span>${Math.round(rate * 100)}% με την πρώτη (${stat.firstTry}/${stat.done})</span>`;
    };
    const recent = [...state.history].slice(-5).reverse();
    return `<div class="dt-stage dt-scroll">
      <h2 class="dt-title">📊 Αναφορά προόδου</h2>
      <p class="dt-report-who">${escapeHtml(who)} · ${report.rank.icon} ${report.rank.title} · 🗂️ ${report.closedCases} φάκελοι</p>
      ${
        entries && entries.length > 1
          ? `<div class="dt-chip-row">${entries
              .map(
                (entry) =>
                  `<button type="button" class="dt-chip${entry.profile.id === this.reportProfileId ? ' active' : ''}" data-dt="report-profile" data-value="${entry.profile.id}">${escapeHtml(entry.profile.avatar)} ${escapeHtml(entry.profile.displayName)}</button>`,
              )
              .join('')}</div>`
          : ''
      }
      ${
        report.attempts === 0
          ? '<p class="dt-reveal">Δεν έχει κλείσει ακόμα κανένας φάκελος. Η αναφορά θα γεμίσει μόλις λυθεί η πρώτη υπόθεση!</p>'
          : `<h3 class="dt-group-label">Ανά στάδιο σκέψης</h3>
             ${DETECTIVE_STAGES.map(
               (stage) =>
                 `<div class="dt-report-row"><span class="dt-report-label">${STAGE_LABELS[stage]}</span>${bar(report.stages[stage])}<span class="dt-report-nums">λάθη ${report.stages[stage].mistakes} · βοήθειες ${report.stages[stage].hints}</span></div>`,
             ).join('')}
             <h3 class="dt-group-label">Ανά κατηγορία προβλήματος</h3>
             ${report.categories
               .map(
                 ({ category, stat }) =>
                   `<div class="dt-report-row"><span class="dt-report-label">${escapeHtml(CATEGORY_LABELS[category])}</span>${bar(stat)}<span class="dt-report-nums">λάθη ${stat.mistakes} · βοήθειες ${stat.hints}</span></div>`,
               )
               .join('')}
             ${
               report.commonMistakes.length
                 ? `<h3 class="dt-group-label">Πού γίνονται τα περισσότερα λάθη</h3><ul class="dt-report-list">${report.commonMistakes
                     .map((m) => `<li>${escapeHtml(m.label)} — ${m.count} ${m.count === 1 ? 'φορά' : 'φορές'}</li>`)
                     .join('')}</ul>`
                 : ''
             }
             <p class="dt-report-nums">💡 Συνολικές βοήθειες: ${report.totalHints} · ⏱️ Διάμεσος ενεργός χρόνος υπόθεσης: ${formatMinutes(report.medianActiveMs)} (μετριέται αόρατα, χωρίς αδράνεια· διαβάζεται μαζί με λάθη και βοήθειες)</p>
             <h3 class="dt-group-label">Τελευταίες υποθέσεις — για συζήτηση</h3>
             ${recent
               .map((attempt) => {
                 const detectiveCase = caseById(attempt.caseId);
                 const clues = (detectiveCase?.clues ?? [])
                   .filter((clue) => attempt.cluesSolved.includes(clue.id))
                   .map(
                     (clue) =>
                       `<li><strong>${escapeHtml(clue.title)}</strong> (${escapeHtml(CATEGORY_LABELS[clue.category])}): ${escapeHtml(clue.story)}<br/>${escapeHtml(clue.symbol)} = ${escapeHtml(clue.unknown.label)} · απάντηση ${formatAnswer(clue.solve.answer, clue.solve.decimals)} ${escapeHtml(clue.solve.unit)}</li>`,
                   )
                   .join('');
                 const mistakes = attempt.mistakes.length
                   ? `<p class="dt-report-nums">Λάθη: ${attempt.mistakes
                       .map((m) => `${STAGE_LABELS[m.stage]} → «${escapeHtml(m.chosen)}»`)
                       .join(' · ')}</p>`
                   : '<p class="dt-report-nums">Χωρίς λάθη 🎉</p>';
                 return `<details class="dt-report-case"><summary>🗂️ ${escapeHtml(detectiveCase?.title ?? attempt.caseId)} · ${new Date(attempt.finishedAt).toLocaleDateString('el-GR')} · ενεργός χρόνος ${formatMinutes(attempt.activeMs)} · βοήθειες ${attempt.hints}</summary>
                   <ul class="dt-report-list">${clues}</ul>${mistakes}</details>`;
               })
               .join('')}`
      }
      <button type="button" class="dt-big" data-dt="files">🗂️ Οι φάκελοί μου</button>
    </div>`;
  }
}

/** Tiny safe arithmetic evaluator for the in-game calculator. */
export function evaluateExpression(expr: string): number | null {
  const tokens = expr.replace(/,/g, '.').replace(/×/g, '*').replace(/÷/g, '/').replace(/−/g, '-');
  if (!/^[0-9.+\-*/ ]+$/.test(tokens) || !tokens.trim()) return null;
  const parts = tokens.match(/(\d+\.?\d*|\.\d+|[+\-*/])/g);
  if (!parts) return null;
  const values: number[] = [];
  const ops: string[] = [];
  let expectValue = true;
  for (const part of parts) {
    if (/^[+\-*/]$/.test(part)) {
      if (expectValue) {
        if (part === '-') {
          values.push(0);
          ops.push('-');
          expectValue = true;
          continue;
        }
        return null;
      }
      ops.push(part);
      expectValue = true;
    } else {
      if (!expectValue) return null;
      values.push(Number(part));
      expectValue = false;
    }
  }
  if (expectValue || values.length !== ops.length + 1) return null;
  // × ÷ first, then + −.
  for (let i = 0; i < ops.length; ) {
    if (ops[i] === '*' || ops[i] === '/') {
      const a = values[i] as number;
      const b = values[i + 1] as number;
      if (ops[i] === '/' && b === 0) return null;
      values.splice(i, 2, ops[i] === '*' ? a * b : a / b);
      ops.splice(i, 1);
    } else i += 1;
  }
  let result = values[0] as number;
  for (let i = 0; i < ops.length; i += 1) {
    result = ops[i] === '+' ? result + (values[i + 1] as number) : result - (values[i + 1] as number);
  }
  return Number.isFinite(result) ? result : null;
}
