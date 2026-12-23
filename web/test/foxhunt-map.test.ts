// FORK: Fox Hunt's bearings (src/foxhunt.ts) and its map (src/foxmap.ts, src/magnetic.ts): a bearing only when the signal has a direction,
// the compass on a phone held sideways, magnetic against true north, and bearings from several places crossed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { FoxPlot, screenHeading } from '../src/foxhunt.js';
import { declination } from '../src/magnetic.js';
import { crossBearings, loadBearings, rayTo, saveBearings, type Bearing } from '../src/foxmap.js';
import { wayTo } from '../src/chase.js';

/** Seeded: uniform and normal. */
function rng(seed: number): { u: () => number; n: () => number } {
  let s = seed >>> 0; const u = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return (s + 0.5) / 4294967296; };
  return { u, n: () => Math.sqrt(-2 * Math.log(u())) * Math.cos(2 * Math.PI * u()) };
}
const off = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);
/** A full turn in 30 s, ten levels a second. */
function turn(p: FoxPlot, level: (deg: number) => number, heard: (deg: number) => boolean = () => true, from = 0, to = 360): number {
  let t = 1000; for (let i = 0; i < 300; i++, t += 100) { const d = from + (to - from) * i / 300; p.add(d, level(d), t, heard(d)); }
  return t;
}
const body = (at: number, depth: number, top = -60) => (d: number) => top - depth * (1 - Math.cos((d - at) * Math.PI / 180)) / 2;
const beam = (at: number) => (d: number) => -40 - 20 * Math.min(1, (off(d, at) / 60) ** 2);

test('the same signal from every side has no bearing, in either mode', () => {
  for (const mode of ['peak', 'null'] as const) {
    const p = new FoxPlot(); p.mode = mode; const t = turn(p, () => -50);
    assert.equal(p.best(t), null, mode); assert.equal(p.verdict(t).state, 'same');
  }
});
test('nor has one that only flickers: 400 noisy turns with no direction in them', () => {
  for (const mode of ['peak', 'null'] as const) for (const sd of [0.5, 1, 2, 4]) {
    let n = 0; for (let k = 0; k < 400; k++) { const r = rng(k * 7919 + sd * 10), p = new FoxPlot(); p.mode = mode; if (p.best(turn(p, () => -60 + sd * r.n()))) n++; }
    assert.ok(n <= 8, `${mode} ${sd} dB: ${n} of 400`);
  }
});
test('a beam and a body in the way give one, near the fox, and the ± holds', () => {
  for (const [name, f, tol] of [['beam', beam, 12], ['body', (at: number) => body(at, 12), 30]] as const) {
    let got = 0, near = 0, held = 0;
    for (let k = 0; k < 200; k++) {
      const r = rng(k * 104729 + 1), at = r.u() * 360, p = new FoxPlot(), b = p.best(turn(p, d => f(at)(d) + 1.5 * r.n()));
      if (!b) continue; got++; if (off(b.deg, at) <= tol) near++; if (off(b.deg, at) <= b.spreadDeg) held++;
    }
    assert.ok(got >= 180, `${name}: ${got} of 200 found`); assert.ok(near >= got * 0.95, `${name}: ${near} of ${got} near`); assert.ok(held >= got * 0.8, `${name}: ± held ${held} of ${got}`);
  }
});
test('it waits for the whole circle: a peak at the edge of what was looked at is not one', () => {
  const p = new FoxPlot(), t = turn(p, beam(150), undefined, 0, 120);
  assert.equal(p.best(t), null); assert.equal(p.verdict(t).state, 'turn');
});
test('a weak fox lost in the noise behind you still has a bearing: silence there was looked at too', () => {
  const lv = (d: number) => Math.max(-90, -70 - off(d, 200) / 3), p = new FoxPlot(), t = turn(p, lv, d => lv(d) > -88);
  assert.ok(off(p.best(t)!.deg, 200) <= 10, JSON.stringify(p.verdict(t)));
});
test('a fox that stops sending while you turn does not make a bearing of the part it was on for', () => {
  const on = (d: number) => d > 40 && d < 160, p = new FoxPlot(), t = turn(p, d => on(d) ? -50 : -90, on);
  assert.equal(p.best(t), null); assert.equal(p.verdict(t).state, 'gone');
});
test('silence does not wipe what was heard, and a silent circle says so', () => {
  const p = new FoxPlot(); let t = turn(p, beam(90)); for (let d = 0; d < 360; d += 5) p.add(d, -90, t + 15_000, false);
  assert.ok(off(p.best(t + 15_000)!.deg, 90) <= 8);
  const q = new FoxPlot(); t = turn(q, () => -90, () => false); assert.equal(q.best(t), null); assert.equal(q.verdict(t).state, 'quiet');
});
test('a loop has two nulls: both ways are given, not the middle', () => {
  const p = new FoxPlot(); p.mode = 'null'; const t = turn(p, d => -40 + 20 * Math.log10(Math.max(0.05, Math.abs(Math.sin((d - 30) * Math.PI / 180)))));
  const b = p.best(t)!; assert.ok(b.both, JSON.stringify(p.verdict(t))); assert.ok(Math.min(off(b.deg, 30), off(b.deg, 210)) <= 8, `${b.deg}`);
});
test('the heading goes by the top of the screen, however the phone is held', () => {
  // facing north: upright its top points north; turned to the left its top points west, to the right east
  assert.equal(screenHeading({ webkitCompassHeading: 0 }, 0), 0);
  assert.equal(screenHeading({ webkitCompassHeading: 270 }, 90), 0); assert.equal(screenHeading({ webkitCompassHeading: 90 }, 270), 0);
  assert.equal(screenHeading({ webkitCompassHeading: 90 }, -90), 0);   // window.orientation on an older iPhone
  assert.equal(screenHeading({ absolute: true, alpha: 90 }, 90), 0); assert.equal(screenHeading({ absolute: false, alpha: 90 }, 90), null);
});

