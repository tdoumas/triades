/**
 * «Ο Φάκελος του Αγνώστου» — pure state/engine helpers.
 *
 * Solo detective maths practice: cases are solved clue by clue, each
 * clue worked in stages (unknown → data → plan → solve → check).
 * No score, no stars, no visible timer: progress is the detective
 * rank, the closed-case collection and a shared progress report.
 * Active time is measured invisibly (hidden page and >60s without
 * interaction do not count) and only ever shown in the report.
 */

export type DetectiveStage = 'unknown' | 'data' | 'plan' | 'solve' | 'check';

export const DETECTIVE_STAGES: DetectiveStage[] = [
  'unknown',
  'data',
  'plan',
  'solve',
  'check',
];

export const STAGE_LABELS: Record<DetectiveStage, string> = {
  unknown: '🔎 Τι ψάχνουμε / άγνωστος',
  data: '🧩 Χρήσιμα δεδομένα',
  plan: '🗺️ Σχέδιο / εξίσωση',
  solve: '✏️ Επίλυση',
  check: '✅ Έλεγχος',
};

export type DetectiveCategory =
  | 'inverse'
  | 'unitRate'
  | 'decimalsMoney'
  | 'measures'
  | 'time'
  | 'geometry'
  | 'compound'
  | 'patterns'
  | 'division'
  | 'numbers'
  | 'equation';

export const CATEGORY_LABELS: Record<DetectiveCategory, string> = {
  inverse: 'Αντίστροφα προβλήματα',
  unitRate: 'Αναγωγή στη μονάδα',
  decimalsMoney: 'Δεκαδικοί & χρήματα',
  measures: 'Μετρήσεις & μετατροπές',
  time: 'Χρόνος & άλιμπι',
  geometry: 'Περίμετρος & εμβαδόν',
  compound: 'Σύνθετα προβλήματα',
  patterns: 'Μοτίβα & κωδικοί',
  division: 'Διαίρεση & υπόλοιπο',
  numbers: 'Μεγάλοι αριθμοί & εκτίμηση',
  equation: 'Εξίσωση με άγνωστο',
};

export const DETECTIVE_CATEGORIES = Object.keys(
  CATEGORY_LABELS,
) as DetectiveCategory[];

// ------------------------------------------------------------------ avatar

export interface DetectiveAvatar {
  name: string;
  hair: 'long' | 'bob' | 'bun' | 'curly' | 'short';
  hairColor: string;
  skin: string;
  outfit: string;
  accessory: 'none' | 'glasses' | 'hat' | 'scarf' | 'badge';
  updatedAt: number;
}

export const AVATAR_HAIR: Array<{ id: DetectiveAvatar['hair']; label: string }> = [
  { id: 'long', label: 'Μακριά' },
  { id: 'bob', label: 'Καρέ' },
  { id: 'bun', label: 'Κότσος' },
  { id: 'curly', label: 'Σγουρά' },
  { id: 'short', label: 'Κοντά' },
];
export const AVATAR_HAIR_COLORS = ['#2b2118', '#5b3a1e', '#8a5a2b', '#c98f3d', '#b03a2e', '#5b4a8a'];
export const AVATAR_SKINS = ['#ffe3c2', '#f2c79b', '#d9a066', '#a96b3f', '#7a4a28'];
export const AVATAR_OUTFITS = ['#26355e', '#4a2340', '#173f35', '#5c2e1e', '#232323', '#5e1f2e'];
export const AVATAR_ACCESSORIES: Array<{
  id: DetectiveAvatar['accessory'];
  label: string;
}> = [
  { id: 'none', label: 'Χωρίς' },
  { id: 'glasses', label: '👓 Γυαλιά' },
  { id: 'hat', label: '🎩 Καπέλο' },
  { id: 'scarf', label: '🧣 Κασκόλ' },
  { id: 'badge', label: '🔰 Σήμα' },
];

export function defaultAvatar(): DetectiveAvatar {
  return {
    name: '',
    hair: 'long',
    hairColor: AVATAR_HAIR_COLORS[1] as string,
    skin: AVATAR_SKINS[1] as string,
    outfit: AVATAR_OUTFITS[0] as string,
    accessory: 'none',
    updatedAt: 0,
  };
}

// ------------------------------------------------------------------ state

export interface StageStat {
  /** Stages completed. */
  done: number;
  /** Stages completed with no wrong answer and no hint. */
  firstTry: number;
  mistakes: number;
  hints: number;
}

export function emptyStageStat(): StageStat {
  return { done: 0, firstTry: 0, mistakes: 0, hints: 0 };
}

export interface MistakeRecord {
  caseId: string;
  clueId: string;
  stage: DetectiveStage;
  category: DetectiveCategory;
  /** What she chose/entered (structured label, never free text). */
  chosen: string;
  at: number;
}

