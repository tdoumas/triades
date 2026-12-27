import { describe, expect, it } from 'vitest';
import {
  SPOT_DIFFICULTIES,
  SPOT_HIT_RADIUS,
  SPOT_ILLUSTRATIONS,
  createSpotScene,
  hitDifference,
  rankSpotPlayers,
  spotDifficultyConfig,
  spotDifficultyForCount,
  type SpotDifficulty,
  type SpotScene,
} from './scene';

const DIFFICULTIES: SpotDifficulty[] = ['kids', 'family', 'hard'];

/** Scaled distance in panel-width % (dy corrected for 4:3), as hitDifference. */
function scaled(ax: number, ay: number, bx: number, by: number): number {
  return Math.hypot(ax - bx, (ay - by) * 0.75);
}

describe('SPOT_ILLUSTRATIONS', () => {
  it('has the five illustrated scenes', () => {
    expect(SPOT_ILLUSTRATIONS.map((s) => s.id)).toEqual([
      'garden',
      'beach',
      'farm',
      'space',
      'winter',
    ]);
  });

  it('every scene has >=14 unique slots inside the viewBox', () => {
    for (const scene of SPOT_ILLUSTRATIONS) {
      expect(scene.slots.length).toBeGreaterThanOrEqual(14);
      const ids = scene.slots.map((s) => s.id);
      expect(new Set(ids).size).toBe(ids.length);
      for (const s of scene.slots) {
        for (const [x, y] of [
          [s.x, s.y],
          [s.xB ?? s.x, s.yB ?? s.y],
        ]) {
          expect(x).toBeGreaterThanOrEqual(14);
          expect(x).toBeLessThanOrEqual(386);
          expect(y).toBeGreaterThanOrEqual(14);
          expect(y).toBeLessThanOrEqual(286);
        }
        if (s.type === 'moved') {
          expect(Math.hypot((s.xB ?? s.x) - s.x, (s.yB ?? s.y) - s.y)).toBeGreaterThanOrEqual(36);
        }
      }
    }
  });

  it('every slot variant actually changes the picture', () => {
    for (const scene of SPOT_ILLUSTRATIONS) {
      const base = scene.render(() => false, 'test');
      for (const s of scene.slots) {
        const variant = scene.render((id) => id === s.id, 'test');
        expect(variant, `${scene.id}/${s.id}`).not.toBe(base);
      }
      const some = new Set(scene.slots.slice(0, 4).map((s) => s.id));
      expect(scene.render((id) => some.has(id), 'test')).toBe(
        scene.render((id) => some.has(id), 'test'),
      );
    }
  });

  it('scenes are rich illustrations, not emoji grids', () => {
    for (const scene of SPOT_ILLUSTRATIONS) {
      const svg = scene.render(() => false, 'test');
      expect(svg).toContain('viewBox="0 0 400 300"');
      expect((svg.match(/<(circle|ellipse|rect|path|line)/g) ?? []).length).toBeGreaterThan(60);
      expect(svg).not.toMatch(/[\u{1F300}-\u{1FAFF}]/u);
    }
  });
});

