import { describe, expect, it } from 'vitest';
import {
  SPOT_DIFFERENCES,
  SPOT_HIT_RADIUS,
  SPOT_THEMES,
  createSpotScene,
  hitDifference,
  rankSpotPlayers,
  spotDifficultyForCount,
  spotObjectCount,
  type SpotDifficulty,
  type SpotDifference,
  type SpotObject,
  type SpotScene,
} from './scene';

/** Distance in panel-width units, correcting y for the ~4:3 panel. */
function scaledDistance(ax: number, ay: number, bx: number, by: number): number {
  return Math.hypot(ax - bx, (ay - by) * 0.75);
}

function objectAt(objects: SpotObject[], x: number, y: number): SpotObject | undefined {
  return objects.find((o) => Math.abs(o.x - x) < 0.001 && Math.abs(o.y - y) < 0.001);
}

function minSeparation(objects: SpotObject[]): number {
  let min = Infinity;
  for (let i = 0; i < objects.length; i++) {
    for (let j = i + 1; j < objects.length; j++) {
      const a = objects[i] as SpotObject;
      const b = objects[j] as SpotObject;
      min = Math.min(min, scaledDistance(a.x, a.y, b.x, b.y));
    }
  }
  return min;
}

describe('spotObjectCount', () => {
  it('gives battle rounds 1..3 about 15/17/19 objects and caps at 20', () => {
    expect(spotObjectCount(1)).toBe(15);
    expect(spotObjectCount(2)).toBe(17);
    expect(spotObjectCount(3)).toBe(19);
    expect(spotObjectCount(4)).toBe(20);
    expect(spotObjectCount(10)).toBe(20);
    expect(spotObjectCount(100)).toBe(20);
  });

  it('clamps invalid rounds to round 1', () => {
    expect(spotObjectCount(0)).toBe(15);
    expect(spotObjectCount(-3)).toBe(15);
    expect(spotObjectCount(Number.NaN)).toBe(15);
  });
});

describe('SPOT_THEMES', () => {
  it('has the five themes, each with a Greek label, icon and >=38 distinct emoji', () => {
    expect(SPOT_THEMES.map((t) => t.id)).toEqual([
      'garden',
      'beach',
      'space',
      'farm',
      'winter',
    ]);
    for (const theme of SPOT_THEMES) {
      expect(theme.label.length).toBeGreaterThan(0);
      expect(theme.icon.length).toBeGreaterThan(0);
      expect(theme.pool.length).toBeGreaterThanOrEqual(38);
      expect(new Set(theme.pool).size).toBe(theme.pool.length);
    }
  });

  it('chooses every theme for some seed', () => {
    const seen = new Set<string>();
    for (let seed = 0; seed < 200; seed++) {
      seen.add(createSpotScene(seed, 1).themeId);
    }
    expect(seen).toEqual(new Set(SPOT_THEMES.map((t) => t.id)));
  });
});

