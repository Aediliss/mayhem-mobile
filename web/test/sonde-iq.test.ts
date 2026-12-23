// FORK: the weak-signal receiver for weather balloons (dsp/sonde/iqrx.ts, iqbank.ts): every type it knows, at strengths where
// the FM discriminator decodes nothing, off tune, with the sonde's clock out, in either polarity, narrow or wide, with the
// transmitter off or a bare carrier between bursts; strong ones as well as weak ones; noise and bare carriers give nothing;
// the whole receiver opens a channel on a weak balloon, counts a frame once and sets a bare carrier aside soon.
import test from 'node:test';
import assert from 'node:assert/strict';
import { IqBank, IQ_TYPES, dfmWords } from '../src/dsp/sonde/iqbank.js';
import { DfmDecoder } from '../src/dsp/sonde/dfm.js';
import { makeDecoders } from '../src/dsp/sonde/bank.js';
import { SondeProcessor, SONDE_BANDS, narrowWindows } from '../src/dsp/sonde/front.js';
import { Prng } from '../src/dsp/sonde/synth.js';
import type { SondeFrame } from '../src/dsp/sonde/types.js';
import type { WorkerMessage } from '../src/dsp/core.js';
import { HERE, air, dfm, imet54, lms6, lmsx, m10, m20, mrz, mts01, rs41, rs92, type Air, type Signal } from './lib/sondeair.js';
import { feed } from './lib/iq.js';

const RATE = 48_000;
function hear(s: Signal, a: Air): { got: SondeFrame[]; bank: IqBank } {
  const got: SondeFrame[] = [], bank = new IqBank(a.rate ?? RATE, 11_000, f => got.push(f));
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
  ['DFM', dfm(12, 'DFM-06', 0x123456), 5, 6, '123456'],
  ['DFM', dfm(12, 'DFM-09', 21_012_345), 5, 5, '21012345'],
  ['DFM', dfm(12, 'DFM-17'), 5, 5, '23038743'],
  ['M10', m10(6), 13, 5, '906-2-12345'],
  ['M20', m20(6), 11, 5, '906-2-01234'],
  ['RS92', rs92(7), 6, 4, 'M1234567'],   // it takes up to two frames to settle on the first header
  ['LMS6', lms6(8), 4, 5, '8123456'],
  ['LMS', lmsx(8), 4, 5, '8123456'],
  ['iMet-54', imet54(6), 8, 5, '55067890'],
];
for (const [type, sig, db, want, serial] of WEAK) test(`${type} ${serial}: ${db} dB and 35 dB, 1.5 kHz off tune, clock 30 ppm out, both polarities`, () => {
  for (const flip of [false, true]) for (const ebn0 of [db, 35]) {
    const { got } = hear(sig, { ebn0, off: flip ? 1500 : -1500, ppm: 30, flip, seed: flip ? 3 : 4 });
    assert.ok(got.length >= want && got.length <= sig.syms.length / sig.baud + 2, `${got.length} frames at ${ebn0} dB, ${want} wanted (flip ${flip})`);
    for (const f of got) { assert.ok(f.type.startsWith(type), f.type); assert.ok(f.serial.includes(serial), f.serial); }
    const at = got.filter(f => f.lat !== undefined).pop(); if (type !== 'RS92') near(at!);   // an RS92 sends raw ranges, no position
  }
});

test('narrow or wide: a sonde need not have the deviation the data sheet gives', () => {
  for (const [mk, devs, db, want] of [[() => rs41(4), [1450, 1700, 2000, 2700], 9, 3], [() => dfm(9), [2250, 2500, 3300], 8, 3], [() => dfm(9), [2000], 10, 3], [() => m10(4), [4300, 5800], 15, 3]] as [() => Signal, number[], number, number][])
    for (const dev of devs) for (const ebn0 of [db, 30]) { const n = hear({ ...mk(), dev }, { ebn0, off: 700, seed: dev }).got.length; assert.ok(n >= want, `±${dev} Hz, ${ebn0} dB: ${n} frames`); }
});

test('between bursts: the transmitter off, a bare carrier as strong as the burst or far below it, or idle symbols', () => {
  // idle symbols that break the line code can turn a frame's last one: a weak one is lost now and then, so only strong ones here
  for (const mk of [m10, m20]) for (const idle of [undefined, -20, 0]) for (const ebn0 of [15, 25, 40]) {
    const n = hear(mk(5, idle), { ebn0, off: 900, seed: 9 }).got.length; assert.ok(n >= (idle === 0 && ebn0 === 15 ? 3 : 4), `${mk === m10 ? 'M10' : 'M20'}, ${idle ?? 'off'}, ${ebn0} dB: ${n} of 5`);
    const s = mk(5), run: Signal = { ...s, syms: s.syms.map((v, k) => (v === 2 ? (k >> 1) & 1 : v)) }; if (ebn0 > 20) assert.ok(hear(run, { ebn0, seed: 9 }).got.length >= 4, `idle symbols, ${ebn0} dB`);
  }
});

test('an RS41 is found wherever it sits in the channel, strong or weak', () => {
  for (const ebn0 of [25, 10]) for (const [k, off] of [0, 700, -1300, 1900, -2600, 2400].entries()) {
    const { got } = hear(rs41(4), { ebn0, off, seed: 40 + k, flip: k % 2 > 0 });
    assert.ok(got.length >= 3, `${ebn0} dB, ${off} Hz: ${got.length} frames`);
  }
});

