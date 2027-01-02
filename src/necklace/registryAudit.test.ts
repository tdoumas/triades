// No @types/node in this project; load node:fs dynamically for the audit.
const { readFileSync } = (await import('node:fs' as string)) as {
  readFileSync: (path: URL, encoding: string) => string;
};
import { describe, expect, it } from 'vitest';
import { GAMES } from '../gameHome';
import { GAME_SCORE_GAMES } from '../cloud/gameScores';
import { navDepth, parentScreen } from '../navHistory';

// Registry audit for the ninth game: present where it belongs (home card,
// game page, help, music gate, exit/back, records) and consistently
// absent from battle / open-battle / leaderboard flows (solo-only).
const main = readFileSync(new URL('../main.ts', import.meta.url), 'utf8');
const css = readFileSync(new URL('../style.css', import.meta.url), 'utf8');
const openBattles = readFileSync(new URL('../cloud/openBattles.ts', import.meta.url), 'utf8');
const queue = readFileSync(new URL('../cloud/queue.ts', import.meta.url), 'utf8');

describe('necklace registry audit', () => {
  it('is a registered game with help and a home card (no battle badge)', () => {
    expect(GAMES.necklace.name).toContain('Κολιέ');
    expect(GAMES.necklace.help.length).toBeGreaterThanOrEqual(4);
    expect(main).toContain('id="homeNecklaceBtn"');
    expect(main).toContain("openGameHome('necklace')");
    const card = main.slice(main.indexOf('homeNecklaceBtn'), main.indexOf('homeNecklaceBtn') + 500);
    expect(card).not.toContain('⚔️ Μάχη');
    expect(css).toContain('.home-card-necklace');
  });

  it('game page offers Play + Collection (+ parent), never battle/leaderboard', () => {
    expect(main).toContain('data-game-home="collection"');
    expect(main).toContain('data-game-home="parent"');
    expect(main).toContain("profile?.role === 'parent'");
    expect(main).toContain("isSoloOnly(currentGameHome)");
    expect(main).toContain('necklaceRecordRows(progress.necklace)');
  });

  it('is absent from leaderboard, open battles and score queue', () => {
    expect(GAME_SCORE_GAMES.map((meta) => meta.game)).not.toContain('necklace');
    expect(openBattles).not.toContain('necklace');
    expect(queue).not.toContain('necklace');
  });

  it('shell wiring: screen, music gate, exit/back hierarchy', () => {
    expect(main).toContain("case 'necklace':\n      return necklaceGame?.isPlaying");
    expect(main).toContain("$('necklaceGame').hidden = screen !== 'necklace'");
    expect(main).toContain('necklaceGame?.hide()');
    expect(main).toContain('necklaceGame?.openSolo()');
    expect(navDepth('necklace')).toBe(2);
    expect(parentScreen('necklace')).toBe('gameHome');
  });

  it('phone layout budget rules exist', () => {
    expect(css).toContain('.nk-stage');
    expect(css).toContain('clamp(104px, 21dvh, 152px)');
    expect(css).toContain('@media (max-height: 620px)');
    expect(css).toContain('grid-template-rows: repeat(5, 1fr)');
  });
});

describe('necklace v3 world audit', () => {
  it('chapter artwork ships as base64 WebP within the precache budget', async () => {
    const fs = (await import('node:fs' as string)) as {
      readFileSync: (path: URL, encoding: string) => string;
    };
    let total = 0;
    for (const bg of ['bg-garden', 'bg-lake', 'bg-workshop', 'bg-castle']) {
      const encoded = fs.readFileSync(
        new URL(`../../assets/necklace/${bg}.webp.b64`, import.meta.url),
        'utf8',
      );
      // WebP files start with RIFF....WEBP; base64 of that starts UklGR.
      expect(encoded.startsWith('UklGR'), bg).toBe(true);
      total += Math.floor((encoded.trim().length * 3) / 4);
    }
    expect(total).toBeLessThan(260_000);
    const vite = fs.readFileSync(new URL('../../vite.config.ts', import.meta.url), 'utf8');
    expect(vite).toContain("{ dir: 'solitaire', suffix: '.webp.b64' }");
    expect(vite).toContain("{ dir: 'necklace', suffix: '.webp.b64' }");
    expect(vite).toContain("{ dir: 'icons', suffix: '.png.b64' }");
    const gitignore = fs.readFileSync(new URL('../../.gitignore', import.meta.url), 'utf8');
    expect(gitignore).toContain('public/necklace/*.webp');
  });

  it('v3 views live in the necklace module; detective stays registered', () => {
    const ui = readFileSync(new URL('./necklaceGame.ts', import.meta.url), 'utf8');
    expect(ui).toContain("import './necklaceV3.css'");
    expect(ui).toContain('openMap');
    expect(ui).toContain('openDress');
    expect(ui).toContain('startMiniGame');
    expect(Object.keys(GAMES)).toHaveLength(10);
    expect(GAMES.detective.name).toContain('Φάκελος');
  });
});