export interface CaseAttempt {
  id: string;
  caseId: string;
  finishedAt: number;
  /** Invisible active time (hidden / >60s idle excluded). */
  activeMs: number;
  totalMs: number;
  hints: number;
  mistakes: MistakeRecord[];
  stages: Record<DetectiveStage, StageStat>;
  categories: Partial<Record<DetectiveCategory, StageStat>>;
  /** Clue ids solved, in order, for the discussion report. */
  cluesSolved: string[];
}

export interface DetectiveState {
  version: 1;
  avatar: DetectiveAvatar;
  /** Detective music switch (the global music setting also applies). */
  musicOn: boolean;
  musicUpdatedAt: number;
  /** Finished case attempts, oldest first, capped. */
  history: CaseAttempt[];
  /** Half-finished case, so she can stop and continue later. */
  current: {
    caseId: string;
    clueIndex: number;
    updatedAt: number;
  } | null;
}

export const HISTORY_CAP = 40;

export function defaultDetectiveState(): DetectiveState {
  return {
    version: 1,
    avatar: defaultAvatar(),
    musicOn: true,
    musicUpdatedAt: 0,
    history: [],
    current: null,
  };
}

// ------------------------------------------------------------------- rank

export interface DetectiveRank {
  title: string;
  icon: string;
  /** Closed (distinct) cases needed for this rank. */
  cases: number;
}

export const DETECTIVE_RANKS: DetectiveRank[] = [
  { title: 'Βοηθός Ντετέκτιβ', icon: '🔎', cases: 0 },
  { title: 'Ντετέκτιβ', icon: '🕵️', cases: 1 },
  { title: 'Έμπειρη Ντετέκτιβ', icon: '🗂️', cases: 2 },
  { title: 'Αρχιντετέκτιβ', icon: '🔦', cases: 3 },
  { title: 'Επιθεωρήτρια', icon: '🎖️', cases: 4 },
  { title: 'Αρχιεπιθεωρήτρια', icon: '🏅', cases: 5 },
  { title: 'Θρύλος του Γραφείου', icon: '👑', cases: 6 },
];

export function closedCaseIds(state: DetectiveState): string[] {
  return [...new Set(state.history.map((attempt) => attempt.caseId))];
}

export function rankFor(closedCases: number): DetectiveRank {
  let rank = DETECTIVE_RANKS[0] as DetectiveRank;
  for (const candidate of DETECTIVE_RANKS) {
    if (closedCases >= candidate.cases) rank = candidate;
  }
  return rank;
}

export function nextRank(closedCases: number): DetectiveRank | null {
  return DETECTIVE_RANKS.find((rank) => rank.cases > closedCases) ?? null;
}

// ------------------------------------------------------- invisible timing

export const IDLE_LIMIT_MS = 60_000;

/**
 * Invisible active-time measurement. The clock runs from case start to
 * case close, but time while the page is hidden and any gap longer
 * than 60 seconds without interaction are excluded. Silent thinking
 * longer than a minute without touching anything is therefore partly
 * excluded — which is why the report always reads time together with
 * accuracy, mistakes and hints, never alone.
 */
export class ActiveTimer {
  private startedAt: number | null = null;
  private lastInteractionAt = 0;
  private hiddenSince: number | null = null;
  private activeMs = 0;
  private interactions = 0;

  constructor(private readonly now: () => number = () => Date.now()) {}

  start(): void {
    const t = this.now();
    this.startedAt = t;
    this.lastInteractionAt = t;
    this.hiddenSince = null;
    this.activeMs = 0;
    this.interactions = 0;
  }

  get running(): boolean {
    return this.startedAt !== null;
  }

  interact(): void {
    if (this.startedAt === null || this.hiddenSince !== null) return;
    const t = this.now();
    const gap = t - this.lastInteractionAt;
    this.activeMs += Math.min(Math.max(gap, 0), IDLE_LIMIT_MS);
    this.lastInteractionAt = t;
    this.interactions += 1;
  }

  setHidden(hidden: boolean): void {
    if (this.startedAt === null) return;
    const t = this.now();
    if (hidden && this.hiddenSince === null) {
      const gap = t - this.lastInteractionAt;
      this.activeMs += Math.min(Math.max(gap, 0), IDLE_LIMIT_MS);
      this.hiddenSince = t;
    } else if (!hidden && this.hiddenSince !== null) {
      this.hiddenSince = null;
      this.lastInteractionAt = t;
    }
  }

