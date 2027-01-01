/**
 * «Το Κολιέ της Νεράιδας» — pure game logic (no DOM).
 *
 * Solo maths-and-logic practice: rounds of 5 short missions, each solved
 * mission drops a surprise glass marble onto a necklace of 10; completing
 * a necklace places a rare gem in the centre and adds it to a collection.
 * Difficulty adapts per category from first-try vs helped results.
 * State lives inside the shared Progress object so it inherits local
 * storage, the offline sync queue and cross-device progress merging.
 */

export type NecklaceCategory = 'addition' | 'subtraction' | 'multiplication' | 'logic';
export type NecklaceFocus = 'mixed' | 'addsub' | 'multiplication' | 'logic';

export const NECKLACE_CATEGORIES: NecklaceCategory[] = [
  'addition',
  'subtraction',
  'multiplication',
  'logic',
];

export const CATEGORY_LABELS: Record<NecklaceCategory, string> = {
  addition: 'Πρόσθεση',
  subtraction: 'Αφαίρεση',
  multiplication: 'Προπαίδεια',
  logic: 'Λογική',
};

export const FOCUS_LABELS: Record<NecklaceFocus, string> = {
  mixed: 'Μικτό',
  addsub: 'Περισσότερη πρόσθεση–αφαίρεση',
  multiplication: 'Περισσότερη προπαίδεια',
  logic: 'Περισσότερη λογική',
};

export const NECKLACE_SIZE = 10;
export const ROUND_SIZE = 5;
export const MIN_LEVEL = 1;
export const MAX_LEVEL = 5;

// ---------------------------------------------------------------- marbles

export type MarbleId =
  | 'purple'
  | 'pink'
  | 'turquoise'
  | 'purple-star'
  | 'pink-dots'
  | 'turquoise-swirl'
  | 'gold'
  | 'mint'
  | 'coral'
  | 'lavender';

export interface MarbleKind {
  id: MarbleId;
  /** Greek name, spoken/shown when the marble drops. */
  name: string;
  /** CSS gradient stops: light, mid, deep. */
  colors: [string, string, string];
  pattern: 'plain' | 'star' | 'dots' | 'swirl';
}

export const MARBLES: Record<MarbleId, MarbleKind> = {
  purple: { id: 'purple', name: 'μωβ μπίλια', colors: ['#e5dbff', '#9775fa', '#5f3dc4'], pattern: 'plain' },
  pink: { id: 'pink', name: 'ροζ μπίλια', colors: ['#ffe3ec', '#faa2c1', '#d6336c'], pattern: 'plain' },
  turquoise: { id: 'turquoise', name: 'τιρκουάζ μπίλια', colors: ['#c3fae8', '#38d9a9', '#0b7285'], pattern: 'plain' },
  'purple-star': { id: 'purple-star', name: 'μωβ μπίλια με αστέρι', colors: ['#e5dbff', '#845ef7', '#4c2a9e'], pattern: 'star' },
  'pink-dots': { id: 'pink-dots', name: 'ροζ μπίλια με βούλες', colors: ['#fff0f6', '#f783ac', '#c2255c'], pattern: 'dots' },
  'turquoise-swirl': { id: 'turquoise-swirl', name: 'τιρκουάζ μπίλια με κύμα', colors: ['#d3f9d8', '#3bc9db', '#1971c2'], pattern: 'swirl' },
  gold: { id: 'gold', name: 'χρυσή μπίλια', colors: ['#fff3bf', '#ffd43b', '#e67700'], pattern: 'plain' },
  mint: { id: 'mint', name: 'μέντα μπίλια', colors: ['#e6fcf5', '#63e6be', '#087f5b'], pattern: 'plain' },
  coral: { id: 'coral', name: 'κοραλλί μπίλια', colors: ['#ffe8cc', '#ffa94d', '#d9480f'], pattern: 'plain' },
  lavender: { id: 'lavender', name: 'λεβάντα μπίλια', colors: ['#f3d9fa', '#da77f2', '#862e9c'], pattern: 'dots' },
};

const MARBLE_IDS = Object.keys(MARBLES) as MarbleId[];

/** Surprise marble: mostly the three favourite colours, sometimes a
 * patterned one, rarely another colour. */
export function surpriseMarble(rng: () => number = Math.random): MarbleId {
  const roll = rng();
  const main: MarbleId[] = ['purple', 'pink', 'turquoise'];
  const patterned: MarbleId[] = ['purple-star', 'pink-dots', 'turquoise-swirl'];
  const other: MarbleId[] = ['gold', 'mint', 'coral', 'lavender'];
  const pool = roll < 0.68 ? main : roll < 0.9 ? patterned : other;
  return pool[Math.floor(rng() * pool.length)] ?? 'purple';
}

// ------------------------------------------------------------- rare gems

export interface RareGem {
  id: string;
  name: string;
  colors: [string, string, string];
  /** SVG-ish shape key rendered by the UI. */
  shape: 'drop' | 'heart' | 'star' | 'diamond' | 'moon' | 'flower';
}

