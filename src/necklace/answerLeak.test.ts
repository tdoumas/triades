import { describe, expect, it } from 'vitest';
import {
  chapterProgress,
  chapterStory,
  CHAPTERS,
  defaultNecklaceState,
  generateMission,
  type Mission,
  type MissionSlot,
  type NecklaceState,
} from './engine';
import { visualHtml } from './necklaceGame';

function seeded(seed: number): () => number {
  let value = seed >>> 0;
  return () => {
    value = (value * 1664525 + 1013904223) >>> 0;
    return value / 4294967296;
  };
}

function stateAt(level: number): NecklaceState {
  const state = defaultNecklaceState();
  state.categories.addition.level = level;
  state.categories.subtraction.level = level;
  state.categories.multiplication.level = level;
  state.categories.logic.level = level;
  return state;
}

/** Standalone numbers a child can read in the visual (text + aria labels),
 * excluding style geometry and the number-line tick scale. */
function visualNumbers(html: string): number[] {
  const withoutTicks = html.replace(/<div class="nk-line-ticks">.*?<\/div>/, '');
  const aria = [...withoutTicks.matchAll(/aria-label="([^"]*)"/g)].map((m) => m[1] as string);
  const text = withoutTicks
    .replace(/style="[^"]*"/g, '')
    .replace(/<[^>]+>/g, ' ');
  return [...text.matchAll(/\d+/g), ...aria.join(' ').matchAll(/\d+/g)].map((m) => Number(m[0]));
}

function textNumbers(text: string): number[] {
  return [...text.matchAll(/\d+/g)].map((m) => Number(m[0]));
}

const SLOTS: MissionSlot[] = ['addition', 'subtraction', 'multiplication', 'logic', 'mixed'];

function allMissions(): Mission[] {
  const missions: Mission[] = [];
  for (const level of [1, 2, 3, 4, 5, 6, 7]) {
    for (const slot of SLOTS) {
      const rng = seeded(level * 7919 + slot.length * 104729);
      for (let i = 0; i < 160; i++) missions.push(generateMission(slot, stateAt(level), rng));
    }
  }
  return missions;
}

