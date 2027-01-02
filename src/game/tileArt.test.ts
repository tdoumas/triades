import { describe, expect, it } from 'vitest';
import { THEMES } from '../themes';
// @ts-ignore - node built-in used only by tests
import { existsSync } from 'node:fs';
import { readTileArt, saveTileArt, tileArtPath, TILE_ART_KEY } from './tileArt';

describe('illustrated tiles', () => {
  it('maps all 168 original symbols uniquely to committed assets', () => {
    const paths = THEMES.flatMap(theme => theme.symbols.map(({ emoji }) => tileArtPath(theme.id, 'illustrated', emoji)));
    expect(paths).toHaveLength(168);
    expect(paths.every(path => path && existsSync('assets/' + path + '.b64'))).toBe(true);
    expect(new Set(paths).size).toBe(168);
  });
  it('preserves emoji mode and unknown symbols for every theme', () => {
    for (const theme of THEMES) {
      expect(tileArtPath(theme.id, 'emoji', theme.symbols[0]!.emoji)).toBeNull();
      expect(tileArtPath(theme.id, 'illustrated', '❓')).toBeNull();
    }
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
