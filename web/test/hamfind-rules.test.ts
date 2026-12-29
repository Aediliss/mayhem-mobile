// FORK: Ham Radio's FIND and AUTO BAND, the rules (hamfind/find.ts, bands.ts, hop.ts), against made-up bands with a made-up clock.
import test from 'node:test';
import assert from 'node:assert/strict';
import { HamFinder, WAIT_MS, type Move } from '../src/hamfind/find.js';
import { BandMemory, FIND_BANDS, bandsFor, lookPlan, type Want } from '../src/hamfind/bands.js';
import { BandHop, HOP, SETTLE_FOR_MS, type HopBand } from '../src/hamfind/hop.js';
import type { Look, Station } from '../src/hamfind/look.js';

const voice = (mhz: number, snr = 15): Station => ({ kind: 'voice', hz: Math.round(mhz * 1e6), mode: mhz < 10 ? 'LSB' : 'USB', snr });
const cw = (mhz: number, snr = 15): Station => ({ kind: 'cw', hz: Math.round(mhz * 1e6), mode: 'CW', snr });
/** Runs the finder over a world: what each band has on the air at a time. */
function world(air: (band: string, t: number) => Station[], o: { want?: Want; merit?: Record<string, number>; locked?: number[]; stay?: number; bands?: string[] } = {}) {
  const bands = bandsFor(o.want ?? 'voice', () => true).filter(b => !o.bands || o.bands.includes(b.id));
  const f = new HamFinder(bands, o.want ?? 'voice', b => o.merit?.[b.id] ?? 0.5, s => (o.locked ?? []).includes(s.hz));
  let now = 1_000_000; const moves: { t: number; m: Move }[] = [], took = (m: Move | null) => { if (m) moves.push({ t: now, m }); return m; };
  took(f.start(now));
  let settle = 3_000;
  const run = (ms: number) => { for (const end = now + ms; now < end;) { now += settle; settle = 1_000; const m = took(f.look({ stations: air(f.band!.id, now), ft8: null } as Look, now, o.stay ?? 60_000)); if (m?.to === 'band') settle = 3_000; } };
  return { f, moves, run, took, now: () => now, stops: () => moves.filter(x => x.m.to === 'station').map(x => (x.m as { st: Station }).st.hz / 1e6), bands: () => moves.filter(x => x.m.to === 'band').map(x => x.m.band.id) };
}

