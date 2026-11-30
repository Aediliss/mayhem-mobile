// FORK: Satellites' UP NOW & NEXT (src/sat-sky.ts): what is up comes first (highest first), then the next to rise
// (soonest first); low passes, retired birds and birds without an orbit are left out.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Sgp4, look, passes, type Tle } from '../src/sat.js';
import { skyList, skyText, compass, inMinutes } from '../src/sat-sky.js';
import { HOME_AREA, homeOr } from '../src/home-area.js';

// The ISS element set from the 2008 two-line-element example (public data); epoch 2008-09-20 12:25:40 UTC.
const ISS: Tle = { name: 'ISS', line1: '1 25544U 98067A   08264.51782528 -.00002182  00000-0 -11606-4 0  2927', line2: '2 25544  51.6416 247.4627 0006703 130.5360 325.0288 15.72125391563537' };
const EPOCH = Date.UTC(2008, 8, 20, 12, 25, 40);
const { lat, lon } = HOME_AREA;

test('a satellite up now is listed first, and the text says so', () => {
  const sgp = new Sgp4(ISS);
  const p = passes(sgp, lat, lon, EPOCH, 24, 0).find(x => x.maxEl >= 15)!;
  assert.ok(p, 'the ISS passes over Wichita within a day');
  const mid = (p.aos + p.los) / 2;
  // the same orbit half a revolution behind (mean anomaly + 180°): on the far side of the Earth while the ISS is up
  const behind: Tle = { name: 'LATER', line1: ISS.line1, line2: ISS.line2.replace('325.0288', '145.0288') };
  const tles = new Map([[25544, ISS], [99999, behind]]);
  const rows = skyList([{ norad: 99999, name: 'LATER' }, { norad: 25544, name: 'ISS' }], tles, lat, lon, mid);
  assert.deepEqual(rows.map(r => [r.name, r.up]), [['ISS', true], ['LATER', false]]);
  assert.ok(rows[0].el > 0 && Math.abs(rows[0].el - look(sgp, mid, lat, lon).el) < 1e-9);
  assert.match(skyText(rows[0], mid), /^up now · \d+° high · peaks \d+° · sets in /);
});

test('before a pass: not up, listed by when it rises; retired and orbit-less birds are left out', () => {
  const sgp = new Sgp4(ISS);
  const p = passes(sgp, lat, lon, EPOCH, 24, 0).find(x => x.maxEl >= 15)!;
  const before = p.aos - 20 * 60_000;
  const tles = new Map([[25544, ISS], [1, ISS]]);
  const rows = skyList([{ norad: 25544, name: 'ISS' }, { norad: 1, name: 'OLD', retired: '2025-01-01' }, { norad: 2, name: 'NO ORBIT' }], tles, lat, lon, before);
  assert.deepEqual(rows.map(r => r.name), ['ISS']);
  assert.equal(rows[0].up, false); assert.ok(Math.abs(rows[0].aos - p.aos) < 1000);
  assert.match(skyText(rows[0], before), /^in 20 min · peaks \d+° · rises (N|NE|E|SE|S|SW|W|NW) · \d+ min long$/);
  for (const r of rows) assert.ok(r.maxEl >= 15);
});

test('helpers: compass points, minutes, and the home area standing in for a fix', () => {
  assert.deepEqual([0, 44, 46, 90, 180, 270, 359, -45].map(compass), ['N', 'NE', 'NE', 'E', 'S', 'W', 'N', 'NW']);
  assert.deepEqual([0, 20_000, 5 * 60_000, 65 * 60_000].map(inMinutes), ['now', 'now', '5 min', '1 h 05 min']);
  assert.deepEqual(homeOr(null), { lat: HOME_AREA.lat, lon: HOME_AREA.lon, area: true });
  assert.deepEqual(homeOr({ lat: 1, lon: 2 }), { lat: 1, lon: 2, area: false });
});
