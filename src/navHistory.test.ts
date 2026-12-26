import { describe, expect, it } from 'vitest';
import {
  decideBack,
  isNavState,
  navDepth,
  navState,
  parentScreen,
} from './navHistory';

describe('back-button hierarchy', () => {
  it('depths: home 0, game page 1, games 2', () => {
    expect(navDepth('home')).toBe(0);
    expect(navDepth('gameHome')).toBe(1);
    expect(navDepth('quiz')).toBe(2);
    expect(navDepth('tiles')).toBe(2);
  });

  it('parent: game → game page → home → null', () => {
    expect(parentScreen('lingo')).toBe('gameHome');
    expect(parentScreen('gameHome')).toBe('home');
    expect(parentScreen('home')).toBeNull();
  });

  it('dialog closes before any navigation', () => {
    expect(
      decideBack({ screen: 'quiz', dialogOpen: true, battleActive: true }),
    ).toBe('close-dialog');
    expect(
      decideBack({ screen: 'home', dialogOpen: true, battleActive: false }),
    ).toBe('close-dialog');
  });

  it('battle back = leave flow, never silent navigation', () => {
    expect(
      decideBack({ screen: 'arrows', dialogOpen: false, battleActive: true }),
    ).toBe('leave-battle');
  });

  it('solo game → game page, game page → home, home → exit', () => {
    expect(
      decideBack({ screen: 'spot', dialogOpen: false, battleActive: false }),
    ).toBe('go-parent');
    expect(
      decideBack({
        screen: 'gameHome',
        dialogOpen: false,
        battleActive: false,
      }),
    ).toBe('go-parent');
    expect(
      decideBack({ screen: 'home', dialogOpen: false, battleActive: false }),
    ).toBe('exit');
  });

  it('nav state round-trips through isNavState', () => {
    expect(isNavState(navState('draw'))).toBe(true);
    expect(isNavState(null)).toBe(false);
    expect(isNavState({ triadesNav: true })).toBe(false);
    expect(isNavState({ other: 1 })).toBe(false);
  });
});