test('declination: the values NOAA publishes with WMM2025, at the ground', () => {
  // year, km up, lat, lon, D (WMM2025_TestValues.txt)
  for (const [y, km, lat, lon, d] of [[2025, 65, 43, 93, 0.50], [2025, 51, -33, 109, -5.49], [2025, 3, -50, -103, 27.96], [2025, 28, 89, -121, -99.77], [2025.5, 63, 26, 81, 0.51], [2025.5, 69, 38, -144, 12.93], [2025.5, 8, -52, -75, 14.91], [2025.5, 44, 33, -118, 11.10], [2026, 74, -57, 3, -22.51], [2026, 46, -24, -122, 14.01]])
    assert.ok(off(declination(lat, lon, Date.UTC(Math.floor(y), 0, 1) + (y % 1) * 365 * 86_400_000, km), d) < 0.02, `${lat},${lon}: ${declination(lat, lon, Date.UTC(y, 0, 1), km)} for ${d}`);
});

const FOX = { lat: 38.9, lon: -95.2 };
const at = (km: number, deg: number) => { const p = rayTo(FOX, deg, km); return { lat: p[0], lon: p[1] }; };
let id = 0;
const from = (p: { lat: number; lon: number }, err = 0, more: Partial<Bearing> = {}): Bearing => ({ id: `${++id}`, ...p, acc: 10, deg: (wayTo(p, FOX).deg + err + 360) % 360, spread: 8, both: false, hz: 146_565_000, ms: 1, ...more });
test('two bearings cross at the fox, and the doubt covers it when they are off', () => {
  const c = crossBearings([from(at(3, 180)), from(at(4, 270))]);
  assert.equal(c.state, 'ok'); assert.ok(wayTo(c.at!, FOX).km < 0.02);
  const d = crossBearings([from(at(3, 180), 6), from(at(4, 270), -5)]);
  assert.equal(d.state, 'ok'); const e = wayTo(d.at!, FOX).km; assert.ok(e > 0.2 && e * 1000 < d.doubtM!, `${e} km, ${d.doubtM} m`); assert.ok(d.area!.length > 20);
});
test('what cannot be crossed says why', () => {
  assert.equal(crossBearings([]).state, 'none'); assert.equal(crossBearings([from(at(3, 180))]).state, 'one');
  assert.equal(crossBearings([from(at(3, 180)), from(at(3.02, 180), 20)]).state, 'close');      // 20 m apart
  assert.equal(crossBearings([from(at(3, 180)), from(at(6, 180), 1)]).state, 'narrow');         // in line with it
  const away = from(at(4, 270)); away.deg = (away.deg + 180) % 360; assert.equal(crossBearings([from(at(3, 180)), away]).state, 'apart');
});
test('a third bearing that does not fit is named; three that fit are closer than two', () => {
  const a = from(at(3, 180), 3), b = from(at(4, 270), 3), good = from(at(3, 60), -3), bad = from(at(3, 60), 70);
  const three = crossBearings([a, b, good]), two = crossBearings([a, b]); assert.equal(three.state, 'ok'); assert.ok(three.doubtM! < two.doubtM!);
  const x = crossBearings([a, b, from(at(3, 120)), bad]); assert.equal(x.state, 'odd'); assert.equal(x.odd, bad.id); assert.equal(x.at, null);
});
test('two loops, each with two ways to point, have one crossing', () => {
  const a = from(at(3, 180), 0, { both: true }), b = from(at(4, 270), 0, { both: true }); a.deg = (a.deg + 180) % 360;
  const c = crossBearings([a, b]); assert.equal(c.state, 'ok'); assert.ok(wayTo(c.at!, FOX).km < 0.02);
});
test('bearings are kept a day, and nothing broken comes back', () => {
  const now = 1_800_000_000_000, b = from(at(3, 180), 0, { ms: now - 3_600_000 }), old = from(at(3, 90), 0, { ms: now - 90_000_000 });
  assert.deepEqual(loadBearings(saveBearings([old, b]), now).map(x => x.id), [b.id]);
  for (const t of [null, '', '{', '{}', '[null]', '[{"id":"1","lat":"x"}]', JSON.stringify([{ ...b, lat: 900 }])]) assert.deepEqual(loadBearings(t, now), []);
});
