// FORK: where a balloon comes down (dsp/sonde/land.ts through the tracker), scored on whole made-up flights whose true landing
// is known. Upstream took the lowest height heard for the ground, also while falling through it: "lands in 0 s", 5 km short.
import test from 'node:test';
import assert from 'node:assert/strict';
import { nextLaunchMs } from '../src/sondehub.js';
import { narrowWindows, SONDE_BANDS } from '../src/dsp/sonde/front.js';
import { readFileSync } from 'node:fs';
import { SondeTracker, type SondeRow } from '../src/dsp/sonde/track.js';
import { Winds, alongLegs, fallFactor, landing } from '../src/dsp/sonde/land.js';
import { Prng } from '../src/dsp/sonde/synth.js';
import { apart, fly, forecastOf, reaches, sent, type Flight, type RealWind } from './lib/sondeflight.js';

const T0 = Date.UTC(2030, 5, 1, 11), ID = 'T0000001';
/** Hears a flight from point `from` up to `to` (every `every` seconds) and gives the row as it is then. */
function hear(f: Flight, from: number, to: number, help?: Parameters<SondeTracker['help']>[1], every = 1): { row: SondeRow; tr: SondeTracker } {
  const tr = new SondeTracker(), r = new Prng(f.spec.seed * 31 + from); if (help) tr.help(ID, help);
  let row!: SondeRow; for (let i = from; i <= to; i += every) row = tr.add({ type: 'RS41', serial: ID, ...sent(f, i, r) }, 403e6, 20, T0 + i * 1000);
  return { row, tr };
}
const median = (a: number[]) => [...a].sort((x, y) => x - y)[a.length >> 1];
// real winds: the wind over nine launch pads, and over where the balloon came down two hours later
const REAL = (JSON.parse(readFileSync(new URL('../test/fixtures/sonde-winds.json', import.meta.url), 'utf8')) as { flights: RealWind[] }).flights;
const FLIGHTS = REAL.map((real, i) => fly({ real, burst: [27_000, 30_500, 34_000][i % 3], fall: [4.5, 6, 7.5][(i + (i / 3 | 0)) % 3], climb: i % 2 ? 4.6 : 5.6, seed: 20 + i }));

// first heard, now at (over the ground), forecast winds, the median error (km) it must stay under; upstream's own on these flights
const CASES: [string, number, 'up' | 'down', number, boolean, number, string][] = [
  ['heard from launch, falling through 3 km', 0, 'up', 3000, false, 1.3, '1.0'],
  ['first heard climbing at 10 km, falling through 10 km', 10_000, 'up', 10_000, false, 6.5, '21'],
  ['the same with forecast winds', 10_000, 'up', 10_000, true, 1.3, '21'],
  ['first heard climbing at 10 km, falling through 3 km', 10_000, 'up', 3000, false, 3, '4.6'],
  ['the same with forecast winds', 10_000, 'up', 3000, true, 0.8, '4.6'],
  ['first heard falling at 10 km, falling through 1.5 km', 10_000, 'down', 1500, false, 1.2, '2.2'],
];
const inside: boolean[] = [];
for (const [name, h, way, now, cast, km, was] of CASES) test(`real winds, ${name}: median error under ${km} km (upstream ${was})`, () => {
  const off = FLIGHTS.map(f => {
    const g = f.spec.ground, { row } = hear(f, h ? reaches(f, h, way) : 0, reaches(f, g + now, 'down'), { ground: g, ...(cast ? { winds: forecastOf(f) } : {}) }, 5), p = row.predict!;
    const d = apart(p, f.pts[f.land]); inside.push(d * 1000 <= p.doubt); return d;
  });
  assert.ok(median(off) < km, off.map(d => d.toFixed(1)).join(' '));
});
test('real winds: the circle of doubt holds most of the landings', () => {
  assert.equal(inside.length, CASES.length * FLIGHTS.length);
  const share = inside.filter(Boolean).length / inside.length; assert.ok(share > 0.7 && share < 0.98, share.toFixed(2));
});

