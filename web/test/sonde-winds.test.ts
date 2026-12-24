// FORK: the wind forecast behind a balloon's landing place (sonde-winds.ts): the answer read, how seldom it is asked, what it is worth.
import test from 'node:test';
import assert from 'node:assert/strict';
import { SondeWinds, windsOf, windsUrl } from '../src/sonde-winds.js';
import { SondeTracker, type SondeHelp, type SondeRow } from '../src/dsp/sonde/track.js';
import { apart, fly, forecastOf, reaches, sent } from './lib/sondeflight.js';
import { Prng } from '../src/dsp/sonde/synth.js';

const T0 = Date.UTC(2030, 0, 1, 0), P = [1000, 975, 950, 925, 900, 850, 800, 700, 600, 500, 400, 300, 250, 200, 150, 100, 70, 50, 30];
/** An answer: [speed] m/s out of [from]° at every level, at hour 0, and twice as fast at hour 1. */
function answer(speed = 10, from = 270, elevation: unknown = 600): Record<string, unknown> {
  const hourly: Record<string, unknown> = { time: [T0 / 1000, T0 / 1000 + 3600] };
  P.forEach((p, i) => { hourly[`wind_speed_${p}hPa`] = [speed, 2 * speed]; hourly[`wind_direction_${p}hPa`] = [from, from]; hourly[`geopotential_height_${p}hPa`] = [100 + i * 1200, 100 + i * 1200]; });
  return { elevation, hourly };
}
const row = (o: Partial<SondeRow> = {}): SondeRow => ({ serial: 'T1', type: 'RS41', hz: 4e8, level: 10, firstMs: T0, lastMs: T0, frames: 9, phase: 'descent', alt: 9000, track: [], fields: [], fixed: 0,
  predict: { lat: 40, lon: -100, inS: 1200, burstAlt: 3e4, path: [], doubt: 9e3, from: 'guess', ground: 0, legs: [] }, ...o });

test('the answer: a wind out of the west blows east, between two hours it is between them, and levels under the ground are left out', () => {
  const h = windsOf(answer(), T0 + 1_800_000)!;
  assert.equal(h.ground, 600); assert.equal(h.winds!.length, P.length - 1);
  for (const [z, n, e] of h.winds!) { assert.ok(z > 600); assert.ok(Math.abs(n) < 1e-9 && Math.abs(e - 15) < 1e-9); }
});
test('an answer that is broken, empty or for another day is not used', () => {
  for (const j of [null, {}, { hourly: {} }, { hourly: { time: [] } }, { error: true, reason: 'x' }, { hourly: { time: ['a', 'b'] } }]) assert.equal(windsOf(j, T0), null);
  assert.equal(windsOf(answer(), T0 + 86_400_000), null);
  const holes = answer(); for (const p of P.slice(0, 16)) (holes.hourly as Record<string, unknown>)[`wind_speed_${p}hPa`] = [null, null];
  assert.equal(windsOf(holes, T0), null);
  assert.equal(windsOf(answer(10, 270, 'high'), T0)!.ground, undefined);
});
test('asked once a balloon about its landing place, again when that moved far, never twice in two minutes, and not for one gone quiet', async () => {
  const urls: string[] = [], given: string[] = []; let fail = true;
  const w = new SondeWinds(s => given.push(s), (async (u: string) => { urls.push(String(u)); if (fail) throw new Error('offline'); return { ok: true, json: async () => answer() }; }) as unknown as typeof fetch);
  const at = async (s: number, o: Partial<SondeRow> = {}) => { w.heard([row({ lastMs: T0 + s * 1000, ...o })], T0 + s * 1000); await new Promise(r => setTimeout(r, 0)); };
  const land = (lat: number) => ({ predict: { ...row().predict!, lat } });
  await at(0); await at(1); await at(60); assert.equal(urls.length, 1); assert.equal(given.length, 0);     // failed: not hammered
  fail = false; await at(130); await at(131); await at(400); assert.equal(urls.length, 2); assert.deepEqual(given, ['T1']);
  assert.equal(urls[1], windsUrl(40, -100));
  await at(500, land(40.1)); assert.equal(urls.length, 2);                                               // 11 km, still high
  await at(600, land(40.5)); assert.equal(urls.length, 3);                                               // 56 km
  await at(800, { ...land(40.55), alt: 3000 }); assert.equal(urls.length, 4);                            // 6 km, and low
  await at(900, { ...land(40.55), alt: 3000, firstMs: T0 + 850_000 }); assert.equal(urls.length, 4); assert.equal(given.length, 4);   // a new receiver is told again
  w.heard([row({ ...land(50) })], T0 + 2_000_000); w.heard([row({ serial: 'T2', predict: undefined })], T0); assert.equal(urls.length, 4);
});
test('first heard falling at 12 km: with the forecast it lands much closer, and says so', () => {
  const off = [[], []] as number[][], doubt = [[], []] as number[][];
  for (let seed = 1; seed <= 8; seed++) {
    const f = fly({ wind: seed % 2 ? 'jet' : 'lowjet', ground: 500, seed }), from = reaches(f, 12_000, 'down'), to = reaches(f, 9000, 'down');
    [undefined, { ground: 500, winds: forecastOf(f) } as SondeHelp].forEach((help, k) => {
      const tr = new SondeTracker(), r = new Prng(seed); if (help) tr.help('T1', help);
      let s!: SondeRow; for (let i = from; i <= to; i++) s = tr.add({ type: 'RS41', serial: 'T1', ...sent(f, i, r) }, 4e8, 20, T0 + i * 1000);
      off[k].push(apart(s.predict!, f.pts[f.land])); doubt[k].push(s.predict!.doubt / 1000);
    });
  }
  const mid = (a: number[]) => [...a].sort((x, y) => x - y)[a.length >> 1];
  assert.ok(mid(off[1]) < 0.6 * mid(off[0]), `${mid(off[0]).toFixed(1)} km without, ${mid(off[1]).toFixed(1)} with`);
  assert.ok(mid(doubt[1]) < 0.7 * mid(doubt[0]));
});
