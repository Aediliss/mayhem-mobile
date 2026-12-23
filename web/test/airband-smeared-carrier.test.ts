// FORK: a switching supply's whistle wanders over a few kilohertz at a steady level, and Airband logged one for minutes as a
// talker. A transmitter's carrier stays put and holds most of the signal's power, however loud the voice on it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { AirbandEngine } from '../src/dsp/airband/engine.js';
import { CbProbe } from '../src/dsp/cb/probe.js';
import { Prng } from '../src/dsp/sonde/synth.js';

const FS = 2_400_000, HZ = 124_350_000, CENTER = 124_012_500, BUF = 65_536;
const words = (t: number) => t % 0.5 < 0.35 ? (Math.sin(2 * Math.PI * 430 * t) + Math.sin(2 * Math.PI * 910 * t) + Math.sin(2 * Math.PI * 1_700 * t)) / 3 : 0;
/** Four seconds: the noise, and at HZ a carrier `snr` over the noise in 8 kHz, with words on it or wandering as measured (about 1.2 kHz rms). */
function* air(kind: 'voice' | 'wander', snr: number): Generator<Int8Array> {
  const g = new Prng(5), rms = 5, L = 1 << 20, noise = Float32Array.from({ length: 2 * L }, () => rms * g.gauss()), A = rms * Math.SQRT2 * Math.sqrt(8_000 / FS) * Math.pow(10, snr / 20);
  const a = 1 - Math.exp(-2 * Math.PI * 900 / FS), k = 1_200 / Math.sqrt(a / (2 - a)); let ph = 0, f = 0;
  for (let b = 0, n = 0; b < 4 * FS / BUF; b++) {
    const iq = new Int8Array(2 * BUF);
    for (let i = 0; i < BUF; i++, n++) {
      if (kind === 'wander') f += a * (k * g.gauss() - f);
      ph += 2 * Math.PI * (HZ - CENTER + f) / FS; if (ph > Math.PI) ph -= 2 * Math.PI;
      const m = A * (kind === 'voice' ? 1 + 0.9 * words(n / FS) : 1), j = 2 * (n % L);
      iq[2 * i] = Math.max(-127, Math.min(127, Math.round(noise[j] + m * Math.cos(ph)))); iq[2 * i + 1] = Math.max(-127, Math.min(127, Math.round(noise[j + 1] + m * Math.sin(ph))));
    }
    yield iq;
  }
}
function share(kind: 'voice' | 'wander', snr: number): number {
  const p = new CbProbe(FS, HZ - CENTER), I = new Float32Array(BUF), Q = new Float32Array(BUF);
  for (const iq of air(kind, snr)) { for (let i = 0; i < BUF; i++) { I[i] = iq[2 * i]; Q[i] = iq[2 * i + 1]; } p.push(I, Q, BUF, false); }
  return p.carrierShare;
}
test('a voice leaves most of the power in its carrier, weak or strong; a wandering line does not', () => {
  for (const snr of [12, 20, 35]) { const s = share('voice', snr); assert.ok(s > 0.6 && s <= 1, `voice at ${snr} dB: ${s}`); }
  for (const snr of [20, 35]) { const s = share('wander', snr); assert.ok(!(s >= 0.25), `wandering at ${snr} dB: ${s}`); }
});
test('Airband turns a wandering line away, and waits for a first measurement', () => {
  const e = new AirbandEngine(() => {}, () => {}) as unknown as { smeared(p: { carrierShare: number }): boolean };
  assert.deepEqual([0.1, 0.25, 0.6, 0.95, NaN].map(carrierShare => e.smeared({ carrierShare })), [true, true, false, false, false]);
});
