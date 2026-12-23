// FORK: Flights, weaker aircraft (dsp/adsb-weak.ts): frames that begin anywhere within a sample, near the noise, are read; noise is not.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AdsbDecoder } from '../src/dsp/adsb.js';
import { ModeS, withParity } from '../src/dsp/modes.js';
import { Prng } from '../src/dsp/sonde/synth.js';

const KLM = [0x8d, 0x48, 0x40, 0xd6, 0x20, 0x2c, 0xc3, 0x71, 0xc3, 0x2c, 0xe0, 0x57, 0x60, 0x98], HEX = '8d4840d6202cc371c32ce0576098', SIGMA = 6;
const slots = [...Array.from({ length: 16 }, (_, i) => [0, 2, 7, 9].includes(i) ? 1 : 0), ...KLM.flatMap(b => [7, 6, 5, 4, 3, 2, 1, 0].flatMap(k => (b >> k) & 1 ? [1, 0] : [0, 1]))];
/** `frames` at 2 MS/s, 1000 samples apart, each beginning `at(f)` into a sample; `snr`: a whole pulse against the noise, dB. What came out. */
function hear(frames: number, snr: number, at: (f: number) => number, seed = 5): string[] {
  const g = new Prng(seed), n = Math.ceil((frames * 1000 + 2000) / 65_536) * 65_536, re = new Float32Array(n), im = new Float32Array(n), A = SIGMA * Math.SQRT2 * Math.pow(10, snr / 20);
  for (let f = 0; f < frames; f++) {
    const ph = 2 * Math.PI * g.next(), w = 0.6 * (g.next() - 0.5), x0 = 500 + 1000 * f + at(f);
    slots.forEach((on, h) => { if (!on) return; const i = Math.floor(x0 + h), t = x0 + h - i; for (const [k, v] of [[i, 1 - t], [i + 1, t]]) { re[k] += A * v * Math.cos(ph + w * k); im[k] += A * v * Math.sin(ph + w * k); } });
  }
  const out: string[] = [], d = new AdsbDecoder(m => { if (m.type === 'modes') out.push(m.hex as string); }), q = (v: number) => Math.max(-127, Math.min(127, Math.round(v + SIGMA * g.gauss())));
  for (let o = 0; o < n; o += 65_536) { const iq = new Int8Array(2 * 65_536); for (let k = 0; k < 65_536; k++) { iq[2 * k] = q(re[o + k]); iq[2 * k + 1] = q(im[o + k]); } d.onIq(iq, 2e6); }
  return out;
}

test('a frame is read wherever in a sample it begins', () => {
  for (const t of [0, 0.1, 0.25, 0.4, 0.5, 0.6, 0.75, 0.9]) {
    const got = hear(60, 20, () => t);
    assert.ok(got.length >= 57 && got.every(x => x === HEX), `${t}: ${got.length} of 60`);   // the search before: 46 at 0.4
  }
});
test('near the noise more than half are read, and none wrong', () => {
  const g = new Prng(3), got = hear(400, 12, () => g.next());
  assert.ok(got.length >= 210, `${got.length} of 400`);   // before: 191
  assert.ok(got.every(x => x === HEX));
});
test('noise alone gives no frame, with an aircraft already heard', () => {
  const g = new Prng(8), d = new AdsbDecoder(m => { if (m.type === 'modes') out.push(m.hex as string); }), out: string[] = [];
  d.modeS.known.set('4840d6', Date.now() + 1e9);
  const loop = Float32Array.from({ length: 1 << 20 }, () => SIGMA * g.gauss());
  for (let b = 0; b < 150; b++) { const iq = new Int8Array(131_072), o = Math.floor(g.next() * loop.length), p = Math.floor(g.next() * loop.length); for (let k = 0; k < iq.length; k++) iq[k] = Math.round(0.7 * (loop[(o + k) & 0xfffff] + loop[(p + k) & 0xfffff])); d.onIq(iq, 2e6); }
  assert.deepEqual(out, []);
});
test('what a weak frame needs: a second one for a new aircraft, a known address when bits are wrong, never address / parity', () => {
  const sure = (bad: number[], n = 112) => Float32Array.from({ length: n }, (_, i) => bad.includes(i) ? 0.1 : 1 + i / 1000), flip = (b: number[], bits: number[]) => b.map((x, i) => bits.reduce((a, k) => k >> 3 === i ? a ^ (0x80 >> (k & 7)) : a, x));
  const bad = [40, 57, 71, 90, 101], hex = (f: { bytes: Uint8Array } | null) => f && Buffer.from(f.bytes).toString('hex');
  const m = new ModeS();
  assert.equal(m.weak(flip(KLM, bad), sure(bad), 1000), null, 'unknown aircraft, wrong bits');
  assert.equal(m.weak(KLM, sure([]), 1000), null, 'first time');
  assert.equal(hex(m.weak(KLM, sure([]), 2000)), HEX, 'second time');
  assert.equal(hex(m.weak(flip(KLM, bad), sure(bad), 3000)), HEX, 'five doubtful bits put right');
  assert.equal(hex(m.weak(flip(KLM, [12, ...bad]), sure(bad), 3000)), HEX, 'and one in the address');
  assert.equal(m.weak([...withParity([0x20, 0, 0x18, 0x38], 56, 0x4840d6)], sure([], 56), 3000), null, 'DF4');
});
