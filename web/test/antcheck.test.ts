// FORK: Antenna Check (dsp/antcheck.ts, src/antcheck.ts): synthetic spans with stations, silence, a radio's own spikes and a
// strong transmitter's bursts, through the worker's processor, then the verdicts and the comparison of two runs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AntCheckProcessor, binsFor, noiseCounts, type AntStop } from '../src/dsp/antcheck.js';
import { ANT_BANDS, MAX_RUNS, addRun, bandRun, bareFor, cellsOf, changeDb, creditBursts, loadRuns, overloadOf, stopsFor, viewBand, viewRun, type AntRun, type BandRun } from '../src/antcheck.js';
import { AntCheckUi, type AntHost } from '../src/antcheck-ui.js';
import { HACKRF_LIMITS } from '../src/hackrf.js';
import { RTL_LIMITS } from '../src/rtlsdr.js';
import { feed, gauss, rng } from './lib/iq.js';

const R = 2.4e6, G = { lna: 16, vga: 20, amp: true }, band = (id: string) => ANT_BANDS.find(b => b.id === id)!;
/** One tuning: noise of [noise] counts plus carriers [hz, counts]; [burst] = [from s, to s, counts of extra noise]. */
function stop(centre: number, tones: [number, number][], o: { noise?: number; burst?: [number, number, number]; settle?: number; seed?: number; rate?: number; burstTone?: [number, number] } = {}): AntStop {
  const rate = o.rate ?? R, out: { type: string; stop?: AntStop }[] = [], p = new AntCheckProcessor(m => out.push(m as never)); p.begin(7, centre, 20, o.settle ?? 0);
  const n = Math.round(rate * (0.21 + (o.settle ?? 0))), iq = new Int8Array(2 * n), g = gauss(rng(o.seed ?? 1)), noise = o.noise ?? 4;
  for (let i = 0; i < n; i++) {
    const t = i / rate, x = noise + (o.burst && t >= o.burst[0] && t < o.burst[1] ? o.burst[2] : 0); let a = g() * x, b = g() * x;
    for (const [hz, amp] of o.burstTone && o.burst && t >= o.burst[0] && t < o.burst[1] ? [...tones, o.burstTone] : tones) { const w = 2 * Math.PI * ((hz - centre) * t % 1); a += amp * Math.cos(w); b += amp * Math.sin(w); }
    iq[2 * i] = Math.max(-128, Math.min(127, Math.round(a))); iq[2 * i + 1] = Math.max(-128, Math.min(127, Math.round(b)));
  }
  feed(p, iq, rate); const s = out.filter(m => m.type === 'antStop'); assert.equal(s.length, 1, 'one result per tuning'); return s[0].stop!;
}
const run = (over: Partial<AntRun>, bands: BandRun[]): AntRun => ({ v: 1, id: 'a', ms: 1, name: 'x', bare: false, radio: 'R', rate: R, bands, overload: null, ...over });

test('a tuning: a carrier reads its strength over the noise at its frequency, plain noise reads nothing', () => {
  const s = stop(162e6, [[162.55e6, 10]]);
  let k = 0; s.avg.forEach((v, i) => { if (v > (s.avg[k] || -99)) k = i; });
  assert.ok(Math.abs(162e6 + (k - s.avg.length / 2) * R / s.avg.length - 162.55e6) < 2500);
  // 10 counts against 4 per axis: power 100 / 32, times the bins, less the window's 1.76 dB
  const want = 10 * Math.log10(100 / 32 * binsFor(R)) - 1.76; assert.ok(Math.abs(s.avg[k] - want) < 2, `${s.avg[k]} for ${want}`);
  const quiet = stop(162e6, []); assert.ok(Math.max(...quiet.avg.filter(v => !Number.isNaN(v))) < 3); assert.ok(Math.max(...quiet.max.filter(v => !Number.isNaN(v))) < 10); assert.equal(quiet.jumps, 0); assert.equal(quiet.clip, 0);
});

test('a tuning: what was in flight before it settled is thrown away; clipping is counted', () => {
  assert.equal(stop(100e6, [], { settle: 0.1, burst: [0, 0.1, 40] }).jumps, 0);
  assert.ok(stop(100e6, [[100.3e6, 200]]).clip > 0.1);
});

