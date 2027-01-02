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
export const MAX_LEVEL = 7;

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

// ------------------------------------------------------------------ world

export interface Chapter {
  id: string;
  name: string;
  icon: string;
  bg: string;
  character: string;
  story: string;
  request: string;
  /** Story/request variants for season 2, 3, … (cycled). */
  seasonStories: Array<{ story: string; request: string }>;
}

/** Four story chapters, five necklaces each. Existing necklaces count
 * retroactively, so a player with 15 is already in the castle chapter. */
export const CHAPTERS: Chapter[] = [
  {
    id: 'garden', name: 'Ο Κήπος της Νεράιδας', icon: '🌸', bg: 'bg-garden',
    character: 'Η πεταλούδα Λίλα',
    story: 'Στον κήπο οι γυάλινες μπίλιες λάμπουν ανάμεσα στα λουλούδια.',
    request: 'Η Λίλα χρειάζεται κολιέ για τη γιορτή των λουλουδιών!',
    seasonStories: [
      { story: 'Στον κήπο οι ηλιαχτίδες ξυπνούν τα λουλούδια ένα ένα.', request: 'Η Λίλα ετοιμάζει χορό πεταλούδων και θέλει κολιέ που να λάμπει στον ήλιο!' },
      { story: 'Στον κήπο τα δροσοσταλίδια κρατούν μικρά ουράνια τόξα.', request: 'Η Λίλα θέλει κολιέ για τη γιορτή της δροσιάς!' },
    ],
  },
  {
    id: 'lake', name: 'Η Λίμνη των Αστεριών', icon: '🌙', bg: 'bg-lake',
    character: 'Ο βάτραχος Τυρκουάζ',
    story: 'Στη λίμνη τα νούφαρα ανοίγουν όταν πέφτει η αστερόσκονη.',
    request: 'Ο Τυρκουάζ θέλει κολιέ που να λάμπει στο νερό!',
    seasonStories: [
      { story: 'Στη λίμνη τα αστέρια καθρεφτίζονται στο νερό.', request: 'Ο Τυρκουάζ ετοιμάζει συναυλία βατράχων και θέλει λαμπερό κολιέ!' },
      { story: 'Στη λίμνη οι πυγολαμπίδες ανάβουν τα φαναράκια τους.', request: 'Ο Τυρκουάζ θέλει κολιέ για τη νύχτα των πυγολαμπίδων!' },
    ],
  },
  {
    id: 'workshop', name: 'Το Εργαστήριο Κοσμημάτων', icon: '💎', bg: 'bg-workshop',
    character: 'Η κουκουβάγια Σοφία',
    story: 'Στο εργαστήριο τα πετράδια περιμένουν σε γυάλινα βάζα.',
    request: 'Η Σοφία φτιάχνει κοσμήματα για όλα τα ζωάκια του δάσους!',
    seasonStories: [
      { story: 'Στο εργαστήριο τα εργαλεία της Σοφίας κουδουνίζουν χαρούμενα.', request: 'Η Σοφία φτιάχνει δώρα για τα γενέθλια του δάσους!' },
      { story: 'Στο εργαστήριο τα πετράδια τραγουδούν όταν τα αγγίζει το φως.', request: 'Η Σοφία θέλει κολιέ για την έκθεση κοσμημάτων!' },
    ],
  },
  {
    id: 'castle', name: 'Το Κρυστάλλινο Κάστρο', icon: '🏰', bg: 'bg-castle',
    character: 'Η πριγκίπισσα Αυγή',
    story: 'Στο κάστρο οι πύργοι αλλάζουν χρώμα κάθε βράδυ.',
    request: 'Η Αυγή ετοιμάζει τον χορό των πετραδιών!',
    seasonStories: [
      { story: 'Στο κάστρο οι σημαίες κυματίζουν με χρώματα πετραδιών.', request: 'Η Αυγή ετοιμάζει γιορτή στον κήπο του κάστρου!' },
      { story: 'Στο κάστρο το φεγγάρι κοιτάει από τα κρυστάλλινα παράθυρα.', request: 'Η Αυγή θέλει κολιέ για τον χορό του φεγγαριού!' },
    ],
  },
];
export const NECKLACES_PER_CHAPTER = 5;
/** Necklaces in one full pass through all chapters (one «εποχή»). */
export const NECKLACES_PER_SEASON = CHAPTERS.length * NECKLACES_PER_CHAPTER;

/** Story/request lines for a chapter in a given season (1-based). */
export function chapterStory(
  chapter: Chapter,
  season: number,
): { story: string; request: string } {
  if (season <= 1 || chapter.seasonStories.length === 0) {
    return { story: chapter.story, request: chapter.request };
  }
  return chapter.seasonStories[(season - 2) % chapter.seasonStories.length] as {
    story: string;
    request: string;
  };
}

export interface CosmeticOption {
  id: string;
  name: string;
  icon: string;
  /** Stardust needed to unlock. */
  at: number;
  colors: [string, string];
}

export const FAIRY_OUTFITS: CosmeticOption[] = [
  { id: 'violet', name: 'Μωβ φόρεμα', icon: '👗', at: 0, colors: ['#9775fa', '#f783ac'] },
  { id: 'rose', name: 'Ροζ φόρεμα', icon: '🌸', at: 40, colors: ['#f783ac', '#ffd43b'] },
  { id: 'lagoon', name: 'Τιρκουάζ φόρεμα', icon: '🌊', at: 90, colors: ['#38d9a9', '#9775fa'] },
  { id: 'starlight', name: 'Φόρεμα αστεριών', icon: '✨', at: 160, colors: ['#ffd43b', '#845ef7'] },
  { id: 'rainbow', name: 'Ουράνιο τόξο', icon: '🌈', at: 260, colors: ['#fa5252', '#38d9a9'] },
];
export const PETS: CosmeticOption[] = [
  { id: 'cat', name: 'Γατούλα', icon: '🐱', at: 0, colors: ['#f783ac', '#9775fa'] },
  { id: 'bunny', name: 'Κουνελάκι', icon: '🐰', at: 50, colors: ['#e5dbff', '#f783ac'] },
  { id: 'fox', name: 'Αλεπουδάκι', icon: '🦊', at: 110, colors: ['#ffa94d', '#e67700'] },
  { id: 'owl', name: 'Κουκουβάγια', icon: '🦉', at: 190, colors: ['#9775fa', '#38d9a9'] },
];
export const PET_ACCESSORIES: CosmeticOption[] = [
  { id: 'none', name: 'Χωρίς στολίδι', icon: '🤍', at: 0, colors: ['#ffffff', '#e5dbff'] },
  { id: 'bow', name: 'Φιόγκος', icon: '🎀', at: 30, colors: ['#f783ac', '#d6336c'] },
  { id: 'crown', name: 'Κορώνα', icon: '👑', at: 100, colors: ['#ffd43b', '#e67700'] },
  { id: 'scarf', name: 'Κασκόλ', icon: '🧣', at: 170, colors: ['#38d9a9', '#1971c2'] },
];
export const CLASPS: CosmeticOption[] = [
  { id: 'gold', name: 'Χρυσό κούμπωμα', icon: '⭐', at: 0, colors: ['#ffd43b', '#e67700'] },
  { id: 'heart', name: 'Καρδιά', icon: '💖', at: 35, colors: ['#f783ac', '#d6336c'] },
  { id: 'moon', name: 'Φεγγάρι', icon: '🌙', at: 85, colors: ['#e5dbff', '#845ef7'] },
  { id: 'flower', name: 'Λουλούδι', icon: '🌸', at: 150, colors: ['#ffa8c5', '#38d9a9'] },
];
export const NECKLACE_THEMES: CosmeticOption[] = [
  { id: 'classic', name: 'Κλασικό', icon: '💎', at: 0, colors: ['#9775fa', '#38d9a9'] },
  { id: 'sunset', name: 'Ηλιοβασίλεμα', icon: '🌅', at: 45, colors: ['#ffa94d', '#f783ac'] },
  { id: 'ocean', name: 'Ωκεανός', icon: '🐚', at: 95, colors: ['#38d9a9', '#1971c2'] },
  { id: 'galaxy', name: 'Γαλαξίας', icon: '🌌', at: 180, colors: ['#5f3dc4', '#ffd43b'] },
];
export const NECKLACE_NAMES = [
  'Κολιέ της Αυγής', 'Κολιέ των Αστεριών', 'Κολιέ της Λίμνης',
  'Κολιέ των Λουλουδιών', 'Κολιέ του Ουράνιου Τόξου', 'Κολιέ της Νεράιδας',
  'Κολιέ των Ονείρων', 'Κολιέ της Θάλασσας',
];

export interface NecklaceWorld {
  /** Bonus stardust from surprise boxes / mini-games (never subtracted). */
  bonusStardust: number;
  /** Golden marbles waiting to drop next. */
  goldenPending: number;
  goldenEarned: number;
  surpriseBoxesOpened: number;
  miniGamesPlayed: number;
  /** Round number that last paid a mini-game bonus (anti-farming). */
  lastMiniRewardRound: number;
  outfit: string;
  pet: string;
  petAccessory: string;
  clasp: string;
  theme: string;
  choicesUpdatedAt: number;
  seenStories: string[];
}

export function defaultWorld(): NecklaceWorld {
  return {
    bonusStardust: 0, goldenPending: 0, goldenEarned: 0,
    surpriseBoxesOpened: 0, miniGamesPlayed: 0, lastMiniRewardRound: -1,
    outfit: 'violet', pet: 'cat', petAccessory: 'none',
    clasp: 'gold', theme: 'classic', choicesUpdatedAt: 0, seenStories: [],
  };
}

export interface ChapterProgress {
  chapter: Chapter;
  index: number;
  /** Necklaces completed inside this chapter (0..4). */
  inChapter: number;
  /** Chapters unlocked in the current season (retroactive). */
  unlocked: number;
  /** Necklaces still needed to finish the current chapter. */
  toNext: number;
  /** Current «εποχή» (1-based); chapters cycle every 20 necklaces. */
  season: number;
  /** Fully completed seasons before the current one. */
  completedSeasons: number;
  /** Story/request lines resolved for the current season. */
  story: string;
  request: string;
}

/**
 * Chapters never dead-end: after the castle (20 necklaces) a new season
 * («εποχή») starts back at the garden with fresh story lines, so progress
 * is never reset and there is always a next chapter.
 */
export function chapterProgress(completedCount: number): ChapterProgress {
  const count = Math.max(0, Math.floor(completedCount));
  const season = Math.floor(count / NECKLACES_PER_SEASON) + 1;
  const inSeason = count % NECKLACES_PER_SEASON;
  const index = Math.floor(inSeason / NECKLACES_PER_CHAPTER);
  const inChapter = inSeason % NECKLACES_PER_CHAPTER;
  const chapter = CHAPTERS[index] as Chapter;
  const { story, request } = chapterStory(chapter, season);
  return {
    chapter,
    index,
    inChapter,
    unlocked: index + 1,
    toNext: NECKLACES_PER_CHAPTER - inChapter,
    season,
    completedSeasons: season - 1,
    story,
    request,
  };
}