describe('answer leaks', () => {
  it('place-value reverse hides the value, tens/ones keep it', () => {
    const rng = seeded(4242);
    let reverse = 0;
    let forward = 0;
    for (let i = 0; i < 4000 && (reverse < 20 || forward < 20); i++) {
      const mission = generateMission('addition', stateAt(7), rng);
      if (mission.kind !== 'place-value' || mission.visual.type !== 'place-value') continue;
      const html = visualHtml(mission);
      const n = mission.visual.n;
      if (mission.visual.hideValue) {
        reverse++;
        expect(html).toContain('<span class="nk-number-value">?</span>');
        expect(html).not.toContain(`<span class="nk-number-value">${n}</span>`);
        expect(mission.options[mission.correctIndex]?.value).toBe(n);
        expect(n % 10).not.toBe(0);
      } else {
        forward++;
        expect(html).toContain(`<span class="nk-number-value">${n}</span>`);
        expect(mission.prompt).toContain(String(n));
      }
    }
    expect(reverse).toBeGreaterThanOrEqual(20);
    expect(forward).toBeGreaterThanOrEqual(20);
  });

  it('no mission visual prints the correct answer unless the prompt gives it', () => {
    const kinds = new Set<string>();
    for (const mission of allMissions()) {
      kinds.add(mission.kind);
      const answer = mission.options[mission.correctIndex]?.value;
      if (answer === null || answer === undefined) continue;
      const given = new Set([...textNumbers(mission.prompt), ...textNumbers(mission.spoken)]);
      const shown = visualNumbers(visualHtml(mission));
      if (shown.includes(answer)) {
        expect(
          given.has(answer),
          `${mission.kind} L${mission.level} "${mission.prompt}" visual prints answer ${answer}`,
        ).toBe(true);
      }
      // Hint must never state the answer as a result.
      expect(mission.hint).not.toMatch(new RegExp(`(=|κάνουν|είναι) ${answer}([.!]|$)`));
      // Scaffold: its visual must not print its own answer as a label,
      // and neither prompt nor visual may print the main answer as a
      // given operand (computing it in the scaffold is the point).
      if (mission.scaffold) {
        const scaffold = mission.scaffold;
        const scaffoldAnswer = scaffold.options[scaffold.correctIndex]?.value;
        const scaffoldShown = visualNumbers(visualHtml({ ...mission, visual: scaffold.visual }));
        if (scaffoldAnswer !== null && scaffoldAnswer !== undefined
          && scaffoldShown.includes(scaffoldAnswer)) {
          expect(
            textNumbers(scaffold.prompt).includes(scaffoldAnswer),
            `${mission.kind} scaffold visual prints its answer ${scaffoldAnswer}`,
          ).toBe(true);
        }
        const scaffoldGiven = [...textNumbers(scaffold.prompt), ...scaffoldShown];
        // Operands derived from the main prompt (incl. their tens part)
        // may coincide with the answer value; that is not a hand-over.
        const derived = new Set(given);
        for (const n of given) {
          derived.add(Math.floor(n / 10) * 10);
          derived.add(Math.ceil((n + 1) / 10) * 10); // next ten (coins scaffold)
        }
        // Strict hand-over check for the kind that leaked: an operand that
        // merely coincides with the final answer in other kinds (e.g. a
        // two-step stage-1 operand) does not reveal it.
        if (mission.kind === 'missing-position'
          && scaffoldGiven.includes(answer) && !derived.has(answer)) {
          expect(
            scaffoldAnswer === answer,
            `${mission.kind} scaffold prints main answer ${answer} as given`,
          ).toBe(true);
          // Even when the scaffold computes the main answer, its prompt
          // must not start from the answer itself as a given operand.
          expect(
            textNumbers(scaffold.prompt)[0],
            `${mission.kind} scaffold prompt hands over answer ${answer}`,
          ).not.toBe(answer);
        }
      }
    }
    expect(kinds.size).toBeGreaterThanOrEqual(20);
  });

  it('balance beam stays level so tilt cannot reveal the heavier side', () => {
    const rng = seeded(99);
    let seen = 0;
    for (let i = 0; i < 4000 && seen < 10; i++) {
      const mission = generateMission('logic', stateAt(7), rng);
      if (mission.kind !== 'balance') continue;
      seen++;
      expect(visualHtml(mission)).toContain('rotate(0deg)');
    }
    expect(seen).toBe(10);
  });
});

describe('chapter seasons', () => {
  it('chapters cycle into new seasons instead of dead-ending at the castle', () => {
    const cases: Array<[number, string, number, number, number]> = [
      // completed, chapter, inChapter, season, completedSeasons
      [0, 'garden', 0, 1, 0],
      [5, 'lake', 0, 1, 0],
      [15, 'castle', 0, 1, 0],
      [19, 'castle', 4, 1, 0],
      [20, 'garden', 0, 2, 1],
      [25, 'lake', 0, 2, 1],
      [39, 'castle', 4, 2, 1],
      [40, 'garden', 0, 3, 2],
    ];
    for (const [count, id, inChapter, season, completedSeasons] of cases) {
      const progress = chapterProgress(count);
      expect(progress.chapter.id, `count ${count}`).toBe(id);
      expect(progress.inChapter, `count ${count}`).toBe(inChapter);
      expect(progress.season, `count ${count}`).toBe(season);
      expect(progress.completedSeasons, `count ${count}`).toBe(completedSeasons);
      expect(progress.toNext).toBe(5 - inChapter);
      expect(progress.unlocked).toBe(progress.index + 1);
    }
  });

  it('season 2+ story lines differ and cycle', () => {
    for (const chapter of CHAPTERS) {
      const s1 = chapterStory(chapter, 1);
      const s2 = chapterStory(chapter, 2);
      const s3 = chapterStory(chapter, 3);
      const s4 = chapterStory(chapter, 4);
      expect(s2.request).not.toBe(s1.request);
      expect(s3.request).not.toBe(s2.request);
      expect(s4.request).toBe(s2.request);
      expect(chapterProgress(20).request).toBe(chapterStory(CHAPTERS[0] as never, 2).request);
    }
  });
});
