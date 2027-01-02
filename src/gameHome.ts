/**
 * Per-game home pages: metadata, «Πώς παίζεται» content and «Τα ρεκόρ μου»
 * row builders. Pure data/functions (no DOM except the speech helper) so
 * they can be unit-tested; main.ts renders them.
 */

import { speakGreek, stopSpeaking } from './speech';
import { NECKLACE_SIZE, stardustTotal, type NecklaceState } from './necklace/engine';
import { buildReport, type DetectiveState } from './detective/engine';

export type GameId =
  | 'tiles'
  | 'spot'
  | 'draw'
  | 'arrows'
  | 'quiz'
  | 'lingo'
  | 'blocks'
  | 'solitaire'
  | 'necklace'
  | 'detective';

export interface HelpLine {
  icon: string;
  text: string;
}

export interface GameInfo {
  id: GameId;
  /** Emoji art, matching the home-hub card. */
  art: string;
  name: string;
  sub: string;
  /** Gradient class shared with the home card (home-card-<id>). */
  cardClass: string;
  help: HelpLine[];
}

export const GAMES: Record<GameId, GameInfo> = {
  tiles: {
    id: 'tiles',
    art: '🧩🍓🦊',
    name: 'Τριάδες',
    sub: 'Μάζεψε τρία ίδια πλακίδια',
    cardClass: 'home-card-tiles',
    help: [
      { icon: '👆', text: 'Πάτα ένα ελεύθερο πλακίδιο για να πάει στον δίσκο. Τα καλυμμένα είναι θαμπά.' },
      { icon: '🍓🍓🍓', text: 'Τρία ίδια πλακίδια στον δίσκο εξαφανίζονται!' },
      { icon: '⚠️', text: 'Ο δίσκος χωράει 7 πλακίδια. Αν γεμίσει χωρίς τριάδα, χάνεις.' },
      { icon: '💡', text: 'Κόλλησες; Χρησιμοποίησε Αναίρεση, Ανακάτεμα ή Υπόδειξη.' },
      { icon: '⚔️', text: 'Στη μάχη όλοι παίζουν την ίδια πίστα, χωρίς βοηθήματα. Ποιος θα τελειώσει πρώτος;' },
    ],
  },
  spot: {
    id: 'spot',
    art: '🔍🌻🦋',
    name: 'Βρες τη Διαφορά',
    sub: 'Βρες τις διαφορές',
    cardClass: 'home-card-spot',
    help: [
      { icon: '🖼️🖼️', text: 'Δύο εικόνες μοιάζουν πολύ… αλλά κρύβουν διαφορές!' },
      { icon: '🟢🟡🔴', text: 'Διάλεξε δυσκολία: Παιδιά 5, Οικογενειακό 8, Δύσκολο 12 διαφορές.' },
      { icon: '👆', text: 'Πάτα εκεί που βλέπεις κάτι διαφορετικό, σε όποια εικόνα θέλεις. Με δύο δάχτυλα κάνεις ζουμ!' },
      { icon: '💡', text: 'Αν κολλήσεις, πάτα τη μεγάλη λάμπα για βοήθεια.' },
      { icon: '⚔️', text: 'Στη μάχη παίζετε 3 γύρους μαζί: όποιος πατήσει πρώτος τη διαφορά, την παίρνει!' },
    ],
  },
  draw: {
    id: 'draw',
    art: '🎨🦁🏖️',
    name: 'Σκίτσο-Μάντεψε',
    sub: 'Ζωγράφισε και μάντεψε',
    cardClass: 'home-card-draw',
    help: [
      { icon: '🦁🍦🏖️', text: 'Η κάρτα λέει Ποιος → Τι → Πού, π.χ. λιοντάρι, παγωτό, παραλία.' },
      { icon: '🎨', text: 'Ο ζωγράφος ζωγραφίζει με το δάχτυλο, χωρίς γράμματα! Με δύο δάχτυλα κάνεις ζουμ.' },
      { icon: '🤔', text: 'Οι άλλοι μαντεύουν διαλέγοντας εικόνες για το Ποιος, το Τι και το Πού.' },
      { icon: '⏱️', text: 'Κάθε γύρος κρατάει 90 δευτερόλεπτα. Σωστή μαντεψιά = πόντοι για όλους!' },
      { icon: '🟢🟡🔴', text: 'Διάλεξε δυσκολία: εύκολο για μικρά παιδιά, δύσκολο για μεγάλους καλλιτέχνες.' },
    ],
  },
  arrows: {
    id: 'arrows',
    art: '🏹🦋🏆',
    name: 'Βέλη',
    sub: 'Διώξε όλα τα βέλη',
    cardClass: 'home-card-arrows',
    help: [
      { icon: '🏹', text: 'Τα βέλη σχηματίζουν ένα σχέδιο: κύπελλο, πεταλούδα, σκυλάκι…' },
      { icon: '👆', text: 'Πάτα ένα βέλος που έχει ελεύθερο δρόμο μπροστά του και θα γλιστρήσει έξω!' },
      { icon: '💧', text: 'Αν ο δρόμος είναι κλειστός, το βέλος κοκκινίζει και χάνεις μία σταγόνα. Έχεις 3!' },
      { icon: '💡', text: 'Μόνος σου έχεις βοήθεια και αναίρεση. Καθάρισε όλα τα βέλη για να κερδίσεις.' },
      { icon: '⚔️', text: 'Στη μάχη όλοι έχουν το ίδιο σχέδιο. Ποιος θα το αδειάσει πρώτος;' },
    ],
  },
  quiz: {
    id: 'quiz',
    art: '❓🦁🌍',
    name: 'Κουίζ',
    sub: 'Απάντησε γρήγορα και σωστά',
    cardClass: 'home-card-quiz',
    help: [
      { icon: '❓', text: '10 ερωτήσεις, 4 απαντήσεις. Πάτα τη σωστή!' },
      { icon: '⚡', text: 'Γρήγορη σωστή απάντηση = περισσότεροι πόντοι, και σερί 🔥 = έξτρα!' },
      { icon: '🟢', text: 'Στα παιδιά οι ερωτήσεις έχουν εικόνες και διαβάζονται φωναχτά 🔊.' },
      { icon: '💎', text: 'Έχεις βοήθειες: 50:50, αλλαγή ερώτησης 🔄, κοινό 👥 και τηλέφωνο 📞!' },
      { icon: '⚔️', text: 'Στη μάχη όλοι απαντούν την ίδια ερώτηση ταυτόχρονα — εκεί έχεις 50:50!' },
    ],
  },
  lingo: {
    id: 'lingo',
    art: '🔤🟩🟨',
    name: 'Lingo',
    sub: 'Μάντεψε τη λέξη',
    cardClass: 'home-card-lingo',
    help: [
      { icon: '🔤', text: 'Μάντεψε την κρυφή λέξη γράφοντας λέξεις στο πληκτρολόγιο.' },
      { icon: '🟩', text: 'Πράσινο: σωστό γράμμα, σωστή θέση!' },
      { icon: '🟨', text: 'Κίτρινο: το γράμμα υπάρχει, αλλά αλλού. ⬜ Γκρι: δεν υπάρχει.' },
      { icon: '🟢', text: 'Τα παιδιά παίζουν με 4 ή 5 γράμματα (🧒 Παιδιά 5), 10 προσπάθειες και βοήθεια 💡.' },
      { icon: '📅', text: 'Υπάρχει και η Λέξη της ημέρας, ίδια για όλους! Στη μάχη όλοι μαντεύουν την ίδια λέξη.' },
    ],
  },
  blocks: {
    id: 'blocks',
    art: '🧱🟧🟦',
    name: 'Μπλοκάκια',
    sub: 'Γέμισε γραμμές και κουτιά',
    cardClass: 'home-card-blocks',
    help: [
      { icon: '🧱', text: 'Σύρε τα 3 κομμάτια από κάτω στον πίνακα 9×9. Μπορείς και να πατήσεις κομμάτι και μετά θέση!' },
      { icon: '✨', text: 'Γέμισε μια γραμμή, στήλη ή κουτί 3×3 και θα καθαρίσει. Πολλά μαζί = περισσότεροι πόντοι!' },
      { icon: '🔥', text: 'Πόντοι: +1 για κάθε τετράγωνο, καθαρισμός +18 (2 μαζί +36, 3 μαζί +108), σερί καθαρισμών +9, άδειος πίνακας +100!' },
      { icon: '🟢', text: 'Στα παιδιά τα κομμάτια είναι μικρά και έχεις 3 αναίρεσεις ↩️.' },
      { icon: '⚔️', text: 'Στη μάχη όλοι παίρνουν τα ίδια κομμάτια με την ίδια σειρά. Κερδίζει το μεγαλύτερο σκορ!' },
    ],
  },
  solitaire: {
    id: 'solitaire',
    art: '🃏♥️♠️',
    name: 'Πασιέντζα',
    sub: 'Βάλε όλα τα φύλλα στις βάσεις',
    cardClass: 'home-card-solitaire',
    help: [
      { icon: '🃏', text: 'Στόχος: να πάνε και τα 52 φύλλα στις 4 βάσεις επάνω, από Άσο μέχρι Ρήγα, κάθε χρώμα χωριστά!' },
      { icon: '👆', text: 'Σύρε φύλλα και ακολουθίες με το δάχτυλο. Στις στήλες βάζεις φύλλο πάνω σε αντίθετο χρώμα, ένα μεγαλύτερο: κόκκινο 7 πάνω σε μαύρο 8.' },
      { icon: '👑', text: 'Σε άδεια στήλη μπαίνει μόνο Ρήγας. Διπλό πάτημα στέλνει το φύλλο κατευθείαν στη βάση του!' },
      { icon: '💡', text: 'Πάτα την τράπουλα για νέο φύλλο. Στα παιδιά η παρτίδα λύνεται πάντα και έχεις βοήθεια και αναίρεση χωρίς όριο.' },
      { icon: '⚔️', text: 'Στη μάχη όλοι παίζουν την ίδια τράπουλα. Κερδίζει όποιος τελειώσει πρώτος — αλλιώς όποιος έχει τα περισσότερα φύλλα στις βάσεις!' },
    ],
  },
  necklace: {
    id: 'necklace',
    art: '🧚💎🔮',
    name: 'Το Κολιέ της Νεράιδας',
    sub: 'Μπίλιες, μαθηματικά και λογική',
    cardClass: 'home-card-necklace',
    help: [
      { icon: '🧚', text: 'Η νεράιδα σου δίνει αποστολές με εικόνες και φωνή. Πάτα τη σωστή απάντηση!' },
      { icon: '🔮', text: 'Κάθε σωστή απάντηση ρίχνει μια γυάλινη μπίλια-έκπληξη στο κολιέ σου. Με την πρώτη κερδίζεις και αστερόσκονη ✨ για στολίδια στη συλλογή!' },
      { icon: '💎', text: 'Στις 10 μπίλιες το κολιέ ολοκληρώνεται με σπάνιο πετράδι! Τα κολιέ σε ταξιδεύουν σε κεφάλαια: κήπος, λίμνη, εργαστήριο, κάστρο 🗺️' },
      { icon: '💡', text: 'Αν κάνεις λάθος, δεν χάνεις τίποτα: η νεράιδα βοηθάει με εικόνα και φωνή. Στις διπλές πράξεις πας βήμα βήμα!' },
      { icon: '🎁', text: 'Στο τέλος κάθε γύρου διαλέγεις κουτί έκπληξη! Με την αστερόσκονη ντύνεις τη νεράιδα και τον φίλο της 👗 Παίζεις μόνη σου, χωρίς χρόνο!' },
    ],
  },
  detective: {
    id: 'detective',
    art: '🕵️🔎🗂️',
    name: 'Ο Φάκελος του Αγνώστου',
    sub: 'Υποθέσεις που λύνονται με μαθηματικά',
    cardClass: 'home-card-detective',
    help: [
      { icon: '🗂️', text: 'Είσαι η ντετέκτιβ! Κάθε φάκελος είναι μια υπόθεση σε άλλο μέρος: μυστικός κωδικός, θησαυρός ή μυστήριο.' },
      { icon: '🔎', text: 'Τα στοιχεία έρχονται ένα ένα. Σε κάθε στοιχείο ρωτάς: τι ψάχνω; Ποιος είναι ο άγνωστος και σε τι μονάδα;' },
      { icon: '🧩', text: 'Διάλεξε τα χρήσιμα δεδομένα και άφησε έξω τα άσχετα. Μετά στήσε το σχέδιο ή την εξίσωση με □ — αργότερα με x.' },
      { icon: '✏️', text: 'Λύσε με το αριθμητικό πληκτρολόγιο, χρησιμοποίησε το πρόχειρο για σχέδιο και έλεγξε αν η απάντηση βγάζει νόημα.' },
      { icon: '💡', text: 'Αν κολλήσεις, οι βοήθειες σπάνε το πρόβλημα σε κομμάτια — χωρίς απώλεια και χωρίς χρονόμετρο. Κλείσε φακέλους και ανέβα βαθμό ντετέκτιβ!' },
    ],
  },
};