export type SurpriseReward = 'stardust' | 'golden' | 'minigame';

/** The three surprise-box rewards offered at round end, rotated by round. */
export function surpriseRewards(roundsPlayed: number): SurpriseReward[] {
  const all: SurpriseReward[] = ['stardust', 'golden', 'minigame'];
  const shift = ((roundsPlayed % 3) + 3) % 3;
  return [...all.slice(shift), ...all.slice(0, shift)];
}

export const SURPRISE_LABELS: Record<SurpriseReward, { icon: string; name: string; spoken: string }> = {
  stardust: { icon: '✨', name: '+5 αστερόσκονη', spoken: 'Κέρδισες πέντε αστερόσκονη!' },
  golden: { icon: '🟡', name: 'Χρυσή μπίλια', spoken: 'Η επόμενη μπίλια σου θα είναι χρυσή!' },
  minigame: { icon: '🎈', name: 'Μικρό παιχνίδι', spoken: 'Κέρδισες ένα μικρό παιχνίδι!' },
};

// ------------------------------------------------------------------ state

export interface CategoryState {
  level: number;
  firstTry: number;
  assisted: number;
  /** Recent outcomes, oldest first, capped at 8. `at` makes merges union-able. */
  recent: Array<{ at: number; helped: boolean }>;
  /**
   * Recent invisible response times (mission shown → correct tap), capped
   * at 12. Parent screen only; never shown to the child, no countdown.
   */
  durations: Array<{ at: number; ms: number }>;
}

export interface CompletedNecklace {
  id: string;
  marbles: MarbleId[];
  gemId: string;
  completedAt: number;
  /** Child-chosen name/clasp/theme; empty/default for older necklaces. */
  name: string;
  clasp: string;
  theme: string;
  updatedAt: number;
}

export interface KindStat {
  firstTry: number;
  assisted: number;
  durations: Array<{ at: number; ms: number }>;
}

export interface NecklaceState {
  version: 1;
  current: { id: string; marbles: MarbleId[]; startedAt: number; clasp: string; theme: string };
  completed: CompletedNecklace[];
  focus: NecklaceFocus;
  focusUpdatedAt: number;
  categories: Record<NecklaceCategory, CategoryState>;
  roundsPlayed: number;
  totalMissions: number;
  /**
   * True once the pre-v2 rounds counter has been reconciled (see
   * normalizeNecklaceState). After that, roundsPlayed is exact.
   */
  roundsReconciled: boolean;
  /** Recent mission signatures for anti-repetition, capped at 30. */
  recentSignatures: Array<{ sig: string; at: number }>;
  /** Per-mission-kind stats for the parent screen (bounded by kind set). */
  kindStats: Record<string, KindStat>;
  world: NecklaceWorld;
}

function emptyCategory(): CategoryState {
  return { level: MIN_LEVEL, firstTry: 0, assisted: 0, recent: [], durations: [] };
}

export function defaultNecklaceState(): NecklaceState {
  return {
    version: 1,
    current: { id: 'necklace-start', marbles: [], startedAt: 0, clasp: 'gold', theme: 'classic' },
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
    roundsReconciled: true,
    recentSignatures: [],
    kindStats: {},
    world: defaultWorld(),
  };
}

/** Canonical JSON (sorted keys) so merge tie-breaks never depend on
 * the order two copies of the state were passed in. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).sort(
      ([a], [b]) => a.localeCompare(b),
    );
    return `{${entries
      .map(([key, entry]) => `${JSON.stringify(key)}:${canonical(entry)}`)
      .join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

function deterministicWinner<T>(a: T, b: T): T {
  return canonical(a) >= canonical(b) ? a : b;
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
  const durations = Array.isArray(r.durations)
    ? r.durations
        .map((entry) => {
          const e = asRecord(entry);
          return typeof e.at === 'number' && Number.isFinite(e.at) &&
            typeof e.ms === 'number' && Number.isFinite(e.ms) &&
            e.ms >= MIN_DURATION_MS && e.ms <= MAX_DURATION_MS
            ? { at: e.at, ms: Math.round(e.ms) }
            : null;
        })
        .filter((entry): entry is { at: number; ms: number } => entry !== null)
        .sort((a, b) => a.at - b.at)
        .slice(-12)
    : [];
  return {
    level,
    firstTry: nonNegInt(r.firstTry),
    assisted: nonNegInt(r.assisted),
    recent,
    durations,
  };
}

/** Plausible response-time window; outside it the app was backgrounded. */
export const MIN_DURATION_MS = 300;
export const MAX_DURATION_MS = 180_000;

const FOCUS_SET = new Set<NecklaceFocus>(['mixed', 'addsub', 'multiplication', 'logic']);

function validChoice(value: unknown, options: CosmeticOption[], fallback: string): string {
  return typeof value === 'string' && options.some((option) => option.id === value)
    ? value
    : fallback;
}

function normalizeDurations(value: unknown): Array<{ at: number; ms: number }> {
  if (!Array.isArray(value)) return [];
  return value
    .map((entry) => {
      const e = asRecord(entry);
      return typeof e.at === 'number' && Number.isFinite(e.at) &&
        typeof e.ms === 'number' && Number.isFinite(e.ms) &&
        e.ms >= MIN_DURATION_MS && e.ms <= MAX_DURATION_MS
        ? { at: e.at, ms: Math.round(e.ms) }
        : null;
    })
    .filter((entry): entry is { at: number; ms: number } => entry !== null)
    .sort((a, b) => a.at - b.at)
    .slice(-12);
}

function normalizeKindStats(value: unknown): Record<string, KindStat> {
  const raw = asRecord(value);
  const out: Record<string, KindStat> = {};
  for (const [kind, entry] of Object.entries(raw).slice(0, 40)) {
    const e = asRecord(entry);
    out[kind.slice(0, 40)] = {
      firstTry: nonNegInt(e.firstTry),
      assisted: nonNegInt(e.assisted),
      durations: normalizeDurations(e.durations),
    };
  }
  return out;
}

function normalizeWorld(value: unknown): NecklaceWorld {
  const r = asRecord(value);
  const defaults = defaultWorld();
  return {
    bonusStardust: nonNegInt(r.bonusStardust),
    goldenPending: Math.min(5, nonNegInt(r.goldenPending)),
    goldenEarned: nonNegInt(r.goldenEarned),
    surpriseBoxesOpened: nonNegInt(r.surpriseBoxesOpened),
    miniGamesPlayed: nonNegInt(r.miniGamesPlayed),
    lastMiniRewardRound:
      typeof r.lastMiniRewardRound === 'number' && Number.isFinite(r.lastMiniRewardRound)
        ? Math.floor(r.lastMiniRewardRound)
        : -1,
    outfit: validChoice(r.outfit, FAIRY_OUTFITS, defaults.outfit),
    pet: validChoice(r.pet, PETS, defaults.pet),
    petAccessory: validChoice(r.petAccessory, PET_ACCESSORIES, defaults.petAccessory),
    clasp: validChoice(r.clasp, CLASPS, defaults.clasp),
    theme: validChoice(r.theme, NECKLACE_THEMES, defaults.theme),
    choicesUpdatedAt: nonNegInt(r.choicesUpdatedAt),
    seenStories: Array.isArray(r.seenStories)
      ? [...new Set(r.seenStories.filter((x): x is string => typeof x === 'string'))].slice(0, 40)
      : [],
  };
}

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
            name: typeof e.name === 'string' ? e.name.slice(0, 48) : '',
            clasp: validChoice(e.clasp, CLASPS, 'gold'),
            theme: validChoice(e.theme, NECKLACE_THEMES, 'classic'),
            updatedAt: nonNegInt(e.updatedAt),
          };
        })
        .filter((entry): entry is CompletedNecklace => entry !== null)
    : [];
  // Dedupe completed by id (keep the earliest record of each; exact
  // timestamp ties break deterministically, never by input order).
  const byCompletedId = new Map<string, CompletedNecklace>();
  for (const entry of completed) {
    const existing = byCompletedId.get(entry.id);
    if (
      !existing ||
      entry.completedAt < existing.completedAt ||
      (entry.completedAt === existing.completedAt &&
        canonical(entry) > canonical(existing))
    ) {
      byCompletedId.set(entry.id, entry);
    }
  }
  const seen = new Set(byCompletedId.keys());
  const deduped = [...byCompletedId.values()].sort(
    (a, b) => a.completedAt - b.completedAt || a.id.localeCompare(b.id),
  );
  const categories = { ...defaults.categories };
  const categoriesRaw = asRecord(r.categories);
  for (const category of NECKLACE_CATEGORIES) {
    categories[category] = normalizeCategory(categoriesRaw[category]);
  }
  const currentId =
    typeof currentRaw.id === 'string' && currentRaw.id
      ? currentRaw.id.slice(0, 64)
      : defaults.current.id;
  const totalMissions = nonNegInt(r.totalMissions);
  // Pre-v2 the rounds counter only incremented when the child pressed
  // "continue" past the round-end/celebration card, so rounds finished
  // by tapping Collection/Home (or exiting) were never counted — the
  // stored counter lagged totalMissions/5. Reconcile once from the
  // mission total; from v2 on the counter increments exactly when the
  // 5th mission of a round is solved.
  const roundsReconciled = r.roundsReconciled === true;
  const roundsPlayed = roundsReconciled
    ? nonNegInt(r.roundsPlayed)
    : Math.max(nonNegInt(r.roundsPlayed), Math.floor(totalMissions / ROUND_SIZE));
  const recentSignatures = Array.isArray(r.recentSignatures)
    ? r.recentSignatures
        .map((entry) => {
          const e = asRecord(entry);
          return typeof e.sig === 'string' && e.sig &&
            typeof e.at === 'number' && Number.isFinite(e.at)
            ? { sig: e.sig.slice(0, 120), at: e.at }
            : null;
        })
        .filter((entry): entry is { sig: string; at: number } => entry !== null)
        .sort((a, b) => a.at - b.at)
        .slice(-30)
    : [];
  return {
    version: 1,
    current: {
      id: seen.has(currentId) ? `${currentId}-next` : currentId,
      marbles: seen.has(currentId) ? [] : normalizeMarbles(currentRaw.marbles),
      startedAt: nonNegInt(currentRaw.startedAt),
      clasp: validChoice(currentRaw.clasp, CLASPS, 'gold'),
      theme: validChoice(currentRaw.theme, NECKLACE_THEMES, 'classic'),
    },
    completed: deduped,
    focus: FOCUS_SET.has(r.focus as NecklaceFocus) ? (r.focus as NecklaceFocus) : 'mixed',
    focusUpdatedAt: nonNegInt(r.focusUpdatedAt),
    categories,
    roundsPlayed,
    totalMissions,
    roundsReconciled: true,
    recentSignatures,
    kindStats: normalizeKindStats(r.kindStats),
    world: normalizeWorld(r.world),
  };
}

// ------------------------------------------------------------------ merge