describe('createSpotScene', () => {
  it('is deterministic: same seed/round/difficulty, identical scene', () => {
    for (const difficulty of DIFFICULTIES) {
      expect(createSpotScene(42, 2, difficulty)).toEqual(createSpotScene(42, 2, difficulty));
    }
  });

  it('covers all five scenes across seeds', () => {
    const seen = new Set<string>();
    for (let seed = 1; seed <= 60; seed++) seen.add(createSpotScene(seed, 1).themeId);
    expect(seen).toEqual(new Set(SPOT_ILLUSTRATIONS.map((s) => s.id)));
  });

  it('selects 5/8/12 unique slots with separated centres', () => {
    for (const difficulty of DIFFICULTIES) {
      const config = spotDifficultyConfig(difficulty);
      for (let seed = 1; seed <= 40; seed++) {
        for (const round of [1, 2, 3]) {
          const scene = createSpotScene(seed * 7919, round, difficulty);
          expect(scene.differenceCount).toBe(config.differences);
          expect(scene.differences).toHaveLength(config.differences);
          expect(scene.hitRadius).toBe(config.hitRadius);
          expect(scene.differences.map((d) => d.index).sort((a, b) => a - b)).toEqual(
            Array.from({ length: config.differences }, (_, i) => i),
          );
          const slotIds = scene.differences.map((d) => d.slotId);
          expect(new Set(slotIds).size).toBe(slotIds.length);
          const illustration = SPOT_ILLUSTRATIONS.find((s) => s.id === scene.themeId);
          for (const d of scene.differences) {
            expect(illustration?.slots.some((s) => s.id === d.slotId)).toBe(true);
          }
          const anchors = scene.differences.flatMap((d) => [
            { x: d.xA, y: d.yA, id: d.slotId },
            ...(d.xB !== d.xA || d.yB !== d.yA ? [{ x: d.xB, y: d.yB, id: d.slotId }] : []),
          ]);
          for (let i = 0; i < anchors.length; i++) {
            for (let j = i + 1; j < anchors.length; j++) {
              const a = anchors[i] as (typeof anchors)[number];
              const b = anchors[j] as (typeof anchors)[number];
              if (a.id === b.id) continue;
              expect(scaled(a.x, a.y, b.x, b.y)).toBeGreaterThanOrEqual(9);
            }
          }
        }
      }
    }
  });

  it('panel B differs from panel A exactly at the selected slots', () => {
    for (const difficulty of DIFFICULTIES) {
      for (let seed = 1; seed <= 25; seed++) {
        const scene = createSpotScene(seed * 104729, 2, difficulty);
        const illustration = SPOT_ILLUSTRATIONS.find((s) => s.id === scene.themeId);
        if (!illustration) throw new Error('unknown scene');
        const selected = new Set(scene.differences.map((d) => d.slotId));
        expect(scene.svgA).toBe(illustration.render(() => false, `spot-${illustration.id}-a`));
        expect(scene.svgB).toBe(
          illustration.render((id) => selected.has(id), `spot-${illustration.id}-b`),
        );
        expect(scene.svgA).not.toBe(scene.svgB);
      }
    }
  });

  it('difference anchors match the slot centres in panel percentages', () => {
    for (let seed = 1; seed <= 30; seed++) {
      const scene = createSpotScene(seed * 31, 1, 'hard');
      const illustration = SPOT_ILLUSTRATIONS.find((s) => s.id === scene.themeId);
      for (const d of scene.differences) {
        const slotDef = illustration?.slots.find((s) => s.id === d.slotId);
        if (!slotDef) throw new Error('missing slot');
        expect(d.type).toBe(slotDef.type);
        expect(d.xA).toBeCloseTo(slotDef.x / 4, 1);
        expect(d.yA).toBeCloseTo(slotDef.y / 3, 1);
        expect(d.xB).toBeCloseTo((slotDef.xB ?? slotDef.x) / 4, 1);
        expect(d.yB).toBeCloseTo((slotDef.yB ?? slotDef.y) / 3, 1);
      }
    }
  });

  it('claim index mapping: index i is the same slot for every player', () => {
    for (const difficulty of DIFFICULTIES) {
      const host = createSpotScene(123456, 3, difficulty);
      const guest = createSpotScene(123456, 3, difficulty);
      expect(guest.differences).toEqual(host.differences);
      expect(guest.svgA).toBe(host.svgA);
      expect(guest.svgB).toBe(host.svgB);
    }
  });
});

describe('spot difficulty helpers', () => {
  it('maps counts to difficulties', () => {
    expect(SPOT_DIFFICULTIES.map((d) => d.differences)).toEqual([5, 8, 12]);
    expect(spotDifficultyForCount(5)).toBe('kids');
    expect(spotDifficultyForCount(8)).toBe('family');
    expect(spotDifficultyForCount(12)).toBe('hard');
    expect(spotDifficultyForCount(7)).toBe('kids');
  });
});

function syntheticScene(
  differences: Array<Omit<SpotScene['differences'][number], 'slotId'>>,
): SpotScene {
  return {
    seed: 1,
    difficulty: 'kids',
    differenceCount: differences.length,
    hitRadius: SPOT_HIT_RADIUS,
    themeId: 'garden',
    themeLabel: 'Κήπος',
    themeIcon: '🌻',
    svgA: '',
    svgB: '',
    differences: differences.map((d) => ({ ...d, slotId: `slot-${d.index}` })),
  };
}

