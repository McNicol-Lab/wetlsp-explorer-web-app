import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { STATUS } from './constants';
import { readDomain } from './domain';
import { decodeYear, withH5File } from './h5source';
import { trainAndClassify } from './pipeline';
import { extractYear } from './features';

const file = join('samples', 'US-LA2', 'US-LA2-wetlsp-2021.nc');

// PROJ cs2cs converted the four corners of native columns [650,690) and
// north-up rows [490,520) from EPSG:32615 into this WGS84 ring.
const ring = [[-90.287401052585,29.859303675895],[-90.286160001922,29.859278152511],
  [-90.286181967830,29.858466834539],[-90.287423008478,29.858492357091],[-90.287401052585,29.859303675895]];

it.skipIf(!existsSync(file))('classifies the matching 40 × 30 native-grid window of US-LA2', async () => {
  const year = 2021;
  const decoded = await withH5File(readFileSync(file), (f) => decodeYear(f, year));
  const whole = extractYear(decoded.input);
  const domain = readDomain(JSON.stringify({ type: 'Polygon', coordinates: [ring] }), 'Tower window');
  const outputs = new Map<string, Uint8Array | Float32Array | string>();
  const run = await trainAndClassify([{ year, load: async () => ({
    ...decoded, fingerprint: { year, size: 0, path: file, importedAt: 0, sha256: '' },
  }) }], { siteId: 'US-LA2', k: 3, nInit: 1, sampleSize: 0, domain },
  { progress: () => {}, checkpoint: async () => {} }, { write: async (n, v) => { outputs.set(n, v); } });
  const labels = outputs.get('labels-2021.u8') as Uint8Array;
  let mismatch = 0, eligible = 0;
  for (let i = 0; i < labels.length; i++) {
    const col = i % decoded.grid.width, row = Math.floor(i / decoded.grid.width);
    const expected = col >= 650 && col < 690 && row >= 490 && row < 520 && whole.status[i] === STATUS.ELIGIBLE;
    if (expected) eligible++;
    if (Boolean(labels[i]) !== expected) mismatch++;
  }
  expect(mismatch).toBe(0);
  expect(run.model.scaler.nSamples).toBe(eligible);
  expect(run.annual[0].cover.statusCounts[STATUS.OUTSIDE_DOMAIN]).toBe(labels.length - 1200);
  console.info(`US-LA2: classified ${eligible} of 1200 region cells, 0 spatial mismatches across ${labels.length} cells.`);
}, 60_000);

