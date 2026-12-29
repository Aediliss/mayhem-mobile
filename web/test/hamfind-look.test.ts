// FORK: Ham Radio's FIND, the ear (hamfind/look.ts): voices, Morse and FT8 in a made-up band, and what must not be taken for them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { BandLook, ft8Gap, snapDial, type Look } from '../src/hamfind/look.js';
import { FIND_BANDS, lookPlan } from '../src/hamfind/bands.js';
import { am, hump, lines, morse, onAir, speech, type OnAir } from './lib/hamband.js';

const RATE = 1_920_000, band = (id: string) => FIND_BANDS.find(b => b.id === id)!;
function listen(id: string, air: OnAir[], o: { secs?: number; seed?: number; crash?: number; every?: number; clock?: number } = {}): Look[] {
  const b = band(id), out: Look[] = [], l = new BandLook((_, x) => out.push(x), () => o.clock ?? 6_000);
  l.start(1, lookPlan(b), o.every ?? 1);
  const iq = onAir(air, b.center, o.secs ?? 2.7, o);
  for (let i = 0; i < iq.length; i += 131_072) l.push(iq.subarray(i, i + 131_072), RATE, b.center);
  return out;
}
const say = (l: Look) => l.stations.map(s => `${s.kind} ${s.hz} ${s.mode} +${s.snr}`).join(', ') || 'nothing';

test('voices on 20 m are found, on the dial they were sent on, in the right sideband', () => {
  const l = listen('20m', [{ hz: 14_243_000, src: speech(3), snr: 15 }, { hz: 14_287_500, src: speech(4), snr: 8 }, { hz: 14_195_000, src: speech(8), snr: 25 }])[0];
  assert.deepEqual(l.stations.map(s => s.kind), ['voice', 'voice', 'voice'], say(l));
  for (const hz of [14_243_000, 14_287_500, 14_195_000]) assert.ok(l.stations.some(s => Math.abs(s.hz - hz) <= 500 && s.mode === 'USB'), `${hz}: ${say(l)}`);
  const strong = l.stations.reduce((a, b) => (b.snr > a.snr ? b : a)); assert.ok(Math.abs(strong.hz - 14_195_000) <= 500, say(l));
});
test('below 10 MHz the voice hangs under its dial: LSB', () => {
  const l = listen('40m', [{ hz: 7_185_000, src: speech(11), snr: 12, lsb: true }])[0];
  assert.equal(l.stations.length, 1, say(l)); assert.equal(l.stations[0].mode, 'LSB'); assert.ok(Math.abs(l.stations[0].hz - 7_185_000) <= 500, say(l));
});
test('many voices, with phones doing half the work: most found, on their dials', () => {
  let ok = 0; const all = 12;
  for (let i = 0; i < all; i++) { const hz = 14_160_000 + i * 15_000, l = listen('20m', [{ hz, src: speech(100 + i), snr: 10 }], { seed: i, every: 2 })[0]; if (l.stations.length === 1 && Math.abs(l.stations[0].hz - hz) <= 500) ok++; else console.log(hz, say(l)); }
  assert.ok(ok >= 10, `${ok} of ${all}`);
});
test('Morse is found on its own frequency; a carrier beside it is not a station', () => {
  const l = listen('40m', [{ hz: 7_030_200, src: morse('CQ CQ DE K0AL ', 20), snr: 5 }, { hz: 7_045_000, src: morse('CQ DE N0A ', 13), snr: 12 }, { hz: 7_020_000, src: lines([0]), snr: 15 }])[0];
  assert.equal(l.stations.length, 2, say(l));
  for (const hz of [7_030_200, 7_045_000]) assert.ok(l.stations.some(s => s.kind === 'cw' && Math.abs(s.hz - hz) <= 60), say(l));
});
test('not a voice: noise, carriers, a broadcaster, data, a wide hump, static', () => {
  for (let seed = 1; seed <= 6; seed++) for (const id of ['20m', '40m', '10m']) { const l = listen(id, [], { seed, crash: seed > 3 ? 4 : 0 })[0]; assert.equal(l.stations.length, 0, `${id} ${seed}: ${say(l)}`); assert.ok((l.ft8 ?? 0) <= 1); }
  const no: [string, OnAir][] = [
    ['carrier', { hz: 7_200_000, src: lines([0]), snr: 25 }], ['two carriers', { hz: 7_200_000, src: lines([400, 1500]), snr: 20 }],
    ['broadcaster', { hz: 7_260_000, src: am(2), snr: 25 }], ['data', { hz: 7_200_000, src: lines([1000, 1050, 1100, 1300, 1500, 1700, 1900, 2100, 2300], 6), snr: 20 }],
    ['hump', { hz: 7_200_000, src: hump(1500), snr: 15 }], ['wide hump', { hz: 7_200_000, src: hump(12_000), snr: 20 }],
  ];
  for (const [what, s] of no) { const l = listen('40m', [s])[0]; assert.equal(l.stations.length, 0, `${what}: ${say(l)}`); }
});
test('FT8: how busy its frequency is, and no answer from its pause', () => {
  const air: OnAir[] = [{ hz: 14_074_000, src: lines([400, 700, 1100, 1500, 1900, 2500], 6.25), snr: 14 }];
  const busy = listen('20m', air)[0]; assert.ok(busy.ft8! >= 4, `${busy.ft8}`); assert.equal(busy.stations.length, 0, say(busy));
  assert.equal(listen('20m', air, { clock: 15_200 })[0].ft8, null);
  assert.ok(ft8Gap(10_000, 2500) === 0 && ft8Gap(15_400, 2500) > 0.9);
});
test('it goes on looking, every second, until told to stop, and starts over on another frequency', () => {
  assert.equal(listen('20m', [], { secs: 5.8 }).length, 4);
  const got: Look[] = [], l = new BandLook((_, x) => got.push(x)), b = band('20m'), iq = onAir([], b.center, 2);
  l.start(1, lookPlan(b)); l.push(iq, RATE, b.center); l.push(iq, RATE, b.center + 1000); assert.equal(got.length, 0);
  l.start(2, null); l.push(iq, RATE, b.center); assert.ok(!l.on);
});
test('dials: whole kilohertz, or a half', () => { assert.deepEqual([14_242_800, 14_243_280, 14_243_450, 7_199_600].map(snapDial), [14_243_000, 14_243_000, 14_243_500, 7_199_500]); });
