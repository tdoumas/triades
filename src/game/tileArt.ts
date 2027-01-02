import type { ThemeId } from '../themes';

/** Device-only visual preference. It changes no game state or cloud schema. */
export type TileArt = 'illustrated' | 'emoji';
export const TILE_ART_KEY = 'triades-tile-art-v1';
type ReadStorage = Pick<Storage, 'getItem'>;
type WriteStorage = Pick<Storage, 'setItem'>;

export function readTileArt(storage: ReadStorage): TileArt {
  try {
    return storage.getItem(TILE_ART_KEY) === 'emoji' ? 'emoji' : 'illustrated';
  } catch {
    return 'illustrated';
  }
}

export function saveTileArt(storage: WriteStorage, mode: TileArt): void {
  try {
    storage.setItem(TILE_ART_KEY, mode);
  } catch {
    // The preference still works for the current session.
  }
}

// Explicit semantic mapping avoids silently changing pictures if the engine's
// symbols are reordered. Other themes intentionally continue to use emojis.
const CLASSIC_ART: Readonly<Record<string, string>> = {
  '🍎': 'apple', '🍌': 'banana', '🍉': 'watermelon', '🍋': 'lemon',
  '🍇': 'grapes', '🍓': 'strawberry', '🥝': 'kiwi', '🍍': 'pineapple',
  '🥑': 'avocado', '🥕': 'carrot', '🍰': 'cake', '🍪': 'cookie',
  '🍩': 'donut', '🍦': 'ice-cream', '🐢': 'turtle', '🐙': 'octopus',
  '🐰': 'rabbit', '🦊': 'fox', '🐼': 'panda', '🦋': 'butterfly',
  '🌻': 'sunflower', '🌈': 'rainbow', '🐠': 'fish', '🦉': 'owl',
};

export function tileArtPath(theme: ThemeId, mode: TileArt, emoji: string): string | null {
  if (theme !== 'classic' || mode !== 'illustrated') return null;
  const name = Object.hasOwn(CLASSIC_ART, emoji) ? CLASSIC_ART[emoji] : undefined;
  return name ? `triades-art/${name}.webp` : null;
}

/** Preserve keyed DOM reuse and labels. A broken image gracefully falls
 * back to its original emoji rather than making a puzzle unplayable. */
export function renderTileFace(face: HTMLElement, emoji: string, path: string | null): void {
  const key = path ?? emoji;
  if (face.dataset.faceKey === key) return;
  face.dataset.faceKey = key;
  if (!path) {
    face.textContent = emoji;
    return;
  }
  const image = document.createElement('img');
  image.className = 'tile-art-image';
  image.alt = '';
  image.draggable = false;
  image.addEventListener('error', () => {
    if (face.dataset.faceKey === key && face.contains(image)) face.textContent = emoji;
  }, { once: true });
  image.src = new URL(path, document.baseURI).href;
  face.replaceChildren(image);
}

export function clearTileFace(face: HTMLElement): void {
  delete face.dataset.faceKey;
  if (face.firstChild) face.replaceChildren();
}