test('the ground is never where the sonde is now: no "lands in 0 s" three kilometers up', () => {
  for (const [ground, first, known, km] of [[400, 3500, undefined, 1], [400, 5000, undefined, 1], [400, 1500, undefined, 0.6], [1600, 3500, 1600, 0.9], [1600, 1600, undefined, 0.2]] as [number, number, number | undefined, number][]) {
    const f = fly({ wind: 'summer', ground, still: true, fall: 6 }), at = reaches(f, ground + 2500, 'down');
    const { row } = hear(f, first === ground ? 0 : reaches(f, first, 'up'), at, known === undefined ? undefined : { ground: known }, 5), p = row.predict!, left = f.land - at;
    assert.ok(Math.abs(p.inS - left) < 0.12 * left, `ground ${ground}, heard from ${first}: ${p.inS} s, true ${left}`);
    assert.ok(apart(p, f.pts[f.land]) < km, `${apart(p, f.pts[f.land]).toFixed(2)} km off`);
  }
});

test('low ground nobody looked up: still falling is never "lands in 0 s"', () => {
  const f = fly({ wind: 'summer', ground: 50, seed: 3 }), from = reaches(f, 600, 'down');
  for (const h of [550, 400, 200, 120]) { const { row } = hear(f, from, reaches(f, h, 'down')), p = row.predict!; assert.ok(p.inS >= 5 && p.inS < 40, `${h} m: ${p.inS} s`); assert.ok(apart(p, f.pts[f.land]) * 1000 < Math.max(300, p.doubt)); }
  assert.ok(Math.abs(hear(f, from, reaches(f, 550, 'down'), { ground: 50 }).row.predict!.inS - (f.land - reaches(f, 550, 'down'))) < 12);
});

test('heard only while falling: a phase within seconds, and no burst that nobody heard', () => {
  const f = fly({ seed: 4 }), from = reaches(f, 12_000, 'down');
  assert.equal(hear(f, from, from + 5).row.phase, 'descent');
  const { row, tr } = hear(f, from, reaches(f, 5000, 'down')); assert.equal(row.burst, undefined); assert.deepEqual(tr.events, []);
  // heard around the burst, there is one
  const seen = hear(f, f.burst - 300, f.burst + 60); assert.ok(Math.abs(seen.row.burst!.alt - f.spec.burst) < 60); assert.match(seen.tr.events[0], /burst at 3\d{4} m/);
  assert.ok(Math.abs(hear(f, from, from + 200).row.fall0! - f.spec.fall) < 0.5);
});

test('down and still heard: landed, and the place is the mean of its fixes', () => {
  const f = fly({ seed: 6 }), { row } = hear(f, reaches(f, 3000, 'down'), f.land + 100);
  assert.equal(row.phase, 'landed'); assert.equal(row.predict, undefined); assert.ok(row.rest!.n > 40);
  assert.ok(apart(row.rest!, f.pts[f.land]) * 1000 < 2, `${(apart(row.rest!, f.pts[f.land]) * 1000).toFixed(1)} m`);
});

test('a type that sends no climb rate keeps its phase through GPS jitter', () => {
  const f = fly({ seed: 8 }), tr = new SondeTracker(), g = new Prng(3), seen: string[] = [];
  for (let i = reaches(f, 5000, 'up'); i < reaches(f, 7000, 'up'); i++) { const p = f.pts[i], r = tr.add({ type: 'MTS01', serial: 'X', lat: p.lat, lon: p.lon, alt: p.alt + 3 * g.gauss() }, 403e6, 20, T0 + i * 1000); if (seen[seen.length - 1] !== r.phase) seen.push(r.phase); }
  assert.deepEqual(seen.filter(Boolean), ['ascent']);
});

test('help may come before the sonde is heard or after, and changes the answer at once', () => {
  const f = fly({ ground: 1500, still: true }), at = reaches(f, 4000, 'down'), { row, tr } = hear(f, reaches(f, 8000, 'up'), at, undefined, 2), before = row.predict!;
  tr.help(ID, { ground: 1500 }); const after = tr.rows(0)[0].predict!;
  assert.equal(after.ground, 1500); assert.ok(after.inS < before.inS - 60); assert.equal(hear(f, reaches(f, 8000, 'up'), at, { ground: 1500 }, 2).row.predict!.inS, after.inS);
  // never above the sonde itself, whatever a map says
  tr.help(ID, { ground: 9000 }); assert.equal(tr.rows(0)[0].predict!.inS, 0);
});