test('the plan: every band heard whole from one place, with the radio\'s spike on nothing', () => {
  for (const b of FIND_BANDS) {
    const p = lookPlan(b); assert.ok(p.hi - b.center < 880_000 && b.center - p.lo < 880_000, b.id);
    for (const [lo, hi] of [...b.voice, ...b.cw, [b.ft8, b.ft8 + 3000]]) assert.ok(b.center < lo - 20_000 || b.center > hi + 20_000, b.id);
    assert.ok(b.center > 1_960_000);
  }
  assert.deepEqual(bandsFor('voice', hz => hz >= 24e6).map(b => b.id), ['12m', '10m', '6m', '2m'], 'a dongle that starts at 24 MHz');
  assert.ok(!bandsFor('voice', () => true).some(b => b.id === '30m')); assert.ok(bandsFor('cw', () => true).some(b => b.id === '30m'));
});
test('the likeliest band first; it stops on the strongest voice, waits out a pause, and goes on when it is over', () => {
  const w = world((b, t) => b === '20m' ? (t < 1_030_000 || (t > 1_036_000 && t < 1_050_000) ? [voice(14.2, 10), voice(14.25, 20)] : []) : [], { merit: { '40m': 1, '20m': 0.9, '15m': 0.1 } });
  w.run(28_000);
  assert.deepEqual(w.bands(), ['40m', '20m']); assert.deepEqual(w.stops(), [14.25]); assert.equal(w.f.phase, 'on');
  w.run(10_000); assert.equal(w.f.phase, 'on', 'the reply came within the wait'); assert.equal(w.stops().length, 1);
  w.run(30_000); const left = w.moves[w.moves.findIndex(x => x.m.to === 'station') + 1];
  assert.ok(left.t >= 1_050_000 + WAIT_MS - 2000 && left.t <= 1_050_000 + WAIT_MS + 2000, `${left.t}`);
});
test('NEXT, the time limit and LOCK OUT move on; nothing is stopped on twice while others wait', () => {
  const all = [voice(14.2, 10), voice(14.25, 20), voice(14.3, 15)];
  const w = world(b => (b === '20m' ? all : []), { merit: { '20m': 1 }, stay: 20_000 });
  w.run(4_000); assert.deepEqual(w.stops(), [14.25]);
  w.took(w.f.next(w.now())); assert.deepEqual(w.stops(), [14.25, 14.3]);
  w.run(26_000); assert.deepEqual(w.stops().slice(0, 3), [14.25, 14.3, 14.2]);
  w.run(200_000); assert.ok(w.stops().length > 4, 'all passed over: round again'); 
  const l = world(b => (b === '20m' ? all : []), { locked: [14_250_000], bands: ['20m'] }); l.run(5_000); assert.deepEqual(l.stops(), [14.3]);
});
test('HOLD keeps it there through silence; a station picked from the list is held', () => {
  const w = world((b, t) => (b === '20m' && t < 1_020_000 ? [voice(14.2)] : b === '40m' ? [voice(7.2)] : []), { merit: { '20m': 1, '40m': 0.9 } });
  w.run(5_000); w.f.hold(true, w.now()); w.run(120_000); assert.equal(w.f.st!.hz, 14_200_000);
  w.f.hold(false, w.now()); w.run(30_000); assert.equal(w.stops()[1], 7.2);
  w.took(w.f.goTo(w.f.list.find(h => h.hz === 14_200_000)!, w.now())); w.run(60_000); assert.equal(w.f.phase, 'hold'); assert.equal(w.f.st!.hz, 14_200_000);
});
test('Morse only when asked for, and both when asked for both', () => {
  const air = (b: string) => (b === '40m' ? [cw(7.03, 30), voice(7.2, 10)] : []);
  for (const [want, hz] of [['voice', 7.2], ['cw', 7.03], ['both', 7.03]] as const) { const w = world(air, { want, bands: ['40m', '20m'] }); w.run(12_000); assert.equal(w.stops()[0], hz); }
});
test('silent bands: all of them are looked at, a poor one seldom, and it says when a round heard nothing', () => {
  const w = world(() => [], { merit: { '20m': 1, '40m': 1, '10m': 0.05 } });
  w.run(33_000); assert.equal(new Set(w.bands()).size, w.f.bands.length); assert.ok(w.f.dry);
  w.run(300_000); const n = (id: string) => w.bands().filter(b => b === id).length;
  assert.ok(n('20m') > 2 * n('10m') && n('10m') >= 1, `${n('20m')} ${n('10m')}`);
});
test('what was heard at this hour bends the order, is kept, and survives rubbish in the store', () => {
  const kept = new Map<string, string>(), store = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) };
  const t = Date.UTC(2026, 11, 29, 13), m = new BandMemory(store); for (let i = 0; i < 100; i++) { m.note('40m', 'voice', true, t); m.note('20m', 'voice', false, t); }
  const again = new BandMemory(store);
  assert.ok(again.merit('40m', 'voice', 'good', t) > 2 * again.merit('20m', 'voice', 'good', t));
  assert.equal(again.odds('40m', 'voice', t + 6 * 3600_000), 0.5, 'another time of day'); assert.ok(again.merit('40m', 'voice', 'poor', t) < again.merit('17m', 'voice', 'fair', t));
  const noon = new Date(2026, 11, 29, 12).getTime(), night = new Date(2026, 11, 29, 23).getTime(), top = (x: number) => FIND_BANDS.map(b => b.id).sort((a, b) => new BandMemory(null).merit(b, 'voice', null, x) - new BandMemory(null).merit(a, 'voice', null, x))[0];
  assert.deepEqual([top(noon), top(night)], ['20m', '40m'], 'no report: by the clock');
  const none = new BandMemory(null); for (const x of ['6m', '2m']) assert.ok(none.merit(x, 'ft8', null, night) < none.merit('20m', 'ft8', 'poor', night), `${x} after the closed HF bands`);
  for (const v of ['{', '[]', 'null', '{"voice|40m|4":["a",2]}', '{"voice|40m|4":[1,9]}']) { kept.set('mm.hamfind.heard.v1', v); assert.equal(new BandMemory(store).odds('40m', 'voice', t), 0.5); }
});

