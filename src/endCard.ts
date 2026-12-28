/**
 * Shared solo end-of-game card: a centered cream card over a
 * semi-transparent backdrop (the final board stays partly visible),
 * big title, performance stars, key stats and big touch buttons.
 * Used by Τριάδες, Βρες τη Διαφορά, Βέλη, Κουίζ, Lingo and Μπλοκάκια solo modes so
 * every game ends the same way. Battle end screens are separate.
 *
 * Buttons carry a caller-supplied attribute string (e.g.
 * `data-arrows-action="solo-next"`) so each game keeps wiring clicks
 * through its existing action handler. The backdrop itself is inert:
 * tapping outside the card does nothing (kids tap everywhere).
 */

export interface EndCardButton {
  label: string;
  /** Full attribute string, e.g. `data-spot-action="solo-next"`. */
  actionAttr: string;
  primary?: boolean | undefined;
}

export interface EndCardOptions {
  title: string;
  /** 0–3 stars; omit to hide the star row (e.g. defeat cards). */
  stars?: number | undefined;
  /** Stat lines; may contain <strong>. Caller escapes user data. */
  stats?: string[] | undefined;
  /** Highlight line, e.g. «🏆 Νέο ρεκόρ!» */
  record?: string | undefined;
  buttons: EndCardButton[];
}

/** Βέλη: stars = drops remaining (3💧=⭐⭐⭐, 2=⭐⭐, 1=⭐). */
export function arrowsStars(dropsRemaining: number): number {
  return Math.min(3, Math.max(0, Math.round(dropsRemaining)));
}

/**
 * Βρες τη Διαφορά: flawless (no mistakes, no hints) = ⭐⭐⭐;
 * a couple of slips (mistakes + hints ≤ 2) = ⭐⭐; otherwise ⭐.
 */
export function spotStars(mistakes: number, hintsUsed: number): number {
  const slips = Math.max(0, mistakes) + Math.max(0, hintsUsed);
  if (slips === 0) return 3;
  if (slips <= 2) return 2;
  return 1;
}

/** Κουίζ: ≥90% correct = ⭐⭐⭐, ≥70% = ⭐⭐, ≥50% = ⭐, else none. */
export function quizStars(correct: number, total: number): number {
  if (total <= 0) return 0;
  const ratio = correct / total;
  if (ratio >= 0.9) return 3;
  if (ratio >= 0.7) return 2;
  if (ratio >= 0.5) return 1;
  return 0;
}

/**
 * Τριάδες: stars by boosters spent — none used = ⭐⭐⭐,
 * up to half of the starting boosters = ⭐⭐, more = ⭐.
 */
export function tilesStars(boostersUsed: number, boostersTotal: number): number {
  if (boostersUsed <= 0) return 3;
  if (boostersUsed * 2 <= boostersTotal) return 2;
  return 1;
}

/**
 * Lingo: solved in the first third of the attempts = ⭐⭐⭐,
 * second third = ⭐⭐, otherwise ⭐; unsolved = no stars.
 */
export function lingoStars(
  attemptsUsed: number,
  maxAttempts: number,
  solved: boolean,
): number {
  if (!solved || attemptsUsed <= 0 || maxAttempts <= 0) return 0;
  if (attemptsUsed * 3 <= maxAttempts) return 3;
  if (attemptsUsed * 3 <= maxAttempts * 2) return 2;
  return 1;
}

/**
 * Μπλοκάκια: stars by final score, with gentler thresholds for kids.
 * kids ⭐150 ⭐⭐350 ⭐⭐⭐600 · family/hard ⭐250 ⭐⭐550 ⭐⭐⭐950.
 */
export function blocksStars(
  score: number,
  difficulty: 'kids' | 'family' | 'hard',
): number {
  const thresholds = difficulty === 'kids' ? [150, 350, 600] : [250, 550, 950];
  if (score >= (thresholds[2] as number)) return 3;
  if (score >= (thresholds[1] as number)) return 2;
  if (score >= (thresholds[0] as number)) return 1;
  return 0;
}

/** Πασιέντζα: win fast = ⭐⭐⭐, win = ⭐⭐ (⭐⭐⭐ also for a big
 * score), unfinished by foundation cards (40+ = ⭐⭐, 26+ = ⭐). */
export function solitaireStars(
  score: number,
  foundationCards: number,
  won: boolean,
  elapsedMs: number,
): number {
  if (won) return elapsedMs <= 6 * 60_000 || score >= 700 ? 3 : 2;
  if (foundationCards >= 40) return 2;
  if (foundationCards >= 26) return 1;
  return 0;
}

export function starsHtml(stars: number): string {
  const filled = Math.min(3, Math.max(0, Math.round(stars)));
  const row = Array.from({ length: 3 }, (_, i) =>
    i < filled
      ? '<span class="endcard-star" aria-hidden="true">⭐</span>'
      : '<span class="endcard-star empty" aria-hidden="true">☆</span>',
  ).join('');
  return `<div class="endcard-stars" role="img" aria-label="${filled} από 3 αστέρια">${row}</div>`;
}

export function endCardHtml(options: EndCardOptions): string {
  const stats = (options.stats ?? [])
    .map((line) => `<p class="endcard-stat">${line}</p>`)
    .join('');
  const buttons = options.buttons
    .map(
      (button) =>
        `<button type="button" class="endcard-btn${button.primary ? ' primary' : ''}" ${button.actionAttr}>${button.label}</button>`,
    )
    .join('');
  return `<div class="endcard-backdrop">
    <div class="endcard" role="dialog" aria-modal="true" aria-label="${options.title}">
      <h2 class="endcard-title">${options.title}</h2>
      ${options.stars !== undefined ? starsHtml(options.stars) : ''}
      ${stats}
      ${options.record ? `<p class="endcard-record">${options.record}</p>` : ''}
      <div class="endcard-actions">${buttons}</div>
    </div>
  </div>`;
}
