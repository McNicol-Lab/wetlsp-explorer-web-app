import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { parseCatalogCsv, parseCatalogJson } from './catalog';

it('loads matching site records, coordinates and availability from both published catalog formats', () => {
  const csv = parseCatalogCsv(readFileSync('public/catalog/wetlsp_site_catalog.csv', 'utf8'));
  const json = parseCatalogJson(readFileSync('public/catalog/wetlsp_site_catalog.json', 'utf8'));
  expect(json).toEqual(csv);
  expect(csv.length).toBe(108);
  expect(new Set(csv.map((s) => s.site_id)).size).toBe(108);
  for (const site of csv) {
    expect(Math.abs(site.lat!)).toBeLessThanOrEqual(90);
    expect(Math.abs(site.lon!)).toBeLessThanOrEqual(180);
    expect(Object.keys(site.years)).toEqual(['2021', '2022', '2023', '2024']);
  }
});

