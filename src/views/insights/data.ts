/**
 * Phenometrics "Insights": which layers each kind of metric needs, reading
 * them for every year of a site, and the per-cell statistics the widgets show.
 *
 * Layers of one year come from one NetCDF on one grid, so their arrays are
 * cell-aligned: pairwise quantities (season length = OGMn − OGI, a value by
 * QA class) are computed cell by cell, never from medians of medians.
 */
import { MAX_CELL_BUDGET, readRaster } from '@/engine/netcdf';
import { baseLayerName, layerInfo, phenometricScaleType } from '@/lib/layers';
import type { SiteManifest } from '@/lib/types';
import { useAsyncData } from '../shared';

export const TIMING_ORDER = ['OGI', '50PCGI', 'OGMx', 'Peak', 'OGD', '50PCGD', 'OGMn'] as const;

/**
 * QA classes as defined by the product guide (Moon et al. 2023, ORNL DAAC
 * 10.3334/ORNLDAAC/2033): spline fit quality and the longest gap per segment.
 */
export const QA_CLASSES = [
  { value: 1, label: 'High', detail: 'Spline fit r > 0.75 and no gap over 30 days', color: 'var(--series-spline)' },
  { value: 2, label: 'Moderate', detail: 'Fit r < 0.75 or a gap over 30 days', color: 'var(--season-rise)' },
  { value: 3, label: 'Low', detail: 'Fit r < 0.75 with gaps under 30 days', color: '#d9a441' },
  { value: 4, label: 'No cycle', detail: 'No cycle detected, or the algorithm was not run', color: 'var(--border-strong)' },
] as const;

export type InsightKind = 'timing' | 'greenness' | 'qa' | 'cycles' | 'observations' | 'other';

export interface InsightPlan {
  kind: InsightKind;
  /** The layer the user picked. */
  layer: string;
  /** '' for cycle 1, '_2' for the second detected cycle. */
  suffix: '' | '_2';
  /** Every layer to read for each year. */
  layers: string[];
  qaLayer: string | null;
}

export function insightKind(layer: string): InsightKind {
  const base = baseLayerName(layer);
  if (base === 'NumCycles') return 'cycles';
  if (base === 'numObs') return 'observations';
  const family = phenometricScaleType(layer);
  if (family === 'timing' || family === 'greenness' || family === 'qa') return family;
  return 'other';
}

export function planInsights(layer: string, available: string[]): InsightPlan {
  const kind = insightKind(layer);
  const suffix: '' | '_2' = /_2$/.test(layer) ? '_2' : '';
  const has = (l: string) => available.includes(l);
  const qa = has(`QA${suffix}`) ? `QA${suffix}` : null;
  const want: string[] = [layer];
  if (kind === 'timing') want.push(...TIMING_ORDER.map((t) => `${t}${suffix}`));
  if (kind === 'greenness') want.push(`OGI${suffix}`, `OGMn${suffix}`, `Peak${suffix}`);
  if (kind === 'qa') want.push('numObs');
  if (kind === 'cycles') want.push('Peak', 'Peak_2');
  if (kind === 'observations') want.push('QA');
  if (qa && kind !== 'cycles') want.push(qa);
  const layers = [...new Set(want)].filter((l) => l === layer || has(l));
  return { kind, layer, suffix, layers, qaLayer: qa };
}

export type YearLayers = Record<string, Float32Array | null>;
export interface InsightData {
  years: number[];
  byYear: Record<number, YearLayers>;
}

export function useInsightData(manifest: SiteManifest | null, plan: InsightPlan | null) {
  const years = [...new Set(manifest?.netcdf.map((n) => n.year) ?? [])].sort((a, b) => a - b);
  return useAsyncData<InsightData>(
    async ({ signal, onProgress }) => {
      const byYear: Record<number, YearLayers> = {};
      for (const year of years) {
        byYear[year] = {};
        for (const l of plan!.layers) {
          onProgress({ phase: 'netcdf', fraction: null, detail: `Reading ${l} · ${year}` });
          try {
            const slice = await readRaster(manifest!, year, l, MAX_CELL_BUDGET, { signal, onProgress });
            byYear[year][l] = slice.values;
          } catch (err) {
            if (signal.aborted) throw err;
            // A layer absent from one year's file is shown as absent, not as an error.
            byYear[year][l] = null;
          }
        }
      }
      return { years, byYear };
    },
    [manifest?.siteId, years.join(','), plan?.layers.join(',')],
    { enabled: Boolean(manifest && plan && years.length) },
  );
}

/* ------------------------------------------------------------------ stats */

export interface Summary {
  n: number;
  total: number;
  q10: number;
  q25: number;
  q50: number;
  q75: number;
  q90: number;
  mean: number;
  /** Sorted finite values. */
  values: Float32Array;
}

/** Cells to keep: finite, and passing the quality filter when one is set. */
export type CellMask = Uint8Array | null;

