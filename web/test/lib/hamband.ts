/** FORK: a made-up ham band for FIND's tests: voices, Morse, data, carriers and noise at known frequencies, as int8 IQ. */
import { gauss, rng } from './iq.js';

const A = 48_000;
/** Complex audio-band signal (48 kHz) whose frequencies are where they will stand above the dial. */
export type Src = (n: number) => { re: Float32Array; im: Float32Array };

/** Speech-like: a gliding voice pitch with its harmonics under formants, in syllables with pauses, 250 to 2700 Hz. */
export function speech(seed: number): Src {
  return n => {
    const r = rng(seed), re = new Float32Array(n), im = new Float32Array(n), ph = new Float64Array(40);
    let t = 0;
    while (t < n) {
      const len = Math.round(A * (0.09 + 0.16 * r())), gap = Math.round(A * (r() < 0.2 ? 0.25 + 0.2 * r() : 0.03 + 0.06 * r()));
      const f0 = 95 + 60 * r(), f1 = 350 + 450 * r(), f2 = 1000 + 1300 * r(), amp = 0.5 + 0.5 * r();
      const g = Array.from({ length: 40 }, (_, h) => { const f = f0 * h; return f < 250 || f > 2700 ? 0 : 1 / (1 + ((f - f1) / 180) ** 2) + 0.6 / (1 + ((f - f2) / 250) ** 2) + 0.05; });
      for (let i = 0; i < len && t < n; i++, t++) {
        const e = amp * Math.sin(Math.PI * i / len), f = f0 * (1 + 0.1 * i / len);
        for (let h = 2; h < 40; h++) { if (!g[h]) continue; ph[h] += 2 * Math.PI * f * h / A; re[t] += e * g[h] * Math.cos(ph[h]); im[t] += e * g[h] * Math.sin(ph[h]); }
      }
      t += gap;
    }
    return unit(re, im);
  };
}
const CODE: Record<string, string> = { C: '-.-.', Q: '--.-', D: '-..', E: '.', K: '-.-', N: '-.', '0': '-----', A: '.-', L: '.-..' };
export function morse(text: string, wpm = 20): Src {
  return n => {
    const re = new Float32Array(n), im = new Float32Array(n), dit = Math.round(1.2 / wpm * A); let t = 0;
    const put = (d: number, on: boolean) => { for (let i = 0; i < d * dit && t < n; i++, t++) re[t] = on ? Math.min(1, i / 240, (d * dit - i) / 240) : 0; };
    while (t < n) for (const c of text) { if (c === ' ') { put(4, false); continue; } for (const s of CODE[c]) { put(s === '-' ? 3 : 1, true); put(1, false); } put(2, false); }
    return { re, im };
  };
}
/** Steady lines at these audio frequencies, each hopping a little like FT8's tones. */
export function lines(freqs: number[], hop = 0, seed = 5): Src {
  return n => {
    const r = rng(seed), re = new Float32Array(n), im = new Float32Array(n);
    for (const f of freqs) { let p = r() * 6, w = f; for (let i = 0; i < n; i++) { if (hop && i % 7680 === 0) w = f + hop * Math.floor(8 * r()); p += 2 * Math.PI * w / A; re[i] += Math.cos(p); im[i] += Math.sin(p); } }
    return { re, im };
  };
}
/** Noise `bw` wide, steady. */
export function hump(bw: number, seed = 9): Src {
  return n => { const g = gauss(rng(seed)), re = new Float32Array(n), im = new Float32Array(n), a = Math.min(1, Math.PI * bw / A); let x = 0, y = 0, x2 = 0, y2 = 0; for (let i = 0; i < n; i++) { x += a * (g() - x); y += a * (g() - y); x2 += a * (x - x2); y2 += a * (y - y2); re[i] = x2; im[i] = y2; } return unit(re, im); };
}
/** A broadcaster: a carrier with speech on both sides. */
export function am(seed: number): Src {
  return n => { const s = speech(seed)(n), re = new Float32Array(n), im = new Float32Array(n); for (let i = 0; i < n; i++) re[i] = 1 + 0.5 * s.re[i]; return { re, im }; };
}
function unit(re: Float32Array, im: Float32Array) { let p = 0; for (let i = 0; i < re.length; i++) p += re[i] ** 2 + im[i] ** 2; const g = 1 / Math.sqrt(p / re.length || 1); for (let i = 0; i < re.length; i++) { re[i] *= g; im[i] *= g; } return { re, im }; }

/** A million normal samples, made once and read from random places: the noise is most of a band's work. */
let table: Float32Array | null = null;
const noise = (): Float32Array => table ??= Float32Array.from({ length: 1 << 20 }, gauss(rng(77)));

export interface OnAir { hz: number; src: Src; /** power over the noise in 2.4 kHz, dB */ snr: number; lsb?: boolean }
/** The band as the radio hears it. `crash`: static that rises across everything, this many times a second. */
export function onAir(list: OnAir[], center: number, secs: number, o: { rate?: number; seed?: number; crash?: number } = {}): Int8Array {
  const rate = o.rate ?? 1_920_000, up = rate / A, n = Math.floor(secs * A), N = n * up, out = new Float32Array(2 * N), sigma = 6, tab = noise();
  const r = rng(o.seed ?? 1); let p = 0;
  let burst = 0;
  for (let i = 0; i < N; i++) { if (o.crash && r() < o.crash / rate) burst = 0.03 * rate; if (i % 4096 === 0) p = Math.floor(r() * (tab.length - 8192)); const k = burst-- > 0 ? 3 : 1; out[2 * i] = k * sigma * tab[p++]; out[2 * i + 1] = k * sigma * tab[p++]; }
  for (const s of list) {
    const x = s.src(n + 1), a = Math.sqrt(2 * sigma * sigma * 2400 / rate * 10 ** (s.snr / 10)), w = 2 * Math.PI * (s.hz - center) / rate, q = s.lsb ? -1 : 1;
    let c = 1, d = 0; const cw = Math.cos(w), sw = Math.sin(w);
    for (let i = 0; i < N; i++) {
      const k = Math.floor(i / up), f = i / up - k, re = x.re[k] + f * ((x.re[k + 1] ?? 0) - x.re[k]), im = q * (x.im[k] + f * ((x.im[k + 1] ?? 0) - x.im[k]));
      out[2 * i] += a * (re * c - im * d); out[2 * i + 1] += a * (re * d + im * c);
      const nc = c * cw - d * sw; d = c * sw + d * cw; c = nc; if (i % 4096 === 0) { const m = 1 / Math.hypot(c, d); c *= m; d *= m; }
    }
  }
  const iq = new Int8Array(2 * N); for (let i = 0; i < 2 * N; i++) iq[i] = Math.max(-127, Math.min(127, Math.round(out[i])));
  return iq;
}
