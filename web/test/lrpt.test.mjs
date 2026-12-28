// Meteor LRPT as Meteor-M N2-3 / N2-4 send it (OQPSK, NRZ-M): made-up signals through the decoder and the receiver, and noise.
import test from 'node:test';
import assert from 'node:assert/strict';
import { LrptDecoder } from '../dist/dsp/ham/lrpt.js';
import { HamDemod } from '../dist/dsp/ham/demod.js';
import { descramble, rsFix } from '../dist/dsp/ham/lrpt-fec.js';
import { SATS } from '../dist/sat.js';
import { gauss, rng } from './lib/noise.mjs';
import { cadu, lrptIq } from './lib/lrpt.mjs';

const r = rng(5), FRAMES = Array.from({ length: 14 }, () => Uint8Array.from({ length: 892 }, () => Math.floor(r() * 256)));
const SENT = FRAMES.map(f => cadu(f));
/** Which of `FRAMES` come out (-1 = one that was never sent). */
function heard(iq, block = 9999) {
  const d = new LrptDecoder(), got = []; d.onFrame = c => got.push(FRAMES.findIndex(f => f.every((v, i) => v === c[4 + i])));
  for (let i = 0; i < iq.length; i += 2 * block) { const b = iq.subarray(i, i + 2 * block); d.onIq240(b, b.length >> 1); }
  return got;
}
/** Noise for an Eb/N0, per bit of data (72 000 a second less the parity). */
function noisy(iq, ebDb, seed) {
  let p = 0; for (const v of iq) p += v * v; p /= iq.length / 2;
  const g = gauss(rng(seed)), s = Math.sqrt(p / (72_000 * 223 / 255) / 10 ** (ebDb / 10) * 240_000 / 2);
  return Float32Array.from(iq, v => v + s * g());
}
const inRow = a => a.every((v, i) => i === 0 || v === a[i - 1] + 1);

test('made-up signals: off frequency, drifting, turned, mirrored, weak', () => {
  for (const o of [{}, { hz: 3300, ramp: -45, phase: 1 }, { hz: -9000, phase: 2 }, { hz: 700, phase: 3, swap: true }]) for (const eb of [20, 4]) {
    const got = heard(noisy(lrptIq(SENT, o), eb, 7));
    assert.ok(got.length >= 10 && inRow(got) && !got.includes(-1), `${JSON.stringify(o)} at ${eb} dB: ${got.join(' ')}`);
  }
});

test('retuning for Doppler in the middle of the picture costs no frame', () => {
  const iq = lrptIq(SENT, { hz: 1000 }), from = 120_000, w = 2 * Math.PI * 50 / 240_000; // the app retunes once a second, by up to 50 Hz near the top of a pass
  for (let k = from; k < iq.length / 2; k++) { const p = w * Math.min(k - from, 240_000), c = Math.cos(p), s = Math.sin(p), x = iq[2 * k], y = iq[2 * k + 1]; iq[2 * k] = x * c - y * s; iq[2 * k + 1] = x * s + y * c; }
  for (const eb of [20, 4]) { const got = heard(noisy(iq, eb, 3)); assert.ok(got.length >= 10 && inRow(got) && !got.includes(-1), `${eb} dB: ${got.join(' ')}`); }
});

