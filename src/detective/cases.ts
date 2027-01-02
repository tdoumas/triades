import type { DetectiveCategory } from './engine';

/**
 * Case content for «Ο Φάκελος του Αγνώστου». Original stories and
 * problems, written for 4th-grade maths: every clue is a word problem
 * worked in stages (unknown → data → plan → solve → check), suspects /
 * places / objects are always separate lists (never rows implying a
 * matching), and every case carries one deliberately irrelevant clue.
 */

export interface Choice {
  id: string;
  label: string;
}

export interface DataCard {
  id: string;
  label: string;
  useful: boolean;
}

/** Like-terms equation scaffold: coeffSum·symbol + constant = total. */
export interface LikeTerms {
  /** Terms shown as bars, e.g. [{label:'Μίρα', coeff:1},{label:'Άλκης', coeff:2}]. */
  terms: Array<{ label: string; coeff: number }>;
  constant: number;
  total: number;
  /** full = bar model + combine step; partial = bars only; none = tiles only. */
  support: 'full' | 'partial' | 'none';
}

export interface Clue {
  id: string;
  title: string;
  category: DetectiveCategory;
  /** Unknown symbol for this clue: □ early, x later. */
  symbol: '□' | 'x';
  /** Comic panel: scene emoji + dialogue bubble. */
  panel: { scene: string; speaker: string; line: string };
  story: string;
  unknown: {
    question: string;
    options: Choice[];
    correctId: string;
    /** e.g. «τα βιβλία της Μίρας» */
    label: string;
    unit: string;
  };
  data: DataCard[];
  plan: {
    question: string;
    options: Choice[];
    correctId: string;
    likeTerms?: LikeTerms;
  };
  solve: {
    question: string;
    answer: number;
    unit: string;
    /** Decimal places accepted on the keypad (0 = whole numbers). */
    decimals: number;
  };
  check: {
    question: string;
    options: Choice[];
    correctId: string;
  };
  /** Three graduated hints: restate → model → first step. */
  hints: [string, string, string];
  recapKnow: string;
  recapSeek: string;
  /** Evidence statement earned by solving this clue. */
  evidence: string;
}

export interface ConclusionField {
  key: string;
  label: string;
  options: Choice[];
  correctId: string;
}

export interface DetectiveCase {
  id: string;
  number: number;
  title: string;
  setting: string;
  icon: string;
  kind: 'code' | 'treasure' | 'murder';
  challenge?: boolean;
  intro: Array<{ speaker: string; line: string }>;
  /** Always separate lists — never aligned rows. */
  suspects: string[];
  places: string[];
  objects: string[];
  clues: Clue[];
  conclusion: {
    question: string;
    fields: ConclusionField[];
    evidenceOptions: Choice[];
    correctEvidenceIds: string[];
    reveal: string;
  };
}

