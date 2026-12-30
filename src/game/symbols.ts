export interface TileSymbol {
  emoji: string;
  name: string; // Greek name, used for accessible labels
  hue: number; // pastel tile background
}

/**
 * Original symbol set: fruit, food, animals and nature.
 * Audited for visual distinctness at phone size (see
 * docs/tile-distinctness.md): no two symbols share both a similar
 * silhouette and a similar dominant colour, so shape + colour act as
 * redundant cues instead of colour alone.
 */
export const SYMBOLS: TileSymbol[] = [
  { emoji: '🍎', name: 'μήλο', hue: 4 },
  { emoji: '🍌', name: 'μπανάνα', hue: 109 },
  { emoji: '🍉', name: 'καρπούζι', hue: 214 },
  { emoji: '🍋', name: 'λεμόνι', hue: 319 },
  { emoji: '🍇', name: 'σταφύλι', hue: 64 },
  { emoji: '🍓', name: 'φράουλα', hue: 169 },
  { emoji: '🥝', name: 'ακτινίδιο', hue: 274 },
  { emoji: '🍍', name: 'ανανάς', hue: 19 },
  { emoji: '🥑', name: 'αβοκάντο', hue: 124 },
  { emoji: '🥕', name: 'καρότο', hue: 229 },
  { emoji: '🍰', name: 'τούρτα', hue: 334 },
  { emoji: '🍪', name: 'μπισκότο', hue: 79 },
  { emoji: '🍩', name: 'ντόνατ', hue: 184 },
  { emoji: '🍦', name: 'παγωτό', hue: 289 },
  { emoji: '🐢', name: 'χελώνα', hue: 34 },
  { emoji: '🐙', name: 'χταπόδι', hue: 139 },
  { emoji: '🐰', name: 'κουνελάκι', hue: 244 },
  { emoji: '🦊', name: 'αλεπού', hue: 349 },
  { emoji: '🐼', name: 'πάντα', hue: 94 },
  { emoji: '🦋', name: 'πεταλούδα', hue: 199 },
  { emoji: '🌻', name: 'ηλίανθος', hue: 304 },
  { emoji: '🌈', name: 'ουράνιο τόξο', hue: 49 },
  { emoji: '🐠', name: 'ψαράκι', hue: 154 },
  { emoji: '🦉', name: 'κουκουβάγια', hue: 259 },
];
