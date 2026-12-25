import { SYMBOLS, type TileSymbol } from './game/symbols';

export type ThemeId =
  | 'classic'
  | 'wizard'
  | 'forest'
  | 'platform'
  | 'food'
  | 'christmas'
  | 'chinese';

export interface ThemeDefinition {
  id: ThemeId;
  label: string;
  icon: string;
  themeColor: string;
  symbols: TileSymbol[];
}

export const DEFAULT_THEME: ThemeId = 'classic';

/**
 * Original theme definitions. The classic symbol set is imported unchanged;
 * the other sets use generic, evocative symbols and palettes.
 */
export const THEMES: ThemeDefinition[] = [
  {
    id: 'classic',
    label: 'Κλασικό',
    icon: '🍓',
    themeColor: '#2f9e6e',
    symbols: SYMBOLS,
  },
  {
    id: 'wizard',
    label: 'Σχολή Μαγείας',
    icon: '🪄',
    themeColor: '#24183f',
    symbols: [
      { emoji: '🪄', name: 'μαγικό ραβδί', hue: 42 },
      { emoji: '🦉', name: 'κουκουβάγια', hue: 28 },
      { emoji: '🧪', name: 'φίλτρο', hue: 150 },
      { emoji: '📖', name: 'βιβλίο ξορκιών', hue: 348 },
      { emoji: '🏰', name: 'κάστρο', hue: 232 },
      { emoji: '🧹', name: 'μαγική σκούπα', hue: 34 },
      { emoji: '🔮', name: 'κρυστάλλινη σφαίρα', hue: 276 },
      { emoji: '⚡', name: 'αστραπή', hue: 50 },
      { emoji: '🗝️', name: 'παλιό κλειδί', hue: 44 },
      { emoji: '🕯️', name: 'κερί', hue: 38 },
      { emoji: '🐉', name: 'δράκος', hue: 158 },
      { emoji: '🦄', name: 'μονόκερος', hue: 304 },
      { emoji: '🌙', name: 'φεγγάρι', hue: 46 },
      { emoji: '⭐', name: 'αστέρι', hue: 48 },
      { emoji: '🧙', name: 'μάγος', hue: 258 },
      { emoji: '🦇', name: 'νυχτερίδα', hue: 266 },
      { emoji: '🕸️', name: 'ιστός αράχνης', hue: 220 },
      { emoji: '🎩', name: 'ψηλό καπέλο', hue: 252 },
      { emoji: '🪶', name: 'φτερό', hue: 196 },
      { emoji: '🔔', name: 'καμπάνα', hue: 44 },
      { emoji: '🧭', name: 'πυξίδα', hue: 18 },
      { emoji: '🪙', name: 'χρυσό νόμισμα', hue: 46 },
      { emoji: '🍄', name: 'μαγικό μανιτάρι', hue: 356 },
      { emoji: '🐸', name: 'βάτραχος', hue: 126 },
    ],
  },
  {
    id: 'forest',
    label: 'Μαγικό Δάσος',
    icon: '🌿',
    themeColor: '#00a98f',
    symbols: [
      { emoji: '🍃', name: 'φύλλο', hue: 132 },
      { emoji: '🍄', name: 'μανιτάρι', hue: 4 },
      { emoji: '🦊', name: 'αλεπού του δάσους', hue: 24 },
      { emoji: '🐸', name: 'βάτραχος της λίμνης', hue: 122 },
      { emoji: '🦋', name: 'πεταλούδα του δάσους', hue: 204 },
      { emoji: '🌰', name: 'βελανίδι', hue: 32 },
      { emoji: '🌸', name: 'άνθος', hue: 330 },
      { emoji: '🐌', name: 'σαλιγκάρι', hue: 42 },
      { emoji: '🐝', name: 'μέλισσα', hue: 48 },
      { emoji: '🌳', name: 'δέντρο', hue: 138 },
      { emoji: '🌈', name: 'ουράνιο τόξο του δάσους', hue: 190 },
      { emoji: '💧', name: 'σταγόνα νερού', hue: 198 },
      { emoji: '🍓', name: 'αγριοφράουλα', hue: 344 },
      { emoji: '🫐', name: 'μύρτιλα', hue: 238 },
      { emoji: '🐢', name: 'χελώνα', hue: 146 },
      { emoji: '🦉', name: 'κουκουβάγια του δάσους', hue: 36 },
      { emoji: '🐿️', name: 'σκίουρος', hue: 26 },
      { emoji: '🦔', name: 'σκαντζόχοιρος', hue: 30 },
      { emoji: '🐞', name: 'πασχαλίτσα', hue: 0 },
      { emoji: '🌻', name: 'ηλίανθος του δάσους', hue: 48 },
      { emoji: '🍀', name: 'τριφύλλι', hue: 140 },
      { emoji: '🪵', name: 'κορμός', hue: 28 },
      { emoji: '🦜', name: 'παπαγάλος', hue: 160 },
      { emoji: '🐰', name: 'κουνέλι', hue: 318 },
    ],
  },
  {
    id: 'platform',
    label: 'Arcade Πίστες',
    icon: '🍄',
    themeColor: '#10131f',
    symbols: [
      { emoji: '🍄', name: 'κόκκινο μανιτάρι', hue: 0 },
      { emoji: '⭐', name: 'χρυσό αστέρι', hue: 48 },
      { emoji: '🪙', name: 'νόμισμα πίστας', hue: 44 },
      { emoji: '🧱', name: 'τούβλο', hue: 16 },
      { emoji: '🐢', name: 'χελώνα πίστας', hue: 140 },
      { emoji: '🌼', name: 'λουλούδι δύναμης', hue: 52 },
      { emoji: '🔥', name: 'μπάλα φωτιάς', hue: 24 },
      { emoji: '❄️', name: 'χιονονιφάδα', hue: 198 },
      { emoji: '🍃', name: 'φύλλο πτήσης', hue: 128 },
      { emoji: '👑', name: 'χρυσή κορώνα', hue: 46 },
      { emoji: '🚩', name: 'σημαία τερματισμού', hue: 356 },
      { emoji: '🏰', name: 'κάστρο πίστας', hue: 226 },
      { emoji: '🌈', name: 'ουράνιο τόξο', hue: 286 },
      { emoji: '⚡', name: 'κεραυνός ταχύτητας', hue: 52 },
      { emoji: '🍒', name: 'κεράσια', hue: 344 },
      { emoji: '🍓', name: 'φράουλα πίστας', hue: 350 },
      { emoji: '🧢', name: 'κόκκινο καπέλο', hue: 358 },
      { emoji: '🥾', name: 'μπότα άλματος', hue: 28 },
      { emoji: '🧤', name: 'λευκό γάντι', hue: 210 },
      { emoji: '🔧', name: 'εργαλείο', hue: 216 },
      { emoji: '🪜', name: 'σκάλα', hue: 34 },
      { emoji: '🚪', name: 'πόρτα πίστας', hue: 262 },
      { emoji: '💎', name: 'διαμάντι', hue: 190 },
      { emoji: '🎈', name: 'μπαλόνι', hue: 330 },
    ],
  },
  {
    id: 'food',
    label: 'Φαγητά & Ποτά',
    icon: '🍔',
    themeColor: '#e8590c',
    symbols: [
      { emoji: '🍔', name: 'μπέργκερ', hue: 24 },
      { emoji: '🍕', name: 'πίτσα', hue: 18 },
      { emoji: '🍟', name: 'πατάτες τηγανητές', hue: 46 },
      { emoji: '🌭', name: 'χοτ ντογκ', hue: 20 },
      { emoji: '🍣', name: 'σούσι', hue: 350 },
      { emoji: '🍜', name: 'νούτλς', hue: 36 },
      { emoji: '🥗', name: 'σαλάτα', hue: 120 },
      { emoji: '🍝', name: 'μακαρόνια', hue: 42 },
      { emoji: '🌮', name: 'τάκος', hue: 30 },
      { emoji: '🥞', name: 'τηγανίτες', hue: 38 },
      { emoji: '🧀', name: 'τυρί', hue: 48 },
      { emoji: '🍦', name: 'παγωτό χωνάκι', hue: 320 },
      { emoji: '🍩', name: 'ντόνατ', hue: 330 },
      { emoji: '🍰', name: 'τούρτα', hue: 340 },
      { emoji: '🍫', name: 'σοκολάτα', hue: 26 },
      { emoji: '🍿', name: 'ποπ κορν', hue: 44 },
      { emoji: '☕', name: 'καφές', hue: 28 },
      { emoji: '🧃', name: 'χυμός', hue: 32 },
      { emoji: '🥤', name: 'αναψυκτικό', hue: 200 },
      { emoji: '🍵', name: 'τσάι', hue: 110 },
      { emoji: '🍺', name: 'μπύρα', hue: 40 },
      { emoji: '🍷', name: 'κρασί', hue: 348 },
      { emoji: '🥛', name: 'γάλα', hue: 210 },
      { emoji: '🍹', name: 'κοκτέιλ', hue: 16 },
    ],
  },
  {
    id: 'christmas',
    label: 'Χριστούγεννα',
    icon: '🎄',
    themeColor: '#0b3d2e',
    symbols: [
      { emoji: '🎄', name: 'χριστουγεννιάτικο δέντρο', hue: 140 },
      { emoji: '🎅', name: 'Άγιος Βασίλης', hue: 356 },
      { emoji: '🤶', name: 'κυρία Βασίλη', hue: 350 },
      { emoji: '🦌', name: 'τάρανδος', hue: 30 },
      { emoji: '⛄', name: 'χιονάνθρωπος', hue: 200 },
      { emoji: '❄️', name: 'χιονονιφάδα χριστουγέννων', hue: 198 },
      { emoji: '🎁', name: 'δώρο', hue: 344 },
      { emoji: '🔔', name: 'καμπανούλα', hue: 46 },
      { emoji: '⭐', name: 'αστέρι κορυφής', hue: 48 },
      { emoji: '🕯️', name: 'χριστουγεννιάτικο κερί', hue: 38 },
      { emoji: '🧦', name: 'χριστουγεννιάτικη κάλτσα', hue: 0 },
      { emoji: '🍪', name: 'μπισκότο', hue: 34 },
      { emoji: '🍬', name: 'καραμέλα', hue: 330 },
      { emoji: '🧸', name: 'αρκουδάκι δώρο', hue: 28 },
      { emoji: '🛷', name: 'έλκηθρο', hue: 16 },
      { emoji: '🎀', name: 'φιόγκος', hue: 340 },
      { emoji: '🌟', name: 'λαμπερό αστέρι', hue: 44 },
      { emoji: '🏠', name: 'χριστουγεννιάτικο σπιτάκι', hue: 24 },
      { emoji: '🧣', name: 'κασκόλ', hue: 358 },
      { emoji: '🧤', name: 'γάντια χιονιού', hue: 210 },
      { emoji: '☃️', name: 'χιονάνθρωπος με χιόνι', hue: 205 },
      { emoji: '🍊', name: 'μανταρίνι', hue: 28 },
      { emoji: '🌰', name: 'κάστανο', hue: 26 },
      { emoji: '🕊️', name: 'περιστέρι', hue: 190 },
    ],
  },
  {
    id: 'chinese',
    label: 'Κινέζικα',
    icon: '🏮',
    themeColor: '#8c1d18',
    symbols: [
      { emoji: '🐲', name: 'δράκος', hue: 140 },
      { emoji: '🏮', name: 'φαναράκι', hue: 8 },
      { emoji: '🪭', name: 'βεντάλια', hue: 350 },
      { emoji: '🐼', name: 'πάντα', hue: 210 },
      { emoji: '⛩️', name: 'παγόδα', hue: 356 },
      { emoji: '🍵', name: 'τσάι', hue: 110 },
      { emoji: '🍜', name: 'νουντλς', hue: 36 },
      { emoji: '🎋', name: 'μπαμπού', hue: 130 },
      { emoji: '🌸', name: 'άνθος κερασιάς', hue: 330 },
      { emoji: '🧧', name: 'κόκκινος φάκελος', hue: 0 },
      { emoji: '🧨', name: 'πυροτέχνημα', hue: 16 },
      { emoji: '🌕', name: 'πανσέληνος', hue: 46 },
      { emoji: '🪙', name: 'χρυσό νόμισμα τύχης', hue: 44 },
      { emoji: '🫖', name: 'τσαγιέρα', hue: 200 },
      { emoji: '🍚', name: 'ρύζι', hue: 42 },
      { emoji: '🥟', name: 'ντάμπλινγκ', hue: 34 },
      { emoji: '🥠', name: 'μπισκότο τύχης', hue: 38 },
      { emoji: '🥢', name: 'ξυλάκια', hue: 26 },
      { emoji: '🔔', name: 'καμπάνα ναού', hue: 48 },
      { emoji: '🌉', name: 'γέφυρα', hue: 222 },
      { emoji: '⛰️', name: 'βουνό', hue: 150 },
      { emoji: '🌊', name: 'κύμα', hue: 202 },
      { emoji: '🐯', name: 'τίγρη', hue: 28 },
      { emoji: '🕯️', name: 'κερί ναού', hue: 40 },
    ],
  },
];

export function isThemeId(value: unknown): value is ThemeId {
  return (
    value === 'classic' ||
    value === 'wizard' ||
    value === 'forest' ||
    value === 'platform' ||
    value === 'food' ||
    value === 'christmas' ||
    value === 'chinese'
  );
}

export function normalizeThemeId(value: unknown): ThemeId {
  return isThemeId(value) ? value : DEFAULT_THEME;
}

export function getTheme(themeId: ThemeId): ThemeDefinition {
  return THEMES.find((theme) => theme.id === themeId) ?? (THEMES[0] as ThemeDefinition);
}