test('the way down can be followed after the last frame', () => {
  const f = fly({ seed: 9 }), at = reaches(f, 5000, 'down'), { row } = hear(f, 0, at, { ground: 300 }, 2), p = row.predict!;
  assert.deepEqual([p.legs[0][2] > 4900, p.path.length], [true, p.legs.length]);
  const later = alongLegs(p.legs, 200)!, truth = f.pts[at + 200]; assert.ok(!later.down); assert.ok(Math.abs(later.alt - truth.alt) < 250, `${later.alt} ${truth.alt}`); assert.ok(apart(later, truth) < 0.6);
  assert.deepEqual(alongLegs(p.legs, 1e6), { lat: p.lat, lon: p.lon, alt: p.legs[p.legs.length - 1][2], down: true }); assert.equal(alongLegs([], 5), null);
});

test('the wind between, below and above what was heard', () => {
  const w = new Winds(); assert.equal(w.at(1000, 0).from, 'guess'); assert.equal(w.at(1000, 0).e, 0);
  for (let k = 0; k < 20; k++) { w.add(5250, 20, 90, T0 + k * 1000); w.add(6250, 30, 90, T0 + k * 1000); }
  assert.ok(Math.abs(w.at(5750, 0).e - 25) < 0.01); assert.equal(w.at(5750, 0).from, 'heard');
  const low = w.at(1000, 0); assert.equal(low.from, 'guess'); assert.ok(low.e > 5 && low.e < 12 && low.off > 2, `${low.e}`);
  const flat = new Winds(); flat.add(8250, 20, 90, T0); assert.ok(flat.at(12_000, 0).e > 20 && flat.at(21_000, 0).e < 10, 'stronger in the jet, weak over it');
  w.setForecast([[0, 0, 4], [2000, 5, 8], [5000, 0, 15], [12_000, 0, 40]]);
  const mid = w.at(2000, 0); assert.equal(mid.from, 'forecast'); assert.ok(Math.abs(mid.n - 5) < 0.7 && mid.e > 8 && mid.e < 9.5, `${mid.e}`);
  assert.ok(Math.abs(w.at(5250, 0).e - 20) < 0.01, 'what is heard now wins');
});
test('two hours later the climb is only an expectation: the wind of this moment corrects it further down', () => {
  const w = new Winds(); for (let h = 250; h < 6000; h += 500) w.add(h, 10, 90, T0 + h * 200);
  const L = T0 + 7200e3; w.add(5250, 16, 90, L); assert.ok(Math.abs(w.at(5250, 0).e - 16) < 0.01);
  assert.ok(w.at(4750, 0).e > 14.5 && w.at(3000, 0).e > 11 && w.at(3000, 0).e < 13, `${w.at(4750, 0).e} ${w.at(3000, 0).e}`); assert.ok(Math.abs(w.at(250, 0).e - 10) < 0.6);
  assert.ok(w.at(3000, 0).off > w.at(5250, 0).off);
});
test('thin air: twice as fast at 11 km, eight times at 30 km; calm air comes straight down', () => {
  assert.ok(Math.abs(fallFactor(0) - 1) < 1e-6 && Math.abs(fallFactor(11_000) - 1.835) < 0.01 && Math.abs(fallFactor(30_000) - 8.2) < 0.2);
  const calm = landing({ lat: 10, lon: -150, alt: 1000, climb: 0, burst: 1000, burst_known: true, v0: 5, v0_known: true, ground: 0, ground_known: true }, new Winds()); assert.ok(calm.inS > 185 && calm.inS < 200); assert.equal(calm.lat, 10);
});

// FORK: a launch site's listed times start with the weekday (0 every day, 1 Monday to 7 Sunday)
test('the next launch keeps to the weekday a site lists', () => {
  const site = (times: string[]) => ({ id: 'x', name: 'x', lat: 0, lon: 0, types: [], times }), wed = Date.UTC(2026, 11, 23, 7);   // a Wednesday
  assert.equal(nextLaunchMs(site(['0:12:00', '0:0:00']), wed), Date.UTC(2026, 11, 23, 11));
  assert.equal(nextLaunchMs(site(['1:12:00']), wed), Date.UTC(2026, 11, 28, 11));
  assert.equal(nextLaunchMs(site(['7:12:00']), wed), Date.UTC(2026, 11, 27, 11));
  assert.equal(nextLaunchMs(site(['3:12:00']), wed), Date.UTC(2026, 11, 23, 11));
  assert.equal(nextLaunchMs(site(['Irregular']), wed), null);
});
test('a slow radio still gets a finite list of windows over the whole band', () => {
  for (const rate of [250_000, 400_000, 1_000_000, 2_400_000]) { const w = narrowWindows(SONDE_BANDS[0], rate); assert.ok(w.length > 1 && w.length < 100, `${rate}: ${w.length}`); }
});
