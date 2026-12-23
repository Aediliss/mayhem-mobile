// FORK: chasing a weather balloon (src/chase.ts and the measuring in dsp/sonde/front.ts): where to go and the countdown through a
// whole simulated flight, the signal lost on the way; the meter through the radio's own gain steps; a stepping radio that
// stays on the chased balloon while it fades; noise is no signal. Simulated only: no real balloon has been chased with it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ChaseMeter, arrowDeg, countdown, facingOf, freshest, loadChase, mapsUrl, onFoot, ring, saveChase, targetOf, wayTo, type MeterMsg } from '../src/chase.js';
import { SondeTracker, type SondeRow } from '../src/dsp/sonde/track.js';
import { SondeProcessor, SONDE_BANDS, narrowWindows } from '../src/dsp/sonde/front.js';
import { Prng } from '../src/dsp/sonde/synth.js';
import type { WorkerMessage } from '../src/dsp/core.js';
import { air, rs41, type Signal } from './lib/sondeair.js';
import { apart, fly, reaches, sent } from './lib/sondeflight.js';
import { feed } from './lib/iq.js';

const T0 = 1_800_000_000_000;
const row = (o: Partial<SondeRow>): SondeRow => ({ serial: 'T1', type: 'RS41', hz: 404e6, level: 20, firstMs: T0, lastMs: T0, frames: 9, phase: '', track: [], fields: [], fixed: 0, ...o });

test('which way and how far', () => {
  const o = { lat: 10, lon: -150 };
  assert.ok(Math.abs(wayTo(o, { lat: 11, lon: -150 }).km - 111.2) < 0.2); assert.ok(Math.abs(wayTo(o, { lat: 10, lon: -149 }).deg - 90) < 0.2);
  assert.ok(Math.abs(wayTo({ lat: 0, lon: 179.9 }, { lat: 0, lon: -179.9 }).km - 22.2) < 0.1, 'over the date line');
  assert.equal(wayTo(o, o).km, 0);
  assert.equal(arrowDeg(10, 350), 20); assert.equal(arrowDeg(10, null), 10); assert.equal(arrowDeg(0, 90), 270);
  for (const [lat, lon] of ring(o, 500, 12)) assert.ok(Math.abs(wayTo(o, { lat, lon }).km - 0.5) < 0.005);
  assert.match(mapsUrl({ lat: 1.234567, lon: -2 }, true), /destination=1\.23457,-2\.00000&travelmode=walking$/);
});

test('the countdown reads to the second in the fall and in whole minutes on the way up', () => {
  assert.deepEqual([0, 9.4, 75, 3599, 3661].map(s => countdown(s, false)), ['0:00', '0:09', '1:15', '59:59', '1:01:01']);
  assert.deepEqual([20, 1500, 5400].map(s => countdown(s, true)), ['~1 min', '~25 min', '~1 h 30']);
});

test('a whole flight, lost 900 m up: the countdown runs on to the landing, and the way leads to it', () => {
  const f = fly({ seed: 4 }), r = new Prng(9), t = new SondeTracker(), gone = reaches(f, 1200, 'down'), at = (i: number) => T0 + 1000 * i; let s!: SondeRow;
  const hear = (i: number) => { const x = sent(f, i, r); s = t.add({ type: 'RS41', serial: 'T1', ...x }, 404e6, 20, at(i)); };
  for (let i = 0; i < reaches(f, 9000, 'up'); i++) hear(i);
  let k = targetOf(s, s.lastMs); assert.equal(k.aim, 'landing'); assert.ok(k.rising && k.inS! > 3600);
  for (let i = reaches(f, 9000, 'up'); i < gone; i++) hear(i);
  k = targetOf(s, s.lastMs); assert.ok(!k.rising && !k.lost); assert.ok(Math.abs(k.inS! - (f.land - gone)) < 25, `${k.inS} s, really ${f.land - gone}`);
  assert.ok(apart(k.at!, f.pts[f.land]) < 0.6);
  const half = Math.round((f.land - gone) / 2), h = targetOf(s, at(gone - 1 + half));
  assert.ok(h.lost); assert.equal(h.aim, 'landing'); assert.ok(Math.abs(k.inS! - h.inS! - half) < 1.5); assert.deepEqual(h.at, k.at);
  const late = targetOf(s, at(f.land + 600)); assert.equal(late.aim, 'due'); assert.equal(late.inS, 0);
  // heard again on the ground, close up: where it lies, not the forecast
  for (let i = f.land + 10; i < f.pts.length; i++) hear(i);
  k = targetOf(s, s.lastMs); assert.equal(k.aim, 'down'); assert.ok(apart(k.at!, f.pts[f.land]) < 0.01); assert.equal(k.inS, null);
});

