import { describe, expect, it } from 'vitest';
import { SYMBOLS } from './symbols';
import { readTileArt, saveTileArt, tileArtPath, TILE_ART_KEY } from './tileArt';

describe('classic illustrated tiles', () => {
  it('maps all 24 original symbols uniquely without changing symbol IDs', () => {
    const paths = SYMBOLS.map(({ emoji }) => tileArtPath('classic', 'illustrated', emoji));
    expect(paths).toHaveLength(24);
    expect(paths.every((path) => path?.startsWith('triades-art/'))).toBe(true);
    expect(new Set(paths).size).toBe(24);
  });
  it('preserves emojis for other themes, lite mode and unknown symbols', () => {
    expect(tileArtPath('forest', 'illustrated', '🍎')).toBeNull();
    expect(tileArtPath('classic', 'emoji', '🍎')).toBeNull();
    expect(tileArtPath('classic', 'illustrated', '❓')).toBeNull();
  });
  it('stores the visual mode locally and defaults safely', () => {
    const data = new Map<string, string>();
    const storage = {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => { data.set(key, value); },
    };
    expect(readTileArt(storage)).toBe('illustrated');
    saveTileArt(storage, 'emoji');
    expect(data.get(TILE_ART_KEY)).toBe('emoji');
    expect(readTileArt(storage)).toBe('emoji');
    expect(readTileArt({ getItem: () => { throw new Error('disabled'); } })).toBe('illustrated');
  });
});
