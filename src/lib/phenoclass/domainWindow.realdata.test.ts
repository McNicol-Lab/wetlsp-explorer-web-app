import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { domainWindow, readDomain } from './domain';
import { decodeYear, withH5File } from './h5source';
import { trainAndClassify } from './pipeline';

const file = join('samples', 'US-LA2', 'US-LA2-wetlsp-2021.nc');
// Same independently converted ring as domain.realdata.test.ts: columns [650,690), rows [490,520).
const ring = [[-90.287401052585,29.859303675895],[-90.286160001922,29.859278152511],
  [-90.286181967830,29.858466834539],[-90.287423008478,29.858492357091],[-90.287401052585,29.859303675895]];

it.skipIf(!existsSync(file))('the display crop holds every classified cell and keeps its coordinates', async () => {
  const decoded = await withH5File(readFileSync(file), (f) => decodeYear(f, 2021));
  const domain = readDomain(JSON.stringify({ type: 'Polygon', coordinates: [ring] }), 'Tower window');
  const outputs = new Map<string, Uint8Array | Float32Array | string>();
  const run = await trainAndClassify([{ year: 2021, load: async () => ({
    ...decoded, fingerprint: { year: 2021, size: 0, path: file, importedAt: 0, sha256: '' },
  }) }], { siteId: 'US-LA2', k: 3, nInit: 1, sampleSize: 0, domain },
  { progress: () => {}, checkpoint: async () => {} }, { write: async (n, v) => { outputs.set(n, v); } });
  const labels = outputs.get('labels-2021.u8') as Uint8Array;
  const g = run.grid;
  const win = domainWindow(domain, g)!;
  let inside = 0, classifiedOutside = 0;
  for (let r = 0; r < win.height; r++) for (let c = 0; c < win.width; c++) inside += win.inside[r * win.width + c];
  for (let i = 0; i < labels.length; i++) {
    if (!labels[i]) continue;
    const col = i % g.width, row = Math.floor(i / g.width);
    const wc = col - win.col0, wr = row - win.row0;
    if (wc < 0 || wr < 0 || wc >= win.width || wr >= win.height || !win.inside[wr * win.width + wc]) classifiedOutside++;
  }
  expect(classifiedOutside).toBe(0);
  expect(inside).toBe(1200);
  // 40 × 30 region + 3 cells of padding each side (8% of 40, rounded).
  expect([win.col0, win.row0, win.width, win.height]).toEqual([647, 487, 46, 36]);
  // Window corner in metres equals the geotransform of that cell edge.
  const t = g.geoTransform;
  console.info(`US-LA2 crop: cols ${win.col0}-${win.col0 + win.width - 1}, rows ${win.row0}-${win.row0 + win.height - 1}; ` +
    `x ${t[0] + win.col0 * t[1]}..${t[0] + (win.col0 + win.width) * t[1]}, y ${t[3] + (win.row0 + win.height) * t[5]}..${t[3] + win.row0 * t[5]}; cell ${t[1]} m`);
}, 60_000);
