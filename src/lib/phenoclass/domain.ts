import { layerTransform } from '../crs';
import { ringTester } from '../shapefile';
import { cellCenter, type GridSpec } from './grid';

interface PolygonGeometry { type: 'Polygon'; coordinates: number[][][] }
interface MultiPolygonGeometry { type: 'MultiPolygon'; coordinates: number[][][][] }
type Geometry = PolygonGeometry | MultiPolygonGeometry;

export interface ClassificationDomain {
  type: 'FeatureCollection';
  name: string;
  features: Array<{ type: 'Feature'; properties: { region_name: string }; geometry: Geometry }>;
}

function record(v: unknown): Record<string, unknown> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('Expected a GeoJSON polygon or feature.');
  return v as Record<string, unknown>;
}

function polygon(raw: unknown): number[][][] {
  if (!Array.isArray(raw) || !raw.length) throw new Error('A polygon must have an exterior ring.');
  return raw.map((ring: unknown) => {
    if (!Array.isArray(ring) || ring.length < 4) throw new Error('A polygon ring needs at least four positions, including closure.');
    const points = ring.map((position: unknown) => {
      if (!Array.isArray(position)) throw new Error('Expected a longitude/latitude position.');
      const [x, y] = position;
      if (!Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x) > 180 || Math.abs(y) > 90) {
        throw new Error('Region coordinates must be WGS84 longitude and latitude in degrees.');
      }
      return [x as number, y as number];
    });
    const first = points[0], last = points[points.length - 1];
    if (first[0] !== last[0] || first[1] !== last[1]) throw new Error('Each polygon ring must be closed.');
    return points;
  });
}

export function readDomain(text: string, name: string): ClassificationDomain {
  const root = record(JSON.parse(text));
  const raw = root.type === 'FeatureCollection' ? root.features : [root];
  if (!Array.isArray(raw) || !raw.length) throw new Error('The GeoJSON contains no regions.');
  const features = raw.map((item: unknown, i: number) => {
    const feature = record(item);
    const g = feature.type === 'Feature' ? record(feature.geometry) : feature;
    if (root.crs || feature.crs || g.crs) throw new Error('Export the region as WGS84 GeoJSON without a legacy CRS declaration.');
    let geometry: Geometry;
    if (g.type === 'Polygon') geometry = { type: g.type, coordinates: polygon(g.coordinates) };
    else if (g.type === 'MultiPolygon' && Array.isArray(g.coordinates) && g.coordinates.length) {
      geometry = { type: g.type, coordinates: g.coordinates.map(polygon) };
    } else throw new Error('The classification domain accepts only Polygon and MultiPolygon geometry.');
    const props = feature.properties ? record(feature.properties) : {};
    return { type: 'Feature' as const, properties: { region_name: String(props.region_name ?? props.name ?? `Region ${i + 1}`) }, geometry };
  });
  return { type: 'FeatureCollection', name, features };
}

/** Evaluate centres on the actual north-up NetCDF grid, independent of the map's Parquet pixels. */
export function domainMask(domain: ClassificationDomain, grid: GridSpec): Uint8Array {
  const tr = layerTransform(grid.crsWkt ?? grid.epsg, 'The classification grid');
  const tests = domain.features.flatMap(({ geometry }) =>
    (geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates).map((poly) => {
      let west = Infinity, east = -Infinity, south = Infinity, north = -Infinity;
      for (const [lon, lat] of poly[0]) {
        west = Math.min(west, lon); east = Math.max(east, lon);
        south = Math.min(south, lat); north = Math.max(north, lat);
      }
      const inside = ringTester(poly.map((ring) => Float64Array.from(ring.flat())));
      return (x: number, y: number) => x >= west && x <= east && y >= south && y <= north && inside(x, y);
    })
  );
  const mask = new Uint8Array(grid.width * grid.height);
  for (let row = 0; row < grid.height; row++) {
    for (let col = 0; col < grid.width; col++) {
      const [x, y] = tr.toWgs84(...cellCenter(grid, col, row));
      if (tests.some((test) => test(x, y))) mask[row * grid.width + col] = 1;
    }
  }
  if (!mask.includes(1)) throw new Error('No raster cell centres fall inside these regions. Check the site and region boundaries.');
  return mask;
}

/** Reuse the mask across years and both passes only for exactly the same grid. */
export function masksForDomain(domain?: ClassificationDomain) {
  let previous = '';
  let mask: Uint8Array | undefined;
  return (grid: GridSpec) => {
    if (!domain) return undefined;
    const key = JSON.stringify([grid.width, grid.height, grid.geoTransform, grid.crsWkt, grid.epsg]);
    if (key !== previous) {
      mask = domainMask(domain, grid);
      previous = key;
    }
    return mask;
  };
}