/** AUTO BAND over a made-up sky: messages a slot by band and time. */
function hopping(rate: (id: string, t: number) => number, merit: Record<string, number>, mode: 'ft8' | 'ft4' = 'ft8') {
  const P = HOP[mode].periodMs, bands: HopBand[] = Object.keys(merit).map((id, i) => ({ id, hz: i })); let now = 4_000;
  const h = new BandHop(bands, HOP[mode], b => merit[b.id], now), went: [string, number][] = [[h.at.id, now]]; let since = now;
  return { h, went, run: (ms: number) => { for (const end = now + ms; now < end;) { now += 500; if (now % P === 2_000 && since <= now - 2_000 - P) h.heard(rate(h.at.id, now)); const b = h.tick(now); if (b) { went.push([b.id, now]); since = now; } } } };
}
test('AUTO BAND tries the bands in order, settles on the busiest, and leaves the closed ones alone', () => {
  const w = hopping(id => ({ a: 3, b: 12, c: 5 })[id] ?? 0, { b: 0.8, a: 1, c: 0.6, dead: 0.1 });
  w.run(100_000); assert.deepEqual(w.went.map(x => x[0]), ['a', 'b', 'c', 'b']); assert.equal(w.h.phase, 'stay'); assert.equal(w.h.at.id, 'b');
  const each = w.went[1][1] - w.went[0][1]; assert.ok(each >= 30_000 && each <= 31_000, `${each}`);
  w.run(SETTLE_FOR_MS); assert.ok(w.went.length >= 5, 'tries the others again'); w.run(60_000); assert.equal(w.h.at.id, 'b');
});
test('AUTO BAND leaves a band that went quiet, and tries the unlikely ones when the likely are silent', () => {
  const q = hopping((id, t) => (id === 'a' ? (t < 120_000 ? 9 : 0) : 4), { a: 1, b: 0.9 }); q.run(100_000); assert.equal(q.h.at.id, 'a'); q.run(200_000); assert.equal(q.h.at.id, 'b');
  const d = hopping(id => (id === 'dead' ? 6 : 0), { a: 1, b: 0.9, dead: 0.1 }); d.run(130_000); assert.equal(d.h.at.id, 'dead'); assert.equal(d.h.phase, 'stay');
  const s = hopping(() => 0, { a: 1, b: 0.9, dead: 0.1, worse: 0.05 }); s.run(150_000); assert.equal(s.h.phase, 'stay'); assert.equal(s.h.at.id, 'a', 'silent everywhere: the likeliest band, not the last');
  const f = hopping(id => (id === 'b' ? 5 : 1), { a: 1, b: 0.9 }, 'ft4'); f.run(60_000); assert.equal(f.h.at.id, 'b');
});
test('AUTO BAND in the long modes moves between slots, and hears one whole slot on each band', () => {
  for (const mode of ['wspr', 'jt65', 'jt9'] as const) {
    const P = HOP[mode].periodMs, bands: HopBand[] = [{ id: 'a', hz: 1 }, { id: 'b', hz: 2 }];
    const h = new BandHop(bands, HOP[mode], () => 1, 10 * P + 5000); let at = 0;
    for (let t = 10 * P + 5000; t < 14 * P && !at; t += 250) if (h.tick(t)) at = t;
    assert.ok(at > 12 * P - 2000 && at < 12 * P, `${mode} ${at / P}`);
  }
});
test('AUTO BAND for JS8 gives a band 45 seconds, sits out a quiet spell, and waits while someone is busy', () => {
  const P = 15_000, bands: HopBand[] = [{ id: '40m', hz: 1 }, { id: '20m', hz: 2 }], h = new BandHop(bands, HOP.js8, b => b.id === '40m' ? 1 : 0.9, 0);
  assert.equal(h.tick(3 * P), null); h.heard(3); assert.equal(h.tick(3 * P + 3000)?.id, '20m');
  let now = 3 * P + 3000; const from = now; h.keep(now + 10_000);
  let went = null; while (!(went = h.tick(now)) && now < 60 * P) now += 250;
  assert.ok(now - from >= 3 * P); assert.equal(went?.id, '40m'); assert.equal(h.phase, 'stay');
  const back = now; while (!h.tick(now) && now < back + 100 * P) now += 250;
  assert.ok(now - back >= 16 * P, 'four quiet minutes before it looks elsewhere');
});
