// FORK: FM SCA (dsp/sca.ts): a broadcast FM composite (mono audio, the 19 kHz pilot, an RDS-like 57 kHz signal and a
// 67 kHz SCA carrying an 800 Hz tone) through FM modulation and the discriminator: the SCA demodulator gives the
// 800 Hz tone with the main audio well under it; tuned to 92 kHz, where nothing is, it reports no subcarrier.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ScaDemod } from '../src/dsp/sca.js';

const R = 250_000;
function composite(seconds: number, sca: boolean): Float32Array {
  const n = Math.round(seconds * R), out = new Float32Array(n); let scaPh = 0;
  for (let i = 0; i < n; i++) {
    const t = i / R;
    let dev = 50_000 * Math.sin(2 * Math.PI * 1000 * t) + 7_500 * Math.sin(2 * Math.PI * 19_000 * t);
    dev += 2_000 * Math.sin(2 * Math.PI * 57_000 * t) * Math.sin(2 * Math.PI * 1187.5 * t);   // RDS-like: band-limited, ±1.2 kHz
    if (sca) { scaPh += 2 * Math.PI * (67_000 + 6_000 * Math.sin(2 * Math.PI * 800 * t)) / R; dev += 7_500 * Math.cos(scaPh); }
    out[i] = dev / 75_000;
  }
  return out;
}
/** Composite → FM IQ with noise → discriminator, as the worker does it. */
function disc(m: Float32Array, snrDb: number): Float32Array {
  const out = new Float32Array(m.length); let ph = 0, pi = 1, pq = 0, s = 7; const sig = 10 ** (-snrDb / 20) / Math.SQRT2;
  const g = () => { s = (s * 1664525 + 1013904223) >>> 0; const u = s / 2 ** 32; s = (s * 1664525 + 1013904223) >>> 0; return Math.sqrt(-2 * Math.log(u + 1e-12)) * Math.cos(2 * Math.PI * s / 2 ** 32); };
  for (let i = 0; i < m.length; i++) {
    ph += 2 * Math.PI * 75_000 * m[i] / R;
    const ci = Math.cos(ph) + sig * g(), cq = Math.sin(ph) + sig * g();
    out[i] = Math.atan2(cq * pi - ci * pq, ci * pi + cq * pq); pi = ci; pq = cq;
  }
  return out;
}
function tone(x: number[], hz: number, rate: number): number {
  let r = 0, i = 0; for (let k = 0; k < x.length; k++) { r += x[k] * Math.cos(2 * Math.PI * hz * k / rate); i += x[k] * Math.sin(2 * Math.PI * hz * k / rate); }
  return Math.hypot(r, i) / x.length;
}
function run(s: Float32Array, hz: number): { audio: number[]; d: ScaDemod } {
  const d = new ScaDemod(); d.setup(R, hz); const audio: number[] = [];
  for (let i = 0; i < s.length; i++) { d.push(s[i]); if (i % 5 === 0 && i > R / 4) audio.push(d.audio); }   // 50 kHz out, after settling
  return { audio, d };
}

test('the 67 kHz SCA tone comes out, the main audio stays out, through 30 dB carrier-to-noise', () => {
  const { audio, d } = run(disc(composite(1, true), 30), 67_000);
  const a800 = tone(audio, 800, 50_000), a1k = tone(audio, 1000, 50_000);
  assert.ok(a800 > 0.3, `800 Hz ${a800}`);
  assert.ok(20 * Math.log10(a800 / a1k) > 25, `800 Hz over 1 kHz: ${(20 * Math.log10(a800 / a1k)).toFixed(1)} dB`);
  assert.ok(d.snrDb > 15, `presence ${d.snrDb}`);
});

test('no subcarrier at 92 kHz, and none at 67 kHz on a station without one', () => {
  const a = run(disc(composite(1, true), 30), 92_000).d.snrDb, b = run(disc(composite(1, false), 30), 67_000).d.snrDb;
  assert.ok(a < 6 && b < 6, `92 kHz ${a.toFixed(1)} dB, 67 kHz without ${b.toFixed(1)} dB`);
});