test('those strengths are out of reach of the discriminator', () => {
  for (const k of [0, 3, 4, 6]) assert.equal(heardBefore(WEAK[k][1], { ebn0: WEAK[k][2], off: 500 }), 0, WEAK[k][0]);
});

test('the channel rate of a 2.4 Msps radio (46,154 Hz) does as well', () => {
  for (const k of [0, 3, 5]) { const [type, sig, db, want] = WEAK[k]; assert.ok(hear(sig, { ebn0: db + 0.5, off: -900, rate: 2_400_000 / 52 }).got.length >= want, type); }
});

test('it keeps hold when the channel is moved under it, and says where the signal is', () => {
  const sig = rs41(6), got: SondeFrame[] = [], bank = new IqBank(RATE, 11_000, f => got.push(f)); let n = 0, turn = 0, moved = false;
  for (const c of air(sig, { ebn0: 10, off: 2000 })) {
    // after three seconds and a half, in the middle of a frame, the receiver steps 1,600 Hz towards the signal
    if (moved) for (let k = 0; k < c.n; k++) { const x = c.i[k], y = c.q[k], r = Math.cos(turn), s = Math.sin(turn); c.i[k] = x * r + y * s; c.q[k] = y * r - x * s; turn += 2 * Math.PI * 1600 / RATE; }
    bank.push(c.i, c.q, c.n); n += c.n;
    if (!moved && n >= 3.5 * RATE) { assert.ok(Math.abs(bank.offset()! - 2000) < 60, `${bank.offset()}`); bank.moved(1600); moved = true; }
  }
  assert.equal(got.length, 6); assert.ok(Math.abs(bank.offset()! - 400) < 60, `${bank.offset()}`);
});

test('a signal that comes and goes is read again at once, at its old place in the channel', () => {
  const s = rs41(14), cut = (k: number) => { const t = k / 4800; return (t > 4 && t < 9) || (t > 11 && t < 12); };   // a hill, then a truck
  const { got, bank } = hear({ ...s, syms: s.syms.map((v, k) => (cut(k) ? 2 : v)) }, { ebn0: 12, off: -1100 });
  assert.deepEqual(got.map(f => f.frame! - 100), [0, 1, 2, 3, 9, 10, 12, 13]); assert.ok(Math.abs(bank.offset()! + 1100) < 60);
});

test('noise and bare carriers: no frames; only the carrier is called one', () => {
  const g = new Prng(5), i = new Float32Array(480), q = new Float32Array(480), got: SondeFrame[] = [], bank = new IqBank(RATE, 11_000, f => got.push(f));
  let plain = 0; for (let k = 0; k < 60 * RATE / 480; k++) { for (let j = 0; j < 480; j++) { i[j] = g.gauss(); q[j] = g.gauss(); } bank.push(i, q, 480); if (k > 100 && bank.carrier.plain()) plain++; }
  assert.equal(got.length, 0); assert.equal(plain, 0); assert.equal(bank.offset(), null);
  const c = hear({ syms: new Array(4800 * 8).fill(1), baud: 4800, dev: 0 }, { off: 400, ebn0: 12 });
  assert.equal(c.got.length, 0); assert.ok(c.bank.carrier.plain());
  for (const s of [rs41(3), dfm(3), m10(3), mts01(3), mrz(3)]) { const { bank: b } = hear(s, { ebn0: 12 }); assert.ok(!b.carrier.plain()); }
});

test("a DFM's code words: sure ones pass, two wrong bits are put right when they were unsure, random bits spoil their block", () => {
  const syms = dfm(1).syms.slice(32, 560), clean = Float32Array.from(syms, v => (v ? 1 : -1)), g = new Prng(9);
  assert.deepEqual([...dfmWords(clean)], [...clean]);
  const weak = clean.slice(); for (const bit of [0, 7]) { weak[2 * bit] *= -0.2; weak[2 * bit + 1] *= -0.2; }   // two bits of one word, both faint
  assert.deepEqual([...dfmWords(weak)].slice(2 * 56), [...clean].slice(2 * 56)); assert.ok([...dfmWords(weak)].slice(0, 2 * 56).filter((v, k) => v !== clean[k]).length <= 2);
  let kept = 0; for (let k = 0; k < 400; k++) { const d = new DfmDecoder(); if (d.decodeSoft(dfmWords(Float32Array.from({ length: 528 }, () => g.gauss())))) kept++; }
  assert.equal(kept, 0);
});

test('every type it takes over is one of the decoders upstream runs', () => {
  const names = new Set(makeDecoders(RATE, () => {}).map(d => d.name));
  for (const t of IQ_TYPES) assert.ok(names.has(t), t);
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

test('the whole receiver: strong DFM-17 and M20 at full width, each frame counted once though both halves read the first', () => {
  const rate = 2_400_000, center = narrowWindows(SONDE_BANDS[0], rate)[1], secs = 9, lines: string[] = [], p = new SondeProcessor(m => { if (m.type === 'packet') lines.push(String((m as unknown as { line: string }).line)); });
  p.reset(rate); p.setCenter(center);
  feed(p, wide(rate, secs, [{ s: dfm(secs), hz: 310_000, ebn0: 30 }, { s: m20(secs, -20), hz: -220_000, ebn0: 30 }]), rate);
  const rows = p.tracker.rows(p.now()); assert.deepEqual(rows.map(r => r.type).sort(), ['DFM', 'M20']);
  assert.ok(rows.find(r => r.type === 'M20')!.frames >= 6); assert.ok(rows.find(r => r.type === 'DFM')!.frames >= 1);
  assert.equal(new Set(lines).size, lines.length, 'no line twice');
});
