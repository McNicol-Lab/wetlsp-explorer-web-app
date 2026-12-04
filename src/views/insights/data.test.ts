import { describe, expect, it } from 'vitest';
import { classShares, insightKind, medianByClass, pairs, planInsights, qualityMask, summarize, summarizeDiff } from './data';

const f = (...v: number[]) => Float32Array.from(v);
const ALL = ['OGI', '50PCGI', 'OGMx', 'Peak', 'OGD', '50PCGD', 'OGMn', 'EVImax', 'EVIamp', 'EVIarea', 'QA', 'NumCycles', 'numObs', 'OGI_2', 'OGMn_2', 'Peak_2', 'QA_2', 'EVImax_2'];

describe('insight plans', () => {
  it('sorts each layer into its kind', () => {
    expect(insightKind('OGI')).toBe('timing');
    expect(insightKind('50PCGD_2')).toBe('timing');
    expect(insightKind('EVIarea')).toBe('greenness');
    expect(insightKind('QA_2')).toBe('qa');
    expect(insightKind('NumCycles')).toBe('cycles');
    expect(insightKind('numObs')).toBe('observations');
  });

  it('reads the matching cycle’s companions', () => {
    const p = planInsights('EVImax_2', ALL);
    expect(p.suffix).toBe('_2');
    expect(p.qaLayer).toBe('QA_2');
    expect(p.layers).toEqual(['EVImax_2', 'OGI_2', 'OGMn_2', 'Peak_2', 'QA_2']);
  });

  it('skips companions the files do not have', () => {
    const p = planInsights('OGI', ['OGI', 'OGMn']);
    expect(p.layers).toEqual(['OGI', 'OGMn']);
    expect(p.qaLayer).toBeNull();
  });
});

describe('cell statistics', () => {
  it('ignores fill cells and applies the quality mask', () => {
    const v = f(10, NaN, 30, 40);
    expect(summarize(v)!.n).toBe(3);
    const mask = qualityMask(f(1, 1, 3, 2), 2);
    const s = summarize(v, mask)!;
    expect(s.n).toBe(2);
    expect(s.total).toBe(4);
    expect([...s.values]).toEqual([10, 40]);
  });

  it('takes season length cell by cell, not from medians', () => {
    // Medians: OGI 100, OGMn 300 → 200; per cell the lengths are 50, 200, 350.
    const s = summarizeDiff(f(100, 50, 100), f(150, 250, 450))!;
    expect([...s.values]).toEqual([50, 200, 350]);
    expect(s.q50).toBe(200);
  });

  it('lumps three or more cycles together', () => {
    const r = classShares(f(0, 1, 1, 2, 3, 5, NaN), [0, 1, 2, 3], 3)!;
    expect(r.n).toBe(6);
    expect(r.shares.map((x) => x.count)).toEqual([1, 2, 1, 2]);
  });

  it('splits values by class', () => {
    const r = medianByClass(f(1, 3, 10, 20, 99), f(1, 1, 2, 2, NaN), [1, 2, 3])!;
    expect(r.map((c) => c.n)).toEqual([2, 2, 0]);
    expect(r[2].median).toBeNull();
  });

  it('pairs only cells valid in both layers and gives r', () => {
    const p = pairs(f(1, 2, 3, NaN, 5), f(2, 4, 6, 8, 10))!;
    expect(p.xs.length).toBe(4);
    expect(p.r).toBeCloseTo(1, 10);
  });
});