/** Original generic rare gems, one per completed necklace, in order. */
export const RARE_GEMS: RareGem[] = [
  { id: 'amethyst-dawn', name: 'Αμέθυστος της Αυγής', colors: ['#e5dbff', '#9775fa', '#5f3dc4'], shape: 'drop' },
  { id: 'rose-heart', name: 'Ροζ Καρδιά', colors: ['#ffe3ec', '#faa2c1', '#c2255c'], shape: 'heart' },
  { id: 'turquoise-star', name: 'Τιρκουάζ Αστέρι', colors: ['#c3fae8', '#38d9a9', '#0b7285'], shape: 'star' },
  { id: 'golden-drop', name: 'Χρυσή Σταγόνα', colors: ['#fff3bf', '#ffd43b', '#e67700'], shape: 'drop' },
  { id: 'violet-moon', name: 'Βιολετί Φεγγάρι', colors: ['#f3d9fa', '#b197fc', '#6741d9'], shape: 'moon' },
  { id: 'pink-flower', name: 'Ροζ Λουλούδι', colors: ['#fff0f6', '#f783ac', '#a61e4d'], shape: 'flower' },
  { id: 'sea-diamond', name: 'Διαμάντι της Θάλασσας', colors: ['#d0ebff', '#4dabf7', '#1864ab'], shape: 'diamond' },
  { id: 'mint-heart', name: 'Καρδιά της Μέντας', colors: ['#e6fcf5', '#63e6be', '#087f5b'], shape: 'heart' },
  { id: 'coral-star', name: 'Κοραλλί Αστέρι', colors: ['#ffe8cc', '#ff922b', '#d9480f'], shape: 'star' },
  { id: 'lavender-drop', name: 'Σταγόνα Λεβάντας', colors: ['#f3d9fa', '#da77f2', '#862e9c'], shape: 'drop' },
  { id: 'rainbow-diamond', name: 'Διαμάντι του Ουράνιου Τόξου', colors: ['#fff3bf', '#faa2c1', '#9775fa'], shape: 'diamond' },
  { id: 'fairy-moon', name: 'Φεγγάρι της Νεράιδας', colors: ['#e7f5ff', '#a5d8ff', '#5f3dc4'], shape: 'moon' },
];

export function gemById(id: string): RareGem {
  return RARE_GEMS.find((gem) => gem.id === id) ?? (RARE_GEMS[0] as RareGem);
}

/** The gem the current necklace will earn (sequential, different each time). */
export function nextGem(completedCount: number): RareGem {
  return RARE_GEMS[completedCount % RARE_GEMS.length] as RareGem;
}

// ------------------------------------------------------------------ state

export interface CategoryState {
  level: number;
  firstTry: number;
  assisted: number;
  /** Recent outcomes, oldest first, capped at 8. `at` makes merges union-able. */
  recent: Array<{ at: number; helped: boolean }>;
}

export interface CompletedNecklace {
  id: string;
  marbles: MarbleId[];
  gemId: string;
  completedAt: number;
}

export interface NecklaceState {
  version: 1;
  current: { id: string; marbles: MarbleId[]; startedAt: number };
  completed: CompletedNecklace[];
  focus: NecklaceFocus;
  focusUpdatedAt: number;
  categories: Record<NecklaceCategory, CategoryState>;
  roundsPlayed: number;
  totalMissions: number;
}

function emptyCategory(): CategoryState {
  return { level: MIN_LEVEL, firstTry: 0, assisted: 0, recent: [] };
}