describe('createSpotScene', () => {
  it('is deterministic for the same seed and round', () => {
    for (const [seed, round] of [
      [0, 1],
      [42, 2],
      [123456, 3],
      [-7, 4],
    ] as const) {
      expect(createSpotScene(seed, round)).toEqual(createSpotScene(seed, round));
    }
  });

  it('differs for different seeds and for different rounds', () => {
    const base = createSpotScene(42, 1);
    expect(createSpotScene(43, 1)).not.toEqual(base);
    expect(createSpotScene(42, 2)).not.toEqual(base);
    const scenes = new Set(
      Array.from({ length: 50 }, (_, seed) =>
        JSON.stringify(createSpotScene(seed, 1).objectsA),
      ),
    );
    expect(scenes.size).toBe(50);
  });

  it('produces valid scenes with one difference of each type across seeds/rounds', () => {
    for (let seed = 0; seed < 120; seed++) {
      for (const round of [1, 2, 3, 4, 7]) {
        const scene = createSpotScene(seed, round);
        const count = spotObjectCount(round);

        expect(scene.seed).toBe(seed);
        const theme = SPOT_THEMES.find((t) => t.id === scene.themeId);
        expect(theme).toBeDefined();
        expect(scene.themeLabel).toBe(theme?.label);
        expect(scene.themeIcon).toBe(theme?.icon);

        // Counts: A is the round count; B matches it because "missing"
        // (-1) and "extra" (+1) cancel out.
        expect(scene.objectsA).toHaveLength(count);
        expect(scene.objectsB).toHaveLength(count);

        // Exactly 5 differences, one of each type, indices 0..4.
        expect(scene.differences).toHaveLength(SPOT_DIFFERENCES);
        expect(new Set(scene.differences.map((d) => d.type))).toEqual(
          new Set(['missing', 'changed', 'size', 'moved', 'extra']),
        );
        expect(scene.differences.map((d) => d.index).sort()).toEqual([0, 1, 2, 3, 4]);

        for (const objects of [scene.objectsA, scene.objectsB]) {
          // Unique ids and unique emoji within a panel.
          expect(new Set(objects.map((o) => o.id)).size).toBe(objects.length);
          expect(new Set(objects.map((o) => o.emoji)).size).toBe(objects.length);
          // Positions inside safe margins, sane sizes, clear separation.
          for (const obj of objects) {
            expect(obj.x).toBeGreaterThanOrEqual(6);
            expect(obj.x).toBeLessThanOrEqual(94);
            expect(obj.y).toBeGreaterThanOrEqual(8);
            expect(obj.y).toBeLessThanOrEqual(92);
            expect(obj.size).toBeGreaterThanOrEqual(5);
            expect(obj.size).toBeLessThanOrEqual(17);
            expect(theme?.pool).toContain(obj.emoji);
          }
          expect(minSeparation(objects)).toBeGreaterThanOrEqual(11.5);
        }
        // Panel A sizes stay in the normal band; only the "size"
        // difference in panel B may leave it.
        for (const obj of scene.objectsA) {
          expect(obj.size).toBeGreaterThanOrEqual(9);
          expect(obj.size).toBeLessThanOrEqual(13);
        }

        checkDifferenceSemantics(scene);
      }
    }
  });
});