test('bursts from a strong transmitter are counted and left out of the levels', () => {
  const s = stop(162e6, [[162.55e6, 10]], { burst: [0.05, 0.09, 30] }), src = stop(463e6, [], { burst: [0.05, 0.09, 30], burstTone: [463.35e6, 90] }), calm = stop(162e6, [[162.55e6, 10]]);
  assert.ok(s.jumps >= 3 && s.jumps <= 5, String(s.jumps)); assert.ok(s.jumpDb > 12 && s.jumpDb < 21, String(s.jumpDb));
  assert.ok(Math.abs(s.floorDb - calm.floorDb) < 0.7); assert.ok(Math.abs(Math.max(...s.avg.filter(v => !Number.isNaN(v))) - Math.max(...calm.avg.filter(v => !Number.isNaN(v)))) < 1);
  const other = (id: string, x: AntStop) => ({ band: band(id), stop: x, gain: G });
  assert.equal(overloadOf([other('wx', s), other('air', calm)]), null);               // one band alone proves nothing
  assert.equal(overloadOf([other('w24', s), other('ism', s), other('w5', s)]), null);   // bands that burst by nature
  const o = overloadOf([other('wx', s), other('air', s), other('mil', s), other('fm', calm)])!; assert.deepEqual(o.bands, ['wx', 'air', 'mil']); assert.ok(o.share > 0.1 && o.share < 0.2); assert.equal(o.hz, 0);   // it sends somewhere else
  assert.ok(Math.abs(overloadOf([other('wx', s), other('air', s), other('uhf', src)])!.hz - 463.35e6) < 3000);
});

test('where to tune: inside the radio, narrow bands clear of the middle, wide ones in at most six places', () => {
  for (const [lim, rate] of [[HACKRF_LIMITS, 10e6], [RTL_LIMITS, 2.4e6]] as const) for (const b of ANT_BANDS) {
    const st = stopsFor(b, lim, rate); assert.ok(st.length <= 6, b.id); for (const c of st) assert.ok(c >= lim.minHz && c <= lim.maxHz, b.id);
    for (const [a, z] of b.mhz) if ((z - a) * 1e6 <= 0.35 * rate) for (const c of st) assert.ok(c < a * 1e6 - 12e3 || c > z * 1e6 + 12e3, `${b.id}: the middle's spike sits in the band`);
  }
  assert.equal(stopsFor(band('am'), RTL_LIMITS, 2.4e6).length, 0); assert.equal(stopsFor(band('w24'), RTL_LIMITS, 2.4e6).length, 0);
  assert.equal(stopsFor(band('am'), HACKRF_LIMITS, 10e6).length, 1);
  assert.equal(stopsFor(band('fm'), HACKRF_LIMITS, 10e6).length, 3);
});

test('verdicts: heard well, silent where stations never stop, silent where that proves nothing', () => {
  const wx = band('wx'), c = stopsFor(wx, RTL_LIMITS, R)[0], heard = bandRun(wx, [stop(c, [[162.55e6, 10]])], G), silent = bandRun(wx, [stop(c, [])], G);
  assert.equal(viewBand(wx, heard, true).verdict, 'well'); assert.ok(Math.abs(heard.best.hz - 162.55e6) < 3000);
  assert.equal(viewBand(wx, silent, true).verdict, 'poor');
  assert.equal(viewBand(wx, silent, false).verdict, 'none');   // no weather radio outside the Americas to miss
  const air = band('2m'), a = bandRun(air, stopsFor(air, RTL_LIMITS, R).map(x => stop(x, [])), G); assert.equal(viewBand(air, a, true).verdict, 'none');
  assert.ok(a.cells.filter(x => x === null).length <= 4, 'only the spike in the middle of each tuning is not listened to');
});

test('a no-antenna run: the radio\'s own spike is not a station, and a raised floor means the outside gets in', () => {
  const b = band('2m'), cs = stopsFor(b, RTL_LIMITS, R), spike: [number, number][] = [[145e6, 4]];
  const bare = bandRun(b, cs.map(c => stop(c, spike)), G), same = bandRun(b, cs.map(c => stop(c, spike, { seed: 2 })), G), noisy = bandRun(b, cs.map(c => stop(c, [], { noise: 8 })), G);
  assert.equal(viewBand(b, same, true).verdict, 'well'); assert.equal(viewBand(b, same, true, bare).verdict, 'none');
  const q = viewBand(b, noisy, true, bare); assert.equal(q.verdict, 'quiet'); assert.ok(Math.abs(q.riseDb! - 6) < 1);
  const real = bandRun(b, cs.map(c => stop(c, [...spike, [146.52e6, 5]])), G), v = viewBand(b, real, true, bare); assert.equal(v.verdict, 'well'); assert.ok(Math.abs(v.best.hz - 146.52e6) < 25e3);
  assert.equal(viewBand(b, { ...noisy, gain: { ...G, vga: 30 } }, true, bare).riseDb, null);   // another gain: the floors don't compare
});