export function defaultNecklaceState(): NecklaceState {
  return {
    version: 1,
    current: { id: 'necklace-start', marbles: [], startedAt: 0 },
    completed: [],
    focus: 'mixed',
    focusUpdatedAt: 0,
    categories: {
      addition: emptyCategory(),
      subtraction: emptyCategory(),
      multiplication: emptyCategory(),
      logic: emptyCategory(),
    },
    roundsPlayed: 0,
    totalMissions: 0,
  };
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function nonNegInt(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(0, Math.floor(value))
    : 0;
}

function normalizeMarbles(value: unknown): MarbleId[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((entry): entry is MarbleId =>
      typeof entry === 'string' && MARBLE_IDS.includes(entry as MarbleId),
    )
    .slice(0, NECKLACE_SIZE);
}

function normalizeCategory(value: unknown): CategoryState {
  const r = asRecord(value);
  const level =
    typeof r.level === 'number' && Number.isFinite(r.level)
      ? Math.min(MAX_LEVEL, Math.max(MIN_LEVEL, Math.floor(r.level)))
      : MIN_LEVEL;
  const recent = Array.isArray(r.recent)
    ? r.recent
        .map((entry) => {
          const e = asRecord(entry);
          return typeof e.at === 'number' && Number.isFinite(e.at)
            ? { at: e.at, helped: e.helped === true }
            : null;
        })
        .filter((entry): entry is { at: number; helped: boolean } => entry !== null)
        .sort((a, b) => a.at - b.at)
        .slice(-8)
    : [];
  return { level, firstTry: nonNegInt(r.firstTry), assisted: nonNegInt(r.assisted), recent };
}

const FOCUS_SET = new Set<NecklaceFocus>(['mixed', 'addsub', 'multiplication', 'logic']);

/** Safe defaults for missing/older/corrupt state; never throws. */
export function normalizeNecklaceState(value: unknown): NecklaceState {
  const defaults = defaultNecklaceState();
  const r = asRecord(value);
  if (Object.keys(r).length === 0) return defaults;
  const currentRaw = asRecord(r.current);
  const completed: CompletedNecklace[] = Array.isArray(r.completed)
    ? r.completed
        .map((entry) => {
          const e = asRecord(entry);
          const marbles = normalizeMarbles(e.marbles);
          if (typeof e.id !== 'string' || !e.id || marbles.length === 0) return null;
          return {
            id: e.id.slice(0, 64),
            marbles,
            gemId: typeof e.gemId === 'string' ? e.gemId : (RARE_GEMS[0] as RareGem).id,
            completedAt: nonNegInt(e.completedAt),
          };
        })
        .filter((entry): entry is CompletedNecklace => entry !== null)
    : [];
  // Dedupe completed by id (keep the earliest record of each).
  const seen = new Set<string>();
  const deduped = completed
    .sort((a, b) => a.completedAt - b.completedAt)
    .filter((entry) => (seen.has(entry.id) ? false : (seen.add(entry.id), true)));
  const categories = { ...defaults.categories };
  const categoriesRaw = asRecord(r.categories);
  for (const category of NECKLACE_CATEGORIES) {
    categories[category] = normalizeCategory(categoriesRaw[category]);
  }
  const currentId =
    typeof currentRaw.id === 'string' && currentRaw.id
      ? currentRaw.id.slice(0, 64)
      : defaults.current.id;
  return {
    version: 1,
    current: {
      id: seen.has(currentId) ? `${currentId}-next` : currentId,
      marbles: seen.has(currentId) ? [] : normalizeMarbles(currentRaw.marbles),
      startedAt: nonNegInt(currentRaw.startedAt),
    },
    completed: deduped,
    focus: FOCUS_SET.has(r.focus as NecklaceFocus) ? (r.focus as NecklaceFocus) : 'mixed',
    focusUpdatedAt: nonNegInt(r.focusUpdatedAt),
    categories,
    roundsPlayed: nonNegInt(r.roundsPlayed),
    totalMissions: nonNegInt(r.totalMissions),
  };
}

// ------------------------------------------------------------------ merge

function mergeCategory(a: CategoryState, b: CategoryState): CategoryState {
  const totalA = a.firstTry + a.assisted;
  const totalB = b.firstTry + b.assisted;
  const level =
    totalA === totalB ? Math.max(a.level, b.level) : totalA > totalB ? a.level : b.level;
  const byAt = new Map<number, boolean>();
  for (const entry of [...a.recent, ...b.recent]) byAt.set(entry.at, entry.helped);
  const recent = [...byAt.entries()]
    .map(([at, helped]) => ({ at, helped }))
    .sort((x, y) => x.at - y.at)
    .slice(-8);
  return {
    level,
    firstTry: Math.max(a.firstTry, b.firstTry),
    assisted: Math.max(a.assisted, b.assisted),
    recent,
  };
}

/**
 * Merge two copies of the state (device vs cloud). Idempotent and
 * order-independent: completed necklaces union by id, the half-finished
 * necklace keeps the furthest progress, category counters take the max,
 * and the most recently set parent focus wins.
 */
export function mergeNecklaceState(a: NecklaceState, b: NecklaceState): NecklaceState {
  const left = normalizeNecklaceState(a);
  const right = normalizeNecklaceState(b);
  const completedById = new Map<string, CompletedNecklace>();
  for (const entry of [...left.completed, ...right.completed]) {
    const existing = completedById.get(entry.id);
    if (!existing || entry.completedAt < existing.completedAt) {
      completedById.set(entry.id, entry);
    }
  }
  const completed = [...completedById.values()].sort(
    (x, y) => x.completedAt - y.completedAt || x.id.localeCompare(y.id),
  );
  const completedIds = new Set(completed.map((entry) => entry.id));
  const currents = [left.current, right.current].filter(
    (current) => !completedIds.has(current.id),
  );
  let current: NecklaceState['current'];
  if (currents.length === 0) {
    current = { id: `necklace-after-${completed.length}`, marbles: [], startedAt: 0 };
  } else if (currents.length === 1) {
    current = currents[0] as NecklaceState['current'];
  } else {
    const [c1, c2] = currents as [NecklaceState['current'], NecklaceState['current']];
    if (c1.id === c2.id) {
      // Same necklace on two devices: the longer string of marbles wins;
      // ties break deterministically so merge order never matters.
      const winner =
        c1.marbles.length !== c2.marbles.length
          ? c1.marbles.length > c2.marbles.length
            ? c1
            : c2
          : c1.marbles.join(',') >= c2.marbles.join(',')
            ? c1
            : c2;
      current = { ...winner, startedAt: Math.min(c1.startedAt, c2.startedAt) || winner.startedAt };
    } else {
      // Different half-finished necklaces: keep the fuller one so no
      // earned marble is silently dropped from the visible necklace.
      current =
        c1.marbles.length !== c2.marbles.length
          ? c1.marbles.length > c2.marbles.length
            ? c1
            : c2
          : c1.id >= c2.id
            ? c1
            : c2;
    }
  }
  const focusWinner =
    left.focusUpdatedAt === right.focusUpdatedAt
      ? left.focus >= right.focus
        ? left
        : right
      : left.focusUpdatedAt > right.focusUpdatedAt
        ? left
        : right;
  const categories = { ...left.categories };
  for (const category of NECKLACE_CATEGORIES) {
    categories[category] = mergeCategory(left.categories[category], right.categories[category]);
  }
  return {
    version: 1,
    current,
    completed,
    focus: focusWinner.focus,
    focusUpdatedAt: focusWinner.focusUpdatedAt,
    categories,
    roundsPlayed: Math.max(left.roundsPlayed, right.roundsPlayed),
    totalMissions: Math.max(left.totalMissions, right.totalMissions),
  };
}

// --------------------------------------------------------------- adaptive

/**
 * Fold one finished mission into a category: three first-try successes in
 * a row raise the level; three helped finishes in a row lower it (and the
 * recent window resets so one rough patch drops at most one level).
 */
export function recordCategoryResult(
  state: NecklaceState,
  category: NecklaceCategory,
  helped: boolean,
  at: number,
): NecklaceState {
  const next = normalizeNecklaceState(state);
  const cat = { ...next.categories[category] };
  if (helped) cat.assisted += 1;
  else cat.firstTry += 1;
  cat.recent = [...cat.recent, { at, helped }].slice(-8);
  const lastThree = cat.recent.slice(-3);
  if (lastThree.length === 3 && lastThree.every((entry) => !entry.helped)) {
    if (cat.level < MAX_LEVEL) cat.level += 1;
    cat.recent = [];
  } else if (lastThree.length === 3 && lastThree.every((entry) => entry.helped)) {
    if (cat.level > MIN_LEVEL) cat.level -= 1;
    cat.recent = [];
  }
  next.categories[category] = cat;
  next.totalMissions += 1;
  return next;
}

/** Recent struggle indication for the parent screen. */
export function categoryStruggle(cat: CategoryState): 'new' | 'steady' | 'helped' {
  if (cat.firstTry + cat.assisted === 0) return 'new';
  const recent = cat.recent.slice(-5);
  if (recent.length >= 3 && recent.filter((entry) => entry.helped).length >= 3) {
    return 'helped';
  }
  return 'steady';
}

// -------------------------------------------------------------- necklace

export interface MarbleDropResult {
  state: NecklaceState;
  marble: MarbleId;
  /** Set when this marble completed the necklace. */
  completedNecklace: CompletedNecklace | null;
}

/** Add one surprise marble; completes (and restarts) the necklace at 10. */
export function dropMarble(
  state: NecklaceState,
  marble: MarbleId,
  at: number,
  newNecklaceId: string,
): MarbleDropResult {
  const next = normalizeNecklaceState(state);
  const marbles = [...next.current.marbles, marble].slice(0, NECKLACE_SIZE);
  if (marbles.length < NECKLACE_SIZE) {
    next.current = { ...next.current, marbles };
    return { state: next, marble, completedNecklace: null };
  }
  const gem = nextGem(next.completed.length);
  const completedNecklace: CompletedNecklace = {
    id: next.current.id,
    marbles,
    gemId: gem.id,
    completedAt: at,
  };
  next.completed = [...next.completed, completedNecklace];
  next.current = { id: newNecklaceId, marbles: [], startedAt: at };
  return { state: next, marble, completedNecklace };
}

// --------------------------------------------------------------- missions

export type MissionKind =
  | 'addition'
  | 'subtraction'
  | 'multiplication'
  | 'missing-factor'
  | 'pattern'
  | 'odd-one'
  | 'symmetry'
  | 'sequence'
  | 'missing-number'
  | 'compare'
  | 'story';

export type PatternShape = 'circle' | 'star' | 'heart' | 'diamond' | 'flower';
export type PatternColor = 'purple' | 'pink' | 'turquoise' | 'gold';

export interface PatternItem {
  color: PatternColor;
  shape: PatternShape;
  size: 'small' | 'big';
}

export type MissionVisual =
  | { type: 'operation'; a: number; b: number; op: '+' | '−' }
  | { type: 'array'; rows: number; cols: number; bare: boolean }
  | { type: 'pattern'; items: PatternItem[] }
  | { type: 'odd'; items: PatternItem[] }
  | { type: 'symmetry'; left: PatternItem[]; right: PatternItem[] }
  | { type: 'sequence'; values: Array<number | null> }
  | { type: 'missing'; a: number; total: number }
  | { type: 'compare'; left: number; right: number }
  | { type: 'story'; icon: string; a: number; b: number; op: '+' | '−' }
  | { type: 'equation'; text: string };

export interface MissionOption {
  label: string;
  value: number | null;
  item: PatternItem | null;
}

export interface Mission {
  category: NecklaceCategory;
  kind: MissionKind;
  level: number;
  /** Short on-screen prompt (little reading). */
  prompt: string;
  /** Spoken prompt for the fairy. */
  spoken: string;
  visual: MissionVisual;
  options: MissionOption[];
  correctIndex: number;
  /** First-wrong help: picture hint text + spoken version. */
  hint: string;
  hintSpoken: string;
  /** Second-wrong: the fairy shows the step, then she taps the answer. */
  step: string;
}

type Rng = () => number;

function randInt(rng: Rng, min: number, max: number): number {
  return min + Math.floor(rng() * (max - min + 1));
}

function pick<T>(rng: Rng, values: readonly T[]): T {
  return values[Math.floor(rng() * values.length)] as T;
}

function shuffled<T>(rng: Rng, values: T[]): T[] {
  const out = [...values];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j] as T, out[i] as T];
  }
  return out;
}