export function qualityMask(qa: Float32Array | null | undefined, maxClass: number | null): CellMask {
  if (!qa || maxClass === null) return null;
  const m = new Uint8Array(qa.length);
  for (let i = 0; i < qa.length; i++) m[i] = qa[i] >= 1 && qa[i] <= maxClass ? 1 : 0;
  return m;
}

export function summarize(values: Float32Array | null | undefined, mask: CellMask = null): Summary | null {
  if (!values) return null;
  const keep: number[] = [];
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (Number.isFinite(v) && (!mask || mask[i])) keep.push(v);
  }
  return fromList(keep, values.length);
}

function fromList(list: number[], total: number): Summary | null {
  if (list.length === 0) return null;
  const sorted = Float32Array.from(list).sort();
  const q = (p: number) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(p * (sorted.length - 1))))];
  let sum = 0;
  for (const v of sorted) sum += v;
  return { n: sorted.length, total, q10: q(0.1), q25: q(0.25), q50: q(0.5), q75: q(0.75), q90: q(0.9), mean: sum / sorted.length, values: sorted };
}

/** Per-cell difference b − a (e.g. season length OGMn − OGI), summarised. */
export function summarizeDiff(a: Float32Array | null | undefined, b: Float32Array | null | undefined, mask: CellMask = null): Summary | null {
  if (!a || !b || a.length !== b.length) return null;
  const out: number[] = [];
  for (let i = 0; i < a.length; i++) {
    const d = b[i] - a[i];
    if (Number.isFinite(d) && (!mask || mask[i])) out.push(d);
  }
  return fromList(out, a.length);
}

/** Share of valid cells holding each class value; `top` lumps everything at or above it. */
export function classShares(values: Float32Array | null | undefined, classes: number[], top?: number) {
  if (!values) return null;
  const counts = new Map<number, number>(classes.map((c) => [c, 0]));
  let n = 0;
  for (const raw of values) {
    if (!Number.isFinite(raw)) continue;
    const v = top !== undefined && raw >= top ? top : Math.round(raw);
    if (!counts.has(v)) continue;
    counts.set(v, counts.get(v)! + 1);
    n++;
  }
  if (n === 0) return null;
  return { n, shares: classes.map((c) => ({ value: c, count: counts.get(c)!, share: counts.get(c)! / n })) };
}

/** Median of `values` within each class of `by` (e.g. EVIarea by QA class). */
export function medianByClass(values: Float32Array | null | undefined, by: Float32Array | null | undefined, classes: number[]) {
  if (!values || !by || values.length !== by.length) return null;
  const groups = new Map<number, number[]>(classes.map((c) => [c, []]));
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    const c = Math.round(by[i]);
    if (Number.isFinite(v) && Number.isFinite(by[i]) && groups.has(c)) groups.get(c)!.push(v);
  }
  return classes.map((c) => {
    const s = fromList(groups.get(c)!, values.length);
    return { value: c, n: s?.n ?? 0, median: s?.q50 ?? null, q25: s?.q25 ?? null, q75: s?.q75 ?? null };
  });
}

export interface Paired {
  xs: Float32Array;
  ys: Float32Array;
  r: number | null;
}

/** Cell-aligned pairs where both are finite, with Pearson's r. */
export function pairs(x: Float32Array | null | undefined, y: Float32Array | null | undefined, mask: CellMask = null): Paired | null {
  if (!x || !y || x.length !== y.length) return null;
  const xs: number[] = [];
  const ys: number[] = [];
  for (let i = 0; i < x.length; i++) {
    if (Number.isFinite(x[i]) && Number.isFinite(y[i]) && (!mask || mask[i])) {
      xs.push(x[i]);
      ys.push(y[i]);
    }
  }
  if (xs.length < 3) return null;
  return { xs: Float32Array.from(xs), ys: Float32Array.from(ys), r: pearson(xs, ys) };
}

export function pearson(xs: ArrayLike<number>, ys: ArrayLike<number>): number | null {
  const n = xs.length;
  if (n < 3) return null;
  let mx = 0;
  let my = 0;
  for (let i = 0; i < n; i++) {
    mx += xs[i];
    my += ys[i];
  }
  mx /= n;
  my /= n;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - mx;
    const dy = ys[i] - my;
    sxy += dx * dy;
    sxx += dx * dx;
    syy += dy * dy;
  }
  return sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : null;
}

/** How to print a layer's values: dates for timing, whole numbers for counts. */
export function valueFormat(layer: string): (v: number) => string {
  const kind = insightKind(layer);
  if (kind === 'timing' || kind === 'cycles' || kind === 'observations' || kind === 'qa') return (v) => Math.round(v).toString();
  return (v) => (Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 10 ? v.toFixed(1) : v.toFixed(3));
}

export function unitsOf(layer: string): string {
  const u = layerInfo(layer).units;
  return u === 'unitless' ? '' : u;
}
