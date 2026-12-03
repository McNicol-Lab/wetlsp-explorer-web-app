import { describe, expect, it } from 'vitest';
import { niceTicks } from './RasterFigure';

describe('niceTicks', () => {
  it('lands on round metre values inside the range', () => {
    expect(niceTicks(483_018, 483_414, 4)).toEqual([483_100, 483_200, 483_300, 483_400]);
    expect(niceTicks(5_430_066, 5_430_333, 4)).toEqual([5_430_100, 5_430_150, 5_430_200, 5_430_250, 5_430_300]);
    expect(niceTicks(0, 1000, 5)).toEqual([0, 200, 400, 600, 800, 1000]);
  });
  it('returns nothing for an empty or invalid range', () => {
    expect(niceTicks(5, 5, 4)).toEqual([]);
    expect(niceTicks(Number.NaN, 1, 4)).toEqual([]);
  });
});