/** Three distinct numeric options around the answer (plausible, not tricky). */
function numericOptions(rng: Rng, answer: number, spread: number): MissionOption[] {
  const candidates = [
    answer + 1,
    answer - 1,
    answer + 2,
    answer - 2,
    answer + 10,
    answer - 10,
    answer + spread,
    answer - spread,
  ].filter((value) => value >= 0 && value <= 100 && value !== answer);
  const distractors: number[] = [];
  for (const candidate of shuffled(rng, candidates)) {
    if (!distractors.includes(candidate)) distractors.push(candidate);
    if (distractors.length === 2) break;
  }
  while (distractors.length < 2) distractors.push(answer + distractors.length + 3);
  return shuffled(rng, [answer, ...distractors]).map((value) => ({
    label: String(value),
    value,
    item: null,
  }));
}

function correctIndexOf(options: MissionOption[], answer: number): number {
  return options.findIndex((option) => option.value === answer);
}

function tensOnes(n: number): string {
  const tens = Math.floor(n / 10) * 10;
  const ones = n % 10;
  return ones === 0 ? String(n) : `${tens} και ${ones}`;
}

function additionMission(rng: Rng, level: number): Mission {
  let a = 0;
  let b = 0;
  for (let tries = 0; tries < 60; tries++) {
    if (level === 1) {
      a = randInt(rng, 3, 12);
      b = randInt(rng, 2, 9);
      if (a + b <= 20) break;
    } else if (level === 2) {
      a = randInt(rng, 13, 45);
      b = randInt(rng, 3, 9);
      if (a + b <= 54) break;
    } else if (level === 3) {
      a = randInt(rng, 24, 89);
      b = rng() < 0.5 ? randInt(rng, 4, 9) : randInt(rng, 1, 6) * 10;
      if (a + b <= 100) break;
    } else if (level === 4) {
      a = randInt(rng, 21, 68);
      b = randInt(rng, 11, 38);
      if (a + b <= 100 && (a % 10) + (b % 10) < 10) break;
    } else {
      a = randInt(rng, 26, 78);
      b = randInt(rng, 14, 49);
      if (a + b <= 100 && (a % 10) + (b % 10) >= 10) break;
    }
  }
  if (a + b > 100) b = 100 - a;
  const answer = a + b;
  const options = numericOptions(rng, answer, b >= 10 ? 10 : 2);
  const bTens = Math.floor(b / 10) * 10;
  const bOnes = b % 10;
  return {
    category: 'addition',
    kind: 'addition',
    level,
    prompt: `${a} + ${b} = ;`,
    spoken: `Πόσο κάνουν ${a} και ${b};`,
    visual: { type: 'operation', a, b, op: '+' },
    options,
    correctIndex: correctIndexOf(options, answer),
    hint:
      b >= 10
        ? `Σπάσε το ${b} σε ${tensOnes(b)}. Πρώτα πρόσθεσε τις δεκάδες!`
        : `Ξεκίνα από το ${a} και μέτρα ${b} μπίλιες μπροστά.`,
    hintSpoken:
      b >= 10
        ? `Σπάσε το ${b} σε ${tensOnes(b)}. Πρώτα πρόσθεσε τις δεκάδες στο ${a}.`
        : `Ξεκίνα από το ${a} και μέτρα ${b} μπίλιες μπροστά.`,
    step:
      b >= 10 && bOnes > 0
        ? `${a} + ${bTens} = ${a + bTens}, και μετά + ${bOnes} = ${answer}. Πάτα το ${answer}!`
        : `${a} + ${b} = ${answer}. Πάτα το ${answer}!`,
  };
}