test('no forecast, no position, or lying there when the app is opened again', () => {
  assert.equal(targetOf(row({}), T0).aim, 'none'); assert.equal(targetOf(row({}), T0).at, null);
  assert.equal(targetOf(row({ lat: 1, lon: 2 }), T0).aim, 'seen');
  assert.equal(targetOf(row({ lat: 1, lon: 2, phase: 'ground' }), T0).aim, 'down');
  assert.equal(targetOf(row({ lastMs: T0 + 5000 }), T0).quietS, 0, 'the clock of the samples may run ahead');
});

test('on foot: down and near, without flapping at the edge, and also with no location', () => {
  const down = targetOf(row({ lat: 1, lon: 2, phase: 'landed' }), T0), up = targetOf(row({ lat: 1, lon: 2, phase: 'ascent' }), T0);
  assert.ok(onFoot(down, 0.4, false)); assert.ok(!onFoot(down, 1.2, false)); assert.ok(onFoot(down, 1.2, true)); assert.ok(!onFoot(down, 2, true));
  assert.ok(onFoot(down, null, false)); assert.ok(!onFoot(up, 0.1, true));
});

test('facing: the compass first, the course only while really moving, else north up', () => {
  const fix = { lat: 0, lon: 0, acc: 5, ms: T0, course: 80, speed: 15 };
  assert.deepEqual(facingOf(10, fix, T0), { deg: 10, by: 'compass' }); assert.deepEqual(facingOf(null, fix, T0), { deg: 80, by: 'course' });
  assert.equal(facingOf(null, { ...fix, speed: 0.4 }, T0), null); assert.equal(facingOf(null, fix, T0 + 60_000), null); assert.equal(facingOf(null, null, T0), null);
});

const FLOOR = -100, m = (inDb: number, gain: number): MeterMsg => ({ serial: 'T1', hz: 404e6, covered: true, levelDb: inDb + gain, floorDb: FLOOR + gain, snrDb: 10 * Math.log10(1 + 10 ** ((inDb - FLOOR) / 10)), clip: 0 });
test('the meter: walking closer reads stronger though the radio turns its gain down by 40 dB on the way', () => {
  const x = new ChaseMeter(); let gain = 70, now = T0, last = 0;
  for (let i = 0; i < 300; i++, now += 400) {
    const inDb = -90 + i * 0.2; if (i % 30 === 29) gain -= 4;
    // the first look after a step still holds samples received with the old gain
    x.add(m(inDb + (i % 30 === 29 ? 4 : 0), gain), gain, now);
    if (i > 60 && i % 30 === 28) { const r = x.read(now); assert.ok(r.db! > last, `${r.db} after ${last}`); assert.ok(Math.abs(r.db! - (inDb - FLOOR)) < 1); assert.equal(r.trend, 'up'); last = r.db!; }
  }
  const top = x.read(now).best!;
  for (let i = 0; i < 60; i++, now += 400) x.add(m(-55, gain), gain, now);
  const r = x.read(now); assert.equal(r.trend, 'same'); assert.ok(Math.abs(r.best! - top) < 0.5); assert.ok(r.bestAgoS > 15);
  for (let i = 0; i < 25; i++, now += 400) x.add(m(-55 - i, gain), gain, now);
  assert.equal(x.read(now).trend, 'down');
  x.reset(); assert.equal(x.read(now).best, null);
});

test('the meter: gaps between bursts do not drop it, silence does, noise and a frequency out of reach never raise it', () => {
  const x = new ChaseMeter(); let now = T0;
  for (let i = 0; i < 40; i++, now += 400) x.add(m(i % 3 ? -130 : -70, 50), 50, now);
  assert.ok(Math.abs(x.read(now - 400).db! - 30) < 1);
  for (let i = 0; i < 10; i++, now += 400) x.add(m(-130, 50), 50, now);
  let r = x.read(now); assert.equal(r.db, null); assert.equal(r.trend, null); assert.ok(r.live); assert.ok(r.best! > 29, 'the strongest is kept');
  assert.ok(x.minute(now).some(v => v !== null)); assert.equal(x.minute(now)[59], null); assert.equal(x.minute(now).length, 60);
  assert.equal(x.read(now + 10_000).live, false);
  const y = new ChaseMeter(); for (let i = 0; i < 10; i++) y.add({ ...m(-20, 50), covered: false }, 50, T0 + i * 400);
  r = y.read(T0 + 4000); assert.equal(r.db, null); assert.equal(r.best, null); assert.equal(r.covered, false);
});

test('a chase outlives the page for some hours, and damaged storage is no chase', () => {
  const s = row({ lat: 1, lon: 2, track: Array.from({ length: 500 }, (_, i) => [1, i, 0] as [number, number, number]) }), kept = loadChase(saveChase(s), T0 + 1000)!;
  assert.equal(kept.serial, 'T1'); assert.equal(kept.track.length, 60); assert.equal(loadChase(saveChase(s), T0 + 9 * 3_600_000), null);
  for (const bad of [null, '', '{', '{}', '[]', '{"serial":"x"}']) assert.equal(loadChase(bad, T0), null);
  assert.equal(freshest(undefined, kept), kept); assert.equal(freshest(row({}), kept), kept); const n = row({ lat: 3, lon: 4 }); assert.equal(freshest(n, kept), n);
});

