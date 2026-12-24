export interface TileSymbol {
  emoji: string;
  name: string; // Greek name, used for accessible labels
  hue: number; // pastel tile background
}

/** Original symbol set: fruit, food, animals and nature. */
export const SYMBOLS: TileSymbol[] = [
  { emoji: '🍎', name: 'μήλο', hue: 4 },
  { emoji: '🍐', name: 'αχλάδι', hue: 84 },
  { emoji: '🍊', name: 'πορτοκάλι', hue: 30 },
  { emoji: '🍋', name: 'λεμόνι', hue: 52 },
  { emoji: '🍇', name: 'σταφύλι', hue: 272 },
  { emoji: '🍓', name: 'φράουλα', hue: 340 },
  { emoji: '🍒', name: 'κεράσια', hue: 350 },
  { emoji: '🍑', name: 'ροδάκινο', hue: 18 },
  { emoji: '🥝', name: 'ακτινίδιο', hue: 96 },
  { emoji: '🍍', name: 'ανανάς', hue: 44 },
  { emoji: '🥑', name: 'αβοκάντο', hue: 120 },
  { emoji: '🥕', name: 'καρότο', hue: 24 },
  { emoji: '🍰', name: 'τούρτα', hue: 322 },
  { emoji: '🧁', name: 'καπκέικ', hue: 300 },
  { emoji: '🍩', name: 'ντόνατ', hue: 36 },
  { emoji: '🍦', name: 'παγωτό', hue: 200 },
  { emoji: '🐶', name: 'σκυλάκι', hue: 36 },
  { emoji: '🐱', name: 'γατάκι', hue: 210 },
  { emoji: '🐰', name: 'κουνελάκι', hue: 280 },
  { emoji: '🦊', name: 'αλεπού', hue: 22 },
  { emoji: '🐼', name: 'πάντα', hue: 160 },
  { emoji: '🦋', name: 'πεταλούδα', hue: 240 },
  { emoji: '🌻', name: 'ηλίανθος', hue: 48 },
  { emoji: '🌈', name: 'ουράνιο τόξο', hue: 190 },
];
