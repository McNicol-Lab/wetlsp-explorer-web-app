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
