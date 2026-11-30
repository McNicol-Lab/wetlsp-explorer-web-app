/**
 * Does a NetCDF layer actually hold data for a site-year? The worker counts
 * valid cells and their range on the full-resolution grid before any pooling,
 * so a tiny read answers exactly: no valid cells, one constant value, or real
 * variation. Results are cached per site, year and layer.
 */
import { useEffect, useState } from 'react';
import { readRaster } from '@/engine/netcdf';
import type { SiteManifest } from '@/lib/types';

export type LayerState =
  | { kind: 'empty' }
  | { kind: 'constant'; value: number; cells: number }
  | { kind: 'varying'; min: number; max: number; cells: number };

const cache = new Map<string, Promise<LayerState>>();
const key = (site: string, year: number, layer: string) => `${site}|${year}|${layer}`;

export function probeLayer(manifest: SiteManifest, year: number, layer: string): Promise<LayerState> {
  const k = key(manifest.siteId, year, layer);
  let p = cache.get(k);
  if (!p) {
    p = readRaster(manifest, year, layer, 1000).then((s): LayerState =>
      s.finiteCount === 0
        ? { kind: 'empty' }
        : s.min === s.max
          ? { kind: 'constant', value: s.min, cells: s.finiteCount }
          : { kind: 'varying', min: s.min, max: s.max, cells: s.finiteCount },
    );
    p.catch(() => cache.delete(k));
    cache.set(k, p);
  }
  return p;
}

export interface LayerTarget {
  manifest: SiteManifest;
  year: number;
}

/** States for every target × layer, filled in as probes finish. */
export function useLayerAvailability(targets: LayerTarget[], layers: string[]): Record<string, LayerState> {
  const [states, setStates] = useState<Record<string, LayerState>>({});
  const sig = targets.map((t) => `${t.manifest.siteId}:${t.year}`).join(',') + '|' + layers.join(',');
  useEffect(() => {
    let alive = true;
    const jobs = targets.flatMap((t) => layers.map((l) => ({ t, l })));
    let next = 0;
    const worker = async () => {
      while (alive && next < jobs.length) {
        const { t, l } = jobs[next++];
        try {
          const st = await probeLayer(t.manifest, t.year, l);
          if (alive) setStates((s) => ({ ...s, [key(t.manifest.siteId, t.year, l)]: st }));
        } catch {
          /* unreadable layers simply stay unknown */
        }
      }
    };
    void Promise.all([worker(), worker()]);
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig]);
  return states;
}

export function layerStateOf(states: Record<string, LayerState>, site: string, year: number, layer: string): LayerState | undefined {
  return states[key(site, year, layer)];
}

/** Short words for a non-varying state, e.g. "no data" or "all = 0". */
export function describeState(st: LayerState | undefined): string | null {
  if (!st) return null;
  if (st.kind === 'empty') return 'no data';
  if (st.kind === 'constant') return `all = ${Number.isInteger(st.value) ? st.value : st.value.toFixed(3)}`;
  return null;
}