function subtractionMission(rng: Rng, level: number): Mission {
  let a = 0;
  let b = 0;
  for (let tries = 0; tries < 60; tries++) {
    if (level === 1) {
      a = randInt(rng, 6, 20);
      b = randInt(rng, 2, a - 2);
      break;
    } else if (level === 2) {
      a = randInt(rng, 21, 54);
      b = randInt(rng, 3, 9);
      if (a % 10 >= b) break;
    } else if (level === 3) {
      a = randInt(rng, 32, 99);
      b = rng() < 0.5 ? randInt(rng, 4, 9) : randInt(rng, 1, 6) * 10;
      if (b < a) break;
    } else if (level === 4) {
      a = randInt(rng, 42, 98);
      b = randInt(rng, 11, 47);
      if (b < a && a % 10 >= b % 10) break;
    } else {
      a = randInt(rng, 41, 99);
      b = randInt(rng, 14, 58);
      if (b < a && a % 10 < b % 10) break;
    }
  }
  if (b >= a) b = Math.max(1, a - 5);
  const answer = a - b;
  const options = numericOptions(rng, answer, b >= 10 ? 10 : 2);
  const bTens = Math.floor(b / 10) * 10;
  const bOnes = b % 10;
  return {
    category: 'subtraction',
    kind: 'subtraction',
    level,
    prompt: `${a} − ${b} = ;`,
    spoken: `Πόσο κάνει ${a} μείον ${b};`,
    visual: { type: 'operation', a, b, op: '−' },
    options,
    correctIndex: correctIndexOf(options, answer),
    hint:
      b >= 10
        ? `Σπάσε το ${b} σε ${tensOnes(b)}. Πρώτα βγάλε τις δεκάδες!`
        : `Ξεκίνα από το ${a} και μέτρα ${b} μπίλιες πίσω.`,
    hintSpoken:
      b >= 10
        ? `Σπάσε το ${b} σε ${tensOnes(b)}. Πρώτα βγάλε τις δεκάδες από το ${a}.`
        : `Ξεκίνα από το ${a} και μέτρα ${b} μπίλιες πίσω.`,
    step:
      b >= 10 && bOnes > 0
        ? `${a} − ${bTens} = ${a - bTens}, και μετά − ${bOnes} = ${answer}. Πάτα το ${answer}!`
        : `${a} − ${b} = ${answer}. Πάτα το ${answer}!`,
  };
}

