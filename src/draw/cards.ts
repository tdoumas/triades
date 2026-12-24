/**
 * «Σκίτσο-Μάντεψε» card lists: original Ποιος / Τι / Πού combos.
 * Picture-first: every card is a big emoji with a short Greek word, so a
 * 7-year-old who reads slowly can play by picture (and 🔊 speech).
 *
 * IMPORTANT: the difficulty pools below are mirrored in the SQL
 * migration (draw_pool_ids) — the server picks combo/distractor ids
 * from the battle's difficulty pool. If you add cards or change a
 * difficulty, update the migration pools too, and never reorder or
 * renumber existing cards (stored rounds reference ids); append new
 * cards at the end of a list so they get fresh ids.
 */

export type DrawCategory = 'who' | 'what' | 'where';

export type DrawDifficulty = 'easy' | 'medium' | 'hard';

export const DRAW_DIFFICULTIES: DrawDifficulty[] = ['easy', 'medium', 'hard'];

export const DIFFICULTY_LABEL: Record<DrawDifficulty, string> = {
  easy: 'Εύκολο',
  medium: 'Μεσαίο',
  hard: 'Δύσκολο',
};

export const DIFFICULTY_ICON: Record<DrawDifficulty, string> = {
  easy: '🟢',
  medium: '🟡',
  hard: '🔴',
};

export function normalizeDrawDifficulty(value: unknown): DrawDifficulty {
  return value === 'medium' || value === 'hard' ? value : 'easy';
}

export interface DrawCard {
  id: string;
  emoji: string;
  label: string;
  /** 1 = easy to sketch, 2 = medium, 3 = hard. */
  difficulty: 1 | 2 | 3;
}

function cards(
  prefix: string,
  entries: Array<[string, string, 1 | 2 | 3]>,
): DrawCard[] {
  return entries.map(([emoji, label, difficulty], index) => ({
    id: `${prefix}_${String(index + 1).padStart(2, '0')}`,
    emoji,
    label,
    difficulty,
  }));
}

export const WHO_CARDS: DrawCard[] = cards('who', [
  ['🦁', 'λιοντάρι', 1],
  ['🐘', 'ελέφαντας', 1],
  ['🐧', 'πιγκουίνος', 1],
  ['🦊', 'αλεπού', 1],
  ['🐼', 'πάντα', 1],
  ['🦉', 'κουκουβάγια', 1],
  ['🐸', 'βάτραχος', 1],
  ['🐢', 'χελώνα', 1],
  ['🦒', 'καμηλοπάρδαλη', 2],
  ['🐵', 'μαϊμού', 1],
  ['🦄', 'μονόκερος', 2],
  ['🐙', 'χταπόδι', 2],
  ['🦋', 'πεταλούδα', 1],
  ['🐝', 'μέλισσα', 1],
  ['🦖', 'δεινόσαυρος', 2],
  ['🐳', 'φάλαινα', 2],
  ['🦈', 'καρχαρίας', 2],
  ['🐴', 'άλογο', 1],
  ['🐷', 'γουρουνάκι', 1],
  ['🐰', 'κουνελάκι', 1],
  ['🦔', 'σκαντζόχοιρος', 2],
  ['🦩', 'φλαμίνγκο', 2],
  ['🐨', 'κοάλα', 2],
  ['🦥', 'βραδύπους', 3],
  ['👩‍🚀', 'αστροναύτης', 3],
  ['👨‍🍳', 'μάγειρας', 2],
  ['👩‍⚕️', 'γιατρός', 2],
  ['👮', 'αστυνομικός', 2],
  ['🧑‍🚒', 'πυροσβέστης', 3],
  ['🤴', 'πρίγκιπας', 2],
  ['👸', 'πριγκίπισσα', 2],
  ['🧙', 'μάγος', 2],
  ['🧚', 'νεράιδα', 2],
  ['🤖', 'ρομπότ', 1],
  ['👽', 'εξωγήινος', 3],
  ['🎅', 'Άγιος Βασίλης', 1],
  ['🦸', 'υπερήρωας', 3],
  ['🏴‍☠️', 'πειρατής', 3],
  ['🤡', 'κλόουν', 2],
  ['👩‍🎤', 'τραγουδίστρια', 3],
  ['🧑‍🎨', 'ζωγράφος', 3],
  ['👨‍🌾', 'αγρότης', 2],
  ['🕵️', 'ντετέκτιβ', 3],
  ['👩‍🏫', 'δασκάλα', 2],
  ['🧑‍🔧', 'μηχανικός', 3],
  ['👵', 'γιαγιά', 1],
  ['👶', 'μωρό', 1],
  ['🐲', 'δράκος', 2],
  ['🐱', 'γάτα', 1],
  ['🐶', 'σκύλος', 1],
  ['🐟', 'ψάρι', 1],
  ['🐦', 'πουλί', 1],
  ['🐮', 'αγελάδα', 1],
  ['🐔', 'κότα', 1],
  ['🦆', 'πάπια', 1],
  ['🐻', 'αρκούδα', 1],
  ['🐭', 'ποντίκι', 1],
  ['🐍', 'φίδι', 1],
  ['🧑‍⚖️', 'δικαστής', 3],
  ['👩‍🔬', 'επιστήμονας', 3],
  ['👨‍💻', 'προγραμματιστής', 3],
  ['🧑‍🏫', 'δάσκαλος', 3],
]);

