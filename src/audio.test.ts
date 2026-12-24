import { describe, expect, it } from 'vitest';
import { SOUND_PROFILES, getSoundProfile } from './audio';
import { THEMES } from './themes';

describe('theme sound profiles', () => {
  it('defines a distinct, modest-volume profile for every theme', () => {
    for (const theme of THEMES) {
      const profile = getSoundProfile(theme.id);
      expect(profile).toBe(SOUND_PROFILES[theme.id]);
      expect(profile.pitchScale).toBeGreaterThan(0);
      expect(profile.harmonicGain).toBeGreaterThan(0);
      expect(profile.harmonicGain).toBeLessThan(0.5);
      expect(profile.decayScale).toBeGreaterThan(0);
      expect(profile.masterGain).toBeGreaterThan(0);
      expect(profile.masterGain).toBeLessThanOrEqual(1);
    }
  });

  it('makes wizard sounds more bell-like and forest sounds softer', () => {
    expect(SOUND_PROFILES.wizard.harmonicGain).toBeGreaterThan(SOUND_PROFILES.classic.harmonicGain);
    expect(SOUND_PROFILES.wizard.decayScale).toBeGreaterThan(SOUND_PROFILES.classic.decayScale);
    expect(SOUND_PROFILES.forest.pitchScale).toBeLessThan(SOUND_PROFILES.classic.pitchScale);
    expect(SOUND_PROFILES.forest.decayScale).toBeLessThan(SOUND_PROFILES.classic.decayScale);
  });
});