/** Verify each difference type really is what it claims, via the objects. */
function checkDifferenceSemantics(scene: SpotScene): void {
  const byIdA = new Map(scene.objectsA.map((o) => [o.id, o]));
  const byIdB = new Map(scene.objectsB.map((o) => [o.id, o]));

  for (const diff of scene.differences) {
    if (diff.type === 'missing') {
      const gone = objectAt(scene.objectsA, diff.xA, diff.yA);
      expect(gone).toBeDefined();
      expect(byIdB.has(gone?.id as number)).toBe(false);
      // Ghost spot in B is the same position, and nothing sits there.
      expect(diff.xB).toBe(diff.xA);
      expect(diff.yB).toBe(diff.yA);
      expect(objectAt(scene.objectsB, diff.xB, diff.yB)).toBeUndefined();
    } else if (diff.type === 'extra') {
      const added = objectAt(scene.objectsB, diff.xB, diff.yB);
      expect(added).toBeDefined();
      expect(byIdA.has(added?.id as number)).toBe(false);
      expect(diff.xA).toBe(diff.xB);
      expect(diff.yA).toBe(diff.yB);
      expect(objectAt(scene.objectsA, diff.xA, diff.yA)).toBeUndefined();
      // The extra emoji appears nowhere in panel A.
      expect(scene.objectsA.some((o) => o.emoji === added?.emoji)).toBe(false);
    } else if (diff.type === 'changed') {
      const a = objectAt(scene.objectsA, diff.xA, diff.yA);
      const b = objectAt(scene.objectsB, diff.xB, diff.yB);
      expect(a).toBeDefined();
      expect(b?.id).toBe(a?.id);
      expect(b?.emoji).not.toBe(a?.emoji);
      expect(b?.size).toBe(a?.size);
      expect(diff.xB).toBe(diff.xA);
      expect(diff.yB).toBe(diff.yA);
      // The new emoji is not used anywhere else in panel A.
      expect(scene.objectsA.some((o) => o.emoji === b?.emoji)).toBe(false);
    } else if (diff.type === 'size') {
      const a = objectAt(scene.objectsA, diff.xA, diff.yA);
      const b = objectAt(scene.objectsB, diff.xB, diff.yB);
      expect(a).toBeDefined();
      expect(b?.id).toBe(a?.id);
      expect(b?.emoji).toBe(a?.emoji);
      const ratio = (b?.size as number) / (a?.size as number);
      expect(ratio >= 1.55 || ratio <= 0.6).toBe(true);
      expect(diff.xB).toBe(diff.xA);
      expect(diff.yB).toBe(diff.yA);
    } else {
      // moved
      const a = objectAt(scene.objectsA, diff.xA, diff.yA);
      const b = objectAt(scene.objectsB, diff.xB, diff.yB);
      expect(a).toBeDefined();
      expect(b?.id).toBe(a?.id);
      expect(b?.emoji).toBe(a?.emoji);
      expect(b?.size).toBe(a?.size);
      // Clearly a different place, and the old spot is empty in B.
      expect(scaledDistance(diff.xA, diff.yA, diff.xB, diff.yB)).toBeGreaterThanOrEqual(
        scene.difficulty === 'kids' ? 25 : scene.difficulty === 'family' ? 23 : 21,
      );
      expect(objectAt(scene.objectsB, diff.xA, diff.yA)).toBeUndefined();
      expect(objectAt(scene.objectsA, diff.xB, diff.yB)).toBeUndefined();
    }
  }

  // Every object not involved in a difference is identical in both panels.
  const involved = new Set<number>();
  for (const diff of scene.differences) {
    const a = objectAt(scene.objectsA, diff.xA, diff.yA);
    const b = objectAt(scene.objectsB, diff.xB, diff.yB);
    if (a) involved.add(a.id);
    if (b) involved.add(b.id);
  }
  for (const obj of scene.objectsA) {
    if (!involved.has(obj.id)) {
      expect(byIdB.get(obj.id)).toEqual(obj);
    }
  }
}

/** Minimal hand-built scene for precise hit tests. */
function syntheticScene(differences: SpotDifference[]): SpotScene {
  return {
    seed: 0,
    difficulty: 'kids',
    differenceCount: differences.length,
    hitRadius: SPOT_HIT_RADIUS,
    themeId: 'garden',
    themeLabel: 'Κήπος',
    themeIcon: '🌻',
    objectsA: [],
    objectsB: [],
    differences,
  };
}