export const WHERE_CARDS: DrawCard[] = cards('where', [
  ['🏖️', 'παραλία', 1],
  ['🏫', 'σχολείο', 1],
  ['🏰', 'κάστρο', 2],
  ['🚀', 'διάστημα', 3],
  ['🌋', 'ηφαίστειο', 3],
  ['🏝️', 'νησί', 1],
  ['🎪', 'τσίρκο', 2],
  ['🏥', 'νοσοκομείο', 3],
  ['🛒', 'σούπερ μάρκετ', 2],
  ['🎡', 'λούνα παρκ', 2],
  ['🏔️', 'βουνό', 1],
  ['🌲', 'δάσος', 1],
  ['🏜️', 'έρημος', 2],
  ['❄️', 'χιόνια', 1],
  ['🌊', 'θάλασσα', 1],
  ['🏠', 'σπίτι', 1],
  ['🍕', 'πιτσαρία', 2],
  ['🎬', 'σινεμά', 2],
  ['📚', 'βιβλιοθήκη', 3],
  ['🚂', 'τρένο', 2],
  ['✈️', 'αεροπλάνο', 2],
  ['⛵', 'βάρκα', 2],
  ['🏟️', 'γήπεδο', 1],
  ['🎠', 'καρουζέλ', 2],
  ['🦁', 'ζωολογικός κήπος', 2],
  ['🌻', 'κήπος', 1],
  ['🏕️', 'κάμπινγκ', 2],
  ['🌉', 'γέφυρα', 2],
  ['🗼', 'πύργος', 2],
  ['🎿', 'χιονοδρομικό', 3],
  ['🐠', 'ενυδρείο', 3],
  ['🎭', 'θέατρο', 3],
  ['🛝', 'παιδική χαρά', 1],
  ['🍦', 'παγωτατζίδικο', 2],
  ['🚜', 'αγρόκτημα', 1],
  ['🌙', 'φεγγάρι', 1],
  ['🌳', 'πάρκο', 1],
  ['🏊‍♂️', 'πισίνα', 1],
  ['🍳', 'κουζίνα', 1],
  ['🛁', 'μπάνιο', 1],
  ['🛏️', 'υπνοδωμάτιο', 1],
  ['🛣️', 'δρόμος', 1],
  ['🏛️', 'μουσείο', 3],
  ['🛫', 'αεροδρόμιο', 3],
  ['⚓', 'λιμάνι', 3],
  ['🕳️', 'σπηλιά', 3],
  ['🚉', 'σταθμός', 3],
]);

export const WHAT_CARDS: DrawCard[] = cards('what', [
  ['🎸', 'παίζει κιθάρα', 2],
  ['⚽', 'παίζει μπάλα', 1],
  ['🏊', 'κολυμπάει', 1],
  ['🚴', 'κάνει ποδήλατο', 1],
  ['🎣', 'ψαρεύει', 2],
  ['🍦', 'τρώει παγωτό', 1],
  ['📖', 'διαβάζει βιβλίο', 2],
  ['🎨', 'ζωγραφίζει', 1],
  ['💃', 'χορεύει', 1],
  ['🎤', 'τραγουδάει', 2],
  ['🛌', 'κοιμάται', 1],
  ['🏃', 'τρέχει', 1],
  ['🧗', 'σκαρφαλώνει', 2],
  ['⛷️', 'κάνει σκι', 2],
  ['🏄', 'κάνει σερφ', 2],
  ['🪁', 'πετάει χαρταετό', 2],
  ['🎈', 'κρατάει μπαλόνι', 1],
  ['☂️', 'κρατάει ομπρέλα', 2],
  ['🎂', 'σβήνει κεράκια', 1],
  ['🍕', 'τρώει πίτσα', 1],
  ['🧹', 'σκουπίζει', 2],
  ['🪥', 'πλένει δόντια', 2],
  ['🚿', 'κάνει μπάνιο', 2],
  ['📸', 'βγάζει φωτογραφία', 2],
  ['🔭', 'κοιτάει αστέρια', 3],
  ['🎺', 'παίζει τρομπέτα', 2],
  ['🥁', 'παίζει τύμπανα', 2],
  ['🎹', 'παίζει πιάνο', 2],
  ['🏀', 'παίζει μπάσκετ', 2],
  ['🎾', 'παίζει τένις', 2],
  ['🏹', 'ρίχνει βέλος', 3],
  ['🎯', 'παίζει βελάκια', 3],
  ['🧩', 'φτιάχνει παζλ', 2],
  ['🪀', 'παίζει γιο-γιο', 2],
  ['🛹', 'κάνει σκέιτ', 2],
  ['🎳', 'παίζει μπόουλινγκ', 3],
  ['⛳', 'παίζει γκολφ', 3],
  ['🏸', 'παίζει μπάντμιντον', 3],
  ['🥊', 'κάνει μποξ', 3],
  ['🤸', 'κάνει τούμπες', 3],
  ['🧘', 'κάνει γιόγκα', 3],
  ['🍳', 'μαγειρεύει', 2],
  ['🧶', 'πλέκει', 3],
  ['🪡', 'ράβει', 3],
  ['🔨', 'καρφώνει', 3],
  ['🪚', 'κόβει ξύλα', 3],
  ['🎁', 'ανοίγει δώρο', 1],
  ['🛒', 'ψωνίζει', 2],
  ['🍎', 'τρώει μήλο', 1],
  ['🍌', 'τρώει μπανάνα', 1],
  ['💧', 'πίνει νερό', 1],
  ['😂', 'γελάει', 1],
  ['👋', 'χαιρετάει', 1],
  ['🪽', 'πετάει', 1],
  ['⛏️', 'σκάβει', 3],
]);

