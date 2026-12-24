import { describe, expect, it } from 'vitest';
import type { Arrow } from './engine';
import {
  bodyLength,
  buildExitTrack,
  exitDurationMs,
  snakeEase,
  snakeWindow,
  trackLength,
} from './snake';

// Bent arrow: tail (1,3) → (1,2) → (2,2) → head (3,2) pointing right.
const bent: Arrow = {
  id: 1,
  cells: [
    [1, 3],
    [1, 2],
    [2, 2],
    [3, 2],
  ],
  dir: 'right',
};

describe('snake exit track', () => {
  it('track runs tail → head → beyond the edge', () => {
    const track = buildExitTrack(bent, 6);
    expect(track[0]).toEqual([1.5, 3.5]);
    expect(track[track.length - 2]).toEqual([3.5, 2.5]);
    const exit = track[track.length - 1] as [number, number];
    expect(exit[0]).toBeGreaterThan(6);
    expect(exit[1]).toBe(2.5);
  });

  it('window at travel 0 is the resting arrow', () => {
    const track = buildExitTrack(bent, 6);
    const win = snakeWindow(track, bodyLength(bent), 0);
    expect(win.points[0]).toEqual([1.5, 3.5]);
    expect(win.head).toEqual([3.5, 2.5]);
    expect(win.headDir).toEqual([1, 0]);
  });

  it('bends travel along the body: mid-exit the tail has rounded the bend', () => {
    const track = buildExitTrack(bent, 6);
    const body = bodyLength(bent);
    // Travel 1: tail reaches the old bend cell (1,2) center.
    const win = snakeWindow(track, body, 1);
    expect(win.points[0]?.[0]).toBeCloseTo(1.5);
    expect(win.points[0]?.[1]).toBeCloseTo(2.5);
    expect(win.head[0]).toBeCloseTo(4.5);
    // Body is now straight horizontal — the bend straightened out.
    for (const [, y] of win.points) expect(y).toBeCloseTo(2.5);
  });

  it('at full travel the whole arrow is off the board', () => {
    const track = buildExitTrack(bent, 6);
    const body = bodyLength(bent);
    const win = snakeWindow(track, body, trackLength(track) - body);
    for (const [x] of win.points) expect(x).toBeGreaterThan(6);
    expect(win.headDir).toEqual([1, 0]);
  });

  it('head direction follows the track around a bend', () => {
    // Head segment points up; body trails to the right.
    const arrow: Arrow = {
      id: 2,
      cells: [
        [4, 4],
        [3, 4],
        [3, 3],
        [3, 2],
      ],
      dir: 'up',
    };
    const track = buildExitTrack(arrow, 6);
    const win = snakeWindow(track, bodyLength(arrow), 0.5);
    expect(win.headDir[0]).toBeCloseTo(0);
    expect(win.headDir[1]).toBeCloseTo(-1);
    expect(win.head[1]).toBeLessThan(2.5);
  });

  it('duration is clamped to 650–850ms and ease is monotonic', () => {
    const track = buildExitTrack(bent, 9);
    const ms = exitDurationMs(track, bodyLength(bent));
    expect(ms).toBeGreaterThanOrEqual(650);
    expect(ms).toBeLessThanOrEqual(850);
    expect(snakeEase(0)).toBe(0);
    expect(snakeEase(1)).toBeCloseTo(1);
    expect(snakeEase(0.5)).toBeLessThan(0.5); // accelerates
    expect(snakeEase(0.75)).toBeGreaterThan(snakeEase(0.5));
  });
});
