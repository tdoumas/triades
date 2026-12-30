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

  it('has no visually identical symbols within a theme', () => {
    // Regression: Christmas once had both ⛄ (U+26C4) and ☃️ (U+2603+FE0F),
    // which render as the same snowman glyph but are different symbol ids,
    // so four "identical" tiles sat in the tray without clearing.
    const stripVariationSelectors = (emoji: string) => emoji.replace(/\uFE0F/g, '');
    // Distinct codepoints that render as (near-)identical glyphs.
    const lookalikeGroups: string[][] = [
      ['⛄', '☃'], // snowman without snow / snowman
      ['❄', '🌨'], // snowflake / cloud with snow (both read as a snowflake)
    ];

    for (const theme of THEMES) {
      const stripped = theme.symbols.map((symbol) => stripVariationSelectors(symbol.emoji));
      // Unique after stripping variation selectors: no ❄ vs ❄️ style pairs,
      // and no two symbols share the same base codepoint sequence.
      expect(new Set(stripped).size, theme.id).toBe(stripped.length);
      for (const group of lookalikeGroups) {
        const present = group.filter((emoji) => stripped.includes(emoji));
        expect(present.length, `${theme.id}: ${group.join('/')}`).toBeLessThanOrEqual(1);
      }
    }
  });


  it('keeps symbols maximally distinct: no confusable pairs, unique tile tints', () => {
    // Pairs that share silhouette AND dominant colour at phone size.
    // Audited 2026-12-30 (docs/tile-distinctness.md): e.g. the two stars,
    // Santa/Mrs Claus, cake/cupcake and dog/cat faces must never coexist
    // in one theme, because shape+colour then give no separating cue.
    const confusablePairs: [string, string][] = [
      ['⭐', '🌟'],
      ['🎅', '🤶'],
      ['🍰', '🧁'],
      ['🐶', '🐱'],
      ['🍓', '🍒'],
      ['☕', '🍵'],
      ['🪙', '🌕'],
      ['🎄', '🌲'],
    ];
    for (const theme of THEMES) {
      const emojis = new Set(theme.symbols.map((symbol) => symbol.emoji));
      for (const [a, b] of confusablePairs) {
        expect(emojis.has(a) && emojis.has(b), `${theme.id}: ${a}/${b}`).toBe(false);
      }
      // Tile tint is a redundant cue: every symbol gets its own hue,
      // evenly spread (15 degrees apart) so no two tiles share a tint
      // family and colour never has to carry identity alone.
      const hues = theme.symbols.map((symbol) => symbol.hue).sort((x, y) => x - y);
      expect(new Set(hues).size, theme.id).toBe(hues.length);
      for (let i = 0; i < hues.length; i++) {
        const next = hues[(i + 1) % hues.length] as number;
        const gap = (next - (hues[i] as number) + 360) % 360;
        expect(gap, `${theme.id} hue gap`).toBeGreaterThanOrEqual(12);
      }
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
