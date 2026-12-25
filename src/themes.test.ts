import { describe, expect, it } from 'vitest';
import { levelConfig } from './game/engine';
import { SYMBOLS } from './game/symbols';
import { DEFAULT_THEME, THEMES, getTheme, isThemeId, normalizeThemeId } from './themes';

describe('themes', () => {
  it('keeps the classic theme as the unchanged default', () => {
    expect(DEFAULT_THEME).toBe('classic');
    expect(getTheme('classic').symbols).toBe(SYMBOLS);
    expect(getTheme('classic').label).toBe('Κλασικό');
  });

  it('provides seven themes with enough unique symbols and names', () => {
    expect(THEMES.map((theme) => theme.id)).toEqual(['classic', 'wizard', 'forest', 'platform', 'food', 'christmas', 'chinese']);
    const maxVariety = Math.max(...Array.from({ length: 30 }, (_, i) => levelConfig(i + 1).symbolVariety));

    for (const theme of THEMES) {
      expect(theme.symbols.length).toBeGreaterThanOrEqual(maxVariety);
      expect(new Set(theme.symbols.map((symbol) => symbol.emoji)).size).toBe(theme.symbols.length);
      expect(new Set(theme.symbols.map((symbol) => symbol.name)).size).toBe(theme.symbols.length);
      expect(theme.label.length).toBeGreaterThan(0);
      expect(theme.themeColor).toMatch(/^#[0-9a-f]{6}$/i);
    }
  });

  it('validates and normalizes theme ids', () => {
    expect(isThemeId('wizard')).toBe(true);
    expect(isThemeId('forest')).toBe(true);
    expect(isThemeId('platform')).toBe(true);
    expect(isThemeId('chinese')).toBe(true);
    expect(isThemeId('unknown')).toBe(false);
    expect(normalizeThemeId('forest')).toBe('forest');
    expect(normalizeThemeId('platform')).toBe('platform');
    expect(normalizeThemeId('unknown')).toBe('classic');
    expect(normalizeThemeId(undefined)).toBe('classic');
    expect(normalizeThemeId(null)).toBe('classic');
  });
});
