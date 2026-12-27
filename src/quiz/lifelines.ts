import type { QuizDifficulty, QuizPick } from './questions';

/**
 * Solo lifelines («βοήθειες») for the TV-stage quiz:
 * - 50:50 removes two wrong answers
 * - 🔄 αλλαγή swaps the question for a spare one
 * - 👥 κοινό shows a friendly audience vote (mostly right)
 * - 📞 βοήθεια phones a friend who hints at the answer
 *
 * Kids get two uses of each, everyone else one. Battle mode only offers
 * 50:50, arbitrated by the server (see the quiz lifeline migration) so
 * the correct answer never leaks before reveal.
 */

export type QuizLifelineId = 'fifty' | 'swap' | 'audience' | 'phone';

export const QUIZ_LIFELINES: Array<{
  id: QuizLifelineId;
  icon: string;
  label: string;
}> = [
  { id: 'fifty', icon: '50:50', label: '50:50 — φεύγουν δύο λάθος' },
  { id: 'swap', icon: '🔄', label: 'Αλλαγή ερώτησης' },
  { id: 'audience', icon: '👥', label: 'Βοήθεια κοινού' },
  { id: 'phone', icon: '📞', label: 'Τηλέφωνο σε φίλο' },
];

/** Uses per lifeline in one solo match (generous for kids). */
export function lifelineUses(difficulty: QuizDifficulty): number {
  return difficulty === 'kids' ? 2 : 1;
}

/**
 * Which two display indices 50:50 removes: two of the three wrong ones,
 * chosen with the supplied rng (Math.random in the game, seeded in tests).
 */
export function fiftyFiftyRemoved(
  correctDisplayIndex: number,
  rng: () => number = Math.random,
): number[] {
  const wrong = [0, 1, 2, 3].filter((i) => i !== correctDisplayIndex);
  // Fisher-Yates on the three wrong indices, keep the first two.
  for (let i = wrong.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = wrong[i] as number;
    wrong[i] = wrong[j] as number;
    wrong[j] = tmp;
  }
  return wrong.slice(0, 2).sort((a, b) => a - b);
}

/**
 * Audience vote percentages per display index (sums to 100). The correct
 * answer always leads with a friendly majority; removed (50:50) answers
 * get 0 and the vote concentrates on the remaining two.
 */
export function audiencePercents(
  correctDisplayIndex: number,
  removed: ReadonlySet<number> = new Set(),
  rng: () => number = Math.random,
): number[] {
  const alive = [0, 1, 2, 3].filter((i) => !removed.has(i));
  const correctShare =
    alive.length <= 2 ? 62 + Math.floor(rng() * 24) : 46 + Math.floor(rng() * 26);
  const rest = 100 - correctShare;
  const others = alive.filter((i) => i !== correctDisplayIndex);
  const weights = others.map(() => 0.35 + rng());
  const weightSum = weights.reduce((a, b) => a + b, 0);
  const percents = [0, 0, 0, 0];
  percents[correctDisplayIndex] = correctShare;
  let assigned = correctShare;
  others.forEach((displayIndex, i) => {
    if (i === others.length - 1) {
      percents[displayIndex] = 100 - assigned;
    } else {
      const share = Math.max(
        1,
        Math.round((rest * (weights[i] as number)) / weightSum),
      );
      percents[displayIndex] = share;
      assigned += share;
    }
  });
  return percents;
}

const PHONE_OPENERS = [
  'Γεια σου! Νομίζω πως το ξέρω αυτό…',
  'Χμ, για να σκεφτώ… Α, ναι!',
  'Εύκολο! Το έχω διαβάσει αυτό.',
  'Νομίζω πως είμαι σίγουρος/η…',
];

/**
 * Phone-a-friend hint: warm and helpful without just reading the answer
 * (kids get the first letter too, it is a lifeline after all).
 */
export function phoneHint(
  pick: QuizPick,
  difficulty: QuizDifficulty,
  rng: () => number = Math.random,
): string {
  const correctText =
    pick.question.options[pick.optionOrder[pick.correctDisplayIndex] as number] ?? '';
  const opener = PHONE_OPENERS[Math.floor(rng() * PHONE_OPENERS.length)] as string;
  const letter = correctText.trim().charAt(0).toUpperCase();
  if (difficulty === 'kids') {
    return `${opener} Η απάντηση ξεκινάει από «${letter}»!`;
  }
  return `${opener} Σκέψου την απάντηση που ξεκινάει από «${letter}»… έχω καλό προαίσθημα!`;
}
