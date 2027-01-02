/**
 * Android/browser back-button navigation logic (pure, unit-tested).
 *
 * Screen hierarchy: home (depth 0) → game page (depth 1) → game
 * (depth 2). Back always walks up this hierarchy instead of leaving
 * the app: game → its game page → home → only then does the browser
 * exit to the previous page (or close the installed PWA). An open
 * dialog closes first; during a battle, back asks to leave exactly
 * like the 🚪 button (with its confirm), never silently.
 */

export type NavScreen =
  | 'home'
  | 'gameHome'
  | 'tiles'
  | 'spot'
  | 'draw'
  | 'arrows'
  | 'quiz'
  | 'lingo'
  | 'blocks'
  | 'solitaire'
  | 'necklace'
  | 'detective';

export function navDepth(screen: NavScreen): number {
  if (screen === 'home') return 0;
  if (screen === 'gameHome') return 1;
  return 2;
}

/** Screen one level up, or null at home (back then exits the app). */
export function parentScreen(screen: NavScreen): NavScreen | null {
  if (screen === 'home') return null;
  if (screen === 'gameHome') return 'home';
  return 'gameHome';
}

export type BackAction =
  | 'close-dialog'
  | 'leave-battle'
  | 'go-parent'
  | 'exit';

export function decideBack(input: {
  screen: NavScreen;
  dialogOpen: boolean;
  battleActive: boolean;
}): BackAction {
  if (input.dialogOpen) return 'close-dialog';
  if (input.battleActive && navDepth(input.screen) === 2) {
    return 'leave-battle';
  }
  return parentScreen(input.screen) ? 'go-parent' : 'exit';
}

export interface NavHistoryState {
  triadesNav: true;
  depth: number;
  screen: NavScreen;
}

export function navState(screen: NavScreen): NavHistoryState {
  return { triadesNav: true, depth: navDepth(screen), screen };
}

export function isNavState(value: unknown): value is NavHistoryState {
  if (!value || typeof value !== 'object') return false;
  const state = value as Record<string, unknown>;
  return (
    state.triadesNav === true &&
    typeof state.depth === 'number' &&
    typeof state.screen === 'string'
  );
}