/** Read the help lines aloud in Greek (bonus; never throws). */
export function speakHelp(game: GameInfo): void {
  speakGreek(`${game.name}. ${game.help.map((line) => line.text).join(' ')}`, 0.95);
}

export { stopSpeaking };

// ---------------------------------------------------------------- records

export interface RecordRow {
  label: string;
  value: string;
}

export function formatMs(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(totalSeconds / 60)}:${String(totalSeconds % 60).padStart(2, '0')}`;
}

const DASH = '—';

export function tilesRecordRows(progress: {
  currentLevel: number;
  unlockedLevel: number;
  bestScores: Record<string, number>;
  bestTimesMs: Record<string, number>;
}): RecordRow[] {
  const scores = Object.values(progress.bestScores).filter((v) => v > 0);
  const times = Object.entries(progress.bestTimesMs).filter(([, v]) => v > 0);
  const bestScore = scores.length ? Math.max(...scores) : 0;
  const fastest = times.length
    ? times.reduce((a, b) => (b[1] < a[1] ? b : a))
    : null;
  return [
    { label: '🧩 Επίπεδο', value: `${progress.currentLevel} (ξεκλείδωτο έως ${progress.unlockedLevel})` },
    { label: '🏆 Καλύτερο σκορ επιπέδου', value: bestScore > 0 ? String(bestScore) : DASH },
    {
      label: '⏱️ Γρηγορότερος χρόνος',
      value: fastest ? `${formatMs(fastest[1])} (επίπεδο ${fastest[0]})` : DASH,
    },
    { label: '✅ Επίπεδα που κέρδισες', value: scores.length ? String(scores.length) : DASH },
  ];
}

export interface SpotBest {
  bestTimeMs: number | null;
  fewestMistakes: number | null;
  /** Rounds finished with zero mistakes. */
  perfectRounds: number;
  rounds: number;
}

export function emptySpotBest(): SpotBest {
  return { bestTimeMs: null, fewestMistakes: null, perfectRounds: 0, rounds: 0 };
}

/** Fold one finished solo round into the stored bests. */
export function mergeSpotBest(
  prev: SpotBest,
  result: { elapsedMs: number; mistakes: number },
): SpotBest {
  return {
    bestTimeMs:
      prev.bestTimeMs === null ? result.elapsedMs : Math.min(prev.bestTimeMs, result.elapsedMs),
    fewestMistakes:
      prev.fewestMistakes === null
        ? result.mistakes
        : Math.min(prev.fewestMistakes, result.mistakes),
    perfectRounds: prev.perfectRounds + (result.mistakes === 0 ? 1 : 0),
    rounds: prev.rounds + 1,
  };
}

export type SpotBests = Record<'kids' | 'family' | 'hard', SpotBest>;

export function emptySpotBests(): SpotBests {
  return { kids: emptySpotBest(), family: emptySpotBest(), hard: emptySpotBest() };
}

const SPOT_DIFFICULTY_LABELS: Array<[keyof SpotBests, string]> = [
  ['kids', '🟢 Παιδιά (5)'],
  ['family', '🟡 Οικογενειακό (8)'],
  ['hard', '🔴 Δύσκολο (12)'],
];

export function spotRecordRows(bests: SpotBests): RecordRow[] {
  const rows: RecordRow[] = SPOT_DIFFICULTY_LABELS.map(([key, label]) => {
    const best = bests[key];
    return {
      label: `${label} · γρηγορότερος γύρος`,
      value:
        best.bestTimeMs !== null
          ? `${formatMs(best.bestTimeMs)} · ${best.rounds} γύροι`
          : DASH,
    };
  });
  const perfect = Object.values(bests).reduce((sum, b) => sum + b.perfectRounds, 0);
  const rounds = Object.values(bests).reduce((sum, b) => sum + b.rounds, 0);
  rows.push({
    label: '🌟 Τέλειοι γύροι (0 λάθη)',
    value: rounds > 0 ? String(perfect) : DASH,
  });
  return rows;
}

export function drawRecordRows(): RecordRow[] {
  // No persistent draw records are tracked yet (battle results live only
  // in the finished battle); show honest placeholders.
  return [
    { label: '⚔️ Νίκες σε μάχες', value: DASH },
    { label: '🎨 Γύροι ζωγραφικής', value: DASH },
    { label: '💡 Συμβουλή', value: 'Παίξε μια μάχη και μάντεψε και τα τρία!' },
  ];
}

export function arrowsRecordRows(progress: {
  currentLevel: number;
  unlockedLevel: number;
  bestTimesMs: Record<string, number>;
}): RecordRow[] {
  const times = Object.entries(progress.bestTimesMs).filter(([, v]) => v > 0);
  const fastest = times.length
    ? times.reduce((a, b) => (b[1] < a[1] ? b : a))
    : null;
  return [
    { label: '🏹 Επίπεδο', value: `${progress.currentLevel} (ξεκλείδωτο έως ${progress.unlockedLevel})` },
    { label: '✅ Σχέδια που καθάρισες', value: times.length ? String(times.length) : DASH },
    {
      label: '⏱️ Γρηγορότερος χρόνος',
      value: fastest ? `${formatMs(fastest[1])} (επίπεδο ${fastest[0]})` : DASH,
    },
  ];
}

const QUIZ_DIFFICULTY_LABELS: Array<[string, string]> = [
  ['kids', '🟢 Παιδιά'],
  ['family', '🟡 Οικογενειακό'],
  ['hard', '🔴 Δύσκολο'],
];

/** Best score per difficulty, across categories (keys: `<category>-<difficulty>`). */
export function quizRecordRows(best: Record<string, number>): RecordRow[] {
  return QUIZ_DIFFICULTY_LABELS.map(([difficulty, label]) => {
    const values = Object.entries(best)
      .filter(([key, value]) => key.endsWith(`-${difficulty}`) && value > 0)
      .map(([, value]) => value);
    return {
      label: `${label} · ρεκόρ`,
      value: values.length ? String(Math.max(...values)) : DASH,
    };
  });
}

export interface LingoDifficultySummary {
  played: number;
  won: number;
  streak: number;
  bestStreak: number;
  dailyStreak: number;
  dailyBestStreak: number;
}

export type LingoSummary = Record<
  'kids' | 'kids5' | 'family' | 'hard',
  LingoDifficultySummary
>;

const LINGO_LABELS: Array<[keyof LingoSummary, string]> = [
  ['kids', '🟢 Παιδιά'],
  ['kids5', '🧒 Παιδιά 5'],
  ['family', '🟡 Οικογενειακό'],
  ['hard', '🔴 Δύσκολο'],
];

export function lingoRecordRows(summary: LingoSummary): RecordRow[] {
  const rows: RecordRow[] = LINGO_LABELS.map(([difficulty, label]) => {
    const s = summary[difficulty];
    return {
      label,
      value:
        s.played > 0
          ? `${s.won}/${s.played} νίκες · 🔥 σερί ${s.streak} (καλύτερο ${s.bestStreak})`
          : DASH,
    };
  });
  const dailyBest = Math.max(
    ...Object.values(summary).map((s) => s.dailyStreak),
  );
  const dailyRecord = Math.max(
    ...Object.values(summary).map((s) => s.dailyBestStreak),
  );
  rows.push({
    label: '📅 Λέξη της ημέρας',
    value: dailyRecord > 0 ? `🔥 σερί ${dailyBest} ημερών (καλύτερο ${dailyRecord})` : DASH,
  });
  return rows;
}

export interface BlocksBest {
  bestScore: number;
  games: number;
}

export type BlocksBests = Record<'kids' | 'family' | 'hard', BlocksBest>;

export function emptyBlocksBests(): BlocksBests {
  return {
    kids: { bestScore: 0, games: 0 },
    family: { bestScore: 0, games: 0 },
    hard: { bestScore: 0, games: 0 },
  };
}

const BLOCKS_DIFFICULTY_LABELS: Array<[keyof BlocksBests, string]> = [
  ['kids', '🟢 Παιδιά'],
  ['family', '🟡 Οικογενειακό'],
  ['hard', '🔴 Δύσκολο'],
];

export function blocksRecordRows(bests: BlocksBests): RecordRow[] {
  return BLOCKS_DIFFICULTY_LABELS.map(([key, label]) => {
    const best = bests[key];
    return {
      label: `${label} · ρεκόρ`,
      value:
        best.games > 0
          ? `${best.bestScore} · ${best.games} ${best.games === 1 ? 'παιχνίδι' : 'παιχνίδια'}`
          : DASH,
    };
  });
}

export interface SolitaireBest {
  bestScore: number;
  games: number;
  wins: number;
  bestTimeMs: number | null;
}

export type SolitaireBests = Record<'kids' | 'family' | 'hard', SolitaireBest>;

export function emptySolitaireBests(): SolitaireBests {
  const empty = (): SolitaireBest => ({
    bestScore: 0,
    games: 0,
    wins: 0,
    bestTimeMs: null,
  });
  return { kids: empty(), family: empty(), hard: empty() };
}

const SOLITAIRE_DIFFICULTY_LABELS: Array<[keyof SolitaireBests, string]> = [
  ['kids', '🟢 Παιδιά'],
  ['family', '🟡 Οικογενειακό'],
  ['hard', '🔴 Δύσκολο'],
];

export function solitaireRecordRows(bests: SolitaireBests): RecordRow[] {
  return SOLITAIRE_DIFFICULTY_LABELS.map(([key, label]) => {
    const best = bests[key];
    return {
      label: `${label} · ρεκόρ`,
      value:
        best.games > 0
          ? `${best.bestScore} · 🏆 ${best.wins}/${best.games} νίκες${
              best.bestTimeMs !== null ? ` · ⏱️ ${formatMs(best.bestTimeMs)}` : ''
            }`
          : DASH,
    };
  });
}

/** «Το Κολιέ της Νεράιδας» records = the collection, never a score. */
export function necklaceRecordRows(state: NecklaceState): RecordRow[] {
  return [
    {
      label: '💎 Ολοκληρωμένα κολιέ',
      value: state.completed.length > 0 ? String(state.completed.length) : DASH,
    },
    {
      label: '🔮 Τρέχον κολιέ',
      value: `${state.current.marbles.length} από ${NECKLACE_SIZE} μπίλιες`,
    },
    {
      label: '🧚 Γύροι που έπαιξες',
      value: state.roundsPlayed > 0 ? String(state.roundsPlayed) : DASH,
    },
    {
      label: '⭐ Αποστολές που έλυσες',
      value: state.totalMissions > 0 ? String(state.totalMissions) : DASH,
    },
    {
      label: '✨ Αστερόσκονη',
      value: stardustTotal(state) > 0 ? String(stardustTotal(state)) : DASH,
    },
  ];
}

/** «Ο Φάκελος του Αγνώστου» records = rank + closed files, never a score. */
export function detectiveRecordRows(state: DetectiveState): RecordRow[] {
  const report = buildReport(state);
  return [
    { label: `${report.rank.icon} Βαθμός ντετέκτιβ`, value: report.rank.title },
    {
      label: '🗂️ Κλεισμένοι φάκελοι',
      value: report.closedCases > 0 ? String(report.closedCases) : DASH,
    },
    {
      label: '🔎 Υποθέσεις που έλυσες',
      value: report.attempts > 0 ? String(report.attempts) : DASH,
    },
    {
      label: '🎖️ Επόμενος βαθμός',
      value: report.nextRank
        ? `${report.nextRank.icon} ${report.nextRank.title} (${report.nextRank.cases} φάκελοι)`
        : '👑 Ο ανώτατος βαθμός!',
    },
  ];
}