/** The part of the grid a regional run covers, for display: a padded box around the regions. */
export interface DomainWindow {
  col0: number;
  row0: number;
  width: number;
  height: number;
  /** Window-sized: 1 where the cell centre falls inside a region. */
  inside: Uint8Array;
}

type WindowGrid = Pick<GridSpec, 'width' | 'height' | 'geoTransform' | 'epsg' | 'crsWkt'>;

/**
 * Crop window around a domain, padded by `padShare` of its larger side (at
 * least two cells). Only the cells near the regions are tested, so this stays
 * cheap on large grids. Null when the window would be the whole grid anyway
 * or the domain cannot be placed on it.
 */
export function domainWindow(domain: ClassificationDomain, grid: WindowGrid, padShare = 0.08): DomainWindow | null {
  const { width: W, height: H, geoTransform: t } = grid;
  let tr;
  try {
    tr = layerTransform(grid.crsWkt ?? grid.epsg, 'The classification grid');
  } catch {
    return null;
  }
  // 1. Rough window from the region vertices (north-up grids only), with a margin.
  let c0 = 0, c1 = W, r0 = 0, r1 = H;
  if (t[2] === 0 && t[4] === 0 && t[1] && t[5]) {
    let cmin = Infinity, cmax = -Infinity, rmin = Infinity, rmax = -Infinity;
    for (const { geometry } of domain.features) {
      for (const poly of geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates) {
        for (const [lon, lat] of poly[0]) {
          const [x, y] = tr.fromWgs84(lon, lat);
          const c = (x - t[0]) / t[1], r = (y - t[3]) / t[5];
          if (!Number.isFinite(c) || !Number.isFinite(r)) continue;
          cmin = Math.min(cmin, c); cmax = Math.max(cmax, c);
          rmin = Math.min(rmin, r); rmax = Math.max(rmax, r);
        }
      }
    }
    if (!Number.isFinite(cmin)) return null;
    const m = 2 + Math.ceil(0.02 * Math.max(cmax - cmin, rmax - rmin));
    c0 = Math.max(0, Math.floor(cmin) - m); c1 = Math.min(W, Math.ceil(cmax) + m);
    r0 = Math.max(0, Math.floor(rmin) - m); r1 = Math.min(H, Math.ceil(rmax) + m);
    if (c1 <= c0 || r1 <= r0) return null;
  }
  // 2. Exact cell test inside that window, on a sub-grid with the same cell centres.
  const sub: GridSpec = {
    width: c1 - c0,
    height: r1 - r0,
    geoTransform: [t[0] + c0 * t[1] + r0 * t[2], t[1], t[2], t[3] + c0 * t[4] + r0 * t[5], t[4], t[5]],
    flipRows: false,
    crsWkt: grid.crsWkt,
    epsg: grid.epsg,
    crsName: null,
    source: 'geotransform',
    cellAreaM2: null,
  };
  let mask: Uint8Array;
  try {
    mask = domainMask(domain, sub);
  } catch {
    return null;
  }
  // 3. Tighten to the cells actually inside, then pad.
  let cmin = Infinity, cmax = -1, rmin = Infinity, rmax = -1;
  for (let r = 0; r < sub.height; r++) {
    for (let c = 0; c < sub.width; c++) {
      if (!mask[r * sub.width + c]) continue;
      if (c < cmin) cmin = c;
      if (c > cmax) cmax = c;
      if (r < rmin) rmin = r;
      if (r > rmax) rmax = r;
    }
  }
  const pad = Math.max(2, Math.round(padShare * Math.max(cmax - cmin + 1, rmax - rmin + 1)));
  const col0 = Math.max(0, c0 + cmin - pad);
  const row0 = Math.max(0, r0 + rmin - pad);
  const width = Math.min(W, c0 + cmax + 1 + pad) - col0;
  const height = Math.min(H, r0 + rmax + 1 + pad) - row0;
  if (width >= W && height >= H) return null;
  const inside = new Uint8Array(width * height);
  for (let r = 0; r < height; r++) {
    for (let c = 0; c < width; c++) {
      const sc = col0 + c - c0, sr = row0 + r - r0;
      if (sc >= 0 && sr >= 0 && sc < sub.width && sr < sub.height && mask[sr * sub.width + sc]) inside[r * width + c] = 1;
    }
  }
  return { col0, row0, width, height, inside };
}
