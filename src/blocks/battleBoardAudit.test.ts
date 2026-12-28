// No @types/node in this project; load node:fs dynamically for the audit.
const { readFileSync } = (await import('node:fs' as string)) as {
  readFileSync: (path: URL, encoding: string) => string;
};
import { describe, expect, it } from 'vitest';

// Regression: battle wrapped boardHtml (a container-type:size stage) in
// another container-type:size wrap; nested size containment collapsed the
// stage height to 0 and the 9x9 board vanished (user screenshot 28/12).
const css = readFileSync(new URL('../style.css', import.meta.url), 'utf8');
const blocks = readFileSync(new URL('./blocksGame.ts', import.meta.url), 'utf8');
const arrows = readFileSync(new URL('../arrows/arrowsGame.ts', import.meta.url), 'utf8');

describe('battle board sizing audit', () => {
  it('no nested size-container wrap around blocks/arrows stage', () => {
    expect(blocks).not.toContain('blocks-board-wrap');
    expect(arrows).not.toContain('arrows-board-wrap');
    expect(css).not.toContain('.blocks-board-wrap');
    expect(css).not.toContain('.arrows-board-wrap');
  });
  it('stage is the single flex container with full width', () => {
    expect(css).toMatch(/\.blocks-stage \{[^}]*flex: 1;[^}]*width: 100%;[^}]*container-type: size;/s);
    expect(css).toMatch(/\.arrows-stage \{[^}]*flex: 1;[^}]*width: 100%;[^}]*container-type: size;/s);
  });
  it('countdown overlay renders inside the stage', () => {
    expect(blocks).toContain('overlay = \'\'');
    expect(arrows).toContain('overlay = \'\'');
  });
});
