import test from 'node:test';
import assert from 'node:assert/strict';
import { SKY_MAX_AGE_MS, cellRange, condition, fetchSky, mufMhz, parseCells, parseDrap, skyFrom, sunSin, type BandSky, type Cond } from '../src/band-report.js';

const LAT = 37.7, LON = -97.3;
const NOON = Date.UTC(2026, 11, 25, 18, 30), NIGHT = Date.UTC(2026, 11, 25, 7, 30);
const sky = (ms: number, mufHere: number, mufBest: number, drap = 0): BandSky => ({ ms, mufHere, mufBest, drap });
const at = (mhz: number, s: BandSky, now = s.ms): Cond | undefined => condition(mhz * 1e6, s, LAT, LON, now)?.cond;

/** A GloTEC file as NOAA lays it out: 72 longitudes a row, rows south to north. */
function glotec(cell: (lat: number, lon: number) => [number, number]): string {
  const f: unknown[] = [];
  for (let r = 0; r < 72; r++) for (let c = 0; c < 72; c++) {
    const lat = -88.75 + r * 2.5, lon = -177.5 + c * 5, [nm, hm] = cell(lat, lon);
    f.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [lon, lat] }, properties: { tec: 7.756645878898784, anomaly: -0.9769829745033505, hmF2: hm + 0.0096533352211, NmF2: nm + 0.16719153, quality_flag: 5 } });
  }
  return JSON.stringify({ type: 'FeatureCollection', features: f }, null, 4);
}

test('a winter night: the low bands are open, the high ones closed', () => {
  const s = sky(NIGHT, 9.9, 11);
  assert.deepEqual([1.85, 3.85, 7.2, 10.136, 14.074, 28.4].map(f => at(f, s)), ['good', 'good', 'good', 'fair', 'poor', 'poor']);
});
test('a winter noon: the other way round', () => {
  const s = sky(NOON, 23, 26);
  assert.deepEqual([1.85, 3.85, 14.074, 18.1, 21.074, 28.4].map(f => at(f, s)), ['poor', 'poor', 'good', 'good', 'fair', 'poor']);
});
test('a flare takes the low bands and leaves the high ones', () => {
  const s = sky(NOON, 30, 32, 18);
  assert.deepEqual([7.2, 14.074, 21.074].map(f => at(f, s)), ['poor', 'fair', 'good']);
});
test('no verdict above HF, without a report, or from an old one', () => {
  const s = sky(NIGHT, 9.9, 11);
  assert.equal(at(50.125, s), undefined); assert.equal(at(146.52, s), undefined); assert.equal(at(0.4742, s), undefined);
  assert.equal(condition(7.2e6, null, LAT, LON, NIGHT), null);
  assert.equal(at(7.2, s, NIGHT + SKY_MAX_AGE_MS + 1), undefined);
});
test('the sun: high at local noon, below the horizon at night, higher in June', () => {
  assert.ok(Math.abs(sunSin(LAT, LON, NOON) - Math.sin(28.9 * Math.PI / 180)) < 0.02);
  assert.ok(sunSin(LAT, LON, NIGHT) < -0.8);
  assert.ok(Math.abs(sunSin(LAT, LON, Date.UTC(2026, 5, 21, 18, 31)) - Math.sin(75.7 * Math.PI / 180)) < 0.02);
});
test('the byte range holds the cells around any place', () => {
  const file = glotec((lat, lon) => [1e11 + (lat + 90) * 1e9 + (lon + 180) * 1e7, 300]);
  for (const [lat, lon] of [[37.7, -97.3], [-34, 151], [51.5, 0], [64, -150], [89, 179], [-89, -179]]) {
    const [a, b] = cellRange(lat, lon), cells = parseCells(file.slice(a, b + 1));
    assert.ok(cells.some(c => Math.abs(c.lat - lat) <= 1.26 && Math.abs(c.lon - lon) <= 2.51), `${lat} ${lon}`);
    assert.ok(cells.length < 80);
  }
});
test('the sky: overhead, the best around, across the date line; junk gives none', () => {
  const file = glotec((lat) => [lat < 30 ? 1e12 : 1.476e11, 343]);
  const s = skyFrom(parseCells(file), 2, LAT, LON, NIGHT)!;
  assert.ok(Math.abs(s.mufHere - 9.9) < 0.1); assert.ok(Math.abs(s.mufBest - mufMhz(1e12, 343)) < 0.1); assert.equal(s.drap, 2);
  assert.ok(skyFrom(parseCells(file), 0, 0, 179.9, NIGHT));
  assert.equal(skyFrom(parseCells('<html>busy</html>'), 0, LAT, LON, NIGHT), null);
  assert.equal(parseCells(glotec(() => [0, 0])).length, 0);
});
test('D-RAP: the value at the nearest latitude and longitude, 0 when unreadable', () => {
  const lons = Array.from({ length: 90 }, (_, i) => -178 + i * 4), rows = Array.from({ length: 90 }, (_, i) => 89 - i * 2);
  const t = ['# DRAP Tabular Values', '#', '      ' + lons.join(' '), '-----', ...rows.map(la => `${String(la).padStart(3)} |  ` + lons.map(lo => (la === 37 && lo === -98 ? '12.5' : '0.0')).join('  '))].join('\n');
  assert.equal(parseDrap(t, LAT, LON), 12.5); assert.equal(parseDrap(t, 51.5, 0), 0); assert.equal(parseDrap('', LAT, LON), 0);
});
test('a newest map that cannot be fetched yet: the one before it is used; none at all gives no report', async (t) => {
  const file = glotec(() => [1.476e11, 343]), was = globalThis.fetch; t.after(() => { globalThis.fetch = was; });
  let missing = /T0715/;
  globalThis.fetch = (async (u: string, init?: { headers?: { Range?: string } }) => {
    if (u.endsWith('urt.json')) return new Response(JSON.stringify(['05', '15'].map(m => ({ url: `/products/glotec/geojson_2d_urt/glotec_icao_20261225T07${m}00Z.geojson`, time_tag: `2026-12-25T07:${m}:00Z` }))));
    if (u.includes('drap')) return new Response('', { status: 500 });
    if (missing.test(u)) return new Response('', { status: 403 });
    const [a, b] = init!.headers!.Range!.replace('bytes=', '').split('-').map(Number);
    return new Response(file.slice(a, b + 1), { status: 206 });
  }) as unknown as typeof fetch;
  const s = await fetchSky(LAT, LON);
  assert.equal(s?.ms, Date.UTC(2026, 11, 25, 7, 5)); assert.ok(Math.abs(s!.mufHere - 9.9) < 0.1);
  missing = /glotec_icao/;
  assert.equal(await fetchSky(LAT, LON), null);
});
