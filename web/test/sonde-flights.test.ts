// FORK: the balloon flights kept (src/flights.ts), the balloons others hear nearby (src/sonde-near.ts) and the screen kept lit
// (src/screen-on.ts). Simulated flights only: no real balloon and no real phone has been used.
import test from 'node:test';
import assert from 'node:assert/strict';
import { flightOf, goTo, gpxName, mergeFlight, sameFlight, toGpx, SAME_FLIGHT_MS, type Flight } from '../src/flights.js';
import { nearNow, sameSonde, stateNow } from '../src/sonde-near.js';
import { ScreenOn, type ScreenLock } from '../src/screen-on.js';
import { hubParse, type HubSonde } from '../src/sondehub.js';
import { SondeTracker, type SondeRow } from '../src/dsp/sonde/track.js';
import { Prng } from '../src/dsp/sonde/synth.js';
import { fly, reaches, sent } from './lib/sondeflight.js';

const T0 = 1_800_000_000_000, copy = <T>(x: T): T => structuredClone(x);
const whole = fly({ seed: 4 });
function hear(from: number, to: number, seed = 9): SondeRow {
  const t = new SondeTracker(), r = new Prng(seed); let s!: SondeRow;
  for (let i = from; i < to; i++) s = t.add({ type: 'RS41', serial: 'T1', ...sent(whole, i, r) }, 404e6, 20, T0 + 1000 * i);
  return copy(s);
}

test('the track carries its times through the thinning, and ends at the last position', () => {
  const s = hear(0, reaches(whole, 3000, 'down')), f = flightOf(s);
  assert.equal(s.times!.length, s.track.length); assert.ok(f.pts.length > 700 && f.pts.length <= 1500);
  assert.ok(f.pts.every((p, i) => !i || p[3] > f.pts[i - 1][3]));
  assert.equal(f.last!.lat, s.lat); assert.equal(f.last!.ms, s.lastMs); assert.ok(f.burst && f.land && f.land.ms > f.lastMs);
  assert.deepEqual(goTo(f), f.land);
});

test('the page was closed in the middle: one flight, nothing lost, and saving twice changes nothing', () => {
  const up = reaches(whole, 9000, 'up'), a = flightOf(hear(0, up)), b = flightOf(hear(up + 600, whole.pts.length));
  assert.equal(sameFlight([a], b), a);
  const m = mergeFlight(a, b);
  assert.equal(m.id, a.id); assert.equal(m.firstMs, a.firstMs); assert.equal(m.lastMs, b.lastMs); assert.equal(m.pts.length, a.pts.length + b.pts.length);
  assert.equal(m.phase, 'landed'); assert.equal(m.land, undefined, 'no forecast for one that lies there'); assert.deepEqual(goTo(m), m.last);
  assert.deepEqual(mergeFlight(m, b), m);
  // the other panel, a moment behind, does not take anything back
  const late = mergeFlight(m, a); assert.equal(late.lastMs, m.lastMs); assert.equal(late.phase, 'landed'); assert.deepEqual(late.last, m.last); assert.ok(late.pts.length >= m.pts.length);
});

test('a tab that is behind and has fewer points takes none away; the same moment is not there twice', () => {
  const a = flightOf(hear(0, 600)), p = (ms: number) => [1, 2, 3, ms] as [number, number, number, number], f = (...ms: number[]): Flight => ({ ...a, pts: ms.map(p) });
  assert.deepEqual(mergeFlight(f(0, 2000, 4000), f(0, 4000)).pts.map(x => x[3]), [0, 2000, 4000]);
  assert.deepEqual(mergeFlight(f(0, 2000, 4000), f(500, 2500, 6500)).pts.map(x => x[3]), [500, 2500, 6500]);
  assert.deepEqual(mergeFlight(f(0, 2000), f()).pts.map(x => x[3]), [0, 2000]);
});

test('heard again after the burst by a fresh page, before it has a forecast: what was known stays', () => {
  const a = flightOf(hear(0, reaches(whole, 9000, 'down'))), row = hear(reaches(whole, 8000, 'down'), reaches(whole, 8000, 'down') + 1), b = flightOf(row);
  assert.equal(b.phase, ''); const m = mergeFlight(a, b);
  assert.equal(m.phase, 'descent'); assert.deepEqual(m.land, a.land); assert.deepEqual(m.burst, a.burst); assert.equal(m.maxAlt, a.maxAlt); assert.deepEqual(m.last, b.last);
});

test('another day, another balloon, or a recording: another flight', () => {
  const a = flightOf(hear(0, 300)), later = (ms: number): Flight => ({ ...a, id: 'x', firstMs: a.lastMs + ms, lastMs: a.lastMs + ms });
  assert.equal(sameFlight([a], later(SAME_FLIGHT_MS + 1)), undefined); assert.equal(sameFlight([a], later(SAME_FLIGHT_MS - 1)), a);
  assert.equal(sameFlight([a], { ...later(0), key: 'RS41:T2' }), undefined);
  const rec = flightOf(hear(0, 300), true); assert.equal(sameFlight([a], rec), undefined);
  const again = { ...rec, id: 'y', firstMs: rec.firstMs + 9e5, lastMs: rec.lastMs + 9e5 }; assert.equal(sameFlight([rec], again), rec); assert.equal(mergeFlight(rec, again).pts.length, rec.pts.length);
});

