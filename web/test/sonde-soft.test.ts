// FORK: the soft demodulator for weather balloons (dsp/sonde/soft.ts): every type it took over from the FM discriminator, at
// strengths where that one decodes nothing, off tune, with the sonde's clock out and in either polarity; noise and bare
// carriers give nothing; the whole receiver opens a channel on a weak balloon and sets a bare carrier aside soon.
import test from 'node:test';
import assert from 'node:assert/strict';
import { SoftBank, SOFT_TYPES, dfmSound } from '../src/dsp/sonde/soft.js';
import { makeDecoders } from '../src/dsp/sonde/bank.js';
import { SondeProcessor, SONDE_BANDS, narrowWindows } from '../src/dsp/sonde/front.js';
import { Prng } from '../src/dsp/sonde/synth.js';
import type { SondeFrame } from '../src/dsp/sonde/types.js';
import type { WorkerMessage } from '../src/dsp/core.js';
import { HERE, air, dfm, lms6, lmsx, m10, m20, mrz, mts01, rs41, type Air, type Signal } from './lib/sondeair.js';
import { feed } from './lib/iq.js';

const RATE = 48_000;
function hear(s: Signal, a: Air): { got: SondeFrame[]; bank: SoftBank } {
  const got: SondeFrame[] = [], bank = new SoftBank(a.rate ?? RATE, 11_000, f => got.push(f));
  for (const c of air(s, a)) bank.push(c.i, c.q, c.n);
  return { got, bank };
}
/** The path upstream takes: discriminator, then its decoders. */
function heardBefore(s: Signal, a: Air): number {
  let n = 0, pi = 0, pq = 0; const bank = makeDecoders(a.rate ?? RATE, () => n++);
  for (const c of air(s, a)) for (let k = 0; k < c.n; k++) { const x = c.i[k], y = c.q[k], d = Math.atan2(y * pi - x * pq, x * pi + y * pq); pi = x; pq = y; for (const dec of bank) dec.push(d); }
  return n;
}
const near = (f: SondeFrame) => assert.ok(Math.abs(f.lat! - HERE.lat) < 0.001 && Math.abs(f.lon! - HERE.lon) < 0.001 && Math.abs(f.alt! - HERE.alt) < 60, `${f.type} at ${f.lat}, ${f.lon}, ${f.alt}`);

// type, a signal, the strength (dB) it must come through at, frames expected, part of the serial
const WEAK: [string, Signal, number, number, string][] = [
  ['RS41', rs41(6), 8, 5, 'T1234567'],
  ['DFM', dfm(12, 'DFM-06', 0x123456), 7, 6, '123456'],
  ['DFM', dfm(12, 'DFM-09', 21_012_345), 7, 5, '21012345'],
  ['DFM', dfm(12, 'DFM-17'), 7, 5, '23038743'],
  ['M10', m10(6), 11, 5, '906-2-12345'],
  ['M20', m20(6), 11, 5, '906-2-01234'],
  ['LMS6', lms6(8), 8, 5, '8123456'],
  ['LMS', lmsx(8), 8, 5, '8123456'],
  ['MRZ', mrz(16), 9, 2, ''],
  ['MTS01', mts01(8), 20, 4, '5012345'],   // slow and mostly one tone: it takes 2 s to settle
];
for (const [type, sig, db, want, serial] of WEAK) test(`${type} ${serial}: ${db} dB, 1.5 kHz off tune, clock 30 ppm out, both polarities`, () => {
  for (const flip of [false, true]) {
    const { got } = hear(sig, { ebn0: db, off: flip ? 1500 : -1500, ppm: 30, flip, seed: flip ? 3 : 4 });
    assert.ok(got.length >= want && got.length <= sig.syms.length / sig.baud + 2, `${got.length} frames, ${want} wanted (flip ${flip})`);
    for (const f of got) { assert.ok(f.type.startsWith(type), f.type); assert.ok(f.serial.includes(serial), f.serial); }
    near(got.filter(f => f.lat !== undefined).pop()!);
  }
});

test('an RS41 is found wherever it sits in the channel, strong or weak', () => {
  // its spectrum is one hump: taken for two, the modem settled beside the signal and stayed there, the stronger the surer
  for (const ebn0 of [25, 10]) for (const [k, off] of [0, 700, -1300, 1900, -2600, 2400].entries()) {
    const { got } = hear(rs41(4), { ebn0, off, seed: 40 + k, flip: k % 2 > 0 });
    assert.ok(got.length >= 2, `${ebn0} dB, ${off} Hz: ${got.length} frames`);
  }
});

test('those strengths are out of reach of the discriminator', () => {
  for (const [type, sig, db] of [WEAK[0], WEAK[3], WEAK[4]]) assert.equal(heardBefore(sig, { ebn0: db, off: 500 }), 0, type);
});

test('the channel rate of a 2.4 Msps radio (46,154 Hz) does as well', () => {
  for (const [sig, db, want] of [[rs41(6), 8, 5], [dfm(12), 7, 5], [m10(6), 11, 5]] as [Signal, number, number][])
    assert.ok(hear(sig, { ebn0: db, off: -900, rate: 2_400_000 / 52 }).got.length >= want);
});

