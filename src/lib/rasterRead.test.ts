/**
 * Raster overlay reads, checked against GDAL. The fixtures were written with
 * rasterio 1.4 (GDAL) and netCDF4; `utm10n.reference.json` holds what GDAL
 * itself reports for them: corner coordinates reprojected to WGS 84, and
 * the value its `index()` finds under a probe point. NetCDF expectations are
 * netCDF4-python's own unpacked (masked and scaled) values.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readRaster } from './rasterRead';
import {
  colorize,
  colorizeClasses,
  overlayClassColors,
  overlayClasses,
  placeByCorners,
  poolMean,
  prefersClasses,
  valueStats,
} from './overlay';
import { CLASS_COLORS, STATUS_COLORS, geotiffPalette } from './phenoclass/palette';
import { writeGeoTiff } from './phenoclass/geotiff';
import { layerTransform } from './crs';

const FIX = join(__dirname, '__fixtures__');
const buf = (path: string) => {
  const b = readFileSync(path);
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
};
const ref = JSON.parse(readFileSync(join(FIX, 'utm10n.reference.json'), 'utf8')) as {
  corners: [number, number][];
  r: number;
  c: number;
  value: number;
  band2: number;
};

describe('GeoTIFF (GDAL-written, EPSG:32610)', () => {
  it('places the grid where GDAL does and reads the same cell values', async () => {
    const d = await readRaster('utm10n.tif', buf(join(FIX, 'utm10n.tif')));
    expect(d.format).toBe('GeoTIFF');
    expect([d.width, d.height, d.downsample]).toEqual([40, 30, 1]);
    expect(d.epsg).toBe(32610);
    d.corners.forEach((c, i) => {
      expect(c[0]).toBeCloseTo(ref.corners[i][0], 7);
      expect(c[1]).toBeCloseTo(ref.corners[i][1], 7);
    });
    expect(d.values[ref.r * d.width + ref.c]).toBe(ref.value);
    expect(Number.isNaN(d.values[0])).toBe(true); // GDAL nodata -9999
    expect(d.finiteCount).toBe(40 * 30 - 1);
    expect(d.placementErrorM).toBeLessThan(0.01);
    expect(d.choices).toEqual(['band 1', 'band 2']);
  });

  it('reads another band on request', async () => {
    const d = await readRaster('utm10n.tif', buf(join(FIX, 'utm10n.tif')), { choice: 'band 2' });
    expect(d.variable).toBe('band 2');
    expect(d.values[ref.r * d.width + ref.c]).toBe(ref.band2);
  });

  it('downsamples to the cell budget', async () => {
    const d = await readRaster('utm10n.tif', buf(join(FIX, 'utm10n.tif')), { maxCells: 300 });
    expect(d.downsample).toBe(2);
    expect([d.width, d.height]).toEqual([20, 15]);
    expect(d.sourceWidth).toBe(40);
  });
});

describe('NetCDF-4 (CF, latitude ascending)', () => {
  it('turns south-first rows north-up, drops fill, applies scale, takes the first time step', async () => {
    const d = await readRaster('cf.nc', buf(join(FIX, 'cf_lat_ascending.nc')));
    expect(d.format).toBe('NetCDF');
    expect(d.variable).toBe('flood');
    expect(d.choices).toEqual(['flood']);
    expect(d.units).toBe('cm');
    expect([d.width, d.height]).toEqual([80, 50]);
    expect(d.epsg).toBe(4326);
    // Stored value = lat_index·100 + lon_index, scale 0.5. Row 0 must be the northernmost (index 49).
    expect(d.values[0 * 80 + 3]).toBe((49 * 100 + 3) * 0.5);
    expect(d.values[49 * 80 + 3]).toBe(3 * 0.5);
    // The fill cell at (lat 5, lon 5) lands on row 49 - 5 after the flip.
    expect(Number.isNaN(d.values[44 * 80 + 5])).toBe(true);
    expect(d.bboxWgs84[0]).toBeCloseTo(-121.8005, 9);
    expect(d.bboxWgs84[3]).toBeCloseTo(38.0495, 9);
    expect(d.notes.join(' ')).toMatch(/first slice/);
  });

  it('refuses classic NetCDF-3 with a way forward', async () => {
    const classic = new TextEncoder().encode('CDF\x01\0\0\0\0').buffer;
    await expect(readRaster('old.nc', classic)).rejects.toThrow(/nccopy -k nc4/);
  });
});

describe('overlay helpers', () => {
  it('pools block means and ignores missing cells', () => {
    const p = poolMean(Float32Array.from([1, 3, NaN, 5, NaN, NaN, NaN, NaN, 9]), 3, 3, 2);
    expect([p.width, p.height]).toEqual([2, 2]);
    // Blocks: {1, 3, 5, NaN} → 3; {NaN, NaN} → none; {NaN, NaN} → none; {9} → 9.
    expect(Array.from(p.values).map((v) => (Number.isNaN(v) ? null : v))).toEqual([3, null, null, 9]);
  });

  it('computes a robust colour range', () => {
    const v = Float32Array.from({ length: 1000 }, (_, i) => i);
    v[0] = NaN;
    const s = valueStats(v);
    expect(s).toMatchObject({ finiteCount: 999, min: 1, max: 999 });
    expect(s.p2).toBeCloseTo(21, 0);
    expect(s.p98).toBeCloseTo(979, 0);
  });

  it('colours cells and leaves missing ones transparent', () => {
    const rgba = colorize(Float32Array.from([0, NaN, 1]), ['#000000', '#ffffff'], [0, 1]);
    expect(Array.from(rgba)).toEqual([0, 0, 0, 255, 0, 0, 0, 0, 255, 255, 255, 255]);
  });

  it('finds classes only in small sets of whole numbers', () => {
    expect(overlayClasses(Float32Array.from([3, 1, NaN, 3, 2]))).toEqual([1, 2, 3]);
    expect(overlayClasses(Float32Array.from([1, 1.5]))).toBeNull();
    expect(overlayClasses(Float32Array.from([NaN, NaN]))).toBeNull();
    expect(overlayClasses(Float32Array.from({ length: 30 }, (_, i) => i))).toBeNull();
    expect(prefersClasses(Float32Array.from({ length: 12 }, (_, i) => i))).toBe(true);
    expect(prefersClasses(Float32Array.from({ length: 13 }, (_, i) => i))).toBe(false);
  });

  it('keeps Phenology Classes colours for a re-imported class GeoTIFF', () => {
    const cls = overlayClassColors([1, 3, 253, 254], true);
    expect(cls.map((c) => c.color)).toEqual([CLASS_COLORS[0], CLASS_COLORS[2], STATUS_COLORS.insufficient, STATUS_COLORS.ambiguous]);
    expect(cls.map((c) => c.label)).toEqual(['Class 1', 'Class 3', 'Too few years', 'Tie']);
    // QA-like 1–4 from any other raster is labelled by value, not as phenology classes.
    expect(overlayClassColors([1, 2, 3, 4]).map((c) => c.label)).toEqual(['1', '2', '3', '4']);
    // Other codes take palette slots in value order, labelled by value.
    expect(overlayClassColors([11, 21, 42]).map((c) => [c.color, c.label])).toEqual([
      [CLASS_COLORS[0], '11'],
      [CLASS_COLORS[1], '21'],
      [CLASS_COLORS[2], '42'],
    ]);
    // More classes than slots: distinct rainbow steps.
    const many = overlayClassColors(Array.from({ length: 15 }, (_, i) => 100 + i));
    expect(new Set(many.map((c) => c.color)).size).toBe(15);
  });

  it('colours classes flat and leaves missing or unlisted values transparent', () => {
    const rgba = colorizeClasses(Float32Array.from([1, NaN, 2, 7]), [
      { value: 1, color: '#ff0000', label: '1' },
      { value: 2, color: '#00ff00', label: '2' },
    ]);
    expect(Array.from(rgba)).toEqual([255, 0, 0, 255, 0, 0, 0, 0, 0, 255, 0, 255, 0, 0, 0, 0]);
  });

  it('reports no placement error for a lon/lat grid and some for a continental Albers one', () => {
    expect(placeByCorners([-122, 37, -121, 38], layerTransform(4326, 't')).errorM).toBe(0);
    const conus = placeByCorners([-2_300_000, 300_000, 2_200_000, 3_100_000], layerTransform(5070, 't'));
    expect(conus.errorM).toBeGreaterThan(10_000);
  });
});

describe('re-importing a Phenology Classes GeoTIFF', () => {
  it('reads class codes back as classes, with 0 as no data', async () => {
    // 4 × 3 UTM 10N grid: classes 1–3, a tie (254) and two no-data cells (0).
    const labels = Uint8Array.from([1, 1, 2, 0, 3, 3, 254, 2, 1, 0, 2, 3]);
    const bytes = writeGeoTiff({
      grid: { width: 4, height: 3, geoTransform: [500_000, 3, 0, 4_200_000, 0, -3], epsg: 32610, crsWkt: null, crsName: 'WGS 84 / UTM zone 10N' },
      data: labels,
      nodata: 0,
      palette: geotiffPalette(3),
      software: 'WetLSP Explorer',
    });
    const data = await readRaster('run_classes_2022.tif', bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
    expect(Array.from(data.values).filter(Number.isNaN)).toHaveLength(2);
    expect(overlayClasses(data.values)).toEqual([1, 2, 3, 254]);
    expect(prefersClasses(data.values)).toBe(true);
    expect(data.phenoclassExport).toBe(true);
    expect(overlayClassColors(overlayClasses(data.values)!, data.phenoclassExport).map((c) => c.label)).toEqual(['Class 1', 'Class 2', 'Class 3', 'Tie']);
  });

  it('does not treat a count GeoTIFF without a colour table as classes of the classifier', async () => {
    // Like consensus_valid_years.tif: counts 1–3, 255 outside the footprint, no palette.
    const bytes = writeGeoTiff({
      grid: { width: 2, height: 2, geoTransform: [500_000, 3, 0, 4_200_000, 0, -3], epsg: 32610, crsWkt: null, crsName: 'WGS 84 / UTM zone 10N' },
      data: Uint8Array.from([1, 2, 3, 255]),
      nodata: 255,
      software: 'WetLSP Explorer',
    });
    const data = await readRaster('consensus_valid_years.tif', bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
    expect(data.phenoclassExport).toBe(false);
    expect(overlayClassColors(overlayClasses(data.values)!, data.phenoclassExport).map((c) => c.label)).toEqual(['1', '2', '3']);
  });
});

/* Local-only: large and real files. */
const BIG = process.env.OVERLAY_BIG_TIF;
const WETLSP_NC = process.env.WETLSP_NC;

describe.skipIf(!BIG)('2000×1500 GeoTIFF', () => {
  it('reads at reduced resolution without a full-size array', async () => {
    const d = await readRaster('big.tif', buf(BIG!));
    expect(d.downsample).toBe(2);
    expect([d.width, d.height]).toEqual([1000, 750]);
    // Value = row + col; nearest resampling keeps an exact source cell.
    expect(d.values[0]).toBe(0);
  });
});

describe.skipIf(!WETLSP_NC)('WetLSP phenometric NetCDF', () => {
  it('reads a v001 file, flips it north-up and places it in UTM', async () => {
    const d = await readRaster('site-wetlsp.nc', buf(WETLSP_NC!), { choice: 'EVImax' });
    expect(d.variable).toBe('EVImax');
    expect(d.choices).toContain('OGI');
    expect(d.crsName).toMatch(/UTM/);
    expect(d.finiteCount).toBeGreaterThan(1000);
    console.log(`WetLSP overlay: ${d.width}×${d.height}, ${d.finiteCount} finite, range ${d.min}–${d.max}, bbox ${d.bboxWgs84.map((v) => v.toFixed(5)).join(', ')}`);
  });
});
