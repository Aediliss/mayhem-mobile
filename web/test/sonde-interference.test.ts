// FORK: Weather Balloons beside a switching power supply (measured on a real antenna in the 400 MHz band): its noise lies in humps
// far wider than a balloon's signal, which took all three places for faint carriers, so a faint balloon was never tried.
import test from 'node:test';
import assert from 'node:assert/strict';
import { SondeProcessor } from '../src/dsp/sonde/front.js';
import { Prng } from '../src/dsp/sonde/synth.js';
import { dfm } from './lib/sondeair.js';

test('humps of noise are not tried as balloons, and a faint DFM beside them is', () => {
  const FS = 2_400_000, C = 403_000_000, BUF = 65_536, M = 1 << 21, g = new Prng(6), sigma = 8, at = 300_000, ebn0 = 5, secs = 7;
  // flat noise with three humps 120 kHz wide, 7 dB over it
  const re = new Float32Array(M), im = new Float32Array(M);
  for (let k = 0; k < M; k++) { re[k] = sigma * g.gauss(); im[k] = sigma * g.gauss(); }
  for (const hz of [-700_000, -350_000, 650_000]) {
    const a = 1 - Math.exp(-2 * Math.PI * 90_000 / FS), w = 2 * Math.PI * Math.round(hz * M / FS) / M; let r1 = 0, i1 = 0, r2 = 0, i2 = 0;
    for (let k = 0; k < M; k++) { r1 += a * (g.gauss() - r1); i1 += a * (g.gauss() - i1); r2 += a * (r1 - r2); i2 += a * (i1 - i2); const c = Math.cos(w * k), s = Math.sin(w * k); re[k] += sigma * 2 * (r2 * c - i2 * s); im[k] += sigma * 2 * (r2 * s + i2 * c); }
  }
  const s = dfm(secs), amp = Math.sqrt(Math.pow(10, ebn0 / 10) * s.baud * 2 * sigma * sigma / FS), opened: number[] = [];
  const p = new SondeProcessor(m => { const hz = m.type === 'log' && /carrier at ([\d.]+) MHz/.exec(m.line); if (hz) opened.push(Math.round((+hz[1] * 1e6 - C) / 1000)); });
  p.reset(FS); p.centerHz = C; (p as unknown as { windows: number[] }).windows = [];   // one span, no stepping
  let ph = 0, sm = 0, n = 0;
  for (let b = 0; b < secs * FS / BUF; b++) {
    const iq = new Int8Array(2 * BUF);
    for (let k = 0; k < BUF; k++, n++) {
      sm += 0.013 * ((s.syms[Math.floor(n * s.baud / FS)] ? 1 : -1) - sm); ph += 2 * Math.PI * (at + s.dev * sm) / FS;
      iq[2 * k] = Math.max(-127, Math.min(127, Math.round(re[n & (M - 1)] + amp * Math.cos(ph)))); iq[2 * k + 1] = Math.max(-127, Math.min(127, Math.round(im[n & (M - 1)] + amp * Math.sin(ph))));
    }
    p.onIq(iq, FS);
  }
  assert.deepEqual(opened.map(k => Math.round(k / 10) * 10), [300]);
});