function multiplicationMission(rng: Rng, level: number): Mission {
  const tables =
    level <= 2 ? [2, 5, 10] : level === 3 ? [3, 4] : [2, 3, 4, 5, 10];
  const table = pick(rng, tables);
  const factor = level === 1 ? randInt(rng, 2, 5) : level === 3 ? randInt(rng, 2, 6) : randInt(rng, 2, 10);
  const answer = table * factor;
  const bare = level >= 5 || (level === 4 && rng() < 0.5);
  if (level >= 5 && rng() < 0.35) {
    // Missing factor: ? × table = answer, options are small factors.
    const options = numericOptions(rng, factor, 2).map((option) => ({
      ...option,
      label: String(option.value),
    }));
    return {
      category: 'multiplication',
      kind: 'missing-factor',
      level,
      prompt: `; × ${table} = ${answer}`,
      spoken: `Ποιος αριθμός επί ${table} κάνει ${answer};`,
      visual: { type: 'equation', text: `? × ${table} = ${answer}` },
      options,
      correctIndex: correctIndexOf(options, factor),
      hint: `Μέτρα ανά ${table}: ${table}, ${table * 2}, ${table * 3}… μέχρι το ${answer}.`,
      hintSpoken: `Μέτρα ανά ${table} μέχρι να φτάσεις στο ${answer}. Πόσες φορές μέτρησες;`,
      step: `${factor} × ${table} = ${answer}. Πάτα το ${factor}!`,
    };
  }
  const options = numericOptions(rng, answer, table);
  return {
    category: 'multiplication',
    kind: 'multiplication',
    level,
    prompt: `${factor} × ${table} = ;`,
    spoken: bare
      ? `Πόσο κάνει ${factor} επί ${table};`
      : `Έχουμε ${factor} ομάδες με ${table} μπίλιες. Πόσες είναι όλες μαζί;`,
    visual: { type: 'array', rows: factor, cols: table, bare },
    options,
    correctIndex: correctIndexOf(options, answer),
    hint: `Μέτρα ανά ${table}: ${Array.from({ length: Math.min(factor, 4) }, (_, i) => table * (i + 1)).join(', ')}…`,
    hintSpoken: `Μέτρα τις ομάδες ανά ${table}, μία μία.`,
    step: `${factor} ομάδες των ${table} κάνουν ${answer}. Πάτα το ${answer}!`,
  };
}

const PATTERN_COLORS: PatternColor[] = ['purple', 'pink', 'turquoise'];
const PATTERN_SHAPES: PatternShape[] = ['circle', 'star', 'heart', 'diamond', 'flower'];

function itemOptions(rng: Rng, correct: PatternItem, pool: PatternItem[]): {
  options: MissionOption[];
  correctIndex: number;
} {
  const key = (item: PatternItem) => `${item.color}-${item.shape}-${item.size}`;
  const distractors: PatternItem[] = [];
  for (const candidate of shuffled(rng, pool)) {
    if (key(candidate) === key(correct)) continue;
    if (distractors.some((entry) => key(entry) === key(candidate))) continue;
    distractors.push(candidate);
    if (distractors.length === 2) break;
  }
  const options = shuffled(rng, [correct, ...distractors]).map((item) => ({
    label: '',
    value: null,
    item,
  }));
  return {
    options,
    correctIndex: options.findIndex(
      (option) => option.item !== null && key(option.item) === key(correct),
    ),
  };
}

function patternMission(rng: Rng, level: number): Mission {
  const colors = shuffled(rng, PATTERN_COLORS);
  const shapes = shuffled(rng, PATTERN_SHAPES);
  const unitLength = level <= 2 ? 2 : 3;
  const unit: PatternItem[] = Array.from({ length: unitLength }, (_, i) => ({
    color: colors[i % colors.length] as PatternColor,
    shape: shapes[i % shapes.length] as PatternShape,
    size: level >= 4 && i === unitLength - 1 ? 'big' : 'small',
  }));
  const shown = level <= 2 ? 5 : 6;
  const items = Array.from({ length: shown }, (_, i) => unit[i % unitLength] as PatternItem);
  const correct = unit[shown % unitLength] as PatternItem;
  const pool: PatternItem[] = [];
  for (const color of PATTERN_COLORS) {
    for (const shape of PATTERN_SHAPES) {
      pool.push({ color, shape, size: correct.size });
    }
  }
  const { options, correctIndex } = itemOptions(rng, correct, pool);
  return {
    category: 'logic',
    kind: 'pattern',
    level,
    prompt: 'Ποια μπίλια συνεχίζει;',
    spoken: 'Κοίτα το μοτίβο. Ποια μπίλια έρχεται μετά;',
    visual: { type: 'pattern', items },
    options,
    correctIndex,
    hint: 'Το μοτίβο επαναλαμβάνεται! Κοίτα από την αρχή, μία μία.',
    hintSpoken: 'Το μοτίβο επαναλαμβάνεται. Κοίτα από την αρχή, μία μία, και δες ποια σειρά ξαναρχίζει.',
    step: 'Η νεράιδα δείχνει τη σωστή μπίλια που λάμπει. Πάτα την!',
  };
}