test('it keeps hold when the channel is moved under it, and says where the signal is', () => {
  const sig = rs41(6), got: SondeFrame[] = [], bank = new SoftBank(RATE, 11_000, f => got.push(f)); let n = 0, turn = 0, moved = false;
  for (const c of air(sig, { ebn0: 10, off: 2000 })) {
    // after three seconds the receiver steps 1,600 Hz towards the signal
    if (moved) for (let k = 0; k < c.n; k++) { const x = c.i[k], y = c.q[k], r = Math.cos(turn), s = Math.sin(turn); c.i[k] = x * r + y * s; c.q[k] = y * r - x * s; turn += 2 * Math.PI * 1600 / RATE; }
    bank.push(c.i, c.q, c.n); n += c.n;
    if (!moved && n >= 3 * RATE) { assert.ok(Math.abs(bank.offset()! - 2000) < 60, `${bank.offset()}`); bank.moved(1600); moved = true; }
  }
  assert.ok(got.length >= 5, `${got.length} frames`); assert.ok(Math.abs(bank.offset()! - 400) < 60, `${bank.offset()}`);
});

test('noise and bare carriers: no frames; only the carrier is called one', () => {
  const g = new Prng(5), i = new Float32Array(480), q = new Float32Array(480), got: SondeFrame[] = [], bank = new SoftBank(RATE, 11_000, f => got.push(f));
  let plain = 0; for (let k = 0; k < 30 * RATE / 480; k++) { for (let j = 0; j < 480; j++) { i[j] = g.gauss(); q[j] = g.gauss(); } bank.push(i, q, 480); if (k > 100 && bank.finder.plain()) plain++; }
  assert.equal(got.length, 0); assert.equal(plain, 0); assert.equal(bank.offset(), null);
  const c = hear({ syms: new Array(4800 * 8).fill(1), baud: 4800, dev: 0 }, { off: 400, ebn0: 12 });
  assert.equal(c.got.length, 0); assert.ok(c.bank.finder.plain());
  for (const s of [rs41(3), dfm(3), m10(3), mts01(3), mrz(3)]) assert.ok(!hear(s, { ebn0: 12 }).bank.finder.plain());
});

test("a DFM frame passes its own error correction, random symbols do not", () => {
  const g = new Prng(9); assert.ok(dfmSound(Float32Array.from(dfm(1).syms.slice(560 + 32, 1120), v => (v ? -1 : 1))));
  for (let k = 0; k < 50; k++) assert.ok(!dfmSound(Float32Array.from({ length: 528 }, () => g.gauss())));
});

test('every type it takes over is one of the decoders upstream runs', () => {
  const names = new Set(makeDecoders(RATE, () => {}).map(d => d.name));
  for (const t of SOFT_TYPES) assert.ok(names.has(t), t);
});

/** Signals at `rate` on int8 IQ, noise included: amplitude 1 = the noise's rms in one component. */
function wide(rate: number, secs: number, sigs: { s: Signal; hz: number; ebn0: number }[]): Int8Array {
  const n = rate * secs, x = new Float32Array(2 * n), g = new Prng(21), T = new Float32Array(1 << 17); for (let k = 0; k < T.length; k++) T[k] = g.gauss() * 20;
  let t = 0; for (let k = 0; k < 2 * n; k++) { if ((k & 127) === 0) t = Math.floor(g.next() * T.length); x[k] = T[(t + (k & 127)) & (T.length - 1)]; }
  for (const { s, hz, ebn0 } of sigs) { const amp = 20 * Math.SQRT2 * Math.sqrt(Math.pow(10, ebn0 / 10) * s.baud / rate); let k = 0; for (const c of air(s, { rate, off: hz })) for (let j = 0; j < c.n && k < n; j++, k++) { x[2 * k] += amp * c.i[j]; x[2 * k + 1] += amp * c.q[j]; } }
  return Int8Array.from(x, v => Math.max(-127, Math.min(127, Math.round(v))));
}

test('the whole receiver: a weak balloon is found and read, a bare carrier beside it is let go', () => {
  const rate = 2_400_000, center = narrowWindows(SONDE_BANDS[0], rate)[1], secs = 9, msgs: WorkerMessage[] = [], p = new SondeProcessor(m => msgs.push(m));
  p.reset(rate); p.setCenter(center);
  const cw: Signal = { syms: new Array(4800 * secs).fill(1), baud: 4800, dev: 0 };
  feed(p, wide(rate, secs, [{ s: rs41(secs), hz: 210_700, ebn0: 9 }, { s: cw, hz: -340_000, ebn0: 14 }]), rate);
  const rows = p.tracker.rows(p.now()); assert.equal(rows.length, 1); assert.equal(rows[0].serial, 'T1234567');
  assert.ok(rows[0].frames >= 6, `${rows[0].frames} frames`); assert.ok(Math.abs(rows[0].hz - (center + 210_700)) < 500, `${rows[0].hz - center}`);
  const open = msgs.filter(m => m.type === 'sonde').map(m => (m as unknown as { channels: { hz: number }[] }).channels), had = (c: { hz: number }[]) => c.some(r => Math.abs(r.hz - (center - 340_000)) < 3000);
  assert.ok(open.some(had), 'the carrier had a channel'); assert.ok(!had(open[open.length - 1]), 'and lost it');
  assert.equal(msgs.filter(m => m.type === 'log' && (m as unknown as { line: string }).line.includes('402.497')).length, 1, 'for good, though it sits on the edge of a 5 kHz step');
});