test('through the receiver as the Satellites page runs it: 1.92 Msps, 8 bits, beside the middle', () => {
  const base = lrptIq(SENT.slice(0, 7), { hz: 1200 }), n = base.length / 2, U = 8, H = 6, off = -250_000, iq = new Int8Array(2 * n * U), g = gauss(rng(2));
  const h = Float32Array.from({ length: 2 * H * U + 1 }, (_, i) => { const t = i / U - H; return (t === 0 ? 1 : Math.sin(Math.PI * t) / (Math.PI * t)) * (0.5 + 0.5 * Math.cos(Math.PI * t / H)); });
  for (let k = 0; k < n * U; k++) {
    let x = 0, y = 0; const c0 = Math.floor(k / U), f = k % U;
    for (let j = -H + 1; j <= H; j++) { const m = c0 + j; if (m < 0 || m >= n) continue; const w = h[f - j * U + H * U]; x += w * base[2 * m]; y += w * base[2 * m + 1]; }
    const p = 2 * Math.PI * ((off * k / 1_920_000) % 1), c = Math.cos(p), s = Math.sin(p);
    iq[2 * k] = Math.round(40 * (x * c - y * s) + 6 * g()); iq[2 * k + 1] = Math.round(40 * (x * s + y * c) + 6 * g());
  }
  const d = new LrptDecoder(), got = []; d.onFrame = c => got.push(FRAMES.findIndex(f => f.every((v, i) => v === c[4 + i])));
  const ham = new HamDemod(() => {}, () => {}); ham.reset(1_920_000); ham.set({ mode: 'NFM', lo: 0, hi: 20_000, offsetHz: off }); ham.iqTaps = [d]; ham.analogMute = true;
  for (let i = 0; i < iq.length; i += 131_072) ham.onIq(iq.subarray(i, i + 131_072), 1_920_000);
  assert.ok(got.length >= 4 && inRow(got) && !got.includes(-1), got.join(' '));
});

test('at every span the page offers the picture tap runs at 240 kHz', () => {
  for (const rate of [1_920_000, 3_840_000, 7_680_000, 15_360_000, 19_200_000]) {
    let n = 0; const ham = new HamDemod(() => {}, () => {}); ham.reset(rate); ham.set({ mode: 'NFM', lo: 0, hi: 20_000, offsetHz: -250_000 }); ham.iqTaps = [{ onIq240: (_b, k) => { n += k; } }];
    for (let k = 0; k < 10; k++) ham.onIq(new Int8Array(rate / 50), rate); // 0.1 s
    assert.ok(Math.abs(n - 24_000) < 30, `${rate}: ${n}`);
  }
});

test('noise, a bare carrier and a frame with its data spoilt give nothing', () => {
  const g = gauss(rng(9)); let logs = 0;
  const d = new LrptDecoder(); d.onFrame = () => assert.fail('a frame out of noise'); d.onStrip = () => assert.fail('a strip out of noise'); d.onLog = () => logs++;
  d.onIq240(Float32Array.from({ length: 2 * 240_000 * 4 }, () => 0.3 * g()), 240_000 * 4);
  d.reset(); d.onIq240(Float32Array.from({ length: 480_000 }, (_, i) => (i & 1 ? Math.sin : Math.cos)(2 * Math.PI * 0.01 * (i >> 1)) + 0.05 * g()), 240_000);
  assert.equal(logs, 0); assert.equal(d.stats().lock, false);
  const bad = SENT.map(c => c.map((v, i) => i > 40 && i < 400 ? v ^ (i * 37) : v));
  assert.deepEqual(heard(lrptIq(bad)), []);
});

test('Reed-Solomon mends sixteen spoilt bytes a code word wherever they are, and says so when there are more', () => {
  const c = SENT[0].slice(); descramble(c);
  assert.deepEqual(c.subarray(4, 896), FRAMES[0]);
  for (let at = 0; at < 255; at++) { const d = c.slice(); d[4 + 4 * at] ^= 0x5a; assert.equal(rsFix(d), 1); assert.deepEqual(d, c, `byte ${at}`); } // one place used to stay wrong
  const x = c.slice(), y = c.slice(); for (let k = 0; k < 17; k++) { if (k < 16) x[4 + 4 * (k * 15)] ^= k + 1; y[4 + 4 * (k * 15)] ^= k + 1; }
  assert.equal(rsFix(x), 16); assert.deepEqual(x, c); assert.equal(rsFix(y), -1);
});

test('both Meteors are on 137.9 MHz, and M2-4 keeps its other channel', () => {
  const down = n => SATS.find(s => s.name === n) .services.filter(s => s.kind === 'lrpt').map(s => s.down);
  assert.deepEqual(down('METEOR M2-3'), [137_900_000]); assert.deepEqual(down('METEOR M2-4'), [137_900_000, 137_100_000]);
});
