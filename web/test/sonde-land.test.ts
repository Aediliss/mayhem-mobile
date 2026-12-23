// FORK: where a balloon comes down (dsp/sonde/land.ts through the tracker), scored on whole made-up flights whose true landing
// is known. Upstream took the lowest height heard for the ground, also while falling through it: "lands in 0 s", 5 km short.
import test from 'node:test';
import assert from 'node:assert/strict';
import { SondeTracker, type SondeRow } from '../src/dsp/sonde/track.js';
import { Winds, alongLegs, fallFactor, landing } from '../src/dsp/sonde/land.js';
import { Prng } from '../src/dsp/sonde/synth.js';
import { apart, fly, forecastOf, reaches, sent, type Flight, type WindName } from './lib/sondeflight.js';

const T0 = Date.UTC(2030, 5, 1, 11), ID = 'T0000001';
/** Hears a flight from point `from` up to `to` (every `every` seconds) and gives the row as it is then. */
function hear(f: Flight, from: number, to: number, help?: Parameters<SondeTracker['help']>[1], every = 1): { row: SondeRow; tr: SondeTracker } {
  const tr = new SondeTracker(), r = new Prng(f.spec.seed * 31 + from); if (help) tr.help(ID, help);
  let row!: SondeRow; for (let i = from; i <= to; i += every) row = tr.add({ type: 'RS41', serial: ID, ...sent(f, i, r) }, 403e6, 20, T0 + i * 1000);
  return { row, tr };
}
const median = (a: number[]) => [...a].sort((x, y) => x - y)[a.length >> 1];
const FLIGHTS = (['jet', 'summer', 'lowjet'] as WindName[]).flatMap((wind, w) => [[27_000, 4.5], [30_500, 6], [34_000, 8]].map(([burst, fall], k) => fly({ wind, burst, fall, climb: k % 2 ? 4.6 : 5.6, seed: 20 + 3 * w + k })));

// first heard, now at, forecast winds, the median error (km) it must stay under; upstream's figure for the same case in the note
const CASES: [string, number, 'up' | 'down', number, boolean, number, string][] = [
  ['heard from launch, falling through 3 km', 0, 'up', 3000, false, 0.7, '0.4'],
  ['first heard climbing at 10 km, falling through 10 km', 10_000, 'up', 10_000, false, 11, '25'],
  ['the same with forecast winds', 10_000, 'up', 10_000, true, 2, '25'],
  ['first heard climbing at 10 km, falling through 3 km', 10_000, 'up', 3000, false, 2.6, '4.7'],
  ['the same with forecast winds', 10_000, 'up', 3000, true, 1.2, '4.7'],
  ['first heard falling at 10 km, falling through 1.5 km', 10_000, 'down', 1500, false, 0.9, '1.5'],
];
const inside: boolean[] = [];
for (const [name, h, way, now, cast, km, was] of CASES) test(`${name}: median error under ${km} km (upstream ${was})`, () => {
  const off = FLIGHTS.map(f => {
    const { row } = hear(f, h ? reaches(f, h, way) : 0, reaches(f, now, 'down'), { ground: f.spec.ground, ...(cast ? { winds: forecastOf(f) } : {}) }, 5), p = row.predict!;
    const d = apart(p, f.pts[f.land]); inside.push(d * 1000 <= p.doubt); return d;
  });
  assert.ok(median(off) < km, off.map(d => d.toFixed(1)).join(' '));
});
test('the circle of doubt holds about four landings in five', () => {
  assert.equal(inside.length, CASES.length * FLIGHTS.length);
  const share = inside.filter(Boolean).length / inside.length; assert.ok(share > 0.7, share.toFixed(2));
});

test('the ground is never where the sonde is now: no "lands in 0 s" three kilometers up', () => {
  for (const [ground, first, known, km] of [[400, 3500, undefined, 1], [400, 5000, undefined, 1], [400, 1500, undefined, 0.6], [1600, 3500, 1600, 0.9], [1600, 1600, undefined, 0.2]] as [number, number, number | undefined, number][]) {
    const f = fly({ wind: 'summer', ground, still: true, fall: 6 }), at = reaches(f, ground + 2500, 'down');
    const { row } = hear(f, first === ground ? 0 : reaches(f, first, 'up'), at, known === undefined ? undefined : { ground: known }, 5), p = row.predict!, left = f.land - at;
    assert.ok(Math.abs(p.inS - left) < 0.12 * left, `ground ${ground}, heard from ${first}: ${p.inS} s, true ${left}`);
    assert.ok(apart(p, f.pts[f.land]) < km, `${apart(p, f.pts[f.land]).toFixed(2)} km off`);
  }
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
  const w = new Winds(); assert.deepEqual(w.at(1000, 0).from, 'guess'); assert.equal(w.lowest, Infinity);
  for (let k = 0; k < 20; k++) { w.add(5250, 20, 90, T0 + k * 1000); w.add(6250, 30, 90, T0 + k * 1000); }
  assert.ok(Math.abs(w.at(5750, 0).e - 25) < 0.01); assert.equal(w.at(5750, 0).from, 'heard'); assert.equal(w.lowest, 5000);
  const low = w.at(1000, 0); assert.equal(low.from, 'guess'); assert.ok(low.e > 5 && low.e < 12 && low.off! > 2);
  assert.ok(w.at(20_000, 0).e < 25, 'weaker over the jet');
  w.setForecast([[0, 0, 4], [2000, 5, 8], [5000, 0, 15], [12_000, 0, 40]]);
  const mid = w.at(2000, 0); assert.equal(mid.from, 'forecast'); assert.ok(Math.abs(mid.n - 5) < 0.7 && mid.e > 8 && mid.e < 9.5, `${mid.e}`);
  assert.ok(Math.abs(w.at(5250, 0).e - 20) < 0.01, 'what was heard wins');
  // two hours later the same layer is heard again: the new wind replaces the old one
  w.add(5250, 10, 90, T0 + 7200e3); assert.ok(Math.abs(w.at(5250, 0).e - 10) < 0.01);
  assert.ok(Math.abs(fallFactor(0) - 1) < 1e-6 && Math.abs(fallFactor(11_000) - 1.835) < 0.01 && Math.abs(fallFactor(30_000) - 8.2) < 0.2);
  const calm = landing({ lat: 10, lon: -150, alt: 1000, climb: 0, burst: 1000, burst_known: true, v0: 5, v0_known: true, ground: 0 }, new Winds()); assert.ok(calm.inS > 185 && calm.inS < 200); assert.equal(calm.lat, 10);
});