/** int8 IQ: noise of 12 counts, a signal at `hz` with an amplitude per second. */
function iq(rate: number, secs: number, s: Signal, hz: number, amp: (sec: number) => number): Int8Array {
  const n = rate * secs, x = new Float32Array(2 * n), g = new Prng(5), T = new Float32Array(1 << 16); for (let k = 0; k < T.length; k++) T[k] = g.gauss() * 12;
  let t = 0; for (let k = 0; k < 2 * n; k++) { if ((k & 127) === 0) t = Math.floor(g.next() * T.length); x[k] = T[(t + (k & 127)) & (T.length - 1)]; }
  let k = 0; for (const c of air(s, { rate, off: hz })) for (let j = 0; j < c.n && k < n; j++, k++) { const a = amp(Math.floor(k / rate)); x[2 * k] += a * c.i[j]; x[2 * k + 1] += a * c.q[j]; }
  return Int8Array.from(x, v => Math.max(-127, Math.min(127, Math.round(v))));
}
type Msg = WorkerMessage & Partial<MeterMsg> & { hz?: number };

test('the receiver measures the chased frequency, decoded or not: 20 dB up reads 20 dB up, noise reads nothing, an overload says so', () => {
  const rate = 2_400_000, center = narrowWindows(SONDE_BANDS[0], rate)[1], got: MeterMsg[] = [], p = new SondeProcessor(x => { if (x.type === 'sondeMeter') got.push(x as unknown as MeterMsg); });
  p.reset(rate); p.setCenter(center);
  const sig: Signal = { syms: Array.from({ length: 4800 * 6 }, (_, i) => (i * 7919 >> 3) & 1), baud: 4800, dev: 2400 }, x = iq(rate, 6, sig, 210_000, s => s < 2 ? 0 : s < 4 ? 2 : 20);
  feed(p, x, rate); assert.equal(got.length, 0, 'nothing is measured until a chase begins');
  p.setChase('T1', center + 210_000); feed(p, x, rate);
  const third = Math.floor(got.length / 3), a = got.slice(1, third - 1), b = got.slice(third + 1, 2 * third - 1), c = got.slice(2 * third + 1, -1), mean = (v: MeterMsg[]) => v.reduce((q, y) => q + y.levelDb, 0) / v.length;
  assert.ok(a.length >= 2 && a.every(y => y.snrDb < 2), `noise: ${a.map(y => y.snrDb)}`); assert.ok(b.every(y => y.snrDb > 3), `${b.map(y => y.snrDb)}`);
  assert.ok(Math.abs(mean(c) - mean(b) - 20) < 1.5, `${mean(b)} → ${mean(c)}`); assert.ok(got.every(y => y.clip < 0.01));
  got.length = 0; feed(p, Int8Array.from(x, v => Math.max(-127, Math.min(127, v * 20))), rate); assert.ok(got.some(y => y.clip > 0.01));
  got.length = 0; p.setChase('T1', center + 3_000_000); feed(p, x.subarray(0, 2 * rate), rate); assert.ok(got.length && got.every(y => !y.covered));
  got.length = 0; p.setChase('', 0); feed(p, x.subarray(0, 2 * rate), rate); assert.equal(got.length, 0);
});

test('a stepping radio goes to the chased balloon, waits there while it is silent for a minute, and reads it when it is back', () => {
  const rate = 2_400_000, wins = narrowWindows(SONDE_BANDS[0], rate), hz = wins[2] + 210_000, tunes: number[] = [], p = new SondeProcessor(x => { if (x.type === 'tune') { const to = (x as Msg).hz!; tunes.push(to); p.setCenter(to); p.tuned(); } });
  const quiet = iq(rate, 2, { syms: [], baud: 4800, dev: 0 }, 0, () => 0);
  p.reset(rate); p.setCenter(wins[0]);
  p.setChase('T1234567', hz);
  for (let i = 0; i < 30; i++) feed(p, quiet, rate);
  assert.deepEqual(tunes, [wins[2]], 'one tune, then it stays');
  feed(p, iq(rate, 5, rs41(5), 210_000, () => 6), rate);
  assert.equal(p.tracker.rows(p.now())[0]?.serial, 'T1234567'); assert.ok(p.tracker.rows(p.now())[0].frames >= 3);
  p.setChase('', 0); for (let i = 0; i < 20; i++) feed(p, quiet, rate);
  assert.ok(tunes.length > 1, 'and steps on when the chase ends');
});
