import { describe, expect, it } from 'vitest';
import { DUR, EASE, SPRING, easeCss, easeFn } from './anim';

describe('animation tokens', () => {
  it('ease curves start at 0 and end at 1', () => {
    for (const name of Object.keys(EASE) as (keyof typeof EASE)[]) {
      const fn = easeFn(name);
      expect(fn(0)).toBeCloseTo(0, 5);
      expect(fn(1)).toBeCloseTo(1, 5);
    }
  });

  it('pop curve overshoots, smooth curve does not', () => {
    const samples = Array.from({ length: 41 }, (_, i) => i / 40);
    expect(Math.max(...samples.map(easeFn('pop')))).toBeGreaterThan(1.05);
    expect(Math.max(...samples.map(easeFn('smooth')))).toBeLessThanOrEqual(1.001);
  });

  it('easeCss mirrors the token values', () => {
    expect(easeCss('pop')).toBe('cubic-bezier(0.2, 1.55, 0.35, 1)');
  });

  it('durations stay snappy (nothing over 600ms)', () => {
    for (const ms of Object.values(DUR)) expect(ms).toBeLessThanOrEqual(600);
    expect(DUR.press).toBeLessThan(DUR.fast);
  });

  it('entrance presets settle within 600ms', () => {
    for (const preset of Object.values(SPRING)) {
      expect(preset.duration).toBeLessThanOrEqual(0.6);
      expect(preset.ease).toHaveLength(4);
    }
  });
});