describe('hitDifference', () => {
  const scene = syntheticScene([
    { index: 0, type: 'changed', xA: 20, yA: 20, xB: 20, yB: 20 },
    { index: 1, type: 'moved', xA: 80, yA: 80, xB: 30, yB: 80 },
    { index: 2, type: 'missing', xA: 60, yA: 30, xB: 60, yB: 30 },
  ]);
  const none = new Set<number>();

  it('hits an exact anchor on either panel', () => {
    expect(hitDifference(scene, 'A', 20, 20, none)).toBe(0);
    expect(hitDifference(scene, 'B', 20, 20, none)).toBe(0);
  });

  it('uses the panel-specific anchor for moved differences', () => {
    expect(hitDifference(scene, 'A', 80, 80, none)).toBe(1);
    expect(hitDifference(scene, 'B', 30, 80, none)).toBe(1);
    expect(hitDifference(scene, 'A', 30, 80, none)).toBeNull();
    expect(hitDifference(scene, 'B', 80, 80, none)).toBeNull();
  });

  it('is generous: hits within the radius and misses beyond it', () => {
    expect(hitDifference(scene, 'A', 20 + SPOT_HIT_RADIUS - 1, 20, none)).toBe(0);
    expect(hitDifference(scene, 'A', 20 + SPOT_HIT_RADIUS + 2, 20, none)).toBeNull();
    expect(hitDifference(scene, 'A', 50, 55, none)).toBeNull();
  });

  it('corrects dy for the 4:3 aspect, so the target is a screen circle', () => {
    expect(hitDifference(scene, 'A', 20, 20 + 14, none)).toBe(0);
    expect(hitDifference(scene, 'A', 20, 20 + 16, none)).toBeNull();
  });

  it('returns the nearest unfound difference and ignores found ones', () => {
    const close = syntheticScene([
      { index: 0, type: 'changed', xA: 40, yA: 50, xB: 40, yB: 50 },
      { index: 1, type: 'size', xA: 52, yA: 50, xB: 52, yB: 50 },
    ]);
    expect(hitDifference(close, 'A', 50, 50, none)).toBe(1);
    expect(hitDifference(close, 'A', 50, 50, new Set([1]))).toBe(0);
    expect(hitDifference(scene, 'A', 20, 20, new Set([0]))).toBeNull();
  });

  it('rejects non-finite coordinates', () => {
    expect(hitDifference(scene, 'A', Number.NaN, 20, none)).toBeNull();
    expect(hitDifference(scene, 'A', 20, Number.POSITIVE_INFINITY, none)).toBeNull();
  });

  it('hits every difference of a generated scene at its anchor', () => {
    for (const difficulty of DIFFICULTIES) {
      const generated = createSpotScene(99, 3, difficulty);
      for (const diff of generated.differences) {
        expect(hitDifference(generated, 'A', diff.xA, diff.yA, none)).toBe(diff.index);
        expect(hitDifference(generated, 'B', diff.xB, diff.yB, none)).toBe(diff.index);
      }
    }
  });
});

describe('rankSpotPlayers', () => {
  const player = (profileId: string, slot: number, score: number, status = 'finished') => ({
    profileId,
    slot,
    score,
    status,
  });

  it('orders by score descending with competition ranks', () => {
    const ranked = rankSpotPlayers([player('a', 0, 30), player('b', 1, 50), player('c', 2, 10)]);
    expect(ranked.map((p) => [p.profileId, p.rank])).toEqual([
      ['b', 1],
      ['a', 2],
      ['c', 3],
    ]);
  });

  it('shares rank on tied scores (1, 1, 3) and lists left players after', () => {
    const ranked = rankSpotPlayers([
      player('lefty', 0, 40, 'left'),
      player('stayed', 1, 40),
      player('low', 2, 5),
    ]);
    expect(ranked.map((p) => [p.profileId, p.rank])).toEqual([
      ['stayed', 1],
      ['lefty', 1],
      ['low', 3],
    ]);
  });

  it('does not mutate the input and handles an empty list', () => {
    const input = [player('a', 0, 10), player('b', 1, 20)];
    const ranked = rankSpotPlayers(input);
    expect(input.map((p) => p.profileId)).toEqual(['a', 'b']);
    expect(ranked).not.toBe(input);
    expect(rankSpotPlayers([])).toEqual([]);
  });
});