function mergeCategory(a: CategoryState, b: CategoryState): CategoryState {
  const totalA = a.firstTry + a.assisted;
  const totalB = b.firstTry + b.assisted;
  const level =
    totalA === totalB ? Math.max(a.level, b.level) : totalA > totalB ? a.level : b.level;
  const byAt = new Map<number, boolean>();
  for (const entry of [...a.recent, ...b.recent]) {
    // Same timestamp on both copies: helped wins, order-independently.
    byAt.set(entry.at, (byAt.get(entry.at) ?? false) || entry.helped);
  }
  const recent = [...byAt.entries()]
    .map(([at, helped]) => ({ at, helped }))
    .sort((x, y) => x.at - y.at)
    .slice(-8);
  const durationsByAt = new Map<number, number>();
  for (const entry of [...a.durations, ...b.durations]) {
    durationsByAt.set(
      entry.at,
      Math.max(durationsByAt.get(entry.at) ?? 0, entry.ms),
    );
  }
  const durations = [...durationsByAt.entries()]
    .map(([at, ms]) => ({ at, ms }))
    .sort((x, y) => x.at - y.at)
    .slice(-12);
  return {
    level,
    firstTry: Math.max(a.firstTry, b.firstTry),
    assisted: Math.max(a.assisted, b.assisted),
    recent,
    durations,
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
    if (
      !existing ||
      entry.updatedAt > existing.updatedAt ||
      (entry.updatedAt === existing.updatedAt &&
        canonical(entry) > canonical(existing))
    ) {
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
    // Tie-break on the cosmetic fields only, so re-merging the result
    // with either copy cannot flip them.
    const cosmetics =
      canonical({ clasp: left.current.clasp, theme: left.current.theme }) >=
      canonical({ clasp: right.current.clasp, theme: right.current.theme })
        ? left.current
        : right.current;
    current = {
      id: `necklace-after-${completed.length}`, marbles: [], startedAt: 0,
      clasp: cosmetics.clasp, theme: cosmetics.theme,
    };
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
          : canonical({ marbles: c1.marbles, clasp: c1.clasp, theme: c1.theme }) >=
              canonical({ marbles: c2.marbles, clasp: c2.clasp, theme: c2.theme })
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
    roundsReconciled: true,
    recentSignatures: mergeSignatures(left.recentSignatures, right.recentSignatures),
    kindStats: mergeKindStats(left.kindStats, right.kindStats),
    world: mergeWorld(left.world, right.world),
  };
}

function mergeKindStats(
  a: Record<string, KindStat>,
  b: Record<string, KindStat>,
): Record<string, KindStat> {
  const out: Record<string, KindStat> = {};
  for (const kind of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const left = a[kind] ?? { firstTry: 0, assisted: 0, durations: [] };
    const right = b[kind] ?? { firstTry: 0, assisted: 0, durations: [] };
    const byAt = new Map<number, number>();
    for (const entry of [...left.durations, ...right.durations]) {
      byAt.set(entry.at, Math.max(byAt.get(entry.at) ?? 0, entry.ms));
    }
    out[kind] = {
      firstTry: Math.max(left.firstTry, right.firstTry),
      assisted: Math.max(left.assisted, right.assisted),
      durations: [...byAt.entries()]
        .map(([at, ms]) => ({ at, ms }))
        .sort((x, y) => x.at - y.at)
        .slice(-12),
    };
  }
  return out;
}

function mergeWorld(a: NecklaceWorld, b: NecklaceWorld): NecklaceWorld {
  // Tie-break on the choice fields only: comparing the whole world
  // would let the max-merged counters flip the winner on a re-merge.
  const choicesOf = (world: NecklaceWorld) => ({
    outfit: world.outfit,
    pet: world.pet,
    petAccessory: world.petAccessory,
    clasp: world.clasp,
    theme: world.theme,
  });
  const choiceWinner =
    a.choicesUpdatedAt === b.choicesUpdatedAt
      ? canonical(choicesOf(a)) >= canonical(choicesOf(b))
        ? a
        : b
      : a.choicesUpdatedAt > b.choicesUpdatedAt ? a : b;
  return {
    bonusStardust: Math.max(a.bonusStardust, b.bonusStardust),
    goldenPending: Math.max(a.goldenPending, b.goldenPending),
    goldenEarned: Math.max(a.goldenEarned, b.goldenEarned),
    surpriseBoxesOpened: Math.max(a.surpriseBoxesOpened, b.surpriseBoxesOpened),
    miniGamesPlayed: Math.max(a.miniGamesPlayed, b.miniGamesPlayed),
    lastMiniRewardRound: Math.max(a.lastMiniRewardRound, b.lastMiniRewardRound),
    outfit: choiceWinner.outfit,
    pet: choiceWinner.pet,
    petAccessory: choiceWinner.petAccessory,
    clasp: choiceWinner.clasp,
    theme: choiceWinner.theme,
    choicesUpdatedAt: Math.max(a.choicesUpdatedAt, b.choicesUpdatedAt),
    seenStories: [...new Set([...a.seenStories, ...b.seenStories])].sort().slice(0, 40),
  };
}

function mergeSignatures(
  a: Array<{ sig: string; at: number }>,
  b: Array<{ sig: string; at: number }>,
): Array<{ sig: string; at: number }> {
  const byKey = new Map<string, { sig: string; at: number }>();
  for (const entry of [...a, ...b]) byKey.set(`${entry.at}|${entry.sig}`, entry);
  return [...byKey.values()]
    .sort((x, y) => x.at - y.at || x.sig.localeCompare(y.sig))
    .slice(-30);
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
  durationMs?: number,
  kind?: MissionKind,
): NecklaceState {
  const next = normalizeNecklaceState(state);
  const cat = { ...next.categories[category] };
  if (helped) cat.assisted += 1;
  else cat.firstTry += 1;
  if (
    typeof durationMs === 'number' &&
    Number.isFinite(durationMs) &&
    durationMs >= MIN_DURATION_MS &&
    durationMs <= MAX_DURATION_MS
  ) {
    cat.durations = [...cat.durations, { at, ms: Math.round(durationMs) }].slice(-12);
  }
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
  if (kind) {
    const stat = next.kindStats[kind] ?? { firstTry: 0, assisted: 0, durations: [] };
    if (helped) stat.assisted += 1;
    else stat.firstTry += 1;
    if (
      typeof durationMs === 'number' && Number.isFinite(durationMs) &&
      durationMs >= MIN_DURATION_MS && durationMs <= MAX_DURATION_MS
    ) {
      stat.durations = [...stat.durations, { at, ms: Math.round(durationMs) }].slice(-12);
    }
    next.kindStats[kind] = stat;
  }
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

// -------------------------------------------------------------- stardust

/**
 * Stardust ✨: one per first-try solve, on top of the marble. Helped
 * solves earn the marble normally; stardust is never subtracted. The
 * total is derived from the per-category first-try counters, so it is
 * retroactive, merges with the same max rule as those counters and can
 * never go down. (Parallel offline play on two devices in the same
 * category may undercount, exactly like the counters themselves.)
 */
export function stardustTotal(state: NecklaceState): number {
  return (
    NECKLACE_CATEGORIES.reduce(
      (sum, category) => sum + state.categories[category].firstTry,
      0,
    ) + (state.world?.bonusStardust ?? 0)
  );
}

/** Apply a chosen surprise-box reward. Nothing is ever subtracted. */
export function applySurpriseReward(
  state: NecklaceState,
  reward: SurpriseReward,
): NecklaceState {
  const next = normalizeNecklaceState(state);
  next.world.surpriseBoxesOpened += 1;
  if (reward === 'stardust') next.world.bonusStardust += 5;
  if (reward === 'golden') {
    next.world.goldenPending = Math.min(5, next.world.goldenPending + 1);
    next.world.goldenEarned += 1;
  }
  return next;
}

/** Mini-game finish: +2 bonus stardust, once per round. */
export function recordMiniGame(state: NecklaceState): NecklaceState {
  const next = normalizeNecklaceState(state);
  next.world.miniGamesPlayed += 1;
  if (next.world.lastMiniRewardRound !== next.roundsPlayed) {
    next.world.lastMiniRewardRound = next.roundsPlayed;
    next.world.bonusStardust += 2;
  }
  return next;
}

export const KIND_LABELS: Record<string, string> = {
  addition: 'Πρόσθεση', subtraction: 'Αφαίρεση', multiplication: 'Προπαίδεια',
  'missing-factor': 'Ελλείπων παράγοντας', pattern: 'Μοτίβο', 'odd-one': 'Ποια δεν ταιριάζει',
  symmetry: 'Συμμετρία', sequence: 'Ακολουθία', 'missing-number': 'Πόσα λείπουν',
  compare: 'Σύγκριση', story: 'Ιστορία', 'missing-position': 'Ελλείπων αριθμός',
  'true-false': 'Σωστό ή λάθος', 'place-value': 'Δεκάδες–μονάδες',
  'number-line': 'Αριθμογραμμή', coins: 'Κέρματα/ρέστα', 'two-step': 'Διπλή πράξη',
  'pairs-100': 'Ζευγάρια 100', doubles: 'Διπλάσια', sharing: 'Μοίρασμα',
  multiples: 'Πολλαπλάσια', 'growing-pattern': 'Μοτίβο που μεγαλώνει',
  matrix: 'Πίνακας', 'order-numbers': 'Ταξινόμηση', balance: 'Ζυγαριά',
  'odd-rule': 'Κανόνας αριθμών', memory: 'Μνήμη',
};

export function medianKindSeconds(stat: KindStat): number | null {
  if (stat.durations.length === 0) return null;
  const sorted = stat.durations.map((entry) => entry.ms).sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 === 1
    ? (sorted[mid] as number)
    : ((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2;
  return Math.round((median / 1000) * 10) / 10;
}

export interface StardustMilestone {
  at: number;
  name: string;
  /** CSS class applied to collection cards once unlocked. */
  frameClass: string;
}

/** Cosmetic collection decorations unlocked by stardust milestones. */
export const STARDUST_MILESTONES: StardustMilestone[] = [
  { at: 25, name: 'Ροζ κορνίζα', frameClass: 'nk-frame-pink' },
  { at: 60, name: 'Τιρκουάζ λάμψη', frameClass: 'nk-frame-turquoise' },
  { at: 120, name: 'Χρυσή κορνίζα', frameClass: 'nk-frame-gold' },
  { at: 200, name: 'Μωβ ουράνιο τόξο', frameClass: 'nk-frame-rainbow' },
  { at: 350, name: 'Κορώνα της νεράιδας', frameClass: 'nk-frame-crown' },
];

export function unlockedMilestones(total: number): StardustMilestone[] {
  return STARDUST_MILESTONES.filter((milestone) => total >= milestone.at);
}

export function nextMilestone(total: number): StardustMilestone | null {
  return STARDUST_MILESTONES.find((milestone) => total < milestone.at) ?? null;
}

/** Highest unlocked collection frame class, or '' when none yet. */
export function collectionFrameClass(total: number): string {
  const unlocked = unlockedMilestones(total);
  return unlocked.length ? (unlocked[unlocked.length - 1] as StardustMilestone).frameClass : '';
}

/** Median invisible response time in seconds, or null with no data. */
export function medianDurationSeconds(cat: CategoryState): number | null {
  if (cat.durations.length === 0) return null;
  const sorted = cat.durations.map((entry) => entry.ms).sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median =
    sorted.length % 2 === 1
      ? (sorted[mid] as number)
      : ((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2;
  return Math.round((median / 1000) * 10) / 10;
}

/** Remember a round's mission signatures so they are not repeated soon. */
export function recordRoundSignatures(
  state: NecklaceState,
  missions: Mission[],
  at: number,
): NecklaceState {
  const next = normalizeNecklaceState(state);
  next.recentSignatures = mergeSignatures(
    next.recentSignatures,
    missions.map((mission, index) => ({ sig: mission.signature, at: at + index })),
  );
  return next;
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
    name: '',
    clasp: next.current.clasp,
    theme: next.current.theme,
    updatedAt: at,
  };
  next.completed = [...next.completed, completedNecklace];
  next.current = {
    id: newNecklaceId, marbles: [], startedAt: at,
    clasp: next.world.clasp, theme: next.world.theme,
  };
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
  | 'story'
  | 'missing-position'
  | 'true-false'
  | 'place-value'
  | 'number-line'
  | 'coins'
  | 'two-step'
  | 'pairs-100'
  | 'doubles'
  | 'sharing'
  | 'multiples'
  | 'growing-pattern'
  | 'matrix'
  | 'order-numbers'
  | 'balance'
  | 'odd-rule'
  | 'memory';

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
  | { type: 'symmetry'; left: PatternItem[]; right: Array<PatternItem | null> }
  | { type: 'sequence'; values: Array<number | null> }
  | { type: 'missing'; a: number; total: number }
  | { type: 'compare'; left: number; right: number }
  | { type: 'story'; icon: string; a: number; b: number; op: '+' | '−' }
  | { type: 'equation'; text: string }
  | { type: 'coins'; coins: number[]; paid: number | null }
  | { type: 'number-line'; start: number; jump: number }
  | { type: 'place-value'; n: number; hideValue?: boolean }
  | { type: 'sharing'; total: number; groups: number }
  | { type: 'growing'; groups: number[] }
  | { type: 'matrix'; size: number; cells: Array<PatternItem | null> }
  | { type: 'order'; values: number[] }
  | { type: 'balance'; left: number; right: number }
  | { type: 'odd-numbers'; values: number[] }
  | { type: 'memory'; items: PatternItem[] }
  | { type: 'two-step'; icon: string; text: string }
  | { type: 'jar'; icon: string; total: number; delta: number; op: '+' | '−' }
  | { type: 'break-ten'; a: number; b: number };

export interface MissionOption {
  label: string;
  value: number | null;
  item: PatternItem | null;
}

export interface MissionScaffold {
  prompt: string;
  spoken: string;
  visual: MissionVisual;
  options: MissionOption[];
  correctIndex: number;
  /** Written into the scratchpad once solved, e.g. «38 + 24 = 62». */
  scratchpad: string;
  hintSpoken: string;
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
  /** Anti-repetition signature: kind + key numbers/items. */
  signature: string;
  /**
   * Scaffolding sub-question. 'first' = mandatory first stage (two-step:
   * intermediate result before the final answer). 'on-wrong' = after a
   * wrong tap the fairy returns her to this sub-step instead of letting
   * her immediately re-tap the same options (anti-guessing).
   */
  scaffold?: MissionScaffold;
  scaffoldMode?: 'first' | 'on-wrong';
}

type Rng = () => number;

/** Generator output before the anti-repetition signature is attached. */
type MissionDraft = Omit<Mission, 'signature'>;

function missionSignature(draft: MissionDraft): string {
  return `${draft.kind}|${draft.prompt}|${JSON.stringify(draft.visual)}`.slice(0, 120);
}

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

function scaffoldNumeric(
  rng: Rng,
  prompt: string,
  spoken: string,
  visual: MissionVisual,
  answer: number,
  scratchpad: string,
  hintSpoken: string,
): MissionScaffold {
  const options = numericOptions(rng, answer, 10);
  return {
    prompt, spoken, visual, options,
    correctIndex: correctIndexOf(options, answer),
    scratchpad, hintSpoken,
  };
}

/** Break-a-ten / tens-first scaffold for a subtraction a − b. */
function subtractionScaffold(rng: Rng, a: number, b: number): MissionScaffold {
  const borrowing = a % 10 < b % 10 && b % 10 !== 0;
  if (borrowing) {
    const tensPart = Math.floor(a / 10) * 10 - 10;
    const onesPart = a - tensPart;
    return scaffoldNumeric(
      rng,
      `${a} = ${tensPart} + ;`,
      `Σπάμε μία δεκάδα! Το ${a} είναι ${tensPart} και πόσο ακόμα;`,
      { type: 'break-ten', a, b },
      onesPart,
      `${a} = ${tensPart} + ${onesPart}`,
      `Μέτρα από το ${tensPart} μέχρι το ${a}.`,
    );
  }
  const bTens = Math.floor(b / 10) * 10;
  const mid = a - bTens;
  return scaffoldNumeric(
    rng,
    `${a} − ${bTens} = ;`,
    `Πρώτα βγάζουμε μόνο τις δεκάδες: ${a} μείον ${bTens};`,
    { type: 'operation', a, b: bTens, op: '−' },
    mid,
    `${a} − ${bTens} = ${mid}`,
    `Βγάλε ${bTens / 10} δέσμες των δέκα από το ${a}.`,
  );
}

function additionMission(rng: Rng, level: number): MissionDraft {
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
    } else if (level === 5) {
      a = randInt(rng, 26, 78);
      b = randInt(rng, 14, 49);
      if (a + b <= 100 && (a % 10) + (b % 10) >= 10) break;
    } else {
      // Levels 6-7: same ≤100 world, tighter to 100, always crossing a ten.
      a = randInt(rng, 38, 86);
      b = randInt(rng, 15, 55);
      if (a + b <= 100 && a + b >= 72 && (a % 10) + (b % 10) >= 10) break;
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
    ...(b >= 10
      ? {
          scaffoldMode: 'on-wrong' as const,
          scaffold: scaffoldNumeric(
            rng,
            `${a} + ${bTens} = ;`,
            `Πρώτα μόνο τις δεκάδες: ${a} και ${bTens};`,
            { type: 'operation', a, b: bTens, op: '+' },
            a + bTens,
            `${a} + ${bTens} = ${a + bTens}`,
            `Πρόσθεσε ${bTens / 10} δέσμες των δέκα στο ${a}.`,
          ),
        }
      : {}),
  };
}

function subtractionMission(rng: Rng, level: number): MissionDraft {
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
    } else if (level === 5) {
      a = randInt(rng, 41, 99);
      b = randInt(rng, 14, 58);
      if (b < a && a % 10 < b % 10) break;
    } else {
      a = randInt(rng, 52, 99);
      b = randInt(rng, 18, 68);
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
    ...(b >= 10 || a % 10 < b % 10
      ? { scaffoldMode: 'on-wrong' as const, scaffold: subtractionScaffold(rng, a, b) }
      : {}),
  };
}

function multiplicationMission(rng: Rng, level: number): MissionDraft {
  // New tables arrive gradually and always visually first: 6 and 7 at
  // level 6, 8 and 9 at level 7; known tables may be bare by then.
  const tables =
    level <= 2
      ? [2, 5, 10]
      : level === 3
        ? [3, 4]
        : level <= 5
          ? [2, 3, 4, 5, 10]
          : level === 6
            ? [6, 6, 7, 7, 3, 4, 5]
            : [8, 8, 9, 9, 6, 7, 4, 5];
  const table = pick(rng, tables);
  const isNewTable = (level === 6 && table >= 6) || (level === 7 && table >= 8);
  const factor =
    level === 1
      ? randInt(rng, 2, 5)
      : level === 3 || isNewTable
        ? randInt(rng, 2, 6)
        : randInt(rng, 2, 10);
  const answer = table * factor;
  const bare = !isNewTable && (level >= 5 || (level === 4 && rng() < 0.5));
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
      hint: `Μέτρα ανά ${table} μέχρι το ${answer}. Πόσες φορές μέτρησες;`,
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
    hint: `Μέτρα ανά ${table}: ${Array.from({ length: Math.min(factor - 1, 4) }, (_, i) => table * (i + 1)).join(', ')}…`,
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

function patternMission(rng: Rng, level: number): MissionDraft {
  const colors = shuffled(rng, PATTERN_COLORS);
  const shapes = shuffled(rng, PATTERN_SHAPES);
  const unitLength = level <= 2 ? 2 : level >= 6 ? 4 : 3;
  const unit: PatternItem[] = Array.from({ length: unitLength }, (_, i) => ({
    color: colors[i % colors.length] as PatternColor,
    shape: shapes[i % shapes.length] as PatternShape,
    size: level >= 4 && i === unitLength - 1 ? 'big' : 'small',
  }));
  const shown = level <= 2 ? 5 : level >= 6 ? 7 : 6;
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

function oddOneMission(rng: Rng, level: number): MissionDraft {
  const color = pick(rng, PATTERN_COLORS);
  const shape = pick(rng, PATTERN_SHAPES);
  const count = level <= 2 ? 6 : level >= 6 ? 10 : 8;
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

function symmetryMission(rng: Rng, level: number): MissionDraft {
  const colors = shuffled(rng, PATTERN_COLORS);
  const shapes = shuffled(rng, PATTERN_SHAPES);
  const half = level <= 2 ? 3 : level >= 6 ? 5 : 4;
  const left: PatternItem[] = Array.from({ length: half }, (_, i) => ({
    color: colors[i % colors.length] as PatternColor,
    shape: shapes[i % shapes.length] as PatternShape,
    size: 'small',
  }));
  // Right side mirrors the left; one slot is missing (anywhere at 6-7).
  const rightFull = [...left].reverse();
  const missingAt = level >= 6 ? randInt(rng, 0, half - 1) : half - 1;
  const correct = rightFull[missingAt] as PatternItem;
  const right: Array<PatternItem | null> = rightFull.map((item, i) =>
    i === missingAt ? null : item,
  );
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

function sequenceMission(rng: Rng, level: number): MissionDraft {
  const down = level >= 6 && rng() < 0.45;
  const step =
    level <= 2
      ? pick(rng, [1, 2, 5, 10])
      : level >= 6
        ? pick(rng, [3, 4, 6, 7, 9])
        : pick(rng, [2, 3, 5, 10]);
  const start = down
    ? randInt(rng, step * 4 + 3, 96)
    : randInt(rng, 2, Math.max(3, 60 - step * 5));
  const values: Array<number | null> = Array.from({ length: 5 }, (_, i) =>
    down ? start - step * i : start + step * i,
  );
  const missingAt = level <= 2 ? 4 : randInt(rng, 1, 4);
  const answer = values[missingAt] as number;
  values[missingAt] = null;
  const options = numericOptions(rng, answer, step);
  return {
    category: 'logic',
    kind: 'sequence',
    level,
    prompt: 'Ποιος αριθμός λείπει;',
    spoken: down
      ? 'Οι αριθμοί κατεβαίνουν με τον ίδιο ρυθμό. Ποιος λείπει;'
      : 'Οι αριθμοί ανεβαίνουν με τον ίδιο ρυθμό. Ποιος λείπει;',
    visual: { type: 'sequence', values },
    options,
    correctIndex: correctIndexOf(options, answer),
    hint: down
      ? `Κάθε φορά βγάζουμε ${step}. Μέτρα από τον προηγούμενο αριθμό!`
      : `Κάθε φορά προσθέτουμε ${step}. Μέτρα από τον προηγούμενο αριθμό!`,
    hintSpoken: down
      ? `Κάθε φορά βγάζουμε ${step}. Ξεκίνα από τον προηγούμενο αριθμό και βγάλε ${step}.`
      : `Κάθε φορά προσθέτουμε ${step}. Ξεκίνα από τον προηγούμενο αριθμό και πρόσθεσε ${step}.`,
    step: `Ο αριθμός που λείπει είναι το ${answer}. Πάτα το!`,
  };
}

function missingNumberMission(rng: Rng, level: number): MissionDraft {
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

function compareMission(rng: Rng, level: number): MissionDraft {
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

function storyMission(rng: Rng, level: number): MissionDraft {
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
    ...(!isAdd && (b >= 10 || a % 10 < b % 10)
      ? { scaffoldMode: 'on-wrong' as const, scaffold: subtractionScaffold(rng, a, b) }
      : isAdd && b >= 10
        ? {
            scaffoldMode: 'on-wrong' as const,
            scaffold: scaffoldNumeric(
              rng,
              `${a} + ${Math.floor(b / 10) * 10} = ;`,
              `Πρώτα μόνο τις δεκάδες: ${a} και ${Math.floor(b / 10) * 10};`,
              { type: 'operation', a, b: Math.floor(b / 10) * 10, op: '+' },
              a + Math.floor(b / 10) * 10,
              `${a} + ${Math.floor(b / 10) * 10} = ${a + Math.floor(b / 10) * 10}`,
              'Πρόσθεσε πρώτα τις δέσμες των δέκα.',
            ),
          }
        : {}),
  };
}

// ------------------------------------------------------- v2 mission kinds

function textOptions(
  rng: Rng,
  correctLabel: string,
  wrongLabels: string[],
): { options: MissionOption[]; correctIndex: number } {
  const labels = shuffled(rng, [correctLabel, ...wrongLabels]);
  return {
    options: labels.map((label) => ({ label, value: null, item: null })),
    correctIndex: labels.indexOf(correctLabel),
  };
}

/** Missing number in any position: ?+24=71, 58+?=100, 71−?=47, ?−24=47. */
function missingPositionMission(rng: Rng, level: number, op: '+' | '−'): MissionDraft {
  const form = randInt(rng, 0, 1); // 0: unknown first, 1: unknown second
  const hi = level >= 6 ? 98 : level >= 4 ? 90 : 60;
  let text = '';
  let answer = 0;
  let hint = '';
  let step = '';
  let inversePrompt = '';
  let inverseSpoken = '';
  let inverseVisual: MissionVisual = { type: 'equation', text: '' };
  let inverseScratch = '';
  if (op === '+') {
    const total = randInt(rng, Math.floor(hi * 0.55), hi);
    const known = randInt(rng, 12, total - 11);
    answer = total - known;
    text = form === 0 ? `? + ${known} = ${total}` : `${known} + ? = ${total}`;
    hint = `Μέτρα από το ${known} μέχρι το ${total}. Πόσα βήματα έκανες;`;
    step = `${known} + ${answer} = ${total}. Πάτα το ${answer}!`;
  } else if (form === 0) {
    const result = randInt(rng, 14, Math.floor(hi * 0.7));
    const taken = randInt(rng, 11, hi - result);
    answer = result + taken;
    text = `? − ${taken} = ${result}`;
    inversePrompt = `${result} + ${taken} = ;`;
    inverseSpoken = `Πρόσθεσε ανάποδα: ${result} και ${taken};`;
    inverseVisual = { type: 'operation', a: result, b: taken, op: '+' };
    inverseScratch = `${result} + ${taken} = ${answer}`;
    hint = `Πριν βγάλουμε ${taken}, είχαμε περισσότερες. Πρόσθεσε ${result} και ${taken}!`;
    step = `${result} + ${taken} = ${answer}, άρα ${answer} − ${taken} = ${result}. Πάτα το ${answer}!`;
  } else {
    const start = randInt(rng, Math.floor(hi * 0.6), hi);
    const result = randInt(rng, 11, start - 12);
    answer = start - result;
    text = `${start} − ? = ${result}`;
    inversePrompt = `${start} − ${result} = ;`;
    inverseSpoken = `Βγάλε ανάποδα: ${start} μείον ${result};`;
    inverseVisual = { type: 'operation', a: start, b: result, op: '−' };
    inverseScratch = `${start} − ${result} = ${answer}`;
    hint = `Μέτρα από το ${result} μέχρι το ${start}. Πόσες βγάλαμε;`;
    step = `${start} − ${answer} = ${result}. Πάτα το ${answer}!`;
  }
  const options = numericOptions(rng, answer, 10);
  // Subtraction scaffold solves the inverse operation; it must never
  // print the missing number itself as a given operand.
  const scaffold =
    op === '−'
      ? scaffoldNumeric(
          rng,
          inversePrompt,
          inverseSpoken,
          inverseVisual,
          answer,
          inverseScratch,
          'Σκέψου την πράξη ανάποδα!',
        )
      : scaffoldNumeric(
          rng,
          answer % 10 === 0
            ? `${answer - 10} + 10 = ;`
            : `${Math.floor(answer / 10) * 10} + ${answer % 10} = ;`,
          `Σπάμε τον αριθμό που ψάχνουμε σε δεκάδες και μονάδες. Πόσο κάνουν μαζί;`,
          { type: 'place-value', n: answer, hideValue: true },
          answer,
          answer % 10 === 0
            ? `${answer - 10} + 10 = ${answer}`
            : `${Math.floor(answer / 10) * 10} + ${answer % 10} = ${answer}`,
          'Μέτρα τις δέσμες και τις μονάδες.',
        );
  return {
    category: op === '+' ? 'addition' : 'subtraction',
    kind: 'missing-position',
    scaffoldMode: 'on-wrong',
    scaffold,
    level,
    prompt: text.replace('?', ';'),
    spoken: `Ποιος αριθμός λείπει; ${text.replace('?', 'πόσο').replace('−', 'μείον').replace('=', 'κάνει')};`,
    visual: { type: 'equation', text },
    options,
    correctIndex: correctIndexOf(options, answer),
    hint,
    hintSpoken: hint,
    step,
  };
}

/** Is the equation right or wrong? */
function trueFalseMission(rng: Rng, level: number, op: '+' | '−'): MissionDraft {
  const hi = level >= 6 ? 95 : level >= 4 ? 85 : 60;
  let a = randInt(rng, 18, hi);
  let b = randInt(rng, 11, 45);
  if (op === '+' && a + b > 100) b = 100 - a;
  if (op === '−' && b >= a) b = Math.max(11, a - randInt(rng, 12, 40));
  const truth = op === '+' ? a + b : a - b;
  const isTrue = rng() < 0.5;
  const shown = isTrue ? truth : truth + pick(rng, [1, -1, 2, -2, 10, -10].filter((d) => truth + d >= 0 && truth + d <= 100));
  const text = `${a} ${op} ${b} = ${shown}`;
  const options: MissionOption[] = [
    { label: '✅ Σωστό', value: 1, item: null },
    { label: '❌ Λάθος', value: 0, item: null },
  ];
  return {
    category: op === '+' ? 'addition' : 'subtraction',
    kind: 'true-false',
    level,
    prompt: `${text} ;`,
    spoken: `Είναι σωστό; ${a} ${op === '+' ? 'και' : 'μείον'} ${b} κάνει ${shown};`,
    visual: { type: 'equation', text },
    options,
    correctIndex: isTrue ? 0 : 1,
    hint: `Κάνε πρώτα την πράξη μόνη σου: ${a} ${op} ${b} = ; Μετά σύγκρινε με το ${shown}.`,
    hintSpoken: `Κάνε πρώτα την πράξη: ${a} ${op === '+' ? 'και' : 'μείον'} ${b}. Μετά σύγκρινε με το ${shown}.`,
    step: `${a} ${op} ${b} = ${truth}, άρα είναι ${isTrue ? 'σωστό' : 'λάθος'}. Πάτα το ${isTrue ? '✅ Σωστό' : '❌ Λάθος'}!`,
    scaffoldMode: 'on-wrong',
    scaffold: scaffoldNumeric(
      rng,
      `${a} ${op} ${b} = ;`,
      `Πρώτα κάνε την πράξη: ${a} ${op === '+' ? 'και' : 'μείον'} ${b};`,
      { type: 'operation', a, b, op },
      truth,
      `${a} ${op} ${b} = ${truth}`,
      op === '−' ? 'Βγάλε πρώτα τις δεκάδες.' : 'Πρόσθεσε πρώτα τις δεκάδες.',
    ),
  };
}

/** Tens and ones, both directions. */
function placeValueMission(rng: Rng, level: number): MissionDraft {
  const form = pick(rng, ['tens', 'ones', 'reverse'] as const);
  let n = randInt(rng, 23, 99);
  // Reverse form: ones >= 1, otherwise the hint would state the answer.
  if (form === 'reverse' && n % 10 === 0) n += randInt(rng, 1, 9);
  const tens = Math.floor(n / 10);
  const ones = n % 10;
  if (form === 'reverse') {
    const options = numericOptions(rng, n, 9);
    return {
      category: 'addition',
      kind: 'place-value',
      level,
      prompt: `${tens} δεκάδες και ${ones} μονάδες = ;`,
      spoken: `Έχουμε ${tens} δεκάδες και ${ones} μονάδες. Ποιος αριθμός είναι;`,
      // The number itself is the answer: show bars/ones with «?», no label.
      visual: { type: 'place-value', n, hideValue: true },
      options,
      correctIndex: correctIndexOf(options, n),
      hint: `${tens} δεκάδες κάνουν ${tens * 10}. Πρόσθεσε και τις ${ones} μονάδες!`,
      hintSpoken: `${tens} δεκάδες κάνουν ${tens * 10}. Πρόσθεσε τις ${ones} μονάδες.`,
      step: `${tens * 10} + ${ones} = ${n}. Πάτα το ${n}!`,
    };
  }
  const answer = form === 'tens' ? tens : ones;
  const options = numericOptions(rng, answer, 2);
  return {
    category: 'addition',
    kind: 'place-value',
    level,
    prompt: form === 'tens' ? `Πόσες δεκάδες έχει το ${n};` : `Πόσες μονάδες έχει το ${n};`,
    spoken:
      form === 'tens'
        ? `Κοίτα τις δέσμες. Πόσες δεκάδες έχει το ${n};`
        : `Κοίτα τις μονάδες μπίλιες. Πόσες μονάδες έχει το ${n};`,
    visual: { type: 'place-value', n },
    options,
    correctIndex: correctIndexOf(options, answer),
    hint:
      form === 'tens'
        ? 'Μέτρα τις δέσμες των δέκα, μία μία.'
        : 'Μέτρα τις μονάδες μπίλιες που περισσεύουν.',
    hintSpoken:
      form === 'tens' ? 'Μέτρα τις δέσμες των δέκα.' : 'Μέτρα τις μονάδες που περισσεύουν.',
    step: `Το ${n} έχει ${tens} δεκάδες και ${ones} μονάδες. Πάτα το ${answer}!`,
  };
}

/** Jump along the 0–100 number line. */
function numberLineMission(rng: Rng, level: number, forward: boolean): MissionDraft {
  const jump = level >= 5 ? pick(rng, [7, 8, 9, 12, 15, 18, 20, 25]) : pick(rng, [5, 10, 10, 15, 20]);
  const start = forward ? randInt(rng, 8, 100 - jump) : randInt(rng, jump + 5, 98);
  const answer = forward ? start + jump : start - jump;
  const options = numericOptions(rng, answer, 10);
  return {
    category: forward ? 'addition' : 'subtraction',
    kind: 'number-line',
    level,
    prompt: forward ? `${start} + ${jump} = ;` : `${start} − ${jump} = ;`,
    spoken: forward
      ? `Είμαστε στο ${start}. Πηδάμε ${jump} μπροστά. Πού φτάνουμε;`
      : `Είμαστε στο ${start}. Πηδάμε ${jump} πίσω. Πού φτάνουμε;`,
    visual: { type: 'number-line', start, jump: forward ? jump : -jump },
    options,
    correctIndex: correctIndexOf(options, answer),
    hint: forward
      ? `Πήδα πρώτα στις δεκάδες: από το ${start} μέτρα ${jump} βήματα μπροστά.`
      : `Πήδα πρώτα στις δεκάδες: από το ${start} μέτρα ${jump} βήματα πίσω.`,
    hintSpoken: `Μέτρα ${jump} βήματα ${forward ? 'μπροστά' : 'πίσω'} από το ${start} στην αριθμογραμμή.`,
    step: `${start} ${forward ? '+' : '−'} ${jump} = ${answer}. Πάτα το ${answer}!`,
  };
}

const COIN_VALUES = [1, 2, 5, 10, 20, 50];

/** Coins: add them up, or work out the change. */
function coinsMission(rng: Rng, level: number, change: boolean): MissionDraft {
  if (change) {
    const paid = pick(rng, [50, 100, 100]);
    const price = randInt(rng, 13, paid - 7);
    const answer = paid - price;
    const options = numericOptions(rng, answer, 10);
    return {
      category: 'subtraction',
      kind: 'coins',
      level,
      prompt: `Ρέστα από ${paid} λεπτά;`,
      spoken: `Ένα πετράδι κοστίζει ${price} λεπτά. Δίνουμε ${paid} λεπτά. Πόσα ρέστα παίρνουμε;`,
      visual: { type: 'coins', coins: [price], paid },
      options,
      correctIndex: correctIndexOf(options, answer),
      hint: `Μέτρα από το ${price} μέχρι το ${paid}. Πόσα λεπτά είναι η διαφορά;`,
      hintSpoken: `Μέτρα από το ${price} μέχρι το ${paid}.`,
      step: `${paid} − ${price} = ${answer} λεπτά ρέστα. Πάτα το ${answer}!`,
      scaffoldMode: 'on-wrong',
      scaffold: (() => {
        const nextTen = Math.min(paid, Math.ceil((price + 1) / 10) * 10);
        return scaffoldNumeric(
          rng,
          `${price} + ; = ${nextTen}`,
          `Μέτρα πρώτα μέχρι την επόμενη δεκάδα: από ${price} μέχρι ${nextTen}, πόσα λεπτά;`,
          { type: 'coins', coins: [price], paid: nextTen },
          nextTen - price,
          `${price} + ${nextTen - price} = ${nextTen}`,
          `Μέτρα από το ${price} μέχρι το ${nextTen}.`,
        );
      })(),
    };
  }
  const count = level >= 6 ? randInt(rng, 4, 5) : randInt(rng, 3, 4);
  let coins: number[] = [];
  let answer = 0;
  for (let tries = 0; tries < 40; tries++) {
    coins = Array.from({ length: count }, () => pick(rng, COIN_VALUES));
    answer = coins.reduce((sum, coin) => sum + coin, 0);
    if (answer >= 17 && answer <= 100) break;
  }
  if (answer > 100) {
    coins = [50, 20, 10, 5];
    answer = 85;
  }
  const options = numericOptions(rng, answer, 10);
  const biggest = Math.max(...coins);
  return {
    category: 'addition',
    kind: 'coins',
    level,
    prompt: 'Πόσα λεπτά είναι όλα;',
    spoken: 'Μέτρα τα κέρματα. Πόσα λεπτά είναι όλα μαζί;',
    visual: { type: 'coins', coins, paid: null },
    options,
    correctIndex: correctIndexOf(options, answer),
    hint: `Ξεκίνα από το μεγαλύτερο κέρμα, το ${biggest}, και πρόσθετε τα άλλα ένα ένα.`,
    hintSpoken: `Ξεκίνα από το ${biggest} και πρόσθετε τα κέρματα ένα ένα.`,
    step: `Όλα μαζί κάνουν ${answer} λεπτά. Πάτα το ${answer}!`,
    scaffoldMode: 'on-wrong',
    scaffold: (() => {
      const sorted = [...coins].sort((x, y) => y - x);
      const first = sorted[0] as number;
      const second = sorted[1] ?? 0;
      return scaffoldNumeric(
        rng,
        `${first} + ${second} = ;`,
        `Πρώτα τα δύο μεγαλύτερα κέρματα: ${first} και ${second};`,
        { type: 'coins', coins: [first, second], paid: null },
        first + second,
        `${first} + ${second} = ${first + second}`,
        'Ξεκίνα από το μεγαλύτερο κέρμα.',
      );
    })(),
  };
}

/** Two-step picture story, always in two stages: intermediate first. */
function twoStepMission(rng: Rng, level: number, weakLevel: number = level): MissionDraft {
  const story = pick(rng, STORIES);
  const addFirst = rng() < 0.5;
  // Difficulty follows the weaker of addition/subtraction: while
  // subtraction is weak the numbers stay small and no borrowing appears.
  const ranges =
    weakLevel <= 3
      ? { a: [14, 38], b: [5, 16], c: [4, 14] }
      : weakLevel === 4
        ? { a: [18, 48], b: [6, 22], c: [5, 20] }
        : { a: [18, 55], b: [7, 28], c: [5, 24] };
  let a = 0; let b = 0; let c = 0; let mid = 0; let answer = 0;
  for (let tries = 0; tries < 80; tries++) {
    a = randInt(rng, ranges.a[0] as number, ranges.a[1] as number);
    b = randInt(rng, ranges.b[0] as number, ranges.b[1] as number);
    c = randInt(rng, ranges.c[0] as number, ranges.c[1] as number);
    mid = addFirst ? a + b : a - b;
    answer = addFirst ? mid - c : mid + c;
    if (mid < 5 || mid > 100 || answer < 2 || answer > 100) continue;
    if (weakLevel <= 3) {
      // No borrowing anywhere while subtraction is still shaky.
      if (!addFirst && a % 10 < b % 10) continue;
      if (addFirst && mid % 10 < c % 10) continue;
    }
    break;
  }
  const firstOp = addFirst ? '+' : '−';
  const secondOp = addFirst ? '−' : '+';
  const text = `${a} ${firstOp} ${b} ${secondOp} ${c} = ?`;
  const options = numericOptions(rng, answer, 10);
  return {
    category: addFirst ? 'addition' : 'subtraction',
    kind: 'two-step',
    level,
    prompt: `${mid} ${secondOp} ${c} = ;`,
    spoken: addFirst
      ? `Τώρα έχουμε ${mid} ${story.add}. Φεύγουν ${c}. Πόσες έμειναν;`
      : `Τώρα έχουμε ${mid} ${story.sub}. Έρχονται άλλες ${c}. Πόσες έγιναν;`,
    visual: { type: 'jar', icon: story.icon, total: mid, delta: c, op: secondOp },
    options,
    correctIndex: correctIndexOf(options, answer),
    hint: addFirst
      ? `Έχουμε ${mid}. Βγάλε ${c}, πρώτα τις δεκάδες!`
      : `Έχουμε ${mid}. Πρόσθεσε ${c}, πρώτα τις δεκάδες!`,
    hintSpoken: addFirst
      ? `Από το ${mid} βγάλε ${c}.`
      : `Στο ${mid} πρόσθεσε ${c}.`,
    step: `${a} ${firstOp} ${b} = ${mid}, και ${mid} ${secondOp} ${c} = ${answer}. Πάτα το ${answer}!`,
    scaffoldMode: 'first',
    scaffold: scaffoldNumeric(
      rng,
      `${a} ${firstOp} ${b} = ;`,
      addFirst
        ? `Υπάρχουν ${a} ${story.add}. Έρχονται άλλες ${b}. Πόσες έγιναν πρώτα;`
        : `Υπάρχουν ${a} ${story.sub}. Φεύγουν ${b}. Πόσες έμειναν πρώτα;`,
      { type: 'jar', icon: story.icon, total: a, delta: b, op: firstOp },
      mid,
      `${a} ${firstOp} ${b} = ${mid}`,
      addFirst ? 'Πρόσθεσε πρώτα τις δεκάδες.' : 'Βγάλε πρώτα τις δεκάδες.',
    ),
  };
}

/** Which pair makes 100? */
function pairs100Mission(rng: Rng, level: number): MissionDraft {
  const a = randInt(rng, 17, 83);
  const correct = `${a} + ${100 - a}`;
  const wrongs: string[] = [];
  while (wrongs.length < 2) {
    const x = randInt(rng, 15, 85);
    const y = 100 - x + pick(rng, [2, -2, 5, -5, 10, -10]);
    if (y < 5 || y > 95) continue;
    const label = `${x} + ${y}`;
    if (label !== correct && !wrongs.includes(label)) wrongs.push(label);
  }
  const { options, correctIndex } = textOptions(rng, correct, wrongs);
  return {
    category: 'addition',
    kind: 'pairs-100',
    level,
    prompt: 'Ποιο ζευγάρι κάνει 100;',
    spoken: 'Ποιο ζευγάρι αριθμών κάνει ακριβώς εκατό;',
    visual: { type: 'equation', text: '? + ? = 100' },
    options,
    correctIndex,
    hint: 'Οι μονάδες πρέπει να κάνουν 10 και οι δεκάδες 9 δεκάδες!',
    hintSpoken: 'Κοίτα τις μονάδες: πρέπει να κάνουν δέκα.',
    step: `${correct} = 100. Πάτα το!`,
  };
}

/** Doubles and near-doubles. */
function doublesMission(rng: Rng, level: number): MissionDraft {
  const a = level >= 5 ? randInt(rng, 14, 47) : randInt(rng, 6, 25);
  const near = rng() < 0.5;
  const b = near ? a + 1 : a;
  const answer = a + b;
  const options = numericOptions(rng, answer, 2);
  return {
    category: 'addition',
    kind: 'doubles',
    level,
    prompt: `${a} + ${b} = ;`,
    spoken: near
      ? `Πόσο κάνουν ${a} και ${b}; Είναι σχεδόν διπλάσιο!`
      : `Πόσο είναι το διπλάσιο του ${a};`,
    visual: { type: 'operation', a, b, op: '+' },
    options,
    correctIndex: correctIndexOf(options, answer),
    hint: near
      ? `Πρώτα το διπλάσιο: ${a} + ${a} = ${2 * a}. Μετά ένα ακόμα!`
      : `Δύο ίδιες ομάδες των ${a}. Μέτρα ανά ${a}, δύο φορές.`,
    hintSpoken: near
      ? `Κάνε πρώτα ${a} και ${a}, μετά πρόσθεσε ένα.`
      : `Δύο ομάδες των ${a} μπιλιών.`,
    step: `${a} + ${b} = ${answer}. Πάτα το ${answer}!`,
  };
}

/** Sharing equally — division introduction without the symbol. */
function sharingMission(rng: Rng, level: number): MissionDraft {
  const groups = level >= 6 ? randInt(rng, 3, 7) : randInt(rng, 2, 5);
  const each = randInt(rng, 2, 9);
  const total = groups * each;
  const options = numericOptions(rng, each, 2);
  return {
    category: 'multiplication',
    kind: 'sharing',
    level,
    prompt: `${total} μπίλιες σε ${groups} νεράιδες;`,
    spoken: `Μοιράζουμε ${total} μπίλιες ίσα σε ${groups} νεράιδες. Πόσες παίρνει η καθεμία;`,
    visual: { type: 'sharing', total, groups },
    options,
    correctIndex: correctIndexOf(options, each),
    hint: `Μοίρασε μία μία στις ${groups} νεράιδες, γύρο γύρο, μέχρι να τελειώσουν οι ${total}.`,
    hintSpoken: `Μέτρα ανά ${groups} μέχρι το ${total}.`,
    step: `${groups} νεράιδες με ${each} μπίλιες κάνουν ${total}. Πάτα το ${each}!`,
  };
}

/** Multiples sequence for the table being learned. */
function multiplesMission(rng: Rng, level: number): MissionDraft {
  const table =
    level >= 7 ? pick(rng, [6, 7, 8, 9]) : level === 6 ? pick(rng, [6, 7, 4, 5]) : pick(rng, [3, 4, 5, 10]);
  const startAt = randInt(rng, 1, 5);
  const values: Array<number | null> = Array.from({ length: 5 }, (_, i) => table * (startAt + i));
  const missingAt = randInt(rng, 1, 4);
  const answer = values[missingAt] as number;
  values[missingAt] = null;
  const options = numericOptions(rng, answer, table);
  return {
    category: 'multiplication',
    kind: 'multiples',
    level,
    prompt: `Πολλαπλάσια του ${table};`,
    spoken: `Μετράμε ανά ${table}. Ποιος αριθμός λείπει;`,
    visual: { type: 'sequence', values },
    options,
    correctIndex: correctIndexOf(options, answer),
    hint: `Κάθε φορά προσθέτουμε ${table}.`,
    hintSpoken: `Μέτρα ανά ${table} από τον προηγούμενο αριθμό.`,
    step: `Ο αριθμός που λείπει είναι το ${answer}. Πάτα το!`,
  };
}

/** Growing (or shrinking) marble groups. */
function growingPatternMission(rng: Rng, level: number): MissionDraft {
  const down = level >= 6 && rng() < 0.35;
  const step = pick(rng, [1, 2, 3]);
  const start = down ? randInt(rng, step * 3 + 2, 14) : randInt(rng, 1, 6);
  const groups = Array.from({ length: 3 }, (_, i) => (down ? start - step * i : start + step * i));
  const answer = down ? start - step * 3 : start + step * 3;
  const options = numericOptions(rng, answer, step);
  return {
    category: 'logic',
    kind: 'growing-pattern',
    level,
    prompt: 'Πόσες μπίλιες έχει η επόμενη ομάδα;',
    spoken: down
      ? 'Οι ομάδες μικραίνουν με τον ίδιο ρυθμό. Πόσες μπίλιες έχει η επόμενη;'
      : 'Οι ομάδες μεγαλώνουν με τον ίδιο ρυθμό. Πόσες μπίλιες έχει η επόμενη;',
    visual: { type: 'growing', groups },
    options,
    correctIndex: correctIndexOf(options, answer),
    hint: down
      ? `Κάθε ομάδα έχει ${step} λιγότερες. Μέτρα τις ομάδες!`
      : `Κάθε ομάδα έχει ${step} περισσότερες. Μέτρα τις ομάδες!`,
    hintSpoken: `Μέτρα πόσες μπίλιες έχει κάθε ομάδα και δες πώς αλλάζει.`,
    step: `Η επόμενη ομάδα έχει ${answer} μπίλιες. Πάτα το ${answer}!`,
  };
}

/** Matrix: shape by row, colour by column; last cell missing. */
function matrixMission(rng: Rng, level: number): MissionDraft {
  const size = level >= 6 ? 3 : 2;
  const colors = shuffled(rng, PATTERN_COLORS);
  const shapes = shuffled(rng, PATTERN_SHAPES);
  const cells: Array<PatternItem | null> = [];
  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) {
      cells.push({
        color: colors[col % colors.length] as PatternColor,
        shape: shapes[row % shapes.length] as PatternShape,
        size: 'small',
      });
    }
  }
  const correct = cells[cells.length - 1] as PatternItem;
  cells[cells.length - 1] = null;
  const pool: PatternItem[] = [];
  for (const color of PATTERN_COLORS) {
    for (const shape of PATTERN_SHAPES) pool.push({ color, shape, size: 'small' });
  }
  const { options, correctIndex } = itemOptions(rng, correct, pool);
  return {
    category: 'logic',
    kind: 'matrix',
    level,
    prompt: 'Ποια μπίλια λείπει από τον πίνακα;',
    spoken: 'Κοίτα τον πίνακα: κάθε σειρά έχει το δικό της σχήμα και κάθε στήλη το δικό της χρώμα. Ποια λείπει;',
    visual: { type: 'matrix', size, cells },
    options,
    correctIndex,
    hint: 'Κοίτα τη σειρά για το σχήμα και τη στήλη για το χρώμα!',
    hintSpoken: 'Το σχήμα το λέει η σειρά, το χρώμα η στήλη.',
    step: 'Η σωστή μπίλια λάμπει από κάτω. Πάτα την!',
  };
}

/** Put three numbers in order. */
function orderNumbersMission(rng: Rng, level: number): MissionDraft {
  const values = new Set<number>();
  while (values.size < 3) values.add(randInt(rng, 12, 99));
  const list = [...values];
  const ascending = level < 6 || rng() < 0.6;
  const sorted = [...list].sort((x, y) => (ascending ? x - y : y - x));
  const sep = ascending ? ' < ' : ' > ';
  const correct = sorted.join(sep);
  const wrongs: string[] = [];
  const perms = [
    [list[0], list[2], list[1]],
    [list[1], list[0], list[2]],
    [list[2], list[1], list[0]],
    [...sorted].reverse(),
  ] as number[][];
  for (const perm of shuffled(rng, perms)) {
    const label = perm.join(sep);
    if (label !== correct && !wrongs.includes(label)) wrongs.push(label);
    if (wrongs.length === 2) break;
  }
  const { options, correctIndex } = textOptions(rng, correct, wrongs);
  return {
    category: 'logic',
    kind: 'order-numbers',
    level,
    prompt: ascending ? 'Από τον μικρότερο στον μεγαλύτερο;' : 'Από τον μεγαλύτερο στον μικρότερο;',
    spoken: ascending
      ? 'Ποια σειρά πάει από τον μικρότερο αριθμό στον μεγαλύτερο;'
      : 'Ποια σειρά πάει από τον μεγαλύτερο αριθμό στον μικρότερο;',
    visual: { type: 'order', values: list },
    options,
    correctIndex,
    hint: 'Κοίτα πρώτα τις δεκάδες κάθε αριθμού.',
    hintSpoken: 'Σύγκρινε τις δεκάδες πρώτα.',
    step: `Η σωστή σειρά είναι ${correct}. Πάτα την!`,
  };
}

/** Balance scale: which side is heavier, or are they equal? */
function balanceMission(rng: Rng, level: number): MissionDraft {
  const equal = rng() < 0.25;
  let left = randInt(rng, 15, 90);
  let right = equal ? left : randInt(rng, 15, 90);
  if (!equal && left === right) right += 4;
  if (!equal && level >= 6 && rng() < 0.6) {
    const tens = randInt(rng, 3, 8) * 10;
    left = tens + randInt(rng, 1, 8);
    right = tens + randInt(rng, 1, 8);
    if (left === right) right += 1;
  }
  const correctLabel = left === right ? 'Ίσα' : left > right ? 'Αριστερά' : 'Δεξιά';
  const { options, correctIndex } = textOptions(
    rng,
    correctLabel,
    ['Αριστερά', 'Ίσα', 'Δεξιά'].filter((label) => label !== correctLabel),
  );
  return {
    category: 'logic',
    kind: 'balance',
    level,
    prompt: 'Ποια πλευρά είναι πιο βαριά;',
    spoken: `Αριστερά έχουμε ${left} μπίλιες, δεξιά ${right}. Ποια πλευρά είναι πιο βαριά;`,
    visual: { type: 'balance', left, right },
    options,
    correctIndex,
    hint: 'Σύγκρινε τους δύο αριθμούς: πρώτα τις δεκάδες!',
    hintSpoken: `Σύγκρινε το ${left} με το ${right}.`,
    step:
      left === right
        ? `Και οι δύο πλευρές έχουν ${left}. Είναι ίσα! Πάτα το Ίσα!`
        : `Το ${Math.max(left, right)} είναι μεγαλύτερο. Πάτα το ${correctLabel}!`,
  };
}

/** Odd one out by a number rule (even/odd, over/under 50). */
function oddRuleMission(rng: Rng, level: number): MissionDraft {
  const rule = pick(rng, ['even', 'odd', 'over50', 'under50'] as const);
  const fits = (n: number): boolean =>
    rule === 'even' ? n % 2 === 0 : rule === 'odd' ? n % 2 === 1 : rule === 'over50' ? n > 50 : n < 50;
  const values = new Set<number>();
  while (values.size < 5) {
    const n = randInt(rng, 11, 98);
    if (fits(n)) values.add(n);
  }
  let odd = randInt(rng, 11, 98);
  while (fits(odd) || values.has(odd)) odd = randInt(rng, 11, 98);
  const list = shuffled(rng, [...values, odd]);
  const correctIndex = list.indexOf(odd);
  const ruleText =
    rule === 'even'
      ? 'Όλοι είναι ζυγοί, εκτός από έναν!'
      : rule === 'odd'
        ? 'Όλοι είναι μονοί, εκτός από έναν!'
        : rule === 'over50'
          ? 'Όλοι είναι πάνω από 50, εκτός από έναν!'
          : 'Όλοι είναι κάτω από 50, εκτός από έναν!';
  return {
    category: 'logic',
    kind: 'odd-rule',
    level,
    prompt: 'Ποιος αριθμός δεν ταιριάζει;',
    spoken: `${ruleText} Πάτα αυτόν που δεν ταιριάζει!`,
    visual: { type: 'odd-numbers', values: list },
    options: list.map((value) => ({ label: String(value), value, item: null })),
    correctIndex,
    hint: ruleText,
    hintSpoken: ruleText,
    step: `Το ${odd} δεν ταιριάζει. Πάτα το!`,
  };
}

/** Brief memory: marbles shown, then hidden; tap one you saw. Replayable. */
function memoryMission(rng: Rng, level: number): MissionDraft {
  const count = level >= 7 ? 4 : 3;
  const pool: PatternItem[] = [];
  for (const color of PATTERN_COLORS) {
    for (const shape of PATTERN_SHAPES) pool.push({ color, shape, size: 'small' });
  }
  const items = shuffled(rng, pool).slice(0, count);
  const correct = pick(rng, items);
  const key = (item: PatternItem) => `${item.color}-${item.shape}`;
  const unseen = pool.filter((item) => !items.some((seen) => key(seen) === key(item)));
  const { options, correctIndex } = itemOptions(rng, correct, unseen);
  return {
    category: 'logic',
    kind: 'memory',
    level,
    prompt: 'Θυμήσου τις μπίλιες!',
    spoken: 'Κοίτα καλά τις μπίλιες. Μετά θα κρυφτούν και θα πατήσεις μία που είδες!',
    visual: { type: 'memory', items },
    options,
    correctIndex,
    hint: 'Πάτα το κουμπί για να τις ξαναδείς!',
    hintSpoken: 'Μπορείς να τις ξαναδείς όσες φορές θέλεις.',
    step: 'Η μπίλια που είδες λάμπει. Πάτα την!',
  };
}

function pickWeighted<T>(rng: Rng, entries: Array<[T, number]>): T {
  const total = entries.reduce((sum, [, weight]) => sum + weight, 0);
  let roll = rng() * total;
  for (const [value, weight] of entries) {
    roll -= weight;
    if (roll < 0) return value;
  }
  return (entries[entries.length - 1] as [T, number])[0];
}

type AddKind =
  | 'plain' | 'doubles' | 'missing-number' | 'place-value' | 'true-false'
  | 'number-line' | 'pairs-100' | 'missing-position' | 'coins' | 'two-step';

function additionSlotMission(rng: Rng, level: number, weakLevel: number = level): MissionDraft {
  const pool: Array<[AddKind, number]> =
    level === 1
      ? [['plain', 3], ['doubles', 1]]
      : level === 2
        ? [['plain', 3], ['doubles', 1], ['missing-number', 1]]
        : level === 3
          ? [['plain', 3], ['place-value', 1], ['missing-number', 1], ['doubles', 1]]
          : level === 4
            ? [['plain', 3], ['true-false', 1], ['number-line', 1], ['place-value', 1], ['pairs-100', 1]]
            : level === 5
              ? [['plain', 2], ['missing-position', 2], ['coins', 1], ['two-step', 1], ['true-false', 1], ['number-line', 1], ['pairs-100', 1]]
              : [['plain', 2], ['missing-position', 2], ['coins', 2], ['two-step', 2], ['place-value', 1], ['true-false', 1], ['number-line', 1], ['pairs-100', 1], ['doubles', 1]];
  switch (pickWeighted(rng, pool)) {
    case 'doubles': return doublesMission(rng, level);
    case 'missing-number': return missingNumberMission(rng, level);
    case 'place-value': return placeValueMission(rng, level);
    case 'true-false': return trueFalseMission(rng, level, '+');
    case 'number-line': return numberLineMission(rng, level, true);
    case 'pairs-100': return pairs100Mission(rng, level);
    case 'missing-position': return missingPositionMission(rng, level, '+');
    case 'coins': return coinsMission(rng, level, false);
    case 'two-step': return twoStepMission(rng, level, weakLevel);
    default: return additionMission(rng, level);
  }
}

function subtractionSlotMission(rng: Rng, level: number, weakLevel: number = level): MissionDraft {
  const pool: Array<[AddKind, number]> =
    level === 1
      ? [['plain', 3], ['number-line', 1]]
      : level === 2
        ? [['plain', 3], ['number-line', 1]]
        : level === 3
          ? [['plain', 3], ['true-false', 1], ['number-line', 1]]
          : level === 4
            ? [['plain', 3], ['missing-position', 1], ['coins', 1], ['number-line', 1]]
            : level === 5
              ? [['plain', 2], ['missing-position', 2], ['coins', 1], ['two-step', 1], ['true-false', 1]]
              : [['plain', 2], ['missing-position', 2], ['coins', 2], ['two-step', 2], ['true-false', 1], ['number-line', 1]];
  switch (pickWeighted(rng, pool)) {
    case 'missing-position': return missingPositionMission(rng, level, '−');
    case 'coins': return coinsMission(rng, level, true);
    case 'two-step': return twoStepMission(rng, level, weakLevel);
    case 'true-false': return trueFalseMission(rng, level, '−');
    case 'number-line': return numberLineMission(rng, level, false);
    default: return subtractionMission(rng, level);
  }
}

function multiplicationSlotMission(rng: Rng, level: number): MissionDraft {
  const pool: Array<['plain' | 'sharing' | 'multiples', number]> =
    level <= 2
      ? [['plain', 1]]
      : level === 3
        ? [['plain', 3], ['sharing', 1]]
        : [['plain', 3], ['sharing', 1], ['multiples', 1]];
  switch (pickWeighted(rng, pool)) {
    case 'sharing': return sharingMission(rng, level);
    case 'multiples': return multiplesMission(rng, level);
    default: return multiplicationMission(rng, level);
  }
}

type LogicKind =
  | 'pattern' | 'odd' | 'symmetry' | 'sequence' | 'growing' | 'matrix'
  | 'order' | 'balance' | 'odd-rule' | 'memory' | 'compare';

function logicSlotMission(rng: Rng, level: number): MissionDraft {
  const pool: Array<[LogicKind, number]> =
    level === 1
      ? [['pattern', 2], ['odd', 2]]
      : level === 2
        ? [['pattern', 2], ['odd', 1], ['symmetry', 1], ['sequence', 1]]
        : level === 3
          ? [['pattern', 1], ['odd', 1], ['symmetry', 1], ['sequence', 1]]
          : level === 4
            ? [['pattern', 1], ['odd', 1], ['symmetry', 1], ['sequence', 1], ['growing', 1], ['order', 1], ['balance', 1]]
            : [['pattern', 1], ['odd', 1], ['symmetry', 1], ['sequence', 1], ['growing', 1], ['matrix', 1], ['order', 1], ['balance', 1], ['odd-rule', 1], ['memory', 1]];
  switch (pickWeighted(rng, pool)) {
    case 'pattern': return patternMission(rng, level);
    case 'odd': return oddOneMission(rng, level);
    case 'symmetry': return symmetryMission(rng, level);
    case 'sequence': return sequenceMission(rng, level);
    case 'growing': return growingPatternMission(rng, level);
    case 'matrix': return matrixMission(rng, level);
    case 'order': return orderNumbersMission(rng, level);
    case 'balance': return balanceMission(rng, level);
    case 'odd-rule': return oddRuleMission(rng, level);
    case 'memory': return memoryMission(rng, level);
    default: return compareMission(rng, level);
  }
}

function mixedMission(rng: Rng, state: NecklaceState): MissionDraft {
  const addLevel = state.categories.addition.level;
  const logicLevel = state.categories.logic.level;
  const level = Math.max(addLevel, logicLevel);
  const pool: Array<[string, number]> =
    level <= 3
      ? [['missing', 1], ['compare', 1], ['story', 1]]
      : [['missing', 1], ['compare', 1], ['story', 1], ['place-value', 1], ['coins', 1], ['order', 1], ['balance', 1], ['pairs-100', 1]];
  switch (pickWeighted(rng, pool)) {
    case 'compare': return compareMission(rng, logicLevel);
    case 'story': return storyMission(rng, addLevel);
    case 'place-value': return placeValueMission(rng, addLevel);
    case 'coins': return coinsMission(rng, addLevel, rng() < 0.5);
    case 'order': return orderNumbersMission(rng, logicLevel);
    case 'balance': return balanceMission(rng, logicLevel);
    case 'pairs-100': return pairs100Mission(rng, addLevel);
    default: return missingNumberMission(rng, addLevel);
  }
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

function generateMissionDraft(
  slot: MissionSlot,
  state: NecklaceState,
  rng: Rng,
): MissionDraft {
  switch (slot) {
    case 'addition':
      return additionSlotMission(
        rng,
        state.categories.addition.level,
        Math.min(state.categories.addition.level, state.categories.subtraction.level),
      );
    case 'subtraction':
      return subtractionSlotMission(
        rng,
        state.categories.subtraction.level,
        Math.min(state.categories.addition.level, state.categories.subtraction.level),
      );
    case 'multiplication':
      return multiplicationSlotMission(rng, state.categories.multiplication.level);
    case 'logic':
      return logicSlotMission(rng, state.categories.logic.level);
    case 'mixed':
      return mixedMission(rng, state);
  }
}

export function generateMission(
  slot: MissionSlot,
  state: NecklaceState,
  rng: Rng = Math.random,
): Mission {
  const draft = generateMissionDraft(slot, state, rng);
  return { ...draft, signature: missionSignature(draft) };
}

function signatureNumbers(sig: string): number[] {
  const prompt = sig.split('|')[1] ?? '';
  return (prompt.match(/\d+/g) ?? []).map(Number);
}

/**
 * One round of 5 with anti-repetition: no signature from the recent
 * history or earlier in the round, no same kind twice in a row, and no
 * mission sharing two key numbers with another in the round.
 */
export function generateRound(
  state: NecklaceState,
  rng: Rng = Math.random,
): Mission[] {
  const recentSigs = new Set(state.recentSignatures.map((entry) => entry.sig));
  const lastKind = state.recentSignatures.length
    ? (state.recentSignatures[state.recentSignatures.length - 1] as { sig: string }).sig.split('|')[0]
    : null;
  const missions: Mission[] = [];
  for (const slot of roundPlan(state.focus, rng)) {
    let candidate = generateMission(slot, state, rng);
    for (let tries = 0; tries < 16; tries++) {
      const prev = missions[missions.length - 1];
      const sameKindAsPrev =
        (prev !== undefined && prev.kind === candidate.kind) ||
        (missions.length === 0 && lastKind === candidate.kind);
      const repeated =
        recentSigs.has(candidate.signature) ||
        missions.some((mission) => mission.signature === candidate.signature);
      const candidateNumbers = signatureNumbers(candidate.signature);
      const sharedNumbers = missions.some((mission) => {
        const other = signatureNumbers(mission.signature);
        return candidateNumbers.filter((n) => other.includes(n)).length >= 2;
      });
      if (!sameKindAsPrev && !repeated && !sharedNumbers) break;
      candidate = generateMission(slot, state, rng);
    }
    missions.push(candidate);
  }
  return missions;
}