test('GPX: marks before tracks, heights and times, a break where nobody listened, nothing unescaped', () => {
  const up = reaches(whole, 9000, 'up'), f = mergeFlight(flightOf(hear(0, up)), flightOf(hear(up + 600, reaches(whole, 3000, 'down'))));
  const x = toGpx([{ ...f, serial: 'A<&"\u0001>' }], 'Mayhem');
  assert.match(x, /^<\?xml version="1\.0" encoding="UTF-8"\?>\n<gpx version="1\.1" creator="Mayhem" xmlns="http:\/\/www\.topografix\.com\/GPX\/1\/1">/);
  assert.equal(x.match(/<trkpt /g)!.length, f.pts.length); assert.equal(x.match(/<trkseg>/g)!.length, 2); assert.equal(x.match(/<wpt /g)!.length, 3);
  assert.ok(x.lastIndexOf('<wpt') < x.indexOf('<trk>')); assert.ok(x.includes('A&lt;&amp;&quot;&gt; last heard')); assert.ok(!x.includes('\u0001'));
  assert.match(x, /<trkpt lat="-?\d+\.\d{6}" lon="-?\d+\.\d{6}"><ele>-?\d+<\/ele><time>2027-01-15T\d\d:\d\d:\d\dZ<\/time><\/trkpt>/);
  assert.ok(!toGpx([{ ...f, rec: true }], 'M').includes('<time>'), 'the times of a playback are not those of the flight');
  assert.equal(gpxName({ ...f, serial: 'a/../b c' }), 'balloon-a-b-c-2027-01-15.gpx');
  const none = flightOf({ serial: 'T', type: 'M10', hz: 404e6, level: 1, firstMs: T0, lastMs: T0, frames: 1, phase: '', track: [], fields: [], fixed: 0 });
  assert.ok(!/<(trk|wpt)/.test(toGpx([none], 'M'))); assert.equal(goTo(none), null);
});

const hub = (o: Record<string, unknown>, serial = 'H1'): HubSonde => hubParse(serial, { type: 'RS41', frequency: 404.5, lat: 10.5, lon: -150, alt: 12_000, vel_v: 5, vel_h: 20, datetime: new Date(T0).toISOString(), ...o })!;
test('others hear it: what it should be doing by now, from one answer that grows old', () => {
  const c = hub({}); assert.equal(stateNow(c, 0), 'up'); assert.equal(stateNow(c, 3900), 'up'); assert.equal(stateNow(c, 4100), 'falling-by-now'); assert.equal(stateNow(c, 4000 + 5400), 'down');
  const f = hub({ alt: 3000, vel_v: -8 }); assert.equal(stateNow(f, 200), 'fall'); assert.equal(stateNow(f, 900), 'down');
  assert.equal(stateNow(hub({ alt: 200, vel_v: 0, vel_h: 0 }), 5), 'down'); assert.equal(stateNow(hub({ vel_v: undefined }), 5), 'float');
});
test('the nearest in the air first, those down after them; gone when old, broken, or heard here', () => {
  const me = { lat: 10, lon: -150 }, air = [hub({ lat: 12 }, 'FAR'), hub({ lat: 10.1, alt: 300, vel_v: -5, datetime: new Date(T0 - 3e6).toISOString() }, 'DOWN'), hub({}, 'NEAR'), hub({ datetime: 'soon' }, 'BAD')];
  const n = nearNow(air, [], me, T0); assert.deepEqual(n.map(x => x.s.serial), ['NEAR', 'FAR', 'DOWN']); assert.ok(Math.abs(n[0].km - 55.6) < 0.2 && n[0].deg < 1);
  assert.equal(nearNow(air, [], me, T0 + 4 * 3_600_000).length, 0);
  const own = { serial: 'near', type: 'RS41', hz: 404.5e6 } as SondeRow; assert.deepEqual(nearNow(air, [own], me, T0).map(x => x.s.serial), ['FAR', 'DOWN']);
  assert.ok(sameSonde(hub({}, 'DFM-23038743'), { ...own, serial: '23038743' }));
  assert.ok(sameSonde(hub({}, 'IMET-ABC'), { ...own, serial: 'x', lat: 10.6, lon: -150 })); assert.ok(!sameSonde(hub({}, 'IMET-ABC'), { ...own, serial: 'x', lat: 14, lon: -150 }));
});

test('the screen: one lock for all who want it, back after the page was hidden, a refusal is not hammered', async () => {
  let hidden = false, asked = 0, released = 0, refuse = false, t = 0; const drop: (() => void)[] = [], turn = () => new Promise(r => setImmediate(r));
  const s = new ScreenOn({ hidden: () => hidden, request: () => { asked++; if (refuse) return Promise.reject(new Error('battery')); let f = () => {}; drop.push(() => f()); return Promise.resolve<ScreenLock>({ release: () => { released++; return Promise.resolve(); }, addEventListener: (_, g) => { f = g; } }); } }, () => t);
  s.want('app', false); assert.equal(asked, 0);
  s.want('app', true); s.want('chase', true); await turn(); assert.equal(asked, 1); assert.ok(s.on);
  s.want('chase', false); assert.ok(s.on); s.want('app', false); assert.equal(released, 1); assert.ok(!s.on);
  s.want('app', true); await turn(); hidden = true; drop[1](); assert.ok(!s.on); s.want('app', true); assert.equal(asked, 2, 'not while hidden');
  hidden = false; s.shown(); await turn(); assert.ok(s.on); assert.equal(asked, 3);
  refuse = true; drop[2](); s.want('app', true); await turn(); s.want('app', true); await turn(); assert.equal(asked, 4); t += 30_000; refuse = false; s.want('app', true); await turn(); assert.ok(s.on);
  // given up while the browser was still thinking
  s.want('app', false); s.want('app', true); s.want('app', false); await turn(); assert.ok(!s.on); assert.equal(released, 3);
});