export const DRAW_CARDS: Record<DrawCategory, DrawCard[]> = {
  who: WHO_CARDS,
  where: WHERE_CARDS,
  what: WHAT_CARDS,
};

export const DRAW_CATEGORIES: DrawCategory[] = ['who', 'what', 'where'];

export const CATEGORY_LABEL: Record<DrawCategory, string> = {
  who: 'Ποιος;',
  where: 'Πού;',
  what: 'Τι;',
};

export const CATEGORY_ICON: Record<DrawCategory, string> = {
  who: '👀',
  where: '📍',
  what: '🎬',
};

const BY_ID = new Map<string, DrawCard>();
for (const list of Object.values(DRAW_CARDS)) {
  for (const card of list) BY_ID.set(card.id, card);
}

export function cardById(id: string): DrawCard | null {
  return BY_ID.get(id) ?? null;
}

export type DrawCombo = Record<DrawCategory, string>;
export type DrawOptions = Record<DrawCategory, string[]>;

/** mulberry32, same family of seeded RNG as the spot scenes. */
export function drawRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Deterministic combo + 4 options per category from a seed. Used for
 * practice mode and tests; in battles the SERVER picks and stores the
 * combo/options and never sends the seed or the combo to guessers.
 */
/** Cards of one category at one difficulty level. */
export function poolFor(
  category: DrawCategory,
  difficulty: DrawDifficulty,
): DrawCard[] {
  const level = difficulty === 'easy' ? 1 : difficulty === 'medium' ? 2 : 3;
  return DRAW_CARDS[category].filter((card) => card.difficulty === level);
}

export function comboFromSeed(
  seed: number,
  difficulty: DrawDifficulty = 'easy',
): { combo: DrawCombo; options: DrawOptions } {
  const rng = drawRng(seed);
  const combo = {} as DrawCombo;
  const options = {} as DrawOptions;
  for (const category of DRAW_CATEGORIES) {
    const list = poolFor(category, difficulty);
    const answerIndex = Math.floor(rng() * list.length);
    const answer = list[answerIndex] as DrawCard;
    combo[category] = answer.id;
    const picks = new Set<number>([answerIndex]);
    while (picks.size < 4) {
      picks.add(Math.floor(rng() * list.length));
    }
    const ids = [...picks].map((index) => (list[index] as DrawCard).id);
    // Fisher-Yates with the same rng: answer position is not fixed.
    for (let i = ids.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rng() * (i + 1));
      [ids[i], ids[j]] = [ids[j] as string, ids[i] as string];
    }
    options[category] = ids;
  }
  return { combo, options };
}

/** Points for one finished round. Guesser: +10 per correct element.
 * Drawer: +5 per element at least one guesser got right (max +15). */
export function scoreRound(
  combo: DrawCombo,
  guessesByProfile: Record<string, Partial<DrawCombo>>,
  drawerProfileId: string,
): Record<string, number> {
  const points: Record<string, number> = {};
  const guessedElements = new Set<DrawCategory>();
  for (const [profileId, guess] of Object.entries(guessesByProfile)) {
    if (profileId === drawerProfileId) continue;
    let earned = 0;
    for (const category of DRAW_CATEGORIES) {
      if (guess[category] && guess[category] === combo[category]) {
        earned += 10;
        guessedElements.add(category);
      }
    }
    points[profileId] = earned;
  }
  points[drawerProfileId] = guessedElements.size * 5;
  return points;
}

/** Speak a combo in Greek when speechSynthesis is available. */
export function speakCombo(combo: DrawCombo): void {
  try {
    const synth = window.speechSynthesis;
    if (!synth) return;
    const parts = DRAW_CATEGORIES.map(
      (category) => cardById(combo[category])?.label ?? '',
    ).filter(Boolean);
    if (parts.length === 0) return;
    synth.cancel();
    const utterance = new SpeechSynthesisUtterance(parts.join(', '));
    utterance.lang = 'el-GR';
    utterance.rate = 0.9;
    const voice = synth
      .getVoices()
      .find((candidate) => candidate.lang.toLowerCase().startsWith('el'));
    if (voice) utterance.voice = voice;
    synth.speak(utterance);
  } catch {
    // Speech is a bonus; never break the game over it.
  }
}
