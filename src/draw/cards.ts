/**
 * «Σκίτσο-Μάντεψε» card lists: original Ποιος / Πού / Τι combos.
 * Picture-first: every card is a big emoji with a short Greek word, so a
 * 7-year-old who reads slowly can play by picture (and 🔊 speech).
 *
 * IMPORTANT: the counts below are mirrored in the SQL migration
 * (draw_card_count) — the server picks combo/distractor ids by index.
 * If you add or remove cards, update the migration counts too, and never
 * reorder existing cards (stored rounds reference ids).
 */

export type DrawCategory = 'who' | 'where' | 'what';

export interface DrawCard {
  id: string;
  emoji: string;
  label: string;
}

function cards(prefix: string, entries: Array<[string, string]>): DrawCard[] {
  return entries.map(([emoji, label], index) => ({
    id: `${prefix}_${String(index + 1).padStart(2, '0')}`,
    emoji,
    label,
  }));
}

export const WHO_CARDS: DrawCard[] = cards('who', [
  ['🦁', 'λιοντάρι'],
  ['🐘', 'ελέφαντας'],
  ['🐧', 'πιγκουίνος'],
  ['🦊', 'αλεπού'],
  ['🐼', 'πάντα'],
  ['🦉', 'κουκουβάγια'],
  ['🐸', 'βάτραχος'],
  ['🐢', 'χελώνα'],
  ['🦒', 'καμηλοπάρδαλη'],
  ['🐵', 'μαϊμού'],
  ['🦄', 'μονόκερος'],
  ['🐙', 'χταπόδι'],
  ['🦋', 'πεταλούδα'],
  ['🐝', 'μέλισσα'],
  ['🦖', 'δεινόσαυρος'],
  ['🐳', 'φάλαινα'],
  ['🦈', 'καρχαρίας'],
  ['🐴', 'άλογο'],
  ['🐷', 'γουρουνάκι'],
  ['🐰', 'κουνελάκι'],
  ['🦔', 'σκαντζόχοιρος'],
  ['🦩', 'φλαμίνγκο'],
  ['🐨', 'κοάλα'],
  ['🦥', 'βραδύπους'],
  ['👩‍🚀', 'αστροναύτης'],
  ['👨‍🍳', 'μάγειρας'],
  ['👩‍⚕️', 'γιατρός'],
  ['👮', 'αστυνομικός'],
  ['🧑‍🚒', 'πυροσβέστης'],
  ['🤴', 'πρίγκιπας'],
  ['👸', 'πριγκίπισσα'],
  ['🧙', 'μάγος'],
  ['🧚', 'νεράιδα'],
  ['🤖', 'ρομπότ'],
  ['👽', 'εξωγήινος'],
  ['🎅', 'Άγιος Βασίλης'],
  ['🦸', 'υπερήρωας'],
  ['🏴‍☠️', 'πειρατής'],
  ['🤡', 'κλόουν'],
  ['👩‍🎤', 'τραγουδίστρια'],
  ['🧑‍🎨', 'ζωγράφος'],
  ['👨‍🌾', 'αγρότης'],
  ['🕵️', 'ντετέκτιβ'],
  ['👩‍🏫', 'δασκάλα'],
  ['🧑‍🔧', 'μηχανικός'],
  ['👵', 'γιαγιά'],
  ['👶', 'μωρό'],
  ['🐲', 'δράκος'],
]);

