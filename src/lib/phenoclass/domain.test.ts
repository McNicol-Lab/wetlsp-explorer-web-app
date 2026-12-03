import { describe, expect, it } from 'vitest';
import { CODE, REQUIRED_VARIABLES, STATUS } from './constants';
import { domainMask, readDomain } from './domain';
import { inspectYears, runDiagnostics, trainAndClassify } from './pipeline';
import { resolveGrid } from './grid';
import { regionsToGeoJson } from '../regions';

const ring = (x: number, y: number, width: number, height: number) =>
  [[x, y], [x + width, y], [x + width, y + height], [x, y + height], [x, y]];
const grid = resolveGrid({ width: 4, height: 3, x: null, y: null, rowsReversed: false,
  geoTransform: [0, 1, 0, 3, 0, -1], crsWkt: 'GEOGCS["WGS 84",AUTHORITY["EPSG","4326"]]' });
const geojson = regionsToGeoJson([
  { id: '1', source: 'drawn', name: 'Hole', pixelCount: 1, polygons: [[ring(0, 0, 3, 3), ring(1, 1, 1, 1)]] },
  { id: '2', source: 'drawn', name: 'Islands', pixelCount: 1, polygons: [[ring(2, 0, 2, 1)], [ring(3, 2, 1, 1)]] },
], 'test');
const domain = readDomain(geojson, 'Marsh');
const expected = [1, 1, 1, 1, 1, 0, 1, 0, 1, 1, 1, 1];
const ctx = { progress: () => {}, checkpoint: async () => {} };

describe('classification boundaries', () => {
  it('round-trips Pixel Map perimeters, unions overlaps and excludes holes on north-up rows', () => {
    expect(Array.from(domainMask(readDomain(JSON.stringify(domain), 'Reloaded'), grid))).toEqual(expected);
    expect(domain.features.map((f) => f.properties.region_name)).toEqual(['Hole', 'Islands']);
  });

  it('rejects empty, unsupported, misplaced and unclosed boundaries', () => {
    for (const g of [{ type: 'FeatureCollection', features: [] }, { type: 'Point', coordinates: [0, 0] },
      { type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 1]]] }]) {
      expect(() => readDomain(JSON.stringify(g), '')).toThrow();
    }
    const away = readDomain(JSON.stringify({ type: 'Polygon', coordinates: [ring(10, 10, 1, 1)] }), '');
    expect(() => domainMask(away, grid)).toThrow(/No raster cell/);
    expect(() => domainMask(domain, { ...grid, epsg: null, crsWkt: null })).toThrow(/coordinate reference/);
  });

  it('uses the same domain for inspection, diagnostics, scaler, labels, cover, consensus and model reuse', async () => {
    const sources = [2021, 2022, 2023].map((year) => ({ year, load: async () => ({
      grid, fingerprint: { year, path: '', size: 0, sha256: '', importedAt: 0 },
      input: { year, width: 4, height: 3, vars: Object.fromEntries(REQUIRED_VARIABLES.map((name) => [name, {
        values: expected.map((inside, i) => name === 'QA' ? (i === 8 ? 4 : 1) :
          name === 'NumCycles' || name === 'QA_2' ? 1 : inside ? i + 1 : 1000),
        scale: 1, offset: 0, fill: null, validMin: null, validMax: null,
      }])) },
    }) }));
    const inspection = await inspectYears(sources, ctx, domain);
    expect(inspection.years.map((y) => y.eligible)).toEqual([9, 9, 9]);
    expect((await runDiagnostics(sources, { domain, kMax: 2, nInit: 1 }, ctx)).sampleSize).toBe(27);
    const files = new Map<string, Uint8Array | Float32Array | string>();
    const sink = { write: async (name: string, data: Uint8Array | Float32Array | string) => { files.set(name, data); } };
    const opts = { siteId: 'test', k: 2, nInit: 1, sampleSize: 0, domain };
    const run = await trainAndClassify(sources, opts, ctx, sink);
    expect(run.model.scaler.nSamples).toBe(27);
    expect(run.model.scaler.mean[1]).toBeCloseTo((1+2+3+4+5+7+10+11+12)/9);
    expect(run.annual[0].cover).toMatchObject({ footprintCells: 10, classifiedCells: 9, gridCells: 12 });
    expect(run.consensus?.cover.footprintCells).toBe(10);
    expect(run.model.training?.domain).toEqual(domain);
    const labels = files.get('labels-2021.u8') as Uint8Array;
    expect(Array.from(labels, Boolean)).toEqual(expected.map((v, i) => Boolean(v) && i !== 8));
    expect((files.get('status-2021.u8') as Uint8Array)[5]).toBe(STATUS.OUTSIDE_DOMAIN);
    expect((files.get('consensus-valid-years.u8') as Uint8Array)[7]).toBe(CODE.OUTSIDE);
    await trainAndClassify(sources, { ...opts, model: run.model }, ctx, sink);
    expect(files.get('labels-2021.u8')).toEqual(labels);
  });
});

