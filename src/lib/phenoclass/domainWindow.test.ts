import { describe, expect, it } from 'vitest';
import { domainMask, domainWindow, readDomain } from './domain';
import { resolveGrid } from './grid';

const ring = (x: number, y: number, w: number, h: number) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]];
// 100 × 80 cells of 0.01°, top-left at (10, 50).
const grid = resolveGrid({ width: 100, height: 80, x: null, y: null, rowsReversed: false,
  geoTransform: [10, 0.01, 0, 50, 0, -0.01], crsWkt: 'GEOGCS["WGS 84",AUTHORITY["EPSG","4326"]]' });
const boxes = (...rings: number[][][]) => readDomain(JSON.stringify({ type: 'FeatureCollection',
  features: rings.map((r, i) => ({ type: 'Feature', properties: { name: `Box ${i + 1}` }, geometry: { type: 'Polygon', coordinates: [r] } })) }), 'Boxes');

describe('domainWindow', () => {
  it('crops to the regions with padding and agrees with the full-grid mask', () => {
    const domain = boxes(ring(10.40, 49.55, 0.05, 0.04), ring(10.42, 49.50, 0.06, 0.03));
    const win = domainWindow(domain, grid)!;
    expect(win).not.toBeNull();
    expect(win.width).toBeLessThan(20);
    expect(win.height).toBeLessThan(20);
    const full = domainMask(domain, grid);
    let inFull = 0, inWin = 0;
    for (let i = 0; i < full.length; i++) inFull += full[i];
    for (let r = 0; r < win.height; r++) {
      for (let c = 0; c < win.width; c++) {
        const v = win.inside[r * win.width + c];
        expect(v).toBe(full[(win.row0 + r) * grid.width + win.col0 + c]);
        inWin += v;
      }
    }
    // Every inside cell is in the window, and the edge rows/columns are padding.
    expect(inWin).toBe(inFull);
    expect(win.inside.slice(0, win.width).every((v) => v === 0)).toBe(true);
  });

  it('returns null for a whole-grid domain, a domain off the grid, or a grid without a CRS', () => {
    expect(domainWindow(boxes(ring(9, 49, 3, 3)), grid)).toBeNull();
    expect(domainWindow(boxes(ring(30, 10, 1, 1)), grid)).toBeNull();
    expect(domainWindow(boxes(ring(10.4, 49.5, 0.05, 0.05)), { ...grid, crsWkt: null, epsg: null })).toBeNull();
  });
});