  finish(): { activeMs: number; totalMs: number; interactions: number } {
    if (this.startedAt === null) return { activeMs: 0, totalMs: 0, interactions: 0 };
    const t = this.now();
    if (this.hiddenSince === null) {
      const gap = t - this.lastInteractionAt;
      this.activeMs += Math.min(Math.max(gap, 0), IDLE_LIMIT_MS);
    }
    const result = {
      activeMs: Math.round(this.activeMs),
      totalMs: Math.max(0, t - this.startedAt),
      interactions: this.interactions,
    };
    this.startedAt = null;
    this.hiddenSince = null;
    return result;
  }
}

// -------------------------------------------------------------- normalize

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function nonNeg(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(0, Math.round(value))
    : 0;
}

function pick<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : fallback;
}

function normalizeAvatar(value: unknown): DetectiveAvatar {
  const r = asRecord(value);
  const d = defaultAvatar();
  return {
    name: typeof r.name === 'string' ? r.name.trim().slice(0, 24) : '',
    hair: pick(r.hair, AVATAR_HAIR.map((h) => h.id), d.hair),
    hairColor: pick(r.hairColor, AVATAR_HAIR_COLORS, d.hairColor),
    skin: pick(r.skin, AVATAR_SKINS, d.skin),
    outfit: pick(r.outfit, AVATAR_OUTFITS, d.outfit),
    accessory: pick(r.accessory, AVATAR_ACCESSORIES.map((a) => a.id), d.accessory),
    updatedAt: nonNeg(r.updatedAt),
  };
}

function normalizeStageStat(value: unknown): StageStat {
  const r = asRecord(value);
  const done = nonNeg(r.done);
  return {
    done,
    firstTry: Math.min(done, nonNeg(r.firstTry)),
    mistakes: nonNeg(r.mistakes),
    hints: nonNeg(r.hints),
  };
}

function normalizeAttempt(value: unknown): CaseAttempt | null {
  const r = asRecord(value);
  if (typeof r.id !== 'string' || !r.id) return null;
  if (typeof r.caseId !== 'string' || !r.caseId) return null;
  const stagesRaw = asRecord(r.stages);
  const stages = {} as Record<DetectiveStage, StageStat>;
  for (const stage of DETECTIVE_STAGES) stages[stage] = normalizeStageStat(stagesRaw[stage]);
  const categoriesRaw = asRecord(r.categories);
  const categories: Partial<Record<DetectiveCategory, StageStat>> = {};
  for (const category of DETECTIVE_CATEGORIES) {
    if (categoriesRaw[category] !== undefined) {
      categories[category] = normalizeStageStat(categoriesRaw[category]);
    }
  }
  const mistakes: MistakeRecord[] = Array.isArray(r.mistakes)
    ? r.mistakes
        .map((entry) => {
          const m = asRecord(entry);
          if (typeof m.clueId !== 'string') return null;
          return {
            caseId: typeof m.caseId === 'string' ? m.caseId : (r.caseId as string),
            clueId: m.clueId,
            stage: pick(m.stage, DETECTIVE_STAGES, 'solve'),
            category: pick(m.category, DETECTIVE_CATEGORIES, 'compound'),
            chosen: typeof m.chosen === 'string' ? m.chosen.slice(0, 80) : '',
            at: nonNeg(m.at),
          } satisfies MistakeRecord;
        })
        .filter((m): m is MistakeRecord => m !== null)
        .slice(0, 60)
    : [];
  return {
    id: r.id.slice(0, 64),
    caseId: r.caseId.slice(0, 64),
    finishedAt: nonNeg(r.finishedAt),
    activeMs: nonNeg(r.activeMs),
    totalMs: nonNeg(r.totalMs),
    hints: nonNeg(r.hints),
    mistakes,
    stages,
    categories,
    cluesSolved: Array.isArray(r.cluesSolved)
      ? r.cluesSolved.filter((c): c is string => typeof c === 'string').slice(0, 12)
      : [],
  };
}

/** Safe defaults for missing/older/corrupt state; never throws. */
export function normalizeDetectiveState(value: unknown): DetectiveState {
  const r = asRecord(value);
  if (Object.keys(r).length === 0) return defaultDetectiveState();
  const byId = new Map<string, CaseAttempt>();
  if (Array.isArray(r.history)) {
    for (const entry of r.history) {
      const attempt = normalizeAttempt(entry);
      if (attempt && !byId.has(attempt.id)) byId.set(attempt.id, attempt);
    }
  }
  const history = [...byId.values()]
    .sort((a, b) => a.finishedAt - b.finishedAt || a.id.localeCompare(b.id))
    .slice(-HISTORY_CAP);
  const currentRaw = asRecord(r.current);
  const current =
    typeof currentRaw.caseId === 'string' && currentRaw.caseId
      ? {
          caseId: currentRaw.caseId.slice(0, 64),
          clueIndex: Math.min(11, nonNeg(currentRaw.clueIndex)),
          updatedAt: nonNeg(currentRaw.updatedAt),
        }
      : null;
  return {
    version: 1,
    avatar: normalizeAvatar(r.avatar),
    musicOn: r.musicOn !== false,
    musicUpdatedAt: nonNeg(r.musicUpdatedAt),
    history,
    current,
  };
}