test('a TV channel that fills a dongle\'s whole span is still heard, against the band\'s quiet stop', () => {
  const b = band('tvu'), [a, z] = stopsFor(b, RTL_LIMITS, R);
  assert.equal(viewBand(b, bandRun(b, [stop(a, [], { noise: 3 }), stop(z, [], { noise: 30 })], G), true).verdict, 'well');
  assert.equal(viewBand(b, bandRun(b, [stop(a, []), stop(z, [])], G), true).verdict, 'poor');
});

test('comparing: a better antenna reads as so many dB, a lost station counts only where stations never stop', () => {
  const view = (id: string, tones: [number, number][], seed = 1) => { const b = band(id); return viewBand(b, bandRun(b, stopsFor(b, RTL_LIMITS, R).map(c => stop(c, tones.filter(t => Math.abs(t[0] - c) < R / 2), { seed })), G), true); };
  assert.ok(Math.abs(changeDb(view('wx', [[162.55e6, 16]]), view('wx', [[162.55e6, 4]], 3), true)! - 12) <= 1);
  assert.ok(Math.abs(changeDb(view('wx', [[162.55e6, 8]]), view('wx', [[162.55e6, 8]], 3), true)!) <= 1);
  assert.ok(changeDb(view('wx', []), view('wx', [[162.55e6, 8]]), true)! < -15);
  assert.equal(changeDb(view('2m', []), view('2m', [[146.52e6, 8]]), true), null);
  assert.equal(changeDb(view('2m', []), view('2m', []), true), null);
});

test('runs: the list round-trips, drops junk, stays short and keeps the no-antenna run', () => {
  const b = band('wx'), br = bandRun(b, [stop(stopsFor(b, RTL_LIMITS, R)[0], [[162.55e6, 10]])], G);
  let runs: AntRun[] = [run({ id: 'bare', ms: 0, bare: true }, [br])]; for (let i = 1; i <= 30; i++) runs = addRun(runs, run({ id: String(i), ms: i }, [br]));
  assert.equal(runs.length, MAX_RUNS + 1); assert.equal(runs[0].id, '30'); assert.equal(bareFor(runs[0], runs)?.id, 'bare'); assert.equal(bareFor({ ...runs[0], radio: 'other' }, runs), undefined);
  assert.deepEqual(loadRuns(JSON.stringify(runs)), runs); assert.equal(viewRun(runs[0], true).length, 1);
  assert.deepEqual(loadRuns('{oops'), []); assert.deepEqual(loadRuns(null), []); assert.deepEqual(loadRuns('[null,{"v":1},{"v":1,"id":"x","name":"n","radio":"r","ms":1,"bands":[{}]}]'), []);
});

test('the size of a saved run, every band full', () => {
  const bands = ANT_BANDS.map(b => ({ id: b.id, gain: G, floorDb: -61.5, cells: cellsOf(b).map(() => 25), best: { hz: 1e8, db: 25.5 }, burst: { hz: 1e8, db: 25.5 } }));
  assert.ok(JSON.stringify(run({}, bands)).length * (MAX_RUNS + 1) < 1_000_000);
});

test('the noise is read back in converter counts', () => {
  for (const c of [2, 4, 10]) assert.ok(Math.abs(noiseCounts(stop(162e6, [], { noise: c })) / c - 1) < 0.15);
  assert.ok(noiseCounts(stop(162e6, [], { noise: 0.2 })) < 0.5);
});