function oddOneMission(rng: Rng, level: number): Mission {
  const color = pick(rng, PATTERN_COLORS);
  const shape = pick(rng, PATTERN_SHAPES);
  const count = level <= 2 ? 6 : 8;
  const oddIndex = randInt(rng, 0, count - 1);
  const odd: PatternItem =
    level <= 3
      ? { color: pick(rng, PATTERN_COLORS.filter((c) => c !== color)), shape, size: 'small' }
      : rng() < 0.5
        ? { color, shape: pick(rng, PATTERN_SHAPES.filter((s) => s !== shape)), size: 'small' }
        : { color, shape, size: 'big' };
  const items = Array.from({ length: count }, (_, i) =>
    i === oddIndex ? odd : { color, shape, size: 'small' as const },
  );
  return {
    category: 'logic',
    kind: 'odd-one',
    level,
    prompt: 'Ποια δεν ταιριάζει;',
    spoken: 'Μία μπίλια δεν ταιριάζει με τις άλλες. Πάτα την!',
    visual: { type: 'odd', items },
    options: items.map((item) => ({ label: '', value: null, item })),
    correctIndex: oddIndex,
    hint: 'Κοίτα χρώμα, σχήμα και μέγεθος. Ποια είναι διαφορετική;',
    hintSpoken: 'Κοίτα το χρώμα, το σχήμα και το μέγεθος. Μία είναι διαφορετική από όλες τις άλλες.',
    step: 'Η διαφορετική μπίλια λάμπει. Πάτα την!',
  };
}

function symmetryMission(rng: Rng, level: number): Mission {
  const colors = shuffled(rng, PATTERN_COLORS);
  const shapes = shuffled(rng, PATTERN_SHAPES);
  const half = level <= 2 ? 3 : 4;
  const left: PatternItem[] = Array.from({ length: half }, (_, i) => ({
    color: colors[i % colors.length] as PatternColor,
    shape: shapes[i % shapes.length] as PatternShape,
    size: 'small',
  }));
  // Right side mirrors the left; the last slot (nearest the clasp) is missing.
  const rightFull = [...left].reverse();
  const correct = rightFull[rightFull.length - 1] as PatternItem;
  const right = rightFull.slice(0, -1);
  const pool: PatternItem[] = [];
  for (const color of PATTERN_COLORS) {
    for (const shape of PATTERN_SHAPES) pool.push({ color, shape, size: 'small' });
  }
  const { options, correctIndex } = itemOptions(rng, correct, pool);
  return {
    category: 'logic',
    kind: 'symmetry',
    level,
    prompt: 'Ποια μπίλια λείπει;',
    spoken: 'Το κολιέ είναι ίδιο και από τις δύο πλευρές. Ποια μπίλια λείπει;',
    visual: { type: 'symmetry', left, right },
    options,
    correctIndex,
    hint: 'Κοίτα την άλλη πλευρά του κολιέ, σαν καθρέφτης!',
    hintSpoken: 'Κοίτα την άλλη πλευρά του κολιέ, σαν καθρέφτης. Η ίδια μπίλια λείπει από εδώ.',
    step: 'Η μπίλια που λείπει λάμπει από κάτω. Πάτα την!',
  };
}

function sequenceMission(rng: Rng, level: number): Mission {
  const step = level <= 2 ? pick(rng, [1, 2, 5, 10]) : pick(rng, [2, 3, 5, 10]);
  const start = randInt(rng, 2, Math.max(3, 60 - step * 5));
  const values: Array<number | null> = Array.from({ length: 5 }, (_, i) => start + step * i);
  const missingAt = level <= 2 ? 4 : randInt(rng, 2, 4);
  const answer = values[missingAt] as number;
  values[missingAt] = null;
  const options = numericOptions(rng, answer, step);
  return {
    category: 'logic',
    kind: 'sequence',
    level,
    prompt: 'Ποιος αριθμός λείπει;',
    spoken: 'Οι αριθμοί ανεβαίνουν με τον ίδιο ρυθμό. Ποιος λείπει;',
    visual: { type: 'sequence', values },
    options,
    correctIndex: correctIndexOf(options, answer),
    hint: `Κάθε φορά προσθέτουμε ${step}. Μέτρα από τον προηγούμενο αριθμό!`,
    hintSpoken: `Κάθε φορά προσθέτουμε ${step}. Ξεκίνα από τον προηγούμενο αριθμό και πρόσθεσε ${step}.`,
    step: `Ο αριθμός που λείπει είναι το ${answer}. Πάτα το!`,
  };
}

function logicMission(rng: Rng, level: number): Mission {
  const kinds = ['pattern', 'odd', 'symmetry', 'sequence'] as const;
  const kind = pick(rng, kinds);
  if (kind === 'pattern') return patternMission(rng, level);
  if (kind === 'odd') return oddOneMission(rng, level);
  if (kind === 'symmetry') return symmetryMission(rng, level);
  return sequenceMission(rng, level);
}

function missingNumberMission(rng: Rng, level: number): Mission {
  const total = level <= 1 ? pick(rng, [10, 20]) : level <= 3 ? pick(rng, [20, 50, 100]) : 100;
  const a = randInt(rng, Math.floor(total * 0.25), Math.floor(total * 0.85));
  const answer = total - a;
  const options = numericOptions(rng, answer, 10);
  return {
    category: 'addition',
    kind: 'missing-number',
    level,
    prompt: `${a} + ; = ${total}`,
    spoken: `Έχουμε ${a} μπίλιες. Πόσες λείπουν για να γίνουν ${total};`,
    visual: { type: 'missing', a, total },
    options,
    correctIndex: correctIndexOf(options, answer),
    hint: `Μέτρα από το ${a} μέχρι το ${total}. Πόσα βήματα έκανες;`,
    hintSpoken: `Μέτρα από το ${a} μέχρι το ${total}. Πόσα βήματα έκανες;`,
    step: `${a} + ${answer} = ${total}. Πάτα το ${answer}!`,
  };
}