export const CASES: DetectiveCase[] = [
  {
    id: 'case-001-museum',
    number: 1,
    title: 'Ο κωδικός του μουσείου',
    setting: 'Μουσείο, λίγο πριν κλείσει',
    icon: '🏛️',
    kind: 'code',
    intro: [
      { speaker: 'Φύλακας', line: 'Η βιτρίνα με το ασημένιο κλειδί κλείδωσε μόνη της! Ο κωδικός έχει τρία ψηφία.' },
      { speaker: 'Εσύ', line: 'Κάθε στοιχείο θα μου δώσει ένα ψηφίο. Ξεκινάμε από το ταμείο.' },
    ],
    suspects: ['Λίνα', 'Πέτρος', 'Σάββας'],
    places: ['Ταμείο', 'Αίθουσα αγαλμάτων', 'Αποθήκη'],
    objects: ['Καρτ ποστάλ', 'Φανάρι', 'Σφραγίδες'],
    clues: [
      {
        id: 'museum-postcards',
        title: 'Οι καρτ ποστάλ που λείπουν',
        category: 'inverse',
        symbol: '□',
        panel: { scene: '🏛️', speaker: 'Ταμίας', line: 'Πουλήσαμε κάποιες καρτ ποστάλ, αλλά δεν θυμάμαι πόσες είχαμε στην αρχή!' },
        story: 'Το πρωί το ταμείο είχε □ καρτ ποστάλ. Πουλήθηκαν 18 και έμειναν 27. Το μουσείο έχει 6 μεγάλα παράθυρα.',
        unknown: {
          question: 'Τι ψάχνουμε; Ποιος είναι ο άγνωστος □ και σε τι μονάδα;',
          options: [
            { id: 'a', label: '□ = οι καρτ ποστάλ που πουλήθηκαν, σε καρτ ποστάλ' },
            { id: 'b', label: '□ = οι καρτ ποστάλ που είχε το ταμείο στην αρχή, σε καρτ ποστάλ' },
            { id: 'c', label: '□ = τα παράθυρα του μουσείου, σε παράθυρα' },
          ],
          correctId: 'b',
          label: 'οι καρτ ποστάλ στην αρχή',
          unit: 'καρτ ποστάλ',
        },
        data: [
          { id: 'sold', label: 'Πουλήθηκαν 18 καρτ ποστάλ', useful: true },
          { id: 'left', label: 'Έμειναν 27 καρτ ποστάλ', useful: true },
          { id: 'windows', label: 'Το μουσείο έχει 6 παράθυρα', useful: false },
        ],
        plan: {
          question: 'Ποιο σχέδιο ταιριάζει; Στην αρχή είχαμε □, φύγανε 18, έμειναν 27.',
          options: [
            { id: 'a', label: '□ − 18 = 27, άρα □ = 27 + 18' },
            { id: 'b', label: '□ + 18 = 27, άρα □ = 27 − 18' },
            { id: 'c', label: '□ = 27 − 18 − 6' },
          ],
          correctId: 'a',
        },
        solve: { question: 'Πόσες καρτ ποστάλ είχε το ταμείο στην αρχή;', answer: 45, unit: 'καρτ ποστάλ', decimals: 0 },
        check: {
          question: 'Έλεγχος: βάλε το 45 πίσω στο πρόβλημα. Τι γίνεται;',
          options: [
            { id: 'a', label: '45 − 18 = 27 ✔️ Μένουν ακριβώς 27' },
            { id: 'b', label: '45 + 18 = 27 ✔️' },
            { id: 'c', label: '45 − 27 = 18, άρα πουλήθηκαν 27' },
          ],
          correctId: 'a',
        },
        hints: [
          'Ξαναδιάβασε: αρχή □, φεύγουν 18, μένουν 27. Τα παράθυρα δεν χρειάζονται.',
          'Σκέψου αντίστροφα: για να βρεις την αρχή, βάλε πίσω ό,τι έφυγε.',
          'Το σχέδιο είναι □ = 27 + 18. Κάνε την πρόσθεση.',
        ],
        recapKnow: 'Στην αρχή υπήρχαν 45 καρτ ποστάλ. Το πρώτο ψηφίο του κωδικού είναι το 4.',
        recapSeek: 'Μας λείπουν ακόμα δύο ψηφία.',
        evidence: '45 καρτ ποστάλ στην αρχή → πρώτο ψηφίο 4',
      },
      {
        id: 'museum-batteries',
        title: 'Οι μπαταρίες του φανού',
        category: 'unitRate',
        symbol: '□',
        panel: { scene: '🔦', speaker: 'Λίνα', line: 'Αγόρασα 4 ίδιες μπαταρίες για τον φανό και πλήρωσα 12 €.' },
        story: '4 ίδιες μπαταρίες κοστίζουν μαζί 12 €. Ο φανός ζυγίζει 900 γραμμάρια. Πόσο κοστίζει η μία μπαταρία;',
        unknown: {
          question: 'Τι ψάχνουμε; Ποιος είναι ο άγνωστος □ και σε τι μονάδα;',
          options: [
            { id: 'a', label: '□ = η τιμή της μίας μπαταρίας, σε €' },
            { id: 'b', label: '□ = η τιμή και των 4 μπαταριών, σε €' },
            { id: 'c', label: '□ = το βάρος του φανού, σε γραμμάρια' },
          ],
          correctId: 'a',
          label: 'η τιμή της μίας μπαταρίας',
          unit: '€',
        },
        data: [
          { id: 'count', label: '4 ίδιες μπαταρίες', useful: true },
          { id: 'total', label: 'Κοστίζουν μαζί 12 €', useful: true },
          { id: 'weight', label: 'Ο φανός ζυγίζει 900 γραμμάρια', useful: false },
        ],
        plan: {
          question: 'Αναγωγή στη μονάδα: από τις 4 μπαταρίες πάμε στη 1. Ποιο σχέδιο ταιριάζει;',
          options: [
            { id: 'a', label: '□ = 12 × 4' },
            { id: 'b', label: '□ = 12 ÷ 4' },
            { id: 'c', label: '□ = 12 − 4' },
          ],
          correctId: 'b',
        },
        solve: { question: 'Πόσο κοστίζει η μία μπαταρία;', answer: 3, unit: '€', decimals: 0 },
        check: {
          question: 'Έλεγχος: αν η μία κάνει 3 €, πόσο κάνουν οι 4;',
          options: [
            { id: 'a', label: '4 × 3 = 12 € ✔️' },
            { id: 'b', label: '4 + 3 = 12 € ✔️' },
            { id: 'c', label: '12 ÷ 3 = 12 € ✔️' },
          ],
          correctId: 'a',
        },
        hints: [
          'Ίδιες μπαταρίες, ίδια τιμή. Το βάρος του φανού είναι άσχετο.',
          'Μοιράζουμε τα 12 € ίσα σε 4 μπαταρίες.',
          'Το σχέδιο είναι □ = 12 ÷ 4.',
        ],
        recapKnow: 'Η μία μπαταρία κοστίζει 3 €. Το δεύτερο ψηφίο του κωδικού είναι το 3.',
        recapSeek: 'Μένει ένα ψηφίο: οι σφραγίδες των φυλάκων.',
        evidence: 'Μία μπαταρία 3 € → δεύτερο ψηφίο 3',
      },
      {
        id: 'museum-stamps',
        title: 'Οι σφραγίδες των φυλάκων',
        category: 'equation',
        symbol: '□',
        panel: { scene: '🗂️', speaker: 'Πέτρος', line: 'Μαζέψαμε σφραγίδες για τα εισιτήρια. Εγώ έχω διπλάσιες από τη Λίνα!' },
        story: 'Η Λίνα έχει □ σφραγίδες. Ο Πέτρος έχει διπλάσιες από τη Λίνα και ο Σάββας έχει 3 περισσότερες από τη Λίνα. Και οι τρεις μαζί έχουν 31 σφραγίδες. Η αίθουσα αγαλμάτων έχει 14 αγάλματα.',
        unknown: {
          question: 'Τι ψάχνουμε; Ποιος είναι ο άγνωστος □ και σε τι μονάδα;',
          options: [
            { id: 'a', label: '□ = οι σφραγίδες του Πέτρου, σε σφραγίδες' },
            { id: 'b', label: '□ = οι σφραγίδες της Λίνας, σε σφραγίδες' },
            { id: 'c', label: '□ = τα αγάλματα, σε αγάλματα' },
          ],
          correctId: 'b',
          label: 'οι σφραγίδες της Λίνας',
          unit: 'σφραγίδες',
        },
        data: [
          { id: 'double', label: 'Ο Πέτρος έχει διπλάσιες από τη Λίνα', useful: true },
          { id: 'plus', label: 'Ο Σάββας έχει 3 περισσότερες από τη Λίνα', useful: true },
          { id: 'total', label: 'Όλοι μαζί έχουν 31 σφραγίδες', useful: true },
          { id: 'statues', label: 'Η αίθουσα έχει 14 αγάλματα', useful: false },
        ],
        plan: {
          question: 'Λίνα □, Πέτρος 2□, Σάββας □ + 3. Ποια εξίσωση ταιριάζει;',
          options: [
            { id: 'a', label: '□ + 2□ + □ + 3 = 31, δηλαδή 4□ + 3 = 31' },
            { id: 'b', label: '□ + 2 + 3 = 31' },
            { id: 'c', label: '2□ + 3 = 31' },
          ],
          correctId: 'a',
          likeTerms: {
            terms: [
              { label: 'Λίνα', coeff: 1 },
              { label: 'Πέτρος', coeff: 2 },
              { label: 'Σάββας', coeff: 1 },
            ],
            constant: 3,
            total: 31,
            support: 'full',
          },
        },
        solve: { question: 'Από το 4□ + 3 = 31, πόσες σφραγίδες έχει η Λίνα;', answer: 7, unit: 'σφραγίδες', decimals: 0 },
        check: {
          question: 'Έλεγχος: Λίνα 7, Πέτρος 14, Σάββας 10. Τι γίνεται;',
          options: [
            { id: 'a', label: '7 + 14 + 10 = 31 ✔️ Και ο Πέτρος έχει διπλάσιες, ο Σάββας 3 περισσότερες' },
            { id: 'b', label: '7 + 14 + 10 = 28, λείπουν 3' },
            { id: 'c', label: 'Ο Σάββας έχει διπλάσιες από τη Λίνα ✔️' },
          ],
          correctId: 'a',
        },
        hints: [
          'Γράψε πρώτα τον καθένα με το □: Λίνα □, Πέτρος 2□, Σάββας □ + 3.',
          'Τα ίδια κομμάτια μπαίνουν μαζί: □ + 2□ + □ = 4□. Η ζυγαριά λέει 4□ + 3 = 31.',
          'Βγάλε πρώτα το +3 από τις δύο πλευρές: 4□ = 28. Μετά μοίρασε στα 4.',
        ],
        recapKnow: 'Η Λίνα έχει 7 σφραγίδες. Το τρίτο ψηφίο του κωδικού είναι το 7.',
        recapSeek: 'Έχουμε και τα τρία ψηφία. Ώρα να ανοίξει η βιτρίνα!',
        evidence: 'Λίνα 7 σφραγίδες → τρίτο ψηφίο 7',
      },
    ],
    conclusion: {
      question: 'Βάλε τον κωδικό της βιτρίνας με τη σειρά των στοιχείων και τεκμηρίωσέ τον.',
      fields: [
        {
          key: 'd1',
          label: 'Πρώτο ψηφίο',
          options: [
            { id: '4', label: '4' },
            { id: '5', label: '5' },
            { id: '2', label: '2' },
          ],
          correctId: '4',
        },
        {
          key: 'd2',
          label: 'Δεύτερο ψηφίο',
          options: [
            { id: '3', label: '3' },
            { id: '4', label: '4' },
            { id: '12', label: '12' },
          ],
          correctId: '3',
        },
        {
          key: 'd3',
          label: 'Τρίτο ψηφίο',
          options: [
            { id: '7', label: '7' },
            { id: '14', label: '14' },
            { id: '3', label: '3' },
          ],
          correctId: '7',
        },
      ],
      evidenceOptions: [
        { id: 'e1', label: '45 καρτ ποστάλ στην αρχή → πρώτο ψηφίο 4' },
        { id: 'e2', label: 'Μία μπαταρία 3 € → δεύτερο ψηφίο 3' },
        { id: 'e3', label: 'Λίνα 7 σφραγίδες → τρίτο ψηφίο 7' },
        { id: 'e4', label: 'Το μουσείο έχει 6 παράθυρα → ψηφίο 6' },
      ],
      correctEvidenceIds: ['e1', 'e2', 'e3'],
      reveal: 'Κωδικός 437! Η βιτρίνα ανοίγει και το ασημένιο κλειδί λάμπει. Πρώτος φάκελος έκλεισε, ντετέκτιβ.',
    },
  },
  {
    id: 'case-002-lighthouse',
    number: 2,
    title: 'Ο θησαυρός του φάρου',
    setting: 'Φάρος σε μικρό νησί, σούρουπο',
    icon: '🗼',
    kind: 'treasure',
    intro: [
      { speaker: 'Φαροφύλακας', line: 'Ο παλιός χάρτης δείχνει θησαυρό, αλλά λείπουν οι οδηγίες. Μόνο αριθμοί!' },
      { speaker: 'Εσύ', line: 'Οι αριθμοί είναι τα στοιχεία μου. Θα τα λύσω ένα ένα.' },
    ],
    suspects: ['Μαρίνα', 'Γιάννης', 'Θοδωρής'],
    places: ['Προβλήτα', 'Σκάλα του φάρου', 'Αποθήκη λαδιού'],
    objects: ['Σχοινί', 'Κοχύλια', 'Χάρτες'],
    clues: [
      {
        id: 'lighthouse-boat',
        title: 'Το ταξίδι της βάρκας',
        category: 'time',
        symbol: '□',
        panel: { scene: '⛵', speaker: 'Μαρίνα', line: 'Η βάρκα έφυγε στις 16:35 και έφτασε στον φάρο στις 17:20.' },
        story: 'Η βάρκα έφυγε στις 16:35 και έφτασε στις 17:20. Στη βάρκα υπήρχαν 8 κουπιά. Πόσα λεπτά κράτησε το ταξίδι;',
        unknown: {
          question: 'Τι ψάχνουμε; Ποιος είναι ο άγνωστος □ και σε τι μονάδα;',
          options: [
            { id: 'a', label: '□ = η διάρκεια του ταξιδιού, σε λεπτά' },
            { id: 'b', label: '□ = η ώρα άφιξης, σε λεπτά' },
            { id: 'c', label: '□ = τα κουπιά, σε κουπιά' },
          ],
          correctId: 'a',
          label: 'η διάρκεια του ταξιδιού',
          unit: 'λεπτά',
        },
        data: [
          { id: 'start', label: 'Αναχώρηση 16:35', useful: true },
          { id: 'end', label: 'Άφιξη 17:20', useful: true },
          { id: 'oars', label: '8 κουπιά στη βάρκα', useful: false },
        ],
        plan: {
          question: 'Από τις 16:35 έως τις 17:20: ποιο σχέδιο ταιριάζει;',
          options: [
            { id: 'a', label: '16:35 → 17:00 είναι 25 λεπτά, 17:00 → 17:20 άλλα 20, σύνολο □ = 25 + 20' },
            { id: 'b', label: '□ = 20 − 35' },
            { id: 'c', label: '□ = 17 + 20' },
          ],
          correctId: 'a',
        },
        solve: { question: 'Πόσα λεπτά κράτησε το ταξίδι;', answer: 45, unit: 'λεπτά', decimals: 0 },
        check: {
          question: 'Έλεγχος: 16:35 και 45 λεπτά μετά, τι ώρα είναι;',
          options: [
            { id: 'a', label: '17:20 ✔️' },
            { id: 'b', label: '17:80 ✔️' },
            { id: 'c', label: '16:80 ✔️' },
          ],
          correctId: 'a',
        },
        hints: [
          'Σπάσε τον χρόνο στην ώρα: πρώτα μέχρι τις 17:00.',
          '16:35 → 17:00 είναι 25 λεπτά. Μετά μένουν 20 λεπτά.',
          'Άρα □ = 25 + 20 = 45 λεπτά.',
        ],
        recapKnow: 'Το ταξίδι κράτησε 45 λεπτά — ο χάρτης γράφει «45 βήματα από την προβλήτα».',
        recapSeek: 'Πού ακριβώς σκάβουμε; Το σχοινί θα δείξει.',
        evidence: 'Ταξίδι 45 λεπτών → 45 βήματα από την προβλήτα',
      },
      {
        id: 'lighthouse-rope',
        title: 'Το σχοινί που κόπηκε',
        category: 'measures',
        symbol: '□',
        panel: { scene: '🪢', speaker: 'Γιάννης', line: 'Είχα σχοινί 3,5 μέτρα και έκοψα 1,25 μέτρα για τη βάρκα.' },
        story: 'Ένα σχοινί ήταν 3,5 μέτρα. Κόπηκαν 1,25 μέτρα. Το σχοινί είχε 12 κόμπους. Πόσα μέτρα έμειναν;',
        unknown: {
          question: 'Τι ψάχνουμε; Ποιος είναι ο άγνωστος □ και σε τι μονάδα;',
          options: [
            { id: 'a', label: '□ = το σχοινί που έμεινε, σε μέτρα' },
            { id: 'b', label: '□ = το σχοινί που κόπηκε, σε μέτρα' },
            { id: 'c', label: '□ = οι κόμποι, σε κόμπους' },
          ],
          correctId: 'a',
          label: 'το σχοινί που έμεινε',
          unit: 'μέτρα',
        },
        data: [
          { id: 'whole', label: 'Το σχοινί ήταν 3,5 μέτρα', useful: true },
          { id: 'cut', label: 'Κόπηκαν 1,25 μέτρα', useful: true },
          { id: 'knots', label: 'Το σχοινί είχε 12 κόμπους', useful: false },
        ],
        plan: {
          question: 'Ποιο σχέδιο ταιριάζει με δεκαδικούς;',
          options: [
            { id: 'a', label: '□ = 3,5 − 1,25' },
            { id: 'b', label: '□ = 3,5 + 1,25' },
            { id: 'c', label: '□ = 1,25 − 3,5' },
          ],
          correctId: 'a',
        },
        solve: { question: 'Πόσα μέτρα σχοινί έμειναν;', answer: 2.25, unit: 'μέτρα', decimals: 2 },
        check: {
          question: 'Έλεγχος: 2,25 μέτρα που έμειναν και 1,25 που κόπηκαν, πόσο κάνουν μαζί;',
          options: [
            { id: 'a', label: '2,25 + 1,25 = 3,5 μέτρα ✔️' },
            { id: 'b', label: '2,25 + 1,25 = 3,25 μέτρα ✔️' },
            { id: 'c', label: '2,25 − 1,25 = 3,5 μέτρα ✔️' },
          ],
          correctId: 'a',
        },
        hints: [
          'Οι κόμποι δεν χρειάζονται. Μένει ό,τι δεν κόπηκε.',
          'Γράψε το 3,5 ως 3,50 για να ευθυγραμμίσεις τα δεκαδικά.',
          '□ = 3,50 − 1,25.',
        ],
        recapKnow: 'Έμειναν 2,25 μέτρα σχοινί — τόσο βαθιά είναι θαμμένο το κουτί, λέει ο χάρτης.',
        recapSeek: 'Τι περιέχει το κουτί; Τα κοχύλια ίσως δείξουν.',
        evidence: 'Σχοινί 2,25 μέτρα → βάθος θησαυρού',
      },
      {
        id: 'lighthouse-shells',
        title: 'Τα κοχύλια στα κουτιά',
        category: 'division',
        symbol: '□',
        panel: { scene: '🐚', speaker: 'Θοδωρής', line: 'Βρήκα 53 κοχύλια και τα βάζω σε κουτιά των 8.' },
        story: '53 κοχύλια μπαίνουν σε κουτιά που χωράνε 8 το καθένα. Στην παραλία υπήρχαν και 5 αστερίες. Πόσα κοχύλια θα περισσέψουν εκτός κουτιού;',
        unknown: {
          question: 'Τι ψάχνουμε; Ποιος είναι ο άγνωστος □ και σε τι μονάδα;',
          options: [
            { id: 'a', label: '□ = τα γεμάτα κουτιά, σε κουτιά' },
            { id: 'b', label: '□ = τα κοχύλια που περισσεύουν, σε κοχύλια' },
            { id: 'c', label: '□ = οι αστερίες, σε αστερίες' },
          ],
          correctId: 'b',
          label: 'τα κοχύλια που περισσεύουν',
          unit: 'κοχύλια',
        },
        data: [
          { id: 'shells', label: '53 κοχύλια', useful: true },
          { id: 'box', label: 'Κάθε κουτί χωράει 8', useful: true },
          { id: 'stars', label: '5 αστερίες στην παραλία', useful: false },
        ],
        plan: {
          question: 'Ατελής διαίρεση: ποιο σχέδιο ταιριάζει;',
          options: [
            { id: 'a', label: '53 ÷ 8 = 6 και υπόλοιπο □' },
            { id: 'b', label: '53 ÷ 8 = 7 ακριβώς' },
            { id: 'c', label: '□ = 53 − 8' },
          ],
          correctId: 'a',
        },
        solve: { question: 'Πόσα κοχύλια περισσεύουν;', answer: 5, unit: 'κοχύλια', decimals: 0 },
        check: {
          question: 'Έλεγχος: 6 κουτιά των 8 και 5 που περισσεύουν, πόσα κοχύλια είναι;',
          options: [
            { id: 'a', label: '6 × 8 + 5 = 53 ✔️' },
            { id: 'b', label: '6 × 8 + 5 = 48 ✔️' },
            { id: 'c', label: '6 + 8 + 5 = 53 ✔️' },
          ],
          correctId: 'a',
        },
        hints: [
          'Οι αστερίες είναι άσχετοι. Σκέψου πόσα ολόκληρα οκτάρια χωρούν στο 53.',
          '6 × 8 = 48. Πόσα μένουν από τα 53;',
          '□ = 53 − 48.',
        ],
        recapKnow: 'Περισσεύουν 5 κοχύλια — ο χάρτης δείχνει 5 πέτρες σε κύκλο.',
        recapSeek: 'Μένει να μάθουμε πόσο κοστίζει ο εξοπλισμός για το σκάψιμο.',
        evidence: 'Υπόλοιπο 5 κοχύλια → 5 πέτρες σε κύκλο',
      },
      {
        id: 'lighthouse-maps',
        title: 'Χάρτες και πυξίδα',
        category: 'compound',
        symbol: '□',
        panel: { scene: '🧭', speaker: 'Μαρίνα', line: 'Χρειαζόμαστε 5 χάρτες των 4 € και μία πυξίδα των 13 €.' },
        story: '5 χάρτες κοστίζουν 4 € ο καθένας και μία πυξίδα κοστίζει 13 €. Το κατάστημα κλείνει στις 21:00. Πόσα € θα πληρώσουμε συνολικά;',
        unknown: {
          question: 'Τι ψάχνουμε; Ποιος είναι ο άγνωστος □ και σε τι μονάδα;',
          options: [
            { id: 'a', label: '□ = το συνολικό κόστος, σε €' },
            { id: 'b', label: '□ = η τιμή του ενός χάρτη, σε €' },
            { id: 'c', label: '□ = η ώρα που κλείνει το κατάστημα, σε €' },
          ],
          correctId: 'a',
          label: 'το συνολικό κόστος',
          unit: '€',
        },
        data: [
          { id: 'maps', label: '5 χάρτες των 4 €', useful: true },
          { id: 'compass', label: 'Πυξίδα 13 €', useful: true },
          { id: 'close', label: 'Το κατάστημα κλείνει στις 21:00', useful: false },
        ],
        plan: {
          question: 'Σύνθετο πρόβλημα, δύο βήματα. Ποιο σχέδιο ταιριάζει;',
          options: [
            { id: 'a', label: 'Πρώτα 5 × 4 = 20, μετά □ = 20 + 13' },
            { id: 'b', label: '□ = 5 + 4 + 13' },
            { id: 'c', label: '□ = 13 − 5 × 4' },
          ],
          correctId: 'a',
        },
        solve: { question: 'Πόσα € θα πληρώσουμε συνολικά;', answer: 33, unit: '€', decimals: 0 },
        check: {
          question: 'Έλεγχος: χάρτες 20 € και πυξίδα 13 €. Το σύνολο 33 € βγάζει νόημα;',
          options: [
            { id: 'a', label: 'Ναι, 20 + 13 = 33 και είναι περισσότερο από την πυξίδα μόνη της ✔️' },
            { id: 'b', label: 'Όχι, έπρεπε να είναι λιγότερο από 13 €' },
            { id: 'c', label: 'Ναι, γιατί 5 + 4 + 13 = 33 ✔️' },
          ],
          correctId: 'a',
        },
        hints: [
          'Η ώρα κλεισίματος δεν χρειάζεται. Πρώτα βρες πόσο κάνουν όλοι οι χάρτες μαζί.',
          '5 × 4 = 20 € για τους χάρτες. Μετά πρόσθεσε την πυξίδα.',
          '□ = 20 + 13.',
        ],
        recapKnow: 'Ο εξοπλισμός κοστίζει 33 € — ακριβώς όσο είχε το ταμείο του φάρου.',
        recapSeek: 'Όλα τα στοιχεία δείχνουν στο ίδιο σημείο. Ώρα για συμπέρασμα!',
        evidence: 'Εξοπλισμός 33 € → το ταμείο του φάρου αρκεί',
      },
    ],
    conclusion: {
      question: 'Πού είναι θαμμένος ο θησαυρός και πόσο βαθιά;',
      fields: [
        {
          key: 'where',
          label: 'Πού σκάβουμε;',
          options: [
            { id: 'a', label: '45 βήματα από την προβλήτα, στις 5 πέτρες σε κύκλο' },
            { id: 'b', label: 'Στην αποθήκη λαδιού, κάτω από τα κουπιά' },
            { id: 'c', label: 'Στην κορυφή του φάρου' },
          ],
          correctId: 'a',
        },
        {
          key: 'depth',
          label: 'Πόσο βαθιά;',
          options: [
            { id: 'a', label: '2,25 μέτρα' },
            { id: 'b', label: '3,5 μέτρα' },
            { id: 'c', label: '45 μέτρα' },
          ],
          correctId: 'a',
        },
      ],
      evidenceOptions: [
        { id: 'e1', label: 'Ταξίδι 45 λεπτών → 45 βήματα από την προβλήτα' },
        { id: 'e2', label: 'Σχοινί 2,25 μέτρα → βάθος θησαυρού' },
        { id: 'e3', label: 'Υπόλοιπο 5 κοχύλια → 5 πέτρες σε κύκλο' },
        { id: 'e4', label: 'Στη βάρκα υπήρχαν 8 κουπιά' },
      ],
      correctEvidenceIds: ['e1', 'e2', 'e3'],
      reveal: 'Στις 5 πέτρες, 2,25 μέτρα βαθιά, το φτυάρι χτυπά ξύλο: παλιά νομίσματα και ένα χρυσό κλειδί φάρου. Ο θησαυρός βρέθηκε!',
    },
  },
  {
    id: 'case-003-theatre',
    number: 3,
    title: 'Το μυστήριο του θεάτρου',
    setting: 'Παλιό θέατρο, μετά την παράσταση',
    icon: '🎭',
    kind: 'murder',
    intro: [
      { speaker: 'Αστυνομικός', line: 'Ο σκηνοθέτης βρέθηκε χωρίς τις αισθήσεις του στο γραφείο του. Κανείς δεν είδε τίποτα.' },
      { speaker: 'Εσύ', line: 'Τα μαθηματικά θα μιλήσουν: ώρες, αποδείξεις και αντικείμενα σκηνής.' },
    ],
    suspects: ['Άννα η ηθοποιός', 'Μπεν ο τεχνικός', 'Κάρα η ενδυματολόγος'],
    places: ['Σκηνή', 'Καμαρίνι', 'Γραφείο σκηνοθέτη'],
    objects: ['Φανάρι σκηνής', 'Σημειωματάριο', 'Μάσκα'],
    clues: [
      {
        id: 'theatre-time',
        title: 'Η ώρα της πρόβας',
        category: 'time',
        symbol: '□',
        panel: { scene: '🎭', speaker: 'Άννα', line: 'Η πρόβα τελείωσε στις 20:15. Εγώ έφυγα 35 λεπτά νωρίτερα.' },
        story: 'Η πρόβα τελείωσε στις 20:15. Η Άννα έφυγε 35 λεπτά πριν τελειώσει. Στο θέατρο υπάρχουν 120 καθίσματα. Τι ώρα έφυγε η Άννα; Δώσε την απάντηση σε λεπτά μετά τις 19:00.',
        unknown: {
          question: 'Τι ψάχνουμε; Ποιος είναι ο άγνωστος □ και σε τι μονάδα;',
          options: [
            { id: 'a', label: '□ = τα λεπτά μετά τις 19:00 που έφυγε η Άννα, σε λεπτά' },
            { id: 'b', label: '□ = η διάρκεια της πρόβας, σε λεπτά' },
            { id: 'c', label: '□ = τα καθίσματα, σε καθίσματα' },
          ],
          correctId: 'a',
          label: 'τα λεπτά μετά τις 19:00 που έφυγε η Άννα',
          unit: 'λεπτά',
        },
        data: [
          { id: 'end', label: 'Η πρόβα τελείωσε 20:15', useful: true },
          { id: 'before', label: 'Η Άννα έφυγε 35 λεπτά νωρίτερα', useful: true },
          { id: 'seats', label: '120 καθίσματα στο θέατρο', useful: false },
        ],
        plan: {
          question: '20:15 είναι 75 λεπτά μετά τις 19:00. Ποιο σχέδιο ταιριάζει;',
          options: [
            { id: 'a', label: '□ = 75 − 35' },
            { id: 'b', label: '□ = 75 + 35' },
            { id: 'c', label: '□ = 15 + 35' },
          ],
          correctId: 'a',
        },
        solve: { question: 'Πόσα λεπτά μετά τις 19:00 έφυγε η Άννα;', answer: 40, unit: 'λεπτά', decimals: 0 },
        check: {
          question: 'Έλεγχος: 40 λεπτά μετά τις 19:00 είναι 19:40. Από τις 19:40 έως τις 20:15 πόσα λεπτά είναι;',
          options: [
            { id: 'a', label: '35 λεπτά ✔️ Ακριβώς όσο είπε η Άννα' },
            { id: 'b', label: '75 λεπτά ✔️' },
            { id: 'c', label: '15 λεπτά ✔️' },
          ],
          correctId: 'a',
        },
        hints: [
          'Τα καθίσματα είναι άσχετα. Πήγαινε πίσω στον χρόνο από τις 20:15.',
          '20:15 μείον 15 λεπτά = 20:00. Μένουν άλλα 20 λεπτά πίσω.',
          '□ = 75 − 35, δηλαδή έφυγε στις 19:40.',
        ],
        recapKnow: 'Η Άννα έφυγε στις 19:40, πριν συμβεί το κακό στις 20:00. Έχει άλιμπι.',
        recapSeek: 'Μένουν ο Μπεν και η Κάρα. Η απόδειξη του ταμείου θα μιλήσει.',
        evidence: 'Άννα έφυγε 19:40 → έχει άλιμπι',
      },
      {
        id: 'theatre-receipt',
        title: 'Η απόδειξη με τα ρέστα',
        category: 'decimalsMoney',
        symbol: '□',
        panel: { scene: '🧾', speaker: 'Ταμίας', line: 'Κάποιος αγόρασε εισιτήριο 12,50 €, έδωσε 20 € και ξέχασε τα ρέστα του!' },
        story: 'Ένα εισιτήριο κοστίζει 12,50 €. Ο αγοραστής έδωσε 20 €. Το πρόγραμμα της παράστασης έχει 24 σελίδες. Πόσα € ρέστα ξέχασε;',
        unknown: {
          question: 'Τι ψάχνουμε; Ποιος είναι ο άγνωστος □ και σε τι μονάδα;',
          options: [
            { id: 'a', label: '□ = τα ρέστα, σε €' },
            { id: 'b', label: '□ = η τιμή του εισιτηρίου, σε €' },
            { id: 'c', label: '□ = οι σελίδες του προγράμματος, σε σελίδες' },
          ],
          correctId: 'a',
          label: 'τα ρέστα',
          unit: '€',
        },
        data: [
          { id: 'price', label: 'Εισιτήριο 12,50 €', useful: true },
          { id: 'paid', label: 'Έδωσε 20 €', useful: true },
          { id: 'pages', label: 'Το πρόγραμμα έχει 24 σελίδες', useful: false },
        ],
        plan: {
          question: 'Ποιο σχέδιο ταιριάζει;',
          options: [
            { id: 'a', label: '□ = 20 − 12,50' },
            { id: 'b', label: '□ = 20 + 12,50' },
            { id: 'c', label: '□ = 12,50 − 20' },
          ],
          correctId: 'a',
        },
        solve: { question: 'Πόσα € είναι τα ρέστα;', answer: 7.5, unit: '€', decimals: 2 },
        check: {
          question: 'Έλεγχος: εισιτήριο 12,50 € και ρέστα 7,50 €, πόσο κάνουν μαζί;',
          options: [
            { id: 'a', label: '12,50 + 7,50 = 20 € ✔️' },
            { id: 'b', label: '12,50 + 7,50 = 19 € ✔️' },
            { id: 'c', label: '12,50 − 7,50 = 20 € ✔️' },
          ],
          correctId: 'a',
        },
        hints: [
          'Οι σελίδες είναι άσχετες. Ρέστα = ό,τι έδωσε μείον ό,τι κόστισε.',
          'Από 12,50 έως 13 είναι 0,50. Από 13 έως 20 είναι 7.',
          '□ = 20 − 12,50 = 7,50.',
        ],
        recapKnow: 'Τα ξεχασμένα ρέστα είναι 7,50 € — βρέθηκαν στην τσέπη της μάσκας που φορούσε η Κάρα.',
        recapSeek: 'Η Κάρα ήταν κοντά στη σκηνή. Τι δείχνει το σχοινί της αυλαίας;',
        evidence: 'Ρέστα 7,50 € στην τσέπη της μάσκας της Κάρας',
      },
      {
        id: 'theatre-perimeter',
        title: 'Το σχοινί γύρω από τη σκηνή',
        category: 'geometry',
        symbol: '□',
        panel: { scene: '🎪', speaker: 'Μπεν', line: 'Έβαλα σχοινί γύρω από την ορθογώνια σκηνή: 9 μέτρα μήκος, 6 μέτρα πλάτος.' },
        story: 'Η σκηνή είναι ορθογώνιο με μήκος 9 μέτρα και πλάτος 6 μέτρα. Η αυλαία είναι κόκκινη. Πόσα μέτρα σχοινί χρειάστηκαν για να την περιτριγυρίσει ακριβώς μία φορά;',
        unknown: {
          question: 'Τι ψάχνουμε; Ποιος είναι ο άγνωστος □ και σε τι μονάδα;',
          options: [
            { id: 'a', label: '□ = η περίμετρος της σκηνής, σε μέτρα' },
            { id: 'b', label: '□ = το εμβαδόν της σκηνής, σε μέτρα' },
            { id: 'c', label: '□ = το μήκος της αυλαίας, σε μέτρα' },
          ],
          correctId: 'a',
          label: 'η περίμετρος της σκηνής',
          unit: 'μέτρα',
        },
        data: [
          { id: 'length', label: 'Μήκος 9 μέτρα', useful: true },
          { id: 'width', label: 'Πλάτος 6 μέτρα', useful: true },
          { id: 'curtain', label: 'Η αυλαία είναι κόκκινη', useful: false },
        ],
        plan: {
          question: 'Περίμετρος ορθογωνίου: ποιο σχέδιο ταιριάζει;',
          options: [
            { id: 'a', label: '□ = 9 + 6 + 9 + 6' },
            { id: 'b', label: '□ = 9 × 6' },
            { id: 'c', label: '□ = 9 + 6' },
          ],
          correctId: 'a',
        },
        solve: { question: 'Πόσα μέτρα είναι η περίμετρος;', answer: 30, unit: 'μέτρα', decimals: 0 },
        check: {
          question: 'Έλεγχος: το σχοινί που βρέθηκε κομμένο είναι 30 μέτρα. Ταιριάζει με τη σκηνή;',
          options: [
            { id: 'a', label: 'Ναι, ακριβώς μία φορά γύρω από τη σκηνή ✔️' },
            { id: 'b', label: 'Όχι, θα χρειαζόταν 54 μέτρα' },
            { id: 'c', label: 'Όχι, θα χρειαζόταν 15 μέτρα' },
          ],
          correctId: 'a',
        },
        hints: [
          'Το χρώμα της αυλαίας είναι άσχετο. Περίμετρος = γύρω γύρω.',
          'Δύο μήκη και δύο πλάτη: 9 + 6 + 9 + 6.',
          '□ = 2 × (9 + 6) = 2 × 15.',
        ],
        recapKnow: 'Το κομμένο σχοινί των 30 μέτρων ταιριάζει ακριβώς στη σκηνή — κόπηκε εκεί, όχι στο γραφείο.',
        recapSeek: 'Ποιος ήταν στη σκηνή; Τα προγράμματα ίσως δείξουν.',
        evidence: 'Σχοινί 30 μέτρων = περίμετρος σκηνής',
      },
      {
        id: 'theatre-programmes',
        title: 'Τα προγράμματα της παράστασης',
        category: 'unitRate',
        symbol: '□',
        panel: { scene: '📖', speaker: 'Κάρα', line: 'Πούλησα 6 προγράμματα και μάζεψα 18 €.' },
        story: '6 ίδια προγράμματα πωλήθηκαν συνολικά 18 €. Κάθε πρόγραμμα έχει 24 σελίδες. Πόσο κοστίζει το ένα πρόγραμμα;',
        unknown: {
          question: 'Τι ψάχνουμε; Ποιος είναι ο άγνωστος □ και σε τι μονάδα;',
          options: [
            { id: 'a', label: '□ = η τιμή του ενός προγράμματος, σε €' },
            { id: 'b', label: '□ = η τιμή και των 6, σε €' },
            { id: 'c', label: '□ = οι σελίδες, σε σελίδες' },
          ],
          correctId: 'a',
          label: 'η τιμή του ενός προγράμματος',
          unit: '€',
        },
        data: [
          { id: 'count', label: '6 ίδια προγράμματα', useful: true },
          { id: 'total', label: 'Συνολικά 18 €', useful: true },
          { id: 'pages', label: '24 σελίδες το καθένα', useful: false },
        ],
        plan: {
          question: 'Αναγωγή στη μονάδα: ποιο σχέδιο ταιριάζει;',
          options: [
            { id: 'a', label: '□ = 18 ÷ 6' },
            { id: 'b', label: '□ = 18 × 6' },
            { id: 'c', label: '□ = 18 − 6' },
          ],
          correctId: 'a',
        },
        solve: { question: 'Πόσο κοστίζει το ένα πρόγραμμα;', answer: 3, unit: '€', decimals: 0 },
        check: {
          question: 'Έλεγχος: 6 προγράμματα των 3 €, πόσο κάνουν;',
          options: [
            { id: 'a', label: '6 × 3 = 18 € ✔️' },
            { id: 'b', label: '6 + 3 = 18 € ✔️' },
            { id: 'c', label: '18 ÷ 3 = 18 € ✔️' },
          ],
          correctId: 'a',
        },
        hints: [
          'Οι σελίδες είναι άσχετες. Ίδια προγράμματα, ίδια τιμή.',
          'Μοίρασε τα 18 € ίσα στα 6 προγράμματα.',
          '□ = 18 ÷ 6.',
        ],
        recapKnow: 'Το πρόγραμμα κοστίζει 3 €. Η Κάρα είχε δηλώσει 2 € — τα 6 € διαφορά λείπουν από το ταμείο.',
        recapSeek: 'Μένει το σημειωματάριο με τα αντικείμενα σκηνής.',
        evidence: 'Πρόγραμμα 3 €, όχι 2 € όπως δήλωσε η Κάρα',
      },
      {
        id: 'theatre-props',
        title: 'Τα αντικείμενα σκηνής',
        category: 'equation',
        symbol: '□',
        panel: { scene: '🗒️', speaker: 'Αστυνομικός', line: 'Το σημειωματάριο γράφει πόσα αντικείμενα μάζεψε ο καθένας μετά την παράσταση.' },
        story: 'Η Άννα μάζεψε □ αντικείμενα, ο Μπεν διπλάσια από την Άννα και η Κάρα 2 περισσότερα από την Άννα. Όλοι μαζί μάζεψαν 26 αντικείμενα. Στο θέατρο δουλεύουν 9 άτομα.',
        unknown: {
          question: 'Τι ψάχνουμε; Ποιος είναι ο άγνωστος □ και σε τι μονάδα;',
          options: [
            { id: 'a', label: '□ = τα αντικείμενα της Άννας, σε αντικείμενα' },
            { id: 'b', label: '□ = τα αντικείμενα του Μπεν, σε αντικείμενα' },
            { id: 'c', label: '□ = τα άτομα του θεάτρου, σε άτομα' },
          ],
          correctId: 'a',
          label: 'τα αντικείμενα της Άννας',
          unit: 'αντικείμενα',
        },
        data: [
          { id: 'double', label: 'Ο Μπεν μάζεψε διπλάσια από την Άννα', useful: true },
          { id: 'plus', label: 'Η Κάρα μάζεψε 2 περισσότερα από την Άννα', useful: true },
          { id: 'total', label: 'Όλοι μαζί 26 αντικείμενα', useful: true },
          { id: 'staff', label: 'Στο θέατρο δουλεύουν 9 άτομα', useful: false },
        ],
        plan: {
          question: 'Άννα □, Μπεν 2□, Κάρα □ + 2. Ποια εξίσωση ταιριάζει;',
          options: [
            { id: 'a', label: '□ + 2□ + □ + 2 = 26, δηλαδή 4□ + 2 = 26' },
            { id: 'b', label: '□ + 2 + 2 = 26' },
            { id: 'c', label: '2□ + 2 = 26' },
          ],
          correctId: 'a',
          likeTerms: {
            terms: [
              { label: 'Άννα', coeff: 1 },
              { label: 'Μπεν', coeff: 2 },
              { label: 'Κάρα', coeff: 1 },
            ],
            constant: 2,
            total: 26,
            support: 'partial',
          },
        },
        solve: { question: 'Από το 4□ + 2 = 26, πόσα αντικείμενα μάζεψε η Άννα;', answer: 6, unit: 'αντικείμενα', decimals: 0 },
        check: {
          question: 'Έλεγχος: Άννα 6, Μπεν 12, Κάρα 8. Τι γίνεται;',
          options: [
            { id: 'a', label: '6 + 12 + 8 = 26 ✔️' },
            { id: 'b', label: '6 + 12 + 8 = 24, λείπουν 2' },
            { id: 'c', label: 'Η Κάρα μάζεψε διπλάσια από την Άννα ✔️' },
          ],
          correctId: 'a',
        },
        hints: [
          'Γράψε τον καθένα με το □, όπως στον προηγούμενο φάκελο.',
          'Ίδια κομμάτια μαζί: □ + 2□ + □ = 4□, άρα 4□ + 2 = 26.',
          'Βγάλε το +2: 4□ = 24. Μοίρασε στα 4.',
        ],
        recapKnow: 'Άννα 6, Μπεν 12, Κάρα 8 αντικείμενα. Το φανάρι σκηνής λείπει από τη λίστα της Κάρας — το κρατούσε εκείνη.',
        recapSeek: 'Όλα δείχνουν ένα πρόσωπο. Ώρα για συμπέρασμα!',
        evidence: 'Κάρα 8 αντικείμενα, το φανάρι λείπει από τη λίστα της',
      },
    ],
    conclusion: {
      question: 'Ποιος το έκανε, πού βρισκόταν και τι κρατούσε;',
      fields: [
        {
          key: 'who',
          label: 'Ποιος;',
          options: [
            { id: 'anna', label: 'Άννα η ηθοποιός' },
            { id: 'ben', label: 'Μπεν ο τεχνικός' },
            { id: 'kara', label: 'Κάρα η ενδυματολόγος' },
          ],
          correctId: 'kara',
        },
        {
          key: 'where',
          label: 'Πού;',
          options: [
            { id: 'stage', label: 'Σκηνή' },
            { id: 'dressing', label: 'Καμαρίνι' },
            { id: 'office', label: 'Γραφείο σκηνοθέτη' },
          ],
          correctId: 'stage',
        },
        {
          key: 'what',
          label: 'Τι κρατούσε;',
          options: [
            { id: 'lantern', label: 'Φανάρι σκηνής' },
            { id: 'notebook', label: 'Σημειωματάριο' },
            { id: 'mask', label: 'Μάσκα' },
          ],
          correctId: 'lantern',
        },
      ],
      evidenceOptions: [
        { id: 'e1', label: 'Άννα έφυγε 19:40 → έχει άλιμπι' },
        { id: 'e2', label: 'Ρέστα 7,50 € στην τσέπη της μάσκας της Κάρας' },
        { id: 'e3', label: 'Σχοινί 30 μέτρων = περίμετρος σκηνής' },
        { id: 'e4', label: 'Πρόγραμμα 3 €, όχι 2 € όπως δήλωσε η Κάρα' },
        { id: 'e5', label: 'Στο θέατρο υπάρχουν 120 καθίσματα' },
      ],
      correctEvidenceIds: ['e1', 'e2', 'e3', 'e4'],
      reveal: 'Ήταν η Κάρα, στη σκηνή, με το φανάρι σκηνής. Τα ρέστα, το σχοινί και τα προγράμματα την πρόδωσαν. Ο σκηνοθέτης συνέρχεται και η υπόθεση κλείνει.',
    },
  },
  {
    id: 'case-004-archive',
    number: 4,
    title: 'Ο κωδικός του αρχείου',
    setting: 'Δημοτικό αρχείο, υπόγειο με χάρτες',
    icon: '🗄️',
    kind: 'code',
    intro: [
      { speaker: 'Αρχειοφύλακας', line: 'Το χρηματοκιβώτιο με τους παλιούς χάρτες θέλει κωδικό πέντε ψηφίων.' },
      { speaker: 'Εσύ', line: 'Κάθε στοιχείο κρύβει ένα ψηφίο. Ας τα ξετυλίξουμε.' },
    ],
    suspects: ['Νίκος', 'Ελένη', 'Παύλος'],
    places: ['Αναγνωστήριο', 'Υπόγειο', 'Κήπος αρχείου'],
    objects: ['Χάρτης', 'Κλειδί', 'Φακός'],
    clues: [
      {
        id: 'archive-visitors',
        title: 'Οι επισκέπτες του έτους',
        category: 'numbers',
        symbol: '□',
        panel: { scene: '🗄️', speaker: 'Ελένη', line: 'Φέτος είχαμε 248.350 επισκέπτες, πέρυσι 231.900.' },
        story: 'Φέτος το αρχείο δέχτηκε 248.350 επισκέπτες και πέρυσι 231.900. Το αρχείο έχει 46 ράφια. Πόσοι περισσότεροι επισκέπτες ήρθαν φέτος;',
        unknown: {
          question: 'Τι ψάχνουμε; Ποιος είναι ο άγνωστος □ και σε τι μονάδα;',
          options: [
            { id: 'a', label: '□ = η διαφορά επισκεπτών, σε επισκέπτες' },
            { id: 'b', label: '□ = οι επισκέπτες και των δύο ετών, σε επισκέπτες' },
            { id: 'c', label: '□ = τα ράφια, σε ράφια' },
          ],
          correctId: 'a',
          label: 'η διαφορά επισκεπτών',
          unit: 'επισκέπτες',
        },
        data: [
          { id: 'this', label: 'Φέτος 248.350 επισκέπτες', useful: true },
          { id: 'last', label: 'Πέρυσι 231.900 επισκέπτες', useful: true },
          { id: 'shelves', label: '46 ράφια στο αρχείο', useful: false },
        ],
        plan: {
          question: 'Ποιο σχέδιο ταιριάζει;',
          options: [
            { id: 'a', label: '□ = 248.350 − 231.900' },
            { id: 'b', label: '□ = 248.350 + 231.900' },
            { id: 'c', label: '□ = 231.900 − 248.350' },
          ],
          correctId: 'a',
        },
        solve: { question: 'Πόσοι περισσότεροι επισκέπτες ήρθαν φέτος;', answer: 16450, unit: 'επισκέπτες', decimals: 0 },
        check: {
          question: 'Έλεγχος με εκτίμηση: 248.350 − 231.900 είναι περίπου…',
          options: [
            { id: 'a', label: 'Περίπου 16.000–17.000, άρα το 16.450 βγάζει νόημα ✔️' },
            { id: 'b', label: 'Περίπου 480.000, άρα το 16.450 είναι λάθος' },
            { id: 'c', label: 'Περίπου 1.600, άρα λείπει ένα μηδενικό' },
          ],
          correctId: 'a',
        },
        hints: [
          'Τα ράφια είναι άσχετα. Διαφορά σημαίνει αφαίρεση.',
          '248.350 − 231.900: αφαίρεσε πρώτα τις χιλιάδες, μετά τα υπόλοιπα.',
          '248.350 − 231.000 = 17.350, μετά − 900.',
        ],
        recapKnow: 'Η διαφορά είναι 16.450 επισκέπτες. Πρώτο ψηφίο του κωδικού: 1.',
        recapSeek: 'Ο κήπος του αρχείου κρύβει το επόμενο ψηφίο.',
        evidence: 'Διαφορά 16.450 επισκεπτών → ψηφίο 1',
      },
      {
        id: 'archive-garden',
        title: 'Ο κήπος του αρχείου',
        category: 'geometry',
        symbol: '□',
        panel: { scene: '🌿', speaker: 'Νίκος', line: 'Ο ορθογώνιος κήπος είναι 14 μέτρα επί 9 μέτρα.' },
        story: 'Ο κήπος του αρχείου είναι ορθογώνιο 14 μέτρα × 9 μέτρα. Στον κήπο υπάρχουν 7 παγκάκια. Πόσα τετραγωνικά μέτρα είναι το εμβαδόν του;',
        unknown: {
          question: 'Τι ψάχνουμε; Ποιος είναι ο άγνωστος □ και σε τι μονάδα;',
          options: [
            { id: 'a', label: '□ = το εμβαδόν του κήπου, σε τ.μ.' },
            { id: 'b', label: '□ = η περίμετρος του κήπου, σε τ.μ.' },
            { id: 'c', label: '□ = τα παγκάκια, σε παγκάκια' },
          ],
          correctId: 'a',
          label: 'το εμβαδόν του κήπου',
          unit: 'τ.μ.',
        },
        data: [
          { id: 'length', label: 'Μήκος 14 μέτρα', useful: true },
          { id: 'width', label: 'Πλάτος 9 μέτρα', useful: true },
          { id: 'benches', label: '7 παγκάκια στον κήπο', useful: false },
        ],
        plan: {
          question: 'Εμβαδόν ορθογωνίου: ποιο σχέδιο ταιριάζει;',
          options: [
            { id: 'a', label: '□ = 14 × 9' },
            { id: 'b', label: '□ = 14 + 9 + 14 + 9' },
            { id: 'c', label: '□ = 14 + 9' },
          ],
          correctId: 'a',
        },
        solve: { question: 'Πόσα τ.μ. είναι το εμβαδόν;', answer: 126, unit: 'τ.μ.', decimals: 0 },
        check: {
          question: 'Έλεγχος: 14 × 9. Ποια ανάλυση είναι σωστή;',
          options: [
            { id: 'a', label: '10 × 9 + 4 × 9 = 90 + 36 = 126 ✔️' },
            { id: 'b', label: '10 × 9 + 4 = 94 ✔️' },
            { id: 'c', label: '14 × 9 = 14 + 9 + 14 + 9 = 46 ✔️' },
          ],
          correctId: 'a',
        },
        hints: [
          'Τα παγκάκια είναι άσχετα. Εμβαδόν = επιφάνεια, όχι γύρω γύρω.',
          'Σκέψου 14 σειρές των 9 τετραγώνων.',
          '□ = 14 × 9 = 10 × 9 + 4 × 9.',
        ],
        recapKnow: 'Το εμβαδόν είναι 126 τ.μ. Δεύτερο ψηφίο του κωδικού: 2.',
        recapSeek: 'Μια ακολουθία αριθμών στον τοίχο περιμένει.',
        evidence: 'Εμβαδόν 126 τ.μ. → ψηφίο 2',
      },
      {
        id: 'archive-pattern',
        title: 'Η ακολουθία στον τοίχο',
        category: 'patterns',
        symbol: '□',
        panel: { scene: '🔢', speaker: 'Παύλος', line: 'Στον τοίχο γράφει: 5, 9, 17, 33, □ …' },
        story: 'Στον τοίχο του υπογείου γράφει η ακολουθία 5, 9, 17, 33, □. Δίπλα υπάρχουν 3 φακοί. Ποιος αριθμός ακολουθεί;',
        unknown: {
          question: 'Τι ψάχνουμε; Ποιος είναι ο άγνωστος □ και σε τι μονάδα;',
          options: [
            { id: 'a', label: '□ = ο επόμενος αριθμός της ακολουθίας, σε μονάδες' },
            { id: 'b', label: '□ = οι φακοί, σε φακούς' },
            { id: 'c', label: '□ = το άθροισμα όλων, σε μονάδες' },
          ],
          correctId: 'a',
          label: 'ο επόμενος αριθμός',
          unit: 'μονάδες',
        },
        data: [
          { id: 'seq', label: 'Ακολουθία 5, 9, 17, 33', useful: true },
          { id: 'diffs', label: 'Οι διαφορές είναι +4, +8, +16', useful: true },
          { id: 'torches', label: '3 φακοί δίπλα', useful: false },
        ],
        plan: {
          question: 'Οι διαφορές είναι +4, +8, +16. Ποιο σχέδιο ταιριάζει;',
          options: [
            { id: 'a', label: 'Η διαφορά διπλασιάζεται: επόμενη +32, άρα □ = 33 + 32' },
            { id: 'b', label: 'Η διαφορά μένει +16, άρα □ = 33 + 16' },
            { id: 'c', label: '□ = 33 + 4' },
          ],
          correctId: 'a',
        },
        solve: { question: 'Ποιος είναι ο επόμενος αριθμός;', answer: 65, unit: 'μονάδες', decimals: 0 },
        check: {
          question: 'Έλεγχος: 5, 9, 17, 33, 65. Τι παρατηρείς;',
          options: [
            { id: 'a', label: 'Κάθε αριθμός είναι διπλάσιος του προηγούμενου μείον 1 ✔️' },
            { id: 'b', label: 'Κάθε αριθμός μεγαλώνει κατά 4 ✔️' },
            { id: 'c', label: 'Όλοι είναι ζυγοί ✔️' },
          ],
          correctId: 'a',
        },
        hints: [
          'Οι φακοί είναι άσχετοι. Κοίτα πόσο μεγαλώνει κάθε φορά.',
          '+4, μετά +8, μετά +16. Η αύξηση διπλασιάζεται.',
          'Επόμενη αύξηση +32: □ = 33 + 32.',
        ],
        recapKnow: 'Ο επόμενος αριθμός είναι 65. Τρίτο ψηφίο του κωδικού: 6.',
        recapSeek: 'Τα κουτιά με τους χάρτες κρύβουν το τέταρτο ψηφίο.',
        evidence: 'Ακολουθία …65 → ψηφίο 6',
      },
      {
        id: 'archive-boxes',
        title: 'Τα κουτιά με τους χάρτες',
        category: 'compound',
        symbol: '□',
        panel: { scene: '📦', speaker: 'Ελένη', line: 'Έχουμε 7 κουτιά με 24 χάρτες το καθένα, και άλλους 18 χάρτες στο τραπέζι.' },
        story: '7 κουτιά έχουν 24 χάρτες το καθένα και στο τραπέζι υπάρχουν άλλοι 18 χάρτες. Το αναγνωστήριο έχει 15 τραπέζια. Πόσοι χάρτες υπάρχουν συνολικά;',
        unknown: {
          question: 'Τι ψάχνουμε; Ποιος είναι ο άγνωστος □ και σε τι μονάδα;',
          options: [
            { id: 'a', label: '□ = όλοι οι χάρτες μαζί, σε χάρτες' },
            { id: 'b', label: '□ = οι χάρτες του ενός κουτιού, σε χάρτες' },
            { id: 'c', label: '□ = τα τραπέζια, σε τραπέζια' },
          ],
          correctId: 'a',
          label: 'όλοι οι χάρτες μαζί',
          unit: 'χάρτες',
        },
        data: [
          { id: 'boxes', label: '7 κουτιά των 24 χαρτών', useful: true },
          { id: 'table', label: '18 χάρτες στο τραπέζι', useful: true },
          { id: 'tables', label: '15 τραπέζια στο αναγνωστήριο', useful: false },
        ],
        plan: {
          question: 'Σύνθετο πρόβλημα: ποιο σχέδιο ταιριάζει;',
          options: [
            { id: 'a', label: 'Πρώτα 7 × 24 = 168, μετά □ = 168 + 18' },
            { id: 'b', label: '□ = 7 + 24 + 18' },
            { id: 'c', label: '□ = 24 × 18 + 7' },
          ],
          correctId: 'a',
        },
        solve: { question: 'Πόσοι χάρτες υπάρχουν συνολικά;', answer: 186, unit: 'χάρτες', decimals: 0 },
        check: {
          question: 'Έλεγχος: 168 χάρτες στα κουτιά και 18 στο τραπέζι. Το 186 βγάζει νόημα;',
          options: [
            { id: 'a', label: 'Ναι, 168 + 18 = 186 ✔️' },
            { id: 'b', label: 'Όχι, έπρεπε να είναι 49' },
            { id: 'c', label: 'Ναι, γιατί 7 + 24 + 18 = 186 ✔️' },
          ],
          correctId: 'a',
        },
        hints: [
          'Τα τραπέζια είναι άσχετα. Πρώτα οι χάρτες στα κουτιά.',
          '7 × 24 = 7 × 20 + 7 × 4 = 140 + 28 = 168.',
          '□ = 168 + 18.',
        ],
        recapKnow: 'Συνολικά 186 χάρτες. Τέταρτο ψηφίο του κωδικού: 8.',
        recapSeek: 'Μένει ένα ψηφίο: η αντίστροφη σκέψη στο ταμείο.',
        evidence: '186 χάρτες συνολικά → ψηφίο 8',
      },
      {
        id: 'archive-inverse',
        title: 'Το ταμείο του αρχείου',
        category: 'inverse',
        symbol: '□',
        panel: { scene: '💶', speaker: 'Νίκος', line: 'Το ταμείο είχε κάποια χρήματα, ξοδέψαμε 145 € και έμειναν 255 €.' },
        story: 'Το ταμείο του αρχείου είχε □ €. Ξοδεύτηκαν 145 € για συντήρηση και έμειναν 255 €. Το αρχείο ανοίγει στις 9:00. Πόσα € είχε αρχικά το ταμείο;',
        unknown: {
          question: 'Τι ψάχνουμε; Ποιος είναι ο άγνωστος □ και σε τι μονάδα;',
          options: [
            { id: 'a', label: '□ = τα χρήματα στην αρχή, σε €' },
            { id: 'b', label: '□ = τα χρήματα που ξοδεύτηκαν, σε €' },
            { id: 'c', label: '□ = η ώρα που ανοίγει, σε €' },
          ],
          correctId: 'a',
          label: 'τα χρήματα στην αρχή',
          unit: '€',
        },
        data: [
          { id: 'spent', label: 'Ξοδεύτηκαν 145 €', useful: true },
          { id: 'left', label: 'Έμειναν 255 €', useful: true },
          { id: 'open', label: 'Το αρχείο ανοίγει στις 9:00', useful: false },
        ],
        plan: {
          question: 'Αντίστροφο πρόβλημα: ποιο σχέδιο ταιριάζει;',
          options: [
            { id: 'a', label: '□ − 145 = 255, άρα □ = 255 + 145' },
            { id: 'b', label: '□ = 255 − 145' },
            { id: 'c', label: '□ + 145 = 255' },
          ],
          correctId: 'a',
        },
        solve: { question: 'Πόσα € είχε αρχικά το ταμείο;', answer: 400, unit: '€', decimals: 0 },
        check: {
          question: 'Έλεγχος: 400 € μείον 145 €, πόσο μένει;',
          options: [
            { id: 'a', label: '255 € ✔️' },
            { id: 'b', label: '345 € ✔️' },
            { id: 'c', label: '545 € ✔️' },
          ],
          correctId: 'a',
        },
        hints: [
          'Η ώρα ανοίγματος είναι άσχετη. Σκέψου αντίστροφα, όπως στον πρώτο φάκελο.',
          'Βάλε πίσω ό,τι ξοδεύτηκε: 255 + 145.',
          '255 + 100 = 355, μετά + 45.',
        ],
        recapKnow: 'Το ταμείο είχε 400 €. Πέμπτο ψηφίο του κωδικού: 4.',
        recapSeek: 'Πέντε ψηφία έτοιμα. Το χρηματοκιβώτιο περιμένει!',
        evidence: 'Ταμείο 400 € στην αρχή → ψηφίο 4',
      },
    ],
    conclusion: {
      question: 'Βάλε τον πενταψήφιο κωδικό με τη σειρά των στοιχείων.',
      fields: [
        { key: 'd1', label: '1ο ψηφίο', options: [{ id: '1', label: '1' }, { id: '6', label: '6' }, { id: '2', label: '2' }], correctId: '1' },
        { key: 'd2', label: '2ο ψηφίο', options: [{ id: '2', label: '2' }, { id: '1', label: '1' }, { id: '6', label: '6' }], correctId: '2' },
        { key: 'd3', label: '3ο ψηφίο', options: [{ id: '6', label: '6' }, { id: '5', label: '5' }, { id: '3', label: '3' }], correctId: '6' },
        { key: 'd4', label: '4ο ψηφίο', options: [{ id: '8', label: '8' }, { id: '1', label: '1' }, { id: '6', label: '6' }], correctId: '8' },
        { key: 'd5', label: '5ο ψηφίο', options: [{ id: '4', label: '4' }, { id: '0', label: '0' }, { id: '2', label: '2' }], correctId: '4' },
      ],
      evidenceOptions: [
        { id: 'e1', label: 'Διαφορά 16.450 επισκεπτών → ψηφίο 1' },
        { id: 'e2', label: 'Εμβαδόν 126 τ.μ. → ψηφίο 2' },
        { id: 'e3', label: 'Ακολουθία …65 → ψηφίο 6' },
        { id: 'e4', label: '186 χάρτες συνολικά → ψηφίο 8' },
        { id: 'e5', label: 'Ταμείο 400 € στην αρχή → ψηφίο 4' },
        { id: 'e6', label: 'Το αρχείο έχει 46 ράφια → ψηφίο 6' },
      ],
      correctEvidenceIds: ['e1', 'e2', 'e3', 'e4', 'e5'],
      reveal: 'Κωδικός 12684! Το χρηματοκιβώτιο ανοίγει και οι παλιοί χάρτες της πόλης είναι ασφαλείς στα χέρια σου.',
    },
  },
  {
    id: 'case-005-train',
    number: 5,
    title: 'Το μυστήριο του νυχτερινού τρένου',
    setting: 'Νυχτερινό τρένο, βαγόνι 7',
    icon: '🚂',
    kind: 'murder',
    intro: [
      { speaker: 'Ελεγκτής', line: 'Ο επιβάτης της καμπίνας 7 βρέθηκε χωρίς τις αισθήσεις του. Τρεις επιβάτες ήταν κοντά.' },
      { speaker: 'Εσύ', line: 'Από εδώ και πέρα ο άγνωστος γράφεται x. Τα στοιχεία θα δείξουν ποιος λέει αλήθεια.' },
    ],
    suspects: ['Ρόζα η ζωγράφος', 'Κώστας ο έμπορος', 'Μίλτος ο μουσικός'],
    places: ['Καμπίνα 7', 'Βαγόνι-εστιατόριο', 'Διάδρομος'],
    objects: ['Βαλίτσα', 'Βιολί', 'Φακός'],
    clues: [
      {
        id: 'train-schedule',
        title: 'Το δρομολόγιο',
        category: 'time',
        symbol: 'x',
        panel: { scene: '🚂', speaker: 'Ελεγκτής', line: 'Το τρένο έφυγε στις 21:40 και το ταξίδι κρατάει 2 ώρες και 35 λεπτά.' },
        story: 'Το τρένο έφυγε στις 21:40 και το ταξίδι κρατάει 2 ώρες και 35 λεπτά. Το τρένο έχει 9 βαγόνια. Πόσα λεπτά μετά τα μεσάνυχτα φτάνει; Δώσε την απάντηση σε λεπτά.',
        unknown: {
          question: 'Τι ψάχνουμε; Ποιος είναι ο άγνωστος x και σε τι μονάδα;',
          options: [
            { id: 'a', label: 'x = τα λεπτά μετά τα μεσάνυχτα που φτάνει το τρένο, σε λεπτά' },
            { id: 'b', label: 'x = η διάρκεια του ταξιδιού, σε λεπτά' },
            { id: 'c', label: 'x = τα βαγόνια, σε βαγόνια' },
          ],
          correctId: 'a',
          label: 'τα λεπτά μετά τα μεσάνυχτα',
          unit: 'λεπτά',
        },
        data: [
          { id: 'depart', label: 'Αναχώρηση 21:40', useful: true },
          { id: 'duration', label: 'Διάρκεια 2 ώρες 35 λεπτά', useful: true },
          { id: 'wagons', label: '9 βαγόνια', useful: false },
        ],
        plan: {
          question: '21:40 + 2 ώρες = 23:40, μετά +35 λεπτά. Ποιο σχέδιο ταιριάζει;',
          options: [
            { id: 'a', label: '23:40 → μεσάνυχτα 20 λεπτά, μένουν 15, άρα x = 15' },
            { id: 'b', label: 'x = 40 + 35' },
            { id: 'c', label: 'x = 35 − 20 − 20' },
          ],
          correctId: 'a',
        },
        solve: { question: 'Πόσα λεπτά μετά τα μεσάνυχτα φτάνει το τρένο;', answer: 15, unit: 'λεπτά', decimals: 0 },
        check: {
          question: 'Έλεγχος: άφιξη 00:15. Από τις 21:40 έως τις 00:15 πόσο είναι;',
          options: [
            { id: 'a', label: '2 ώρες 35 λεπτά ✔️' },
            { id: 'b', label: '3 ώρες 35 λεπτά ✔️' },
            { id: 'c', label: '2 ώρες 15 λεπτά ✔️' },
          ],
          correctId: 'a',
        },
        hints: [
          'Τα βαγόνια είναι άσχετα. Πρόσθεσε πρώτα τις ώρες.',
          '21:40 + 2 ώρες = 23:40. Μετά πρόσθεσε 35 λεπτά περνώντας τα μεσάνυχτα.',
          '23:40 + 20 λεπτά = μεσάνυχτα. Μένουν 15 λεπτά.',
        ],
        recapKnow: 'Το τρένο φτάνει στις 00:15. Το κακό έγινε στις 23:50, εν κινήσει.',
        recapSeek: 'Ποιος ήταν ξύπνιος τότε; Η απόσταση θα δείξει πού ήταν το τρένο.',
        evidence: 'Άφιξη 00:15, το κακό έγινε 23:50 εν κινήσει',
      },
      {
        id: 'train-distance',
        title: 'Η απόσταση που διανύθηκε',
        category: 'measures',
        symbol: 'x',
        panel: { scene: '🛤️', speaker: 'Μηχανοδηγός', line: 'Η διαδρομή είναι 312,5 χιλιόμετρα. Έχουμε κάνει τα 187,5.' },
        story: 'Η διαδρομή είναι 312,5 χιλιόμετρα και το τρένο έχει διανύσει 187,5 χιλιόμετρα. Στο τρένο ταξιδεύουν 214 επιβάτες. Πόσα χιλιόμετρα μένουν;',
        unknown: {
          question: 'Τι ψάχνουμε; Ποιος είναι ο άγνωστος x και σε τι μονάδα;',
          options: [
            { id: 'a', label: 'x = τα χιλιόμετρα που μένουν, σε χιλιόμετρα' },
            { id: 'b', label: 'x = τα χιλιόμετρα που διανύθηκαν, σε χιλιόμετρα' },
            { id: 'c', label: 'x = οι επιβάτες, σε επιβάτες' },
          ],
          correctId: 'a',
          label: 'τα χιλιόμετρα που μένουν',
          unit: 'χιλιόμετρα',
        },
        data: [
          { id: 'total', label: 'Διαδρομή 312,5 χιλιόμετρα', useful: true },
          { id: 'done', label: 'Διανύθηκαν 187,5 χιλιόμετρα', useful: true },
          { id: 'passengers', label: '214 επιβάτες', useful: false },
        ],
        plan: {
          question: 'Ποιο σχέδιο ταιριάζει;',
          options: [
            { id: 'a', label: 'x = 312,5 − 187,5' },
            { id: 'b', label: 'x = 312,5 + 187,5' },
            { id: 'c', label: 'x = 187,5 − 312,5' },
          ],
          correctId: 'a',
        },
        solve: { question: 'Πόσα χιλιόμετρα μένουν;', answer: 125, unit: 'χιλιόμετρα', decimals: 1 },
        check: {
          question: 'Έλεγχος: 187,5 + 125, πόσο κάνει;',
          options: [
            { id: 'a', label: '312,5 χιλιόμετρα ✔️' },
            { id: 'b', label: '302,5 χιλιόμετρα ✔️' },
            { id: 'c', label: '212,5 χιλιόμετρα ✔️' },
          ],
          correctId: 'a',
        },
        hints: [
          'Οι επιβάτες είναι άσχετοι. Μένει ό,τι δεν διανύθηκε.',
          '312,5 − 187,5: τα δεκαδικά φεύγουν πρώτα.',
          '312 − 187 = 125.',
        ],
        recapKnow: 'Μένουν 125 χιλιόμετρα. Στις 23:50 το τρένο ήταν μακριά από κάθε σταθμό — κανείς δεν μπήκε ή βγήκε.',
        recapSeek: 'Άρα ο ένοχος ήταν ήδη μέσα. Τα εισιτήρια θα μιλήσουν.',
        evidence: 'Μένουν 125 χλμ → κανείς δεν μπήκε/βγήκε εν κινήσει',
      },
      {
        id: 'train-tickets',
        title: 'Τα εισιτήρια της ομάδας',
        category: 'equation',
        symbol: 'x',
        panel: { scene: '🎫', speaker: 'Ελεγκτής', line: 'Η Ρόζα είχε x εισιτήρια, ο Κώστας διπλάσια και ο Μίλτος 4 περισσότερα από τη Ρόζα.' },
        story: 'Η Ρόζα είχε x εισιτήρια, ο Κώστας διπλάσια από τη Ρόζα και ο Μίλτος 4 περισσότερα από τη Ρόζα. Όλοι μαζί είχαν 28 εισιτήρια. Το βαγόνι έχει 36 θέσεις.',
        unknown: {
          question: 'Τι ψάχνουμε; Ποιος είναι ο άγνωστος x και σε τι μονάδα;',
          options: [
            { id: 'a', label: 'x = τα εισιτήρια της Ρόζας, σε εισιτήρια' },
            { id: 'b', label: 'x = τα εισιτήρια του Κώστα, σε εισιτήρια' },
            { id: 'c', label: 'x = οι θέσεις, σε θέσεις' },
          ],
          correctId: 'a',
          label: 'τα εισιτήρια της Ρόζας',
          unit: 'εισιτήρια',
        },
        data: [
          { id: 'double', label: 'Ο Κώστας είχε διπλάσια από τη Ρόζα', useful: true },
          { id: 'plus', label: 'Ο Μίλτος είχε 4 περισσότερα από τη Ρόζα', useful: true },
          { id: 'total', label: 'Όλοι μαζί 28 εισιτήρια', useful: true },
          { id: 'seats', label: '36 θέσεις στο βαγόνι', useful: false },
        ],
        plan: {
          question: 'Ρόζα x, Κώστας 2x, Μίλτος x + 4. Ποια εξίσωση ταιριάζει;',
          options: [
            { id: 'a', label: 'x + 2x + x + 4 = 28, δηλαδή 4x + 4 = 28' },
            { id: 'b', label: 'x + 2 + 4 = 28' },
            { id: 'c', label: '2x + 4 = 28' },
          ],
          correctId: 'a',
          likeTerms: {
            terms: [
              { label: 'Ρόζα', coeff: 1 },
              { label: 'Κώστας', coeff: 2 },
              { label: 'Μίλτος', coeff: 1 },
            ],
            constant: 4,
            total: 28,
            support: 'none',
          },
        },
        solve: { question: 'Από το 4x + 4 = 28, πόσα εισιτήρια είχε η Ρόζα;', answer: 6, unit: 'εισιτήρια', decimals: 0 },
        check: {
          question: 'Έλεγχος: Ρόζα 6, Κώστας 12, Μίλτος 10. Τι γίνεται;',
          options: [
            { id: 'a', label: '6 + 12 + 10 = 28 ✔️' },
            { id: 'b', label: '6 + 12 + 10 = 26, λείπουν 2' },
            { id: 'c', label: 'Ο Μίλτος είχε διπλάσια από τη Ρόζα ✔️' },
          ],
          correctId: 'a',
        },
        hints: [
          'Ίδια δουλειά με το □, τώρα με x: γράψε τον καθένα με το x.',
          'Ίδια κομμάτια μαζί: x + 2x + x = 4x, άρα 4x + 4 = 28.',
          'Βγάλε το +4: 4x = 24. Μοίρασε στα 4.',
        ],
        recapKnow: 'Ρόζα 6, Κώστας 12, Μίλτος 10 εισιτήρια. Ο Κώστας δήλωσε 10 — ψεύδεται για δύο εισιτήρια.',
        recapSeek: 'Γιατί να ψεύδεται ο Κώστας; Το εστιατόριο θα δείξει.',
        evidence: 'Κώστας 12 εισιτήρια, δήλωσε 10',
      },
      {
        id: 'train-dinner',
        title: 'Ο λογαριασμός του εστιατορίου',
        category: 'unitRate',
        symbol: 'x',
        panel: { scene: '🍽️', speaker: 'Σερβιτόρος', line: '8 ίδια γεύματα κόστισαν συνολικά 96 €.' },
        story: '8 ίδια γεύματα στο βαγόνι-εστιατόριο κόστισαν συνολικά 96 €. Το εστιατόριο έχει 12 τραπέζια. Πόσο κοστίζει το ένα γεύμα;',
        unknown: {
          question: 'Τι ψάχνουμε; Ποιος είναι ο άγνωστος x και σε τι μονάδα;',
          options: [
            { id: 'a', label: 'x = η τιμή του ενός γεύματος, σε €' },
            { id: 'b', label: 'x = η τιμή και των 8, σε €' },
            { id: 'c', label: 'x = τα τραπέζια, σε τραπέζια' },
          ],
          correctId: 'a',
          label: 'η τιμή του ενός γεύματος',
          unit: '€',
        },
        data: [
          { id: 'count', label: '8 ίδια γεύματα', useful: true },
          { id: 'total', label: 'Συνολικά 96 €', useful: true },
          { id: 'tables', label: '12 τραπέζια', useful: false },
        ],
        plan: {
          question: 'Αναγωγή στη μονάδα: ποιο σχέδιο ταιριάζει;',
          options: [
            { id: 'a', label: 'x = 96 ÷ 8' },
            { id: 'b', label: 'x = 96 × 8' },
            { id: 'c', label: 'x = 96 − 8' },
          ],
          correctId: 'a',
        },
        solve: { question: 'Πόσο κοστίζει το ένα γεύμα;', answer: 12, unit: '€', decimals: 0 },
        check: {
          question: 'Έλεγχος: 8 γεύματα των 12 €, πόσο κάνουν;',
          options: [
            { id: 'a', label: '8 × 12 = 96 € ✔️' },
            { id: 'b', label: '8 + 12 = 96 € ✔️' },
            { id: 'c', label: '96 ÷ 12 = 96 € ✔️' },
          ],
          correctId: 'a',
        },
        hints: [
          'Τα τραπέζια είναι άσχετα. Ίδια γεύματα, ίδια τιμή.',
          'Μοίρασε τα 96 € ίσα στα 8 γεύματα.',
          '96 ÷ 8: σκέψου 80 ÷ 8 = 10 και 16 ÷ 8 = 2.',
        ],
        recapKnow: 'Το γεύμα κοστίζει 12 €. Ο Κώστας πλήρωσε για δύο γεύματα στις 23:45 — ήταν στο εστιατόριο με κάποιον.',
        recapSeek: 'Με ποιον; Η βαλίτσα στον διάδρομο ίσως δείξει.',
        evidence: 'Γεύμα 12 €, ο Κώστας πλήρωσε δύο στις 23:45',
      },
      {
        id: 'train-suitcase',
        title: 'Η βαλίτσα στον διάδρομο',
        category: 'compound',
        symbol: 'x',
        panel: { scene: '🧳', speaker: 'Ρόζα', line: 'Η βαλίτσα μου ζυγίζει 14 κιλά. Μέσα έχω 6 βιβλία του 1,5 κιλού το καθένα.' },
        story: 'Μια βαλίτσα ζυγίζει συνολικά 14 κιλά. Μέσα υπάρχουν 6 ίδια βιβλία των 1,5 κιλών το καθένα και τα υπόλοιπα είναι ρούχα. Η βαλίτσα είναι μπλε. Πόσα κιλά ζυγίζουν τα ρούχα;',
        unknown: {
          question: 'Τι ψάχνουμε; Ποιος είναι ο άγνωστος x και σε τι μονάδα;',
          options: [
            { id: 'a', label: 'x = το βάρος των ρούχων, σε κιλά' },
            { id: 'b', label: 'x = το βάρος της βαλίτσας, σε κιλά' },
            { id: 'c', label: 'x = τα βιβλία, σε βιβλία' },
          ],
          correctId: 'a',
          label: 'το βάρος των ρούχων',
          unit: 'κιλά',
        },
        data: [
          { id: 'total', label: 'Βαλίτσα συνολικά 14 κιλά', useful: true },
          { id: 'books', label: '6 βιβλία των 1,5 κιλών', useful: true },
          { id: 'colour', label: 'Η βαλίτσα είναι μπλε', useful: false },
        ],
        plan: {
          question: 'Σύνθετο πρόβλημα: ποιο σχέδιο ταιριάζει;',
          options: [
            { id: 'a', label: 'Πρώτα 6 × 1,5 = 9, μετά x = 14 − 9' },
            { id: 'b', label: 'x = 14 − 6 − 1,5' },
            { id: 'c', label: 'x = 6 × 1,5 + 14' },
          ],
          correctId: 'a',
        },
        solve: { question: 'Πόσα κιλά ζυγίζουν τα ρούχα;', answer: 5, unit: 'κιλά', decimals: 1 },
        check: {
          question: 'Έλεγχος: βιβλία 9 κιλά και ρούχα 5 κιλά, σύνολο;',
          options: [
            { id: 'a', label: '9 + 5 = 14 κιλά ✔️' },
            { id: 'b', label: '9 + 5 = 15 κιλά ✔️' },
            { id: 'c', label: '9 − 5 = 14 κιλά ✔️' },
          ],
          correctId: 'a',
        },
        hints: [
          'Το χρώμα είναι άσχετο. Πρώτα πόσο ζυγίζουν όλα τα βιβλία μαζί.',
          '6 × 1,5 = 9 κιλά. Μετά αφαίρεσε από τα 14.',
          'x = 14 − 9.',
        ],
        recapKnow: 'Τα ρούχα ζυγίζουν 5 κιλά — η βαλίτσα της Ρόζας είναι ακριβώς όπως την άφησε στο εστιατόριο.',
        recapSeek: 'Η Ρόζα ήταν με τον Κώστα στο εστιατόριο. Μένει ο Μίλτος και το βιολί του.',
        evidence: 'Βαλίτσα Ρόζας ανέπαφη στο εστιατόριο',
      },
      {
        id: 'train-violin',
        title: 'Οι χορδές του βιολιού',
        category: 'inverse',
        symbol: 'x',
        panel: { scene: '🎻', speaker: 'Μίλτος', line: 'Είχα x χορδές στη θήκη, χρησιμοποίησα 3 και έμειναν 9.' },
        story: 'Ο Μίλτος είχε x χορδές βιολιού στη θήκη του. Χρησιμοποίησε 3 και έμειναν 9. Το βιολί έχει 4 χορδές. Πόσες χορδές είχε αρχικά στη θήκη;',
        unknown: {
          question: 'Τι ψάχνουμε; Ποιος είναι ο άγνωστος x και σε τι μονάδα;',
          options: [
            { id: 'a', label: 'x = οι χορδές στην αρχή, σε χορδές' },
            { id: 'b', label: 'x = οι χορδές που χρησιμοποίησε, σε χορδές' },
            { id: 'c', label: 'x = οι χορδές του βιολιού, σε χορδές' },
          ],
          correctId: 'a',
          label: 'οι χορδές στην αρχή',
          unit: 'χορδές',
        },
        data: [
          { id: 'used', label: 'Χρησιμοποίησε 3 χορδές', useful: true },
          { id: 'left', label: 'Έμειναν 9 χορδές', useful: true },
          { id: 'violin', label: 'Το βιολί έχει 4 χορδές', useful: false },
        ],
        plan: {
          question: 'Αντίστροφο πρόβλημα: ποιο σχέδιο ταιριάζει;',
          options: [
            { id: 'a', label: 'x − 3 = 9, άρα x = 9 + 3' },
            { id: 'b', label: 'x = 9 − 3' },
            { id: 'c', label: 'x + 3 = 9' },
          ],
          correctId: 'a',
        },
        solve: { question: 'Πόσες χορδές είχε αρχικά;', answer: 12, unit: 'χορδές', decimals: 0 },
        check: {
          question: 'Έλεγχος: 12 χορδές μείον 3, πόσο μένει;',
          options: [
            { id: 'a', label: '9 χορδές ✔️' },
            { id: 'b', label: '15 χορδές ✔️' },
            { id: 'c', label: '6 χορδές ✔️' },
          ],
          correctId: 'a',
        },
        hints: [
          'Οι χορδές του βιολιού είναι άσχετες. Σκέψου αντίστροφα.',
          'Βάλε πίσω ό,τι χρησιμοποιήθηκε: 9 + 3.',
          'Άρα x = 9 + 3 = 12 χορδές.',
        ],
        recapKnow: 'Ο Μίλτος είχε 12 χορδές, αλλά στη θήκη βρέθηκαν 9 και καμία σπασμένη στο βιολί — 3 χορδές λείπουν και βρέθηκαν στον διάδρομο, έξω από την καμπίνα 7.',
        recapSeek: 'Όλα δείχνουν ένα πρόσωπο. Ώρα για συμπέρασμα!',
        evidence: '3 χορδές του Μίλτου έξω από την καμπίνα 7',
      },
    ],
    conclusion: {
      question: 'Ποιος το έκανε, πού βρισκόταν και τι κρατούσε;',
      fields: [
        {
          key: 'who',
          label: 'Ποιος;',
          options: [
            { id: 'rosa', label: 'Ρόζα η ζωγράφος' },
            { id: 'kostas', label: 'Κώστας ο έμπορος' },
            { id: 'miltos', label: 'Μίλτος ο μουσικός' },
          ],
          correctId: 'miltos',
        },
        {
          key: 'where',
          label: 'Πού;',
          options: [
            { id: 'cabin', label: 'Καμπίνα 7' },
            { id: 'restaurant', label: 'Βαγόνι-εστιατόριο' },
            { id: 'corridor', label: 'Διάδρομος' },
          ],
          correctId: 'cabin',
        },
        {
          key: 'what',
          label: 'Τι κρατούσε;',
          options: [
            { id: 'suitcase', label: 'Βαλίτσα' },
            { id: 'violin', label: 'Βιολί' },
            { id: 'torch', label: 'Φακός' },
          ],
          correctId: 'violin',
        },
      ],
      evidenceOptions: [
        { id: 'e1', label: 'Άφιξη 00:15, το κακό έγινε 23:50 εν κινήσει' },
        { id: 'e2', label: 'Γεύμα 12 €, ο Κώστας πλήρωσε δύο στις 23:45' },
        { id: 'e3', label: 'Βαλίτσα Ρόζας ανέπαφη στο εστιατόριο' },
        { id: 'e4', label: '3 χορδές του Μίλτου έξω από την καμπίνα 7' },
        { id: 'e5', label: 'Το τρένο έχει 9 βαγόνια' },
      ],
      correctEvidenceIds: ['e1', 'e2', 'e3', 'e4'],
      reveal: 'Ήταν ο Μίλτος, στην καμπίνα 7, με το βιολί του. Η Ρόζα και ο Κώστας ήταν μαζί στο εστιατόριο — γι\' αυτό ψευδόταν για τα εισιτήρια. Η υπόθεση κλείνει πριν φτάσει το τρένο.',
    },
  },
  {
    id: 'case-006-observatory',
    number: 6,
    title: 'Το τηλεσκόπιο του αστεροσκοπείου',
    setting: 'Αστεροσκοπείο σε λόφο, καθαρή νύχτα',
    icon: '🔭',
    kind: 'treasure',
    challenge: true,
    intro: [
      { speaker: 'Αστρονόμος', line: 'Το παλιό τηλεσκόπιο κρύβει έναν χάρτη του ουρανού, αλλά ο θόλος κλειδώνει με μαθηματικά πρόκλησης.' },
      { speaker: 'Εσύ', line: 'Φάκελος πρόκλησης, λοιπόν. Δύο άγνωστοι, κλάσματα και ποσοστά — πάμε!' },
    ],
    suspects: ['Ίριδα', 'Ορέστης', 'Στέλλα'],
    places: ['Θόλος', 'Βιβλιοθήκη', 'Ταράτσα'],
    objects: ['Τηλεσκόπιο', 'Χάρτης ουρανού', 'Φακός κόκκινος'],
    clues: [
      {
        id: 'observatory-two-unknowns',
        title: 'Δύο άγνωστοι στον πίνακα',
        category: 'compound',
        symbol: 'x',
        panel: { scene: '🔭', speaker: 'Ίριδα', line: 'Δύο ομάδες μαθητών ήρθαν: η μία είχε x παιδιά, η άλλη 6 περισσότερα. Μαζί 30 παιδιά.' },
        story: 'Δύο ομάδες ήρθαν στο αστεροσκοπείο. Η πρώτη είχε x παιδιά και η δεύτερη 6 περισσότερα από την πρώτη. Και οι δύο μαζί είχαν 30 παιδιά. Το αστεροσκοπείο έχει 2 τηλεσκόπια. Πόσα παιδιά είχε η πρώτη ομάδα;',
        unknown: {
          question: 'Τι ψάχνουμε; Ποιος είναι ο άγνωστος x και σε τι μονάδα;',
          options: [
            { id: 'a', label: 'x = τα παιδιά της πρώτης ομάδας, σε παιδιά' },
            { id: 'b', label: 'x = τα παιδιά και των δύο ομάδων, σε παιδιά' },
            { id: 'c', label: 'x = τα τηλεσκόπια, σε τηλεσκόπια' },
          ],
          correctId: 'a',
          label: 'τα παιδιά της πρώτης ομάδας',
          unit: 'παιδιά',
        },
        data: [
          { id: 'diff', label: 'Η δεύτερη ομάδα είχε 6 περισσότερα', useful: true },
          { id: 'total', label: 'Μαζί 30 παιδιά', useful: true },
          { id: 'scopes', label: '2 τηλεσκόπια', useful: false },
        ],
        plan: {
          question: 'Πρώτη ομάδα x, δεύτερη x + 6. Ποια εξίσωση ταιριάζει;',
          options: [
            { id: 'a', label: 'x + x + 6 = 30, δηλαδή 2x + 6 = 30' },
            { id: 'b', label: 'x + 6 = 30' },
            { id: 'c', label: '2x = 30 + 6' },
          ],
          correctId: 'a',
          likeTerms: {
            terms: [
              { label: '1η ομάδα', coeff: 1 },
              { label: '2η ομάδα', coeff: 1 },
            ],
            constant: 6,
            total: 30,
            support: 'none',
          },
        },
        solve: { question: 'Από το 2x + 6 = 30, πόσα παιδιά είχε η πρώτη ομάδα;', answer: 12, unit: 'παιδιά', decimals: 0 },
        check: {
          question: 'Έλεγχος: πρώτη 12, δεύτερη 18. Τι γίνεται;',
          options: [
            { id: 'a', label: '12 + 18 = 30 ✔️ Και η δεύτερη έχει 6 περισσότερα' },
            { id: 'b', label: '12 + 18 = 28, λείπουν 2' },
            { id: 'c', label: 'Η δεύτερη έχει διπλάσια ✔️' },
          ],
          correctId: 'a',
        },
        hints: [
          'Τα τηλεσκόπια είναι άσχετα. Γράψε και τις δύο ομάδες με το x.',
          'x + (x + 6) = 30, δηλαδή 2x + 6 = 30.',
          'Βγάλε το +6: 2x = 24. Μοίρασε στα 2.',
        ],
        recapKnow: 'Η πρώτη ομάδα είχε 12 παιδιά, η δεύτερη 18. Ο θόλος ανοίγει ένα κλικ.',
        recapSeek: 'Ένα κλάσμα αστεριών περιμένει.',
        evidence: 'Ομάδες 12 και 18 παιδιών',
      },
      {
        id: 'observatory-fraction',
        title: 'Το κλάσμα των αστεριών',
        category: 'compound',
        symbol: 'x',
        panel: { scene: '⭐', speaker: 'Ορέστης', line: 'Στον χάρτη είναι σημειωμένα 48 αστέρια. Τα 3/4 είναι κόκκινα.' },
        story: 'Σε έναν χάρτη ουρανού είναι σημειωμένα 48 αστέρια. Τα 3/4 από αυτά είναι κόκκινα. Ο χάρτης έχει 5 σελίδες. Πόσα είναι τα κόκκινα αστέρια;',
        unknown: {
          question: 'Τι ψάχνουμε; Ποιος είναι ο άγνωστος x και σε τι μονάδα;',
          options: [
            { id: 'a', label: 'x = τα κόκκινα αστέρια, σε αστέρια' },
            { id: 'b', label: 'x = όλα τα αστέρια, σε αστέρια' },
            { id: 'c', label: 'x = οι σελίδες, σε σελίδες' },
          ],
          correctId: 'a',
          label: 'τα κόκκινα αστέρια',
          unit: 'αστέρια',
        },
        data: [
          { id: 'total', label: '48 αστέρια στον χάρτη', useful: true },
          { id: 'fraction', label: 'Τα 3/4 είναι κόκκινα', useful: true },
          { id: 'pages', label: 'Ο χάρτης έχει 5 σελίδες', useful: false },
        ],
        plan: {
          question: 'Κλάσμα ποσότητας: ποιο σχέδιο ταιριάζει;',
          options: [
            { id: 'a', label: 'Πρώτα 48 ÷ 4 = 12 (το 1/4), μετά x = 3 × 12' },
            { id: 'b', label: 'x = 48 ÷ 3 × 4' },
            { id: 'c', label: 'x = 48 − 3 − 4' },
          ],
          correctId: 'a',
        },
        solve: { question: 'Πόσα είναι τα κόκκινα αστέρια;', answer: 36, unit: 'αστέρια', decimals: 0 },
        check: {
          question: 'Έλεγχος: 36 κόκκινα από 48. Είναι τα 3/4;',
          options: [
            { id: 'a', label: 'Ναι: το 1/4 είναι 12 και 3 × 12 = 36 ✔️' },
            { id: 'b', label: 'Όχι, τα 3/4 του 48 είναι 16' },
            { id: 'c', label: 'Ναι, γιατί 48 − 36 = 3 ✔️' },
          ],
          correctId: 'a',
        },
        hints: [
          'Οι σελίδες είναι άσχετες. Βρες πρώτα το 1/4.',
          '48 ÷ 4 = 12 αστέρια είναι το ένα τέταρτο.',
          'Τα 3/4 είναι τρία τέτοια κομμάτια: 3 × 12.',
        ],
        recapKnow: 'Τα κόκκινα αστέρια είναι 36. Ο θόλος ανοίγει κι άλλο.',
        recapSeek: 'Ένα ποσοστό συννεφιάς θα δείξει αν θα δούμε τον ουρανό.',
        evidence: '36 κόκκινα αστέρια από 48',
      },
      {
        id: 'observatory-percent',
        title: 'Το ποσοστό συννεφιάς',
        category: 'numbers',
        symbol: 'x',
        panel: { scene: '☁️', speaker: 'Στέλλα', line: 'Από τις 200 φωτογραφίες του ουρανού, το 25% είχε σύννεφα.' },
        story: 'Από 200 φωτογραφίες του ουρανού, το 25% είχε σύννεφα. Η κάμερα ζυγίζει 2 κιλά. Πόσες φωτογραφίες είχαν σύννεφα;',
        unknown: {
          question: 'Τι ψάχνουμε; Ποιος είναι ο άγνωστος x και σε τι μονάδα;',
          options: [
            { id: 'a', label: 'x = οι φωτογραφίες με σύννεφα, σε φωτογραφίες' },
            { id: 'b', label: 'x = όλες οι φωτογραφίες, σε φωτογραφίες' },
            { id: 'c', label: 'x = το βάρος της κάμερας, σε κιλά' },
          ],
          correctId: 'a',
          label: 'οι φωτογραφίες με σύννεφα',
          unit: 'φωτογραφίες',
        },
        data: [
          { id: 'total', label: '200 φωτογραφίες', useful: true },
          { id: 'percent', label: 'Το 25% είχε σύννεφα', useful: true },
          { id: 'weight', label: 'Η κάμερα ζυγίζει 2 κιλά', useful: false },
        ],
        plan: {
          question: 'Το 25% είναι το 1/4. Ποιο σχέδιο ταιριάζει;',
          options: [
            { id: 'a', label: 'x = 200 ÷ 4' },
            { id: 'b', label: 'x = 200 ÷ 25' },
            { id: 'c', label: 'x = 200 − 25' },
          ],
          correctId: 'a',
        },
        solve: { question: 'Πόσες φωτογραφίες είχαν σύννεφα;', answer: 50, unit: 'φωτογραφίες', decimals: 0 },
        check: {
          question: 'Έλεγχος: 50 από 200. Τι ποσοστό είναι;',
          options: [
            { id: 'a', label: 'Το 1/4, δηλαδή 25% ✔️' },
            { id: 'b', label: 'Το μισό, δηλαδή 50% ✔️' },
            { id: 'c', label: 'Το 10% ✔️' },
          ],
          correctId: 'a',
        },
        hints: [
          'Το βάρος είναι άσχετο. 25% σημαίνει 25 στα 100, δηλαδή το ένα τέταρτο.',
          'Μοίρασε τις 200 φωτογραφίες σε 4 ίσα μέρη.',
          'x = 200 ÷ 4.',
        ],
        recapKnow: '50 φωτογραφίες είχαν σύννεφα — οι υπόλοιπες 150 είναι καθαρές. Ο ουρανός θα φανεί!',
        recapSeek: 'Μια εξίσωση με x και στις δύο πλευρές κλειδώνει τον θόλο.',
        evidence: '50 φωτογραφίες με σύννεφα από 200',
      },
      {
        id: 'observatory-both-sides',
        title: 'Η ζυγαριά του θόλου',
        category: 'equation',
        symbol: 'x',
        panel: { scene: '⚖️', speaker: 'Αστρονόμος', line: 'Η ζυγαριά ισορροπεί: αριστερά 3x + 2, δεξιά x + 14.' },
        story: 'Μια ζυγαριά ισορροπεί: στην αριστερή πλευρά υπάρχουν 3x + 2 κιλά και στη δεξιά x + 14 κιλά. Η ζυγαριά είναι από μπρούντζο. Πόσα κιλά είναι το x;',
        unknown: {
          question: 'Τι ψάχνουμε; Ποιος είναι ο άγνωστος x και σε τι μονάδα;',
          options: [
            { id: 'a', label: 'x = το βάρος του ενός αγνώστου βάρους, σε κιλά' },
            { id: 'b', label: 'x = το συνολικό βάρος, σε κιλά' },
            { id: 'c', label: 'x = το υλικό της ζυγαριάς, σε κιλά' },
          ],
          correctId: 'a',
          label: 'το άγνωστο βάρος',
          unit: 'κιλά',
        },
        data: [
          { id: 'left', label: 'Αριστερά 3x + 2 κιλά', useful: true },
          { id: 'right', label: 'Δεξιά x + 14 κιλά', useful: true },
          { id: 'material', label: 'Η ζυγαριά είναι μπρούντζινη', useful: false },
        ],
        plan: {
          question: 'Βγάλε ένα x και από τις δύο πλευρές. Τι μένει;',
          options: [
            { id: 'a', label: '2x + 2 = 14, άρα 2x = 12' },
            { id: 'b', label: '4x + 2 = 14' },
            { id: 'c', label: '3x = x + 16' },
          ],
          correctId: 'a',
        },
        solve: { question: 'Από το 2x = 12, πόσα κιλά είναι το x;', answer: 6, unit: 'κιλά', decimals: 0 },
        check: {
          question: 'Έλεγχος: x = 6. Αριστερά 3 × 6 + 2, δεξιά 6 + 14. Τι γίνεται;',
          options: [
            { id: 'a', label: '20 = 20 ✔️ Η ζυγαριά ισορροπεί' },
            { id: 'b', label: '18 = 20, γέρνει δεξιά' },
            { id: 'c', label: '20 = 14, γέρνει αριστερά' },
          ],
          correctId: 'a',
        },
        hints: [
          'Το υλικό είναι άσχετο. Η ζυγαριά ισορροπεί, άρα οι δύο πλευρές είναι ίσες.',
          'Βγάλε ένα x από κάθε πλευρά: μένει 2x + 2 = 14.',
          'Βγάλε και το +2: 2x = 12. Μοίρασε στα 2.',
        ],
        recapKnow: 'Το x είναι 6 κιλά. Ο θόλος σχεδόν άνοιξε!',
        recapSeek: 'Μένει η πιθανότητα βροχής και ο τελικός κωδικός.',
        evidence: 'Ζυγαριά: x = 6 κιλά',
      },
      {
        id: 'observatory-probability',
        title: 'Πόσο πιθανή είναι η βροχή;',
        category: 'patterns',
        symbol: 'x',
        panel: { scene: '🎲', speaker: 'Ίριδα', line: 'Σε ένα κουτί υπάρχουν 4 μπλε και 6 άσπρες μπίλιες. Τραβάμε μία χωρίς να κοιτάμε.' },
        story: 'Σε ένα κουτί υπάρχουν 4 μπλε και 6 άσπρες μπίλιες, όλες ίδιες στο μέγεθος. Το κουτί είναι ξύλινο. Από πόσες μπίλιες συνολικά διαλέγουμε τη μία που θα τραβήξουμε;',
        unknown: {
          question: 'Τι ψάχνουμε; Ποιος είναι ο άγνωστος x και σε τι μονάδα;',
          options: [
            { id: 'a', label: 'x = όλες οι μπίλιες μαζί, σε μπίλιες' },
            { id: 'b', label: 'x = οι μπλε μπίλιες, σε μπίλιες' },
            { id: 'c', label: 'x = το υλικό του κουτιού, σε μπίλιες' },
          ],
          correctId: 'a',
          label: 'όλες οι μπίλιες μαζί',
          unit: 'μπίλιες',
        },
        data: [
          { id: 'blue', label: '4 μπλε μπίλιες', useful: true },
          { id: 'white', label: '6 άσπρες μπίλιες', useful: true },
          { id: 'material', label: 'Το κουτί είναι ξύλινο', useful: false },
        ],
        plan: {
          question: 'Ποιο σχέδιο ταιριάζει;',
          options: [
            { id: 'a', label: 'x = 4 + 6' },
            { id: 'b', label: 'x = 6 − 4' },
            { id: 'c', label: 'x = 4 × 6' },
          ],
          correctId: 'a',
        },
        solve: { question: 'Πόσες μπίλιες υπάρχουν συνολικά;', answer: 10, unit: 'μπίλιες', decimals: 0 },
        check: {
          question: 'Έλεγχος: η μπλε μπίλια είναι 4 στις 10. Τι σημαίνει αυτό;',
          options: [
            { id: 'a', label: 'Είναι λιγότερο πιθανό να τραβήξουμε μπλε παρά άσπρη ✔️' },
            { id: 'b', label: 'Είναι σίγουρο ότι θα τραβήξουμε μπλε ✔️' },
            { id: 'c', label: 'Είναι αδύνατο να τραβήξουμε άσπρη ✔️' },
          ],
          correctId: 'a',
        },
        hints: [
          'Το υλικό είναι άσχετο. Όλες οι μπίλιες μαζί είναι οι δυνατές επιλογές.',
          '4 μπλε και 6 άσπρες: πρόσθεσέ τες.',
          'x = 4 + 6 = 10, άρα μπλε 4 στις 10.',
        ],
        recapKnow: '10 μπίλιες συνολικά, μπλε 4 στις 10 — η βροχή είναι λιγότερο πιθανή. Ο θόλος ανοίγει!',
        recapSeek: 'Ένα τελευταίο στοιχείο: ο χάρτης του ουρανού.',
        evidence: 'Μπλε 4 στις 10 μπίλιες',
      },
      {
        id: 'observatory-map',
        title: 'Ο χάρτης του ουρανού',
        category: 'geometry',
        symbol: 'x',
        panel: { scene: '🗺️', speaker: 'Στέλλα', line: 'Ο ορθογώνιος χάρτης έχει περίμετρο 70 εκατοστά και μήκος 20 εκατοστά.' },
        story: 'Ένας ορθογώνιος χάρτης ουρανού έχει περίμετρο 70 εκατοστά και μήκος 20 εκατοστά. Ο χάρτης είναι τυπωμένος σε μπλε χαρτί. Πόσα εκατοστά είναι το πλάτος του;',
        unknown: {
          question: 'Τι ψάχνουμε; Ποιος είναι ο άγνωστος x και σε τι μονάδα;',
          options: [
            { id: 'a', label: 'x = το πλάτος του χάρτη, σε εκατοστά' },
            { id: 'b', label: 'x = η περίμετρος, σε εκατοστά' },
            { id: 'c', label: 'x = το χρώμα του χαρτιού, σε εκατοστά' },
          ],
          correctId: 'a',
          label: 'το πλάτος του χάρτη',
          unit: 'εκατοστά',
        },
        data: [
          { id: 'perimeter', label: 'Περίμετρος 70 εκατοστά', useful: true },
          { id: 'length', label: 'Μήκος 20 εκατοστά', useful: true },
          { id: 'colour', label: 'Μπλε χαρτί', useful: false },
        ],
        plan: {
          question: 'Περίμετρος = 2 × (μήκος + πλάτος). Ποιο σχέδιο ταιριάζει;',
          options: [
            { id: 'a', label: '70 = 2 × (20 + x), άρα 35 = 20 + x' },
            { id: 'b', label: 'x = 70 − 20' },
            { id: 'c', label: 'x = 70 ÷ 20' },
          ],
          correctId: 'a',
        },
        solve: { question: 'Πόσα εκατοστά είναι το πλάτος;', answer: 15, unit: 'εκατοστά', decimals: 0 },
        check: {
          question: 'Έλεγχος: μήκος 20, πλάτος 15. Η περίμετρος;',
          options: [
            { id: 'a', label: '2 × (20 + 15) = 70 εκατοστά ✔️' },
            { id: 'b', label: '20 + 15 = 70 εκατοστά ✔️' },
            { id: 'c', label: '20 × 15 = 70 εκατοστά ✔️' },
          ],
          correctId: 'a',
        },
        hints: [
          'Το χρώμα είναι άσχετο. Η περίμετρος είναι δύο φορές το (μήκος + πλάτος).',
          'Το μισό της περιμέτρου είναι 35: μήκος + πλάτος = 35.',
          'x = 35 − 20.',
        ],
        recapKnow: 'Το πλάτος είναι 15 εκατοστά. Ο χάρτης ταιριάζει ακριβώς στη θήκη του τηλεσκοπίου!',
        recapSeek: 'Όλα τα στοιχεία της πρόκλησης λύθηκαν. Ώρα για συμπέρασμα!',
        evidence: 'Χάρτης 20 × 15 εκατοστά, περίμετρος 70',
      },
    ],
    conclusion: {
      question: 'Τι κρύβει το τηλεσκόπιο και πού βρίσκεται;',
      fields: [
        {
          key: 'what',
          label: 'Τι κρύβει;',
          options: [
            { id: 'map', label: 'Τον χάρτη του ουρανού 20 × 15' },
            { id: 'coins', label: 'Παλιά νομίσματα' },
            { id: 'key', label: 'Ένα χρυσό κλειδί' },
          ],
          correctId: 'map',
        },
        {
          key: 'where',
          label: 'Πού;',
          options: [
            { id: 'dome', label: 'Στον θόλο, στη θήκη του τηλεσκοπίου' },
            { id: 'library', label: 'Στη βιβλιοθήκη' },
            { id: 'terrace', label: 'Στην ταράτσα' },
          ],
          correctId: 'dome',
        },
      ],
      evidenceOptions: [
        { id: 'e1', label: 'Ομάδες 12 και 18 παιδιών' },
        { id: 'e2', label: '36 κόκκινα αστέρια από 48' },
        { id: 'e3', label: 'Ζυγαριά: x = 6 κιλά' },
        { id: 'e4', label: 'Χάρτης 20 × 15 εκατοστά, περίμετρος 70' },
        { id: 'e5', label: 'Το αστεροσκοπείο έχει 2 τηλεσκόπια' },
      ],
      correctEvidenceIds: ['e1', 'e2', 'e3', 'e4'],
      reveal: 'Ο θόλος ανοίγει διάπλατα: στη θήκη του τηλεσκοπίου βρίσκεται ο χάρτης του ουρανού, και πάνω του σημειωμένος ένας νέος αστερισμός με το όνομά σου. Φάκελος πρόκλησης έκλεισε, θρύλε του γραφείου!',
    },
  },
];

export function caseById(id: string): DetectiveCase | null {
  return CASES.find((c) => c.id === id) ?? null;
}
