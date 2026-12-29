// No @types/node in this project; load node:fs dynamically for the audit.
const { readFileSync } = (await import('node:fs' as string)) as {
  readFileSync: (path: URL, encoding: string) => string;
};
import { describe, expect, it } from 'vitest';

// Regression: the waste fan was squeezed into a single top-row slot at
// 76% card width, so the open cards overlapped and hid each other's
// corners (user report 29/12). Waste now spans two columns with
// full-size cards. Also guards the AI artwork budget/precache wiring.
const css = readFileSync(new URL('../style.css', import.meta.url), 'utf8');
const game = readFileSync(new URL('./solitaireGame.ts', import.meta.url), 'utf8');
const vite = readFileSync(new URL('../../vite.config.ts', import.meta.url), 'utf8');

describe('solitaire UI audit', () => {
  it('waste spans two top-row columns, no gap slot', () => {
    expect(css).toMatch(/\.sol-waste \{\s*grid-column: span 2;/);
    expect(game).not.toContain('sol-gap');
  });

  it('waste cards are full-size with a readable fan step', () => {
    expect(css).toContain('.sol-waste .sol-card { width: calc(50% - 3px); }');
    expect(css).toContain('.sol-waste .waste-2 { left: 30px;');
  });

  it('AI backgrounds and card backs exist within budget and precache', () => {
    const assets = [
      'bg-felt',
      'bg-christmas',
      'bg-knit',
      'bg-cabin',
      'back-red',
      'back-blue',
      'back-green',
    ];
    let total = 0;
    for (const name of assets) {
      // Artwork is committed as base64 text (assets/solitaire/*.webp.b64)
      // and decoded into public/solitaire/ by the Vite plugin, so audit
      // the source that exists in a clean clone (tests run before build).
      const encoded = readFileSync(
        new URL(`../../assets/solitaire/${name}.webp.b64`, import.meta.url),
        'utf8',
      ).replace(/\s/g, '');
      const padding = encoded.endsWith('==') ? 2 : encoded.endsWith('=') ? 1 : 0;
      const size = (encoded.length / 4) * 3 - padding;
      expect(size, name).toBeGreaterThan(5_000);
      expect(size, name).toBeLessThan(60_000);
      total += size;
    }
    expect(total).toBeLessThan(220_000);
    expect(vite).toContain('webp');
    expect(vite).toContain('decode-solitaire-assets');
    expect(game).toContain('--sol-bg:url(');
    expect(game).toContain('--sol-back-img:url(');
  });

  it('card faces use pip layouts and royal motifs', () => {
    expect(game).toContain('PIP_LAYOUTS');
    expect(game).toContain('sol-royal-art');
    expect(css).toContain('.sol-pip');
  });
});