describe('spot difficulties', () => {
  const cases: Array<{
    difficulty: SpotDifficulty;
    differences: number;
    types: Record<string, number>;
    objects: [number, number, number];
    hitRadius: number;
    minSeparation: number;
  }> = [
    {
      difficulty: 'kids', differences: 5,
      types: { missing: 1, changed: 1, size: 1, moved: 1, extra: 1 },
      objects: [15, 17, 19], hitRadius: 11, minSeparation: 11.5,
    },
    {
      difficulty: 'family', differences: 8,
      types: { missing: 2, changed: 2, size: 1, moved: 1, extra: 2 },
      objects: [21, 23, 24], hitRadius: 9.5, minSeparation: 10,
    },
    {
      difficulty: 'hard', differences: 12,
      types: { missing: 3, changed: 3, size: 2, moved: 2, extra: 2 },
      objects: [25, 26, 27], hitRadius: 8.5, minSeparation: 9,
    },
  ];

  it('maps difference counts back to difficulties', () => {
    expect(spotDifficultyForCount(5)).toBe('kids');
    expect(spotDifficultyForCount(8)).toBe('family');
    expect(spotDifficultyForCount(12)).toBe('hard');
    expect(spotDifficultyForCount(7)).toBe('kids');
  });

  for (const c of cases) {
    it(`${c.difficulty}: ${c.differences} clear differences, enough props`, () => {
      for (const round of [1, 2, 3]) {
        expect(spotObjectCount(round, c.difficulty)).toBe(c.objects[round - 1]);
      }
      for (let seed = 0; seed < 60; seed++) {
        for (const round of [1, 2, 3]) {
          const scene = createSpotScene(seed, round, c.difficulty);
          expect(scene.difficulty).toBe(c.difficulty);
          expect(scene.differenceCount).toBe(c.differences);
          expect(scene.hitRadius).toBe(c.hitRadius);
          expect(scene.differences).toHaveLength(c.differences);
          expect(scene.differences.map((d) => d.index).sort((a, b) => a - b)).toEqual(
            Array.from({ length: c.differences }, (_, i) => i),
          );
          const typeCounts: Record<string, number> = {};
          for (const d of scene.differences) typeCounts[d.type] = (typeCounts[d.type] ?? 0) + 1;
          expect(typeCounts).toEqual(c.types);
          expect(scene.objectsA).toHaveLength(spotObjectCount(round, c.difficulty));
          // B = A - missing + extra.
          expect(scene.objectsB).toHaveLength(
            scene.objectsA.length - (c.types.missing as number) + (c.types.extra as number),
          );
          for (const objects of [scene.objectsA, scene.objectsB]) {
            expect(new Set(objects.map((o) => o.id)).size).toBe(objects.length);
            expect(new Set(objects.map((o) => o.emoji)).size).toBe(objects.length);
            expect(minSeparation(objects)).toBeGreaterThanOrEqual(c.minSeparation);
            for (const obj of objects) {
              expect(obj.x).toBeGreaterThanOrEqual(5);
              expect(obj.x).toBeLessThanOrEqual(95);
              expect(obj.y).toBeGreaterThanOrEqual(7);
              expect(obj.y).toBeLessThanOrEqual(93);
            }
          }
          checkDifferenceSemantics(scene);
          // Every anchor hits its own difference (anchors are separated
          // enough that the nearest hit is the right one).
          for (const diff of scene.differences) {
            expect(hitDifference(scene, 'A', diff.xA, diff.yA, new Set())).toBe(diff.index);
            expect(hitDifference(scene, 'B', diff.xB, diff.yB, new Set())).toBe(diff.index);
          }
        }
      }
    });
  }

  it('is deterministic per difficulty and differs between difficulties', () => {
    for (const difficulty of ['kids', 'family', 'hard'] as const) {
      expect(createSpotScene(7, 2, difficulty)).toEqual(createSpotScene(7, 2, difficulty));
    }
    expect(createSpotScene(7, 2, 'family')).not.toEqual(createSpotScene(7, 2, 'kids'));
    expect(createSpotScene(7, 2, 'hard')).not.toEqual(createSpotScene(7, 2, 'family'));
  });
});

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
    // The other panel's anchor is a miss on this panel.
    expect(hitDifference(scene, 'A', 30, 80, none)).toBeNull();
    expect(hitDifference(scene, 'B', 80, 80, none)).toBeNull();
  });

  it('is generous: hits within the radius and misses beyond it', () => {
    expect(hitDifference(scene, 'A', 20 + SPOT_HIT_RADIUS - 1, 20, none)).toBe(0);
    expect(hitDifference(scene, 'A', 20 + SPOT_HIT_RADIUS + 2, 20, none)).toBeNull();
    expect(hitDifference(scene, 'A', 50, 55, none)).toBeNull();
  });

  it('corrects dy for the 4:3 aspect, so the target is a screen circle', () => {
    // dy = 14% of height is 10.5 width-units: inside the radius.
    expect(hitDifference(scene, 'A', 20, 20 + 14, none)).toBe(0);
    // dy = 16% of height is 12 width-units: outside.
    expect(hitDifference(scene, 'A', 20, 20 + 16, none)).toBeNull();
  });

  it('returns the nearest unfound difference', () => {
    const close = syntheticScene([
      { index: 0, type: 'changed', xA: 40, yA: 50, xB: 40, yB: 50 },
      { index: 1, type: 'size', xA: 52, yA: 50, xB: 52, yB: 50 },
    ]);
    expect(hitDifference(close, 'A', 50, 50, none)).toBe(1);
    expect(hitDifference(close, 'A', 43, 50, none)).toBe(0);
    // Once the nearest is found, the next one within radius wins.
    expect(hitDifference(close, 'A', 50, 50, new Set([1]))).toBe(0);
  });

  it('ignores already-found differences', () => {
    expect(hitDifference(scene, 'A', 20, 20, new Set([0]))).toBeNull();
    expect(hitDifference(scene, 'A', 20, 20, new Set([0, 1, 2]))).toBeNull();
  });

  it('rejects non-finite coordinates', () => {
    expect(hitDifference(scene, 'A', Number.NaN, 20, none)).toBeNull();
    expect(hitDifference(scene, 'A', 20, Number.POSITIVE_INFINITY, none)).toBeNull();
  });

  it('hits every difference of a generated scene at its anchor', () => {
    const generated = createSpotScene(99, 3);
    for (const diff of generated.differences) {
      expect(hitDifference(generated, 'A', diff.xA, diff.yA, none)).toBe(diff.index);
      expect(hitDifference(generated, 'B', diff.xB, diff.yB, none)).toBe(diff.index);
    }
    const allFound = new Set(generated.differences.map((d) => d.index));
    for (const diff of generated.differences) {
      expect(hitDifference(generated, 'A', diff.xA, diff.yA, allFound)).toBeNull();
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
    const ranked = rankSpotPlayers([
      player('a', 0, 30),
      player('b', 1, 50),
      player('c', 2, 10),
    ]);
    expect(ranked.map((p) => [p.profileId, p.rank])).toEqual([
      ['b', 1],
      ['a', 2],
      ['c', 3],
    ]);
  });

  it('shares rank on tied scores (1, 1, 3)', () => {
    const ranked = rankSpotPlayers([
      player('a', 0, 50),
      player('b', 1, 50),
      player('c', 2, 20),
      player('d', 3, 20),
    ]);
    expect(ranked.map((p) => [p.profileId, p.rank])).toEqual([
      ['a', 1],
      ['b', 1],
      ['c', 3],
      ['d', 3],
    ]);
  });

  it('lists left players after non-left on a tie, but they share the rank', () => {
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

  it('keeps score primary: a left player with a higher score still leads', () => {
    const ranked = rankSpotPlayers([
      player('stayed', 0, 40),
      player('lefty', 1, 60, 'left'),
    ]);
    expect(ranked.map((p) => [p.profileId, p.rank])).toEqual([
      ['lefty', 1],
      ['stayed', 2],
    ]);
  });

  it('breaks remaining ties by slot order', () => {
    const ranked = rankSpotPlayers([
      player('c', 2, 10),
      player('a', 0, 10),
      player('b', 1, 10),
    ]);
    expect(ranked.map((p) => p.profileId)).toEqual(['a', 'b', 'c']);
    expect(ranked.every((p) => p.rank === 1)).toBe(true);
  });

  it('does not mutate the input and handles an empty list', () => {
    const input = [player('a', 0, 10), player('b', 1, 20)];
    const ranked = rankSpotPlayers(input);
    expect(input.map((p) => p.profileId)).toEqual(['a', 'b']);
    expect(ranked).not.toBe(input);
    expect(rankSpotPlayers([])).toEqual([]);
  });

  it('preserves extra fields on the player objects', () => {
    const ranked = rankSpotPlayers([{ ...player('a', 0, 10), name: 'Άννα' }]);
    expect(ranked[0]?.name).toBe('Άννα');
    expect(ranked[0]?.rank).toBe(1);
  });
});