test('a run finds the gain: down where a band clips, up where the radio\'s noise is too faint to measure, and back after', async () => {
  (globalThis as { document?: unknown }).document ??= { getElementById: () => null };
  for (const [counts, want, fm] of [[4, 28, 24], [0.1, 46, 36]]) {   // the noise at LNA 32, VGA 28 with the amp: an ordinary board, and a deaf one
    let g = { ...G }, held = false, hz = 0; const used: string[] = [], saved: Record<string, string> = {};
    const ui: AntCheckUi = new AntCheckUi({
      radio: () => ({ label: 'R', limits: HACKRF_LIMITS, gains: 'hackrf', rate: R }), showing: () => false, hold: on => { held = on; }, americas: () => true, antennas: () => [], log: () => {},
      tune: (f, x) => { hz = f; g = x; queueMicrotask(() => ui.tuned(f)); }, gain: () => g,
      measure: ask => { if (!ask) return; const noise = counts * 10 ** ((g.lna + g.vga + (g.amp ? 14 : 0) - 74) / 20), loud = hz > 88e6 && hz < 108e6 && noise > 1.5, n = 64;
        const floorDb = 10 * Math.log10(3 * noise ** 2 / 128 ** 2 / n + 1e-12); used.push(`${hz > 88e6 && hz < 108e6 ? 'fm' : 'x'}${g.lna}/${g.vga}`);
        queueMicrotask(() => ui.onStop({ id: ask.id, centreHz: hz, rate: R, blocks: 60, jumps: 0, jumpDb: 0, floorDb, clip: loud ? 0.1 : 0, avg: new Float32Array(n), max: new Float32Array(n), burstHz: 0, burstDb: -120 })); },
    } as AntHost, { getItem: k => saved[k] ?? null, setItem: (k, v) => { saved[k] = v; } });
    await ui.start(false);
    const r = loadRuns(saved['mm.antcheck.runs'])[0]; assert.equal(r.bands.length, ANT_BANDS.length); assert.equal(held, false);
    const at = (id: string) => r.bands.find(b => b.id === id)!.gain;
    assert.equal(at('air').vga, want); assert.equal(at('fm').vga, fm, `${counts}`); assert.ok(used.length < 200, String(used.length));
  }
});

test('a second run listens at the gain of the first, so noise near the edge between two gains is not read as a change', async () => {
  (globalThis as { document?: unknown }).document ??= { getElementById: () => null };
  let g = { ...G }, hz = 0, counts = 1.1, strong = true; const saved: Record<string, string> = {};
  const ui: AntCheckUi = new AntCheckUi({
    radio: () => ({ label: 'R', limits: HACKRF_LIMITS, gains: 'hackrf', rate: R }), showing: () => false, hold: () => {}, americas: () => true, antennas: () => [], log: () => {},
    tune: (f, x) => { hz = f; g = x; queueMicrotask(() => ui.tuned(f)); }, gain: () => g,
    measure: ask => { if (!ask) return; const noise = counts * 10 ** ((g.lna + g.vga + (g.amp ? 14 : 0) - 74) / 20), n = 64, floorDb = 10 * Math.log10(3 * noise ** 2 / 128 ** 2 / n + 1e-12);
      queueMicrotask(() => ui.onStop({ id: ask.id, centreHz: hz, rate: R, blocks: 60, jumps: 0, jumpDb: 0, floorDb, clip: strong && hz > 88e6 && hz < 108e6 && g.lna > 24 ? 0.1 : 0, avg: new Float32Array(n), max: new Float32Array(n), burstHz: 0, burstDb: -120 })); },
  } as AntHost, { getItem: k => saved[k] ?? null, setItem: (k, v) => { saved[k] = v; } });
  const vga = async () => { await ui.start(false); return loadRuns(saved['mm.antcheck.runs'])[0].bands.map(b => b.gain.vga); };
  counts = 1.3; const first = await vga(); assert.deepEqual([...new Set(first)], [28, 24]);   // FM clips and steps down
  await new Promise(res => setTimeout(res, 3)); counts = 1.1; strong = false; assert.deepEqual(await vga(), first);
  await new Promise(res => setTimeout(res, 3)); counts = 0.1; assert.ok((await vga()).every(v => v >= 28));   // the radio itself went deaf: climb after all
});

test('a burst that only touches a corner of a block leaves no false signal behind', () => {
  const top = (s: AntStop) => Math.max(...s.max.filter(v => !Number.isNaN(v)));
  for (let i = 0; i < 12; i++) { const t = 0.05 + i * 0.0009, s = stop(162e6, [], { burst: [t, t + 0.0406, 32] }); assert.ok(top(s) < 12, `${i}: ${top(s)}`); }
});

test('Wi-Fi lifts the whole span while it sends: heard, unless the run has an overload to blame', () => {
  const s = stop(2442e6, [], { burst: [0.05, 0.09, 16] }), b = band('w24'), mk = (overload: AntRun['overload']) => { const r = run({ overload }, [bandRun(b, [s], G)]); creditBursts(r, [{ band: b, stop: s }]); return viewBand(b, r.bands[0], true).verdict; };
  assert.equal(mk(null), 'some'); assert.equal(mk({ share: 0.1, db: 17, bands: ['air', '2m', 'wx'], hz: 0 }), 'none');
});
