// No @types/node in this project; load node:fs dynamically for the audit.
const { readFileSync } = (await import('node:fs' as string)) as {
  readFileSync: (path: URL, encoding: string) => string;
};
import { describe, expect, it } from 'vitest';
import { GAMES } from '../gameHome';
import { GAME_SCORE_GAMES } from '../cloud/gameScores';
import { navDepth, parentScreen } from '../navHistory';

// Registry audit for the tenth game: present where it belongs (home
// card, game page, help, music gate, exit/back, records, report) and
// consistently absent from battle / open-battle / leaderboard flows.
const main = readFileSync(new URL('../main.ts', import.meta.url), 'utf8');
const css = readFileSync(new URL('../style.css', import.meta.url), 'utf8');
const openBattles = readFileSync(new URL('../cloud/openBattles.ts', import.meta.url), 'utf8');
const queue = readFileSync(new URL('../cloud/queue.ts', import.meta.url), 'utf8');
const sync = readFileSync(new URL('../cloud/sync.ts', import.meta.url), 'utf8');
const game = readFileSync(new URL('./detectiveGame.ts', import.meta.url), 'utf8');

describe('detective registry audit', () => {
  it('is a registered game with help and a home card (no battle badge)', () => {
    expect(GAMES.detective.name).toContain('Αγνώστου');
    expect(GAMES.detective.help.length).toBeGreaterThanOrEqual(4);
    expect(main).toContain('id="homeDetectiveBtn"');
    expect(main).toContain("openGameHome('detective')");
    const card = main.slice(main.indexOf('homeDetectiveBtn'), main.indexOf('homeDetectiveBtn') + 600);
    expect(card).not.toContain('⚔️ Μάχη');
    expect(css).toContain('.home-card-detective');
  });

  it('game page offers Play + files + report, never battle/leaderboard', () => {
    expect(main).toContain('data-game-home="detective-files"');
    expect(main).toContain('data-game-home="detective-report"');
    expect(main).toContain('detectiveRecordRows(progress.detective)');
    expect(main).toContain('isSoloOnly(currentGameHome)');
  });

  it('is absent from leaderboard, open battles and score queue', () => {
    expect(GAME_SCORE_GAMES.map((meta) => meta.game)).not.toContain('detective');
    expect(openBattles).not.toContain('detective');
    expect(queue).not.toContain('detective');
  });

  it('shell wiring: screen, music gate, exit/back hierarchy', () => {
    expect(main).toContain("case 'detective':\n      return detectiveGame?.isPlaying");
    expect(main).toContain("$('detectiveGame').hidden = screen !== 'detective'");
    expect(main).toContain('detectiveGame?.hide()');
    expect(main).toContain('detectiveGame?.openSolo()');
    expect(main).toContain("startMusic(activeScreen === 'detective' ? 'detective' : progress.theme)");
    expect(navDepth('detective')).toBe(2);
    expect(parentScreen('detective')).toBe('gameHome');
  });

  it('progress sync carries the detective column with staged fallback', () => {
    // Column sets are built per stage (full / no detective / legacy)
    // and carry the row version for optimistic concurrency.
    expect(sync).toContain("columns.push('necklace')");
    expect(sync).toContain("columns.push('detective')");
    expect(sync).toContain("columns.push('version')");
    expect(sync).toContain('ProgressColumnStage');
  });

  it('autosaves the open case and never restarts it silently', () => {
    // Every render while playing autosaves; hide (back/exit) saves,
    // pauses the clock and toasts where she left off.
    expect(game).toContain('private autosave(): void');
    expect(game).toContain('this.autosave();\n    switch (this.view)');
    expect(game).toContain('Ο φάκελος έμεινε ανοιχτός εκεί που ήσουν');
    expect(game).toContain('this.timer.pause()');
    // Open case card = continue; restart and switching cases need
    // an explicit confirmation.
    expect(game).toContain('current?.caseId === value');
    expect(game).toContain('this.resumeCurrent()');
    expect(game).toContain("kind: 'switch'");
    expect(game).toContain("kind: 'restart'");
    expect(game).toContain('data-dt="restart-case"');
    expect(game).toContain('Συνέχισε τον ανοιχτό φάκελο');
    expect(css).toContain('.dt-file.open');
    expect(css).toContain('.dt-confirm');
  });

  it('home grid fits ten games and phone layout rules exist', () => {
    expect(css).toContain('grid-template-rows: repeat(5, 1fr)');
    expect(css).toContain('.dt-stage');
    expect(css).toContain('@media (max-height: 620px)');
    // Necklace no longer spans two columns now that there are ten cards.
    const necklaceCard = css.slice(css.indexOf('.home-card-necklace {'), css.indexOf('.home-card-necklace {') + 220);
    expect(necklaceCard).not.toContain('span 2');
  });
});