// ------------------------------------------------------------------ merge

/**
 * Merge two copies (device vs cloud). Idempotent and order-independent:
 * attempts union by id (nothing earned is ever lost), the most recently
 * edited avatar / music switch / half-finished case wins.
 */
export function mergeDetectiveState(
  a: DetectiveState,
  b: DetectiveState,
): DetectiveState {
  const left = normalizeDetectiveState(a);
  const right = normalizeDetectiveState(b);
  const byId = new Map<string, CaseAttempt>();
  for (const attempt of [...left.history, ...right.history]) {
    if (!byId.has(attempt.id)) byId.set(attempt.id, attempt);
  }
  const history = [...byId.values()]
    .sort((x, y) => x.finishedAt - y.finishedAt || x.id.localeCompare(y.id))
    .slice(-HISTORY_CAP);
  const avatar =
    left.avatar.updatedAt === right.avatar.updatedAt
      ? left.avatar.name >= right.avatar.name
        ? left.avatar
        : right.avatar
      : left.avatar.updatedAt > right.avatar.updatedAt
        ? left.avatar
        : right.avatar;
  const musicWinner =
    left.musicUpdatedAt >= right.musicUpdatedAt ? left : right;
  const currents = [left.current, right.current].filter(
    (c): c is NonNullable<DetectiveState['current']> => c !== null,
  );
  const current =
    currents.length === 0
      ? null
      : currents.reduce((best, c) =>
          c.updatedAt > best.updatedAt ||
          (c.updatedAt === best.updatedAt && c.clueIndex > best.clueIndex)
            ? c
            : best,
        );
  return {
    version: 1,
    avatar,
    musicOn: musicWinner.musicOn,
    musicUpdatedAt: musicWinner.musicUpdatedAt,
    history,
    current,
  };
}

// ----------------------------------------------------------------- report

export interface DetectiveReport {
  closedCases: number;
  attempts: number;
  rank: DetectiveRank;
  nextRank: DetectiveRank | null;
  stages: Record<DetectiveStage, StageStat>;
  categories: Array<{ category: DetectiveCategory; stat: StageStat }>;
  /** Most frequent mistake kinds, e.g. «Σχέδιο / εξίσωση · Εξίσωση με άγνωστο». */
  commonMistakes: Array<{ label: string; count: number }>;
  totalHints: number;
  medianActiveMs: number | null;
}

function addStat(target: StageStat, source: StageStat): void {
  target.done += source.done;
  target.firstTry += source.firstTry;
  target.mistakes += source.mistakes;
  target.hints += source.hints;
}

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? (sorted[mid] as number)
    : Math.round(((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2);
}

export function buildReport(state: DetectiveState): DetectiveReport {
  const normalized = normalizeDetectiveState(state);
  const stages = {} as Record<DetectiveStage, StageStat>;
  for (const stage of DETECTIVE_STAGES) stages[stage] = emptyStageStat();
  const categoryStats = new Map<DetectiveCategory, StageStat>();
  const mistakeCounts = new Map<string, number>();
  let totalHints = 0;
  for (const attempt of normalized.history) {
    totalHints += attempt.hints;
    for (const stage of DETECTIVE_STAGES) addStat(stages[stage], attempt.stages[stage]);
    for (const [category, stat] of Object.entries(attempt.categories)) {
      if (!stat) continue;
      const key = category as DetectiveCategory;
      const target = categoryStats.get(key) ?? emptyStageStat();
      addStat(target, stat);
      categoryStats.set(key, target);
    }
    for (const mistake of attempt.mistakes) {
      const label = `${STAGE_LABELS[mistake.stage]} · ${CATEGORY_LABELS[mistake.category]}`;
      mistakeCounts.set(label, (mistakeCounts.get(label) ?? 0) + 1);
    }
  }
  const closed = closedCaseIds(normalized).length;
  return {
    closedCases: closed,
    attempts: normalized.history.length,
    rank: rankFor(closed),
    nextRank: nextRank(closed),
    stages,
    categories: [...categoryStats.entries()]
      .map(([category, stat]) => ({ category, stat }))
      .sort((a, b) => b.stat.done - a.stat.done),
    commonMistakes: [...mistakeCounts.entries()]
      .map(([label, count]) => ({ label, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 5),
    totalHints,
    medianActiveMs: median(
      normalized.history.map((attempt) => attempt.activeMs).filter((ms) => ms > 0),
    ),
  };
}

/** First-try share 0..1, or null when nothing recorded yet. */
export function firstTryRate(stat: StageStat): number | null {
  return stat.done > 0 ? stat.firstTry / stat.done : null;
}
