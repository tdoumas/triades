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
      { emoji: '🪄', name: 'μαγικό ραβδί', hue: 258 },
      { emoji: '🦉', name: 'κουκουβάγια', hue: 3 },
      { emoji: '🧪', name: 'φίλτρο', hue: 108 },
      { emoji: '📖', name: 'βιβλίο ξορκιών', hue: 213 },
      { emoji: '🏰', name: 'κάστρο', hue: 318 },
      { emoji: '🐈‍⬛', name: 'μαύρη γάτα', hue: 63 },
      { emoji: '🔮', name: 'κρυστάλλινη σφαίρα', hue: 168 },
      { emoji: '⚡', name: 'αστραπή', hue: 273 },
      { emoji: '🚪', name: 'μαγική πόρτα', hue: 18 },
      { emoji: '🕯️', name: 'κερί', hue: 123 },
      { emoji: '🐉', name: 'δράκος', hue: 228 },
      { emoji: '🦄', name: 'μονόκερος', hue: 333 },
      { emoji: '🌙', name: 'φεγγάρι', hue: 78 },
      { emoji: '⭐', name: 'αστέρι', hue: 183 },
      { emoji: '🧙', name: 'μάγος', hue: 288 },
      { emoji: '🦇', name: 'νυχτερίδα', hue: 33 },
      { emoji: '🕷️', name: 'αράχνη', hue: 138 },
      { emoji: '🎃', name: 'κολοκύθα', hue: 243 },
      { emoji: '🦚', name: 'παγώνι', hue: 348 },
      { emoji: '🍎', name: 'δηλητηριασμένο μήλο', hue: 93 },
      { emoji: '🧭', name: 'πυξίδα', hue: 198 },
      { emoji: '🧿', name: 'μάτι προστασίας', hue: 303 },
      { emoji: '🍄', name: 'μαγικό μανιτάρι', hue: 48 },
      { emoji: '🐸', name: 'βάτραχος', hue: 153 },
    ],
  },
  {
    id: 'forest',
    label: 'Μαγικό Δάσος',
    icon: '🌿',
    themeColor: '#00a98f',
    symbols: [
      { emoji: '🍃', name: 'φύλλο', hue: 132 },
      { emoji: '🍄', name: 'μανιτάρι', hue: 237 },
      { emoji: '🦊', name: 'αλεπού του δάσους', hue: 342 },
      { emoji: '🐸', name: 'βάτραχος της λίμνης', hue: 87 },
      { emoji: '🦋', name: 'πεταλούδα του δάσους', hue: 192 },
      { emoji: '🦢', name: 'κύκνος', hue: 297 },
      { emoji: '🌸', name: 'άνθος', hue: 42 },
      { emoji: '🐌', name: 'σαλιγκάρι', hue: 147 },
      { emoji: '🐝', name: 'μέλισσα', hue: 252 },
      { emoji: '🌳', name: 'δέντρο', hue: 357 },
      { emoji: '🌈', name: 'ουράνιο τόξο του δάσους', hue: 102 },
      { emoji: '💧', name: 'σταγόνα νερού', hue: 207 },
      { emoji: '🍓', name: 'αγριοφράουλα', hue: 312 },
      { emoji: '🫐', name: 'μύρτιλα', hue: 57 },
      { emoji: '🐢', name: 'χελώνα', hue: 162 },
      { emoji: '🦉', name: 'κουκουβάγια του δάσους', hue: 267 },
      { emoji: '🐿️', name: 'σκίουρος', hue: 12 },
      { emoji: '🦩', name: 'φλαμίνγκο', hue: 117 },
      { emoji: '🐞', name: 'πασχαλίτσα', hue: 222 },
      { emoji: '🌻', name: 'ηλίανθος του δάσους', hue: 327 },
      { emoji: '🍇', name: 'σταφύλι', hue: 72 },
      { emoji: '🪨', name: 'πέτρα', hue: 177 },
      { emoji: '🦎', name: 'σαύρα', hue: 282 },
      { emoji: '🐰', name: 'κουνέλι', hue: 27 },
    ],
  },
  {
    id: 'platform',
    label: 'Arcade Πίστες',
    icon: '🍄',
    themeColor: '#10131f',
    symbols: [
      { emoji: '🍄', name: 'κόκκινο μανιτάρι', hue: 0 },
      { emoji: '⭐', name: 'χρυσό αστέρι', hue: 105 },
      { emoji: '💰', name: 'σάκος με νομίσματα', hue: 210 },
      { emoji: '🧱', name: 'τούβλο', hue: 315 },
      { emoji: '🐢', name: 'χελώνα πίστας', hue: 60 },
      { emoji: '🌼', name: 'λουλούδι δύναμης', hue: 165 },
      { emoji: '🔥', name: 'μπάλα φωτιάς', hue: 270 },
      { emoji: '⛄', name: 'χιονάνθρωπος', hue: 15 },
      { emoji: '🍃', name: 'φύλλο πτήσης', hue: 120 },
      { emoji: '👑', name: 'χρυσή κορώνα', hue: 225 },
      { emoji: '🚩', name: 'σημαία τερματισμού', hue: 330 },
      { emoji: '🏰', name: 'κάστρο πίστας', hue: 75 },
      { emoji: '🌈', name: 'ουράνιο τόξο', hue: 180 },
      { emoji: '⚡', name: 'κεραυνός ταχύτητας', hue: 285 },
      { emoji: '🫐', name: 'μύρτιλα', hue: 30 },
      { emoji: '🍓', name: 'φράουλα πίστας', hue: 135 },
      { emoji: '🎮', name: 'χειριστήριο', hue: 240 },
      { emoji: '👟', name: 'αθλητικό παπούτσι', hue: 345 },
      { emoji: '🔦', name: 'φακός', hue: 90 },
      { emoji: '🔨', name: 'σφυρί', hue: 195 },
      { emoji: '🪜', name: 'σκάλα', hue: 300 },
      { emoji: '🚀', name: 'πύραυλος', hue: 45 },
      { emoji: '💎', name: 'διαμάντι', hue: 150 },
      { emoji: '🎈', name: 'μπαλόνι', hue: 255 },
    ],
  },
  {
    id: 'food',
    label: 'Φαγητά & Ποτά',
    icon: '🍔',
    themeColor: '#e8590c',
    symbols: [
      { emoji: '🍔', name: 'μπέργκερ', hue: 24 },
      { emoji: '🍕', name: 'πίτσα', hue: 129 },
      { emoji: '🍟', name: 'πατάτες τηγανητές', hue: 234 },
      { emoji: '🌭', name: 'χοτ ντογκ', hue: 339 },
      { emoji: '🍣', name: 'σούσι', hue: 84 },
      { emoji: '🍜', name: 'νούτλς', hue: 189 },
      { emoji: '🥗', name: 'σαλάτα', hue: 294 },
      { emoji: '🍗', name: 'κοτόπουλο', hue: 39 },
      { emoji: '🌮', name: 'τάκος', hue: 144 },
      { emoji: '🍳', name: 'τηγανητό αυγό', hue: 249 },
      { emoji: '🧀', name: 'τυρί', hue: 354 },
      { emoji: '🍦', name: 'παγωτό χωνάκι', hue: 99 },
      { emoji: '🍩', name: 'ντόνατ', hue: 204 },
      { emoji: '🍮', name: 'κρέμα καραμελέ', hue: 309 },
      { emoji: '🍫', name: 'σοκολάτα', hue: 54 },
      { emoji: '🍿', name: 'ποπ κορν', hue: 159 },
      { emoji: '☕', name: 'καφές', hue: 264 },
      { emoji: '🧃', name: 'χυμός', hue: 9 },
      { emoji: '🥤', name: 'αναψυκτικό', hue: 114 },
      { emoji: '🫖', name: 'τσαγιέρα', hue: 219 },
      { emoji: '🍎', name: 'μήλο', hue: 324 },
      { emoji: '🍇', name: 'σταφύλι', hue: 69 },
      { emoji: '🥛', name: 'γάλα', hue: 174 },
      { emoji: '🍍', name: 'ανανάς', hue: 279 },
    ],
  },
  {
    id: 'christmas',
    label: 'Χριστούγεννα',
    icon: '🎄',
    themeColor: '#0b3d2e',
    symbols: [
      { emoji: '🎄', name: 'χριστουγεννιάτικο δέντρο', hue: 140 },
      { emoji: '🎅', name: 'Άγιος Βασίλης', hue: 245 },
      { emoji: '🧝', name: 'ξωτικό', hue: 350 },
      { emoji: '🦌', name: 'τάρανδος', hue: 95 },
      { emoji: '⛄', name: 'χιονάνθρωπος', hue: 200 },
      { emoji: '❄️', name: 'χιονονιφάδα χριστουγέννων', hue: 305 },
      { emoji: '🎁', name: 'δώρο', hue: 50 },
      { emoji: '🔔', name: 'καμπανούλα', hue: 155 },
      { emoji: '⭐', name: 'αστέρι κορυφής', hue: 260 },
      { emoji: '🕯️', name: 'χριστουγεννιάτικο κερί', hue: 5 },
      { emoji: '🧦', name: 'χριστουγεννιάτικη κάλτσα', hue: 110 },
      { emoji: '🍪', name: 'μπισκότο', hue: 215 },
      { emoji: '🍬', name: 'καραμέλα', hue: 320 },
      { emoji: '🧸', name: 'αρκουδάκι δώρο', hue: 65 },
      { emoji: '🛷', name: 'έλκηθρο', hue: 170 },
      { emoji: '🎺', name: 'τρομπέτα', hue: 275 },
      { emoji: '🔥', name: 'φωτιά τζακιού', hue: 20 },
      { emoji: '🏠', name: 'χριστουγεννιάτικο σπιτάκι', hue: 125 },
      { emoji: '🏂', name: 'σνόουμπορντ', hue: 230 },
      { emoji: '🧤', name: 'γάντια χιονιού', hue: 335 },
      { emoji: '⛸️', name: 'παγοπέδιλα', hue: 80 },
      { emoji: '🍊', name: 'μανταρίνι', hue: 185 },
      { emoji: '🍐', name: 'αχλάδι', hue: 290 },
      { emoji: '🐧', name: 'πιγκουίνος', hue: 35 },
    ],
  },
  {
    id: 'chinese',
    label: 'Κινέζικα',
    icon: '🏮',
    themeColor: '#8c1d18',
    symbols: [
      { emoji: '🐲', name: 'δράκος', hue: 8 },
      { emoji: '🏮', name: 'φαναράκι', hue: 113 },
      { emoji: '🪭', name: 'βεντάλια', hue: 218 },
      { emoji: '🐼', name: 'πάντα', hue: 323 },
      { emoji: '⛩️', name: 'παγόδα', hue: 68 },
      { emoji: '🍑', name: 'ροδάκινο', hue: 173 },
      { emoji: '🍜', name: 'νουντλς', hue: 278 },
      { emoji: '🎋', name: 'μπαμπού', hue: 23 },
      { emoji: '🌸', name: 'άνθος κερασιάς', hue: 128 },
      { emoji: '🧧', name: 'κόκκινος φάκελος', hue: 233 },
      { emoji: '🎆', name: 'πυροτεχνήματα', hue: 338 },
      { emoji: '🌕', name: 'πανσέληνος', hue: 83 },
      { emoji: '🧮', name: 'άβακας', hue: 188 },
      { emoji: '🫖', name: 'τσαγιέρα', hue: 293 },
      { emoji: '🍊', name: 'μανταρίνι', hue: 38 },
      { emoji: '🥟', name: 'ντάμπλινγκ', hue: 143 },
      { emoji: '🥮', name: 'φεγγαρόπιτα', hue: 248 },
      { emoji: '🦆', name: 'πάπια', hue: 353 },
      { emoji: '🪁', name: 'χαρταετός', hue: 98 },
      { emoji: '🌉', name: 'γέφυρα', hue: 203 },
      { emoji: '⛰️', name: 'βουνό', hue: 308 },
      { emoji: '🌊', name: 'κύμα', hue: 53 },
      { emoji: '🐯', name: 'τίγρη', hue: 158 },
      { emoji: '🐇', name: 'κουνέλι', hue: 263 },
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