export const WHERE_CARDS: DrawCard[] = cards('where', [
  ['🏖️', 'παραλία'],
  ['🏫', 'σχολείο'],
  ['🏰', 'κάστρο'],
  ['🚀', 'διάστημα'],
  ['🌋', 'ηφαίστειο'],
  ['🏝️', 'νησί'],
  ['🎪', 'τσίρκο'],
  ['🏥', 'νοσοκομείο'],
  ['🛒', 'σούπερ μάρκετ'],
  ['🎡', 'λούνα παρκ'],
  ['🏔️', 'βουνό'],
  ['🌲', 'δάσος'],
  ['🏜️', 'έρημος'],
  ['❄️', 'χιόνια'],
  ['🌊', 'θάλασσα'],
  ['🏠', 'σπίτι'],
  ['🍕', 'πιτσαρία'],
  ['🎬', 'σινεμά'],
  ['📚', 'βιβλιοθήκη'],
  ['🚂', 'τρένο'],
  ['✈️', 'αεροπλάνο'],
  ['⛵', 'βάρκα'],
  ['🏟️', 'γήπεδο'],
  ['🎠', 'καρουζέλ'],
  ['🦁', 'ζωολογικός κήπος'],
  ['🌻', 'κήπος'],
  ['🏕️', 'κάμπινγκ'],
  ['🌉', 'γέφυρα'],
  ['🗼', 'πύργος'],
  ['🎿', 'χιονοδρομικό'],
  ['🐠', 'ενυδρείο'],
  ['🎭', 'θέατρο'],
  ['🛝', 'παιδική χαρά'],
  ['🍦', 'παγωτατζίδικο'],
  ['🚜', 'αγρόκτημα'],
  ['🌙', 'φεγγάρι'],
]);

export const WHAT_CARDS: DrawCard[] = cards('what', [
  ['🎸', 'παίζει κιθάρα'],
  ['⚽', 'παίζει μπάλα'],
  ['🏊', 'κολυμπάει'],
  ['🚴', 'κάνει ποδήλατο'],
  ['🎣', 'ψαρεύει'],
  ['🍦', 'τρώει παγωτό'],
  ['📖', 'διαβάζει βιβλίο'],
  ['🎨', 'ζωγραφίζει'],
  ['💃', 'χορεύει'],
  ['🎤', 'τραγουδάει'],
  ['🛌', 'κοιμάται'],
  ['🏃', 'τρέχει'],
  ['🧗', 'σκαρφαλώνει'],
  ['⛷️', 'κάνει σκι'],
  ['🏄', 'κάνει σερφ'],
  ['🪁', 'πετάει χαρταετό'],
  ['🎈', 'κρατάει μπαλόνι'],
  ['☂️', 'κρατάει ομπρέλα'],
  ['🎂', 'σβήνει κεράκια'],
  ['🍕', 'τρώει πίτσα'],
  ['🧹', 'σκουπίζει'],
  ['🪥', 'πλένει δόντια'],
  ['🚿', 'κάνει μπάνιο'],
  ['📸', 'βγάζει φωτογραφία'],
  ['🔭', 'κοιτάει αστέρια'],
  ['🎺', 'παίζει τρομπέτα'],
  ['🥁', 'παίζει τύμπανα'],
  ['🎹', 'παίζει πιάνο'],
  ['🏀', 'παίζει μπάσκετ'],
  ['🎾', 'παίζει τένις'],
  ['🏹', 'ρίχνει βέλος'],
  ['🎯', 'παίζει βελάκια'],
  ['🧩', 'φτιάχνει παζλ'],
  ['🪀', 'παίζει γιο-γιο'],
  ['🛹', 'κάνει σκέιτ'],
  ['🎳', 'παίζει μπόουλινγκ'],
  ['⛳', 'παίζει γκολφ'],
  ['🏸', 'παίζει μπάντμιντον'],
  ['🥊', 'κάνει μποξ'],
  ['🤸', 'κάνει τούμπες'],
  ['🧘', 'κάνει γιόγκα'],
  ['🍳', 'μαγειρεύει'],
  ['🧶', 'πλέκει'],
  ['🪡', 'ράβει'],
  ['🔨', 'καρφώνει'],
  ['🪚', 'κόβει ξύλα'],
  ['🎁', 'ανοίγει δώρο'],
  ['🛒', 'ψωνίζει'],
]);

export const DRAW_CARDS: Record<DrawCategory, DrawCard[]> = {
  who: WHO_CARDS,
  where: WHERE_CARDS,
  what: WHAT_CARDS,
};

export const DRAW_CATEGORIES: DrawCategory[] = ['who', 'where', 'what'];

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
export function comboFromSeed(seed: number): { combo: DrawCombo; options: DrawOptions } {
  const rng = drawRng(seed);
  const combo = {} as DrawCombo;
  const options = {} as DrawOptions;
  for (const category of DRAW_CATEGORIES) {
    const list = DRAW_CARDS[category];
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