function compareMission(rng: Rng, level: number): Mission {
  const max = level <= 2 ? 50 : 99;
  let left = randInt(rng, 12, max);
  let right = randInt(rng, 12, max);
  if (left === right) right += 3;
  if (level >= 4 && rng() < 0.6) {
    // Close numbers with the same tens: ones decide.
    const tens = randInt(rng, 3, 8) * 10;
    left = tens + randInt(rng, 1, 8);
    right = tens + randInt(rng, 1, 8);
    if (left === right) right += 1;
  }
  const answer = Math.max(left, right);
  const options: MissionOption[] = [
    { label: String(left), value: left, item: null },
    { label: String(right), value: right, item: null },
  ];
  return {
    category: 'logic',
    kind: 'compare',
    level,
    prompt: 'Ποιο βάζο έχει περισσότερες;',
    spoken: 'Ποιο βάζο έχει περισσότερες μπίλιες; Πάτα το μεγαλύτερο!',
    visual: { type: 'compare', left, right },
    options,
    correctIndex: correctIndexOf(options, answer),
    hint: 'Κοίτα πρώτα τις δεκάδες. Όποιο έχει περισσότερες δεκάδες, κερδίζει!',
    hintSpoken: 'Κοίτα πρώτα τις δεκάδες των δύο αριθμών. Όποιο έχει περισσότερες δεκάδες είναι μεγαλύτερο.',
    step: `Το ${answer} είναι μεγαλύτερο. Πάτα το!`,
  };
}

const STORIES: Array<{ icon: string; add: string; sub: string }> = [
  { icon: '🦋', add: 'πεταλούδες στον κήπο', sub: 'πεταλούδες στον κήπο' },
  { icon: '🍓', add: 'φράουλες στο καλάθι', sub: 'φράουλες στο καλάθι' },
  { icon: '⭐', add: 'αστέρια στον ουρανό', sub: 'αστέρια στον ουρανό' },
  { icon: '🐚', add: 'κοχύλια στην άμμο', sub: 'κοχύλια στην άμμο' },
];

function storyMission(rng: Rng, level: number): Mission {
  const story = pick(rng, STORIES);
  const isAdd = rng() < 0.5;
  const max = level <= 2 ? 30 : 80;
  const a = randInt(rng, 8, max);
  const b = isAdd ? randInt(rng, 3, Math.min(30, 100 - a)) : randInt(rng, 3, a - 3);
  const answer = isAdd ? a + b : a - b;
  const options = numericOptions(rng, answer, 10);
  const spoken = isAdd
    ? `Υπάρχουν ${a} ${story.add}. Έρχονται άλλες ${b}. Πόσες έγιναν όλες;`
    : `Υπάρχουν ${a} ${story.sub}. Φεύγουν ${b}. Πόσες έμειναν;`;
  return {
    category: isAdd ? 'addition' : 'subtraction',
    kind: 'story',
    level,
    prompt: isAdd ? `${a} + ${b} = ;` : `${a} − ${b} = ;`,
    spoken,
    visual: { type: 'story', icon: story.icon, a, b, op: isAdd ? '+' : '−' },
    options,
    correctIndex: correctIndexOf(options, answer),
    hint: isAdd
      ? `Ξεκίνα από το ${a} και πρόσθεσε ${b}.`
      : `Ξεκίνα από το ${a} και βγάλε ${b}.`,
    hintSpoken: isAdd
      ? `Ξεκίνα από το ${a} και πρόσθεσε ${b}.`
      : `Ξεκίνα από το ${a} και βγάλε ${b}.`,
    step: `${a} ${isAdd ? '+' : '−'} ${b} = ${answer}. Πάτα το ${answer}!`,
  };
}

function mixedMission(rng: Rng, state: NecklaceState): Mission {
  const kind = pick(rng, ['missing', 'compare', 'story'] as const);
  if (kind === 'missing') {
    return missingNumberMission(rng, state.categories.addition.level);
  }
  if (kind === 'compare') return compareMission(rng, state.categories.logic.level);
  return storyMission(rng, state.categories.addition.level);
}

/**
 * The 5 mission slots of one round. Mixed keeps the agreed recipe
 * (2 add/sub, 1 multiplication, 1 logic, 1 mixed); a parent focus swaps
 * slots so the chosen area genuinely appears more often.
 */
export type MissionSlot = NecklaceCategory | 'mixed';

export function roundPlan(focus: NecklaceFocus, rng: Rng = Math.random): MissionSlot[] {
  const plans: Record<NecklaceFocus, MissionSlot[]> = {
    mixed: ['addition', 'subtraction', 'multiplication', 'logic', 'mixed'],
    addsub: ['addition', 'subtraction', 'mixed', 'addition', 'logic'],
    multiplication: ['multiplication', 'addition', 'multiplication', 'logic', 'multiplication'],
    logic: ['logic', 'addition', 'logic', 'multiplication', 'logic'],
  };
  return shuffled(rng, plans[focus]);
}

export function generateMission(
  slot: MissionSlot,
  state: NecklaceState,
  rng: Rng = Math.random,
): Mission {
  switch (slot) {
    case 'addition':
      return additionMission(rng, state.categories.addition.level);
    case 'subtraction':
      return subtractionMission(rng, state.categories.subtraction.level);
    case 'multiplication':
      return multiplicationMission(rng, state.categories.multiplication.level);
    case 'logic':
      return logicMission(rng, state.categories.logic.level);
    case 'mixed':
      return mixedMission(rng, state);
  }
}

export function generateRound(
  state: NecklaceState,
  rng: Rng = Math.random,
): Mission[] {
  return roundPlan(state.focus, rng).map((slot) => generateMission(slot, state, rng));
}
