/** A made-up voice for the vocoder and transmit tests, and what to measure of it. */
import { rng } from './iq.js';
const FS = 8000;
/** 0.0-1.0 s a vowel gliding 110 to 150 Hz, 1.0-1.3 silence, 1.3-1.6 hiss, 1.6-2.4 a vowel at 210 Hz. */
export function madeUpVoice(): Float32Array {
  const n = Math.round(2.4 * FS), x = new Float32Array(n), r = rng(5); let ph = 0;
  const env = (f: number, fm: number[]) => fm.reduce((s, c, i) => s + [1, 0.6, 0.35][i] / (1 + ((f - c) / 90) ** 2), 0.02);
  for (let i = 0; i < n; i++) {
    const t = i / FS, f0 = t < 1 ? 110 + 40 * t : t >= 1.6 ? 210 : 0;
    if (f0) { ph += 2 * Math.PI * f0 / FS; for (let h = 1; h * f0 < 3500; h++) x[i] += 0.16 * env(h * f0, t < 1 ? [650, 1100, 2500] : [350, 2100, 2900]) * Math.cos(h * ph); }
    else if (t >= 1.3) x[i] = 0.1 * (r() - 0.5);
  }
  return x;
}
export const slice = (x: Float32Array, a: number, b: number) => x.subarray(Math.round(a * FS), Math.round(b * FS));
export const dbOf = (x: Float32Array) => { let e = 1e-12; for (const v of x) e += v * v / x.length; return 10 * Math.log10(e); };
export function pitchOf(x: Float32Array): number {
  let best = 0, at = 0; const n = Math.min(800, x.length - 90);
  for (let l = 30; l <= 90; l++) { let c = 0, a = 1e-9, b = 1e-9; for (let i = 0; i < n; i++) { c += x[i] * x[i + l]; a += x[i] ** 2; b += x[i + l] ** 2; } c /= Math.sqrt(a * b); if (c > best + 0.02) { best = c; at = l; } }
  return at ? FS / at : 0;
}
/** Level in eight bands from 150 to 3500 Hz, dB. */
const EDGE = [150, 400, 700, 1050, 1450, 1900, 2400, 3000, 3500];
export const bandsOf = (x: Float32Array) => EDGE.slice(1).map((z, i) => { let e = 1e-12; for (let g = EDGE[i]; g < z; g += 3) { let a = 0, b = 0; for (let k = 0; k < x.length; k++) { const w = 0.5 - 0.5 * Math.cos(2 * Math.PI * k / x.length); a += w * x[k] * Math.cos(2 * Math.PI * g * k / FS); b += w * x[k] * Math.sin(2 * Math.PI * g * k / FS); } e += a * a + b * b; } return 10 * Math.log10(e); });
