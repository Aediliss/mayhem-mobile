/**
 * FORK: Ham Radio's FIND, the ear: a look at one ham band from the radio's own samples, all of it at once, saying where someone
 * is talking (SSB), where Morse is being sent and how busy the FT8 frequency is. No DOM; dsp.worker.ts feeds it.
 *
 * The band is cut into bins of about 120 Hz every 17 ms, for two and a half seconds. What each thing looks like:
 *  - a voice: a channel some 2.4 kHz wide with quiet on both sides, whose level comes and goes with the syllables;
 *  - Morse: one narrow line that is either fully there or gone, many times over;
 *  - a carrier, a spur, a broadcaster: a line that stays. Never a station to stop on, and neither is noise wider than a voice.
 * What rises across the whole band at once (static crashes, the receiver's gain moving) is taken out first.
 */
import { fft, hann, loadIqAt } from '../fft.js';

export type Kind = 'voice' | 'cw';
export interface Station { kind: Kind; hz: number; mode: 'USB' | 'LSB' | 'CW'; snr: number }
/** What to look for where: voice and Morse segments, and the FT8 dial (0: none). */
export interface LookPlan { lo: number; hi: number; voice: [number, number][]; cw: [number, number][]; ft8: number }
/** `ft8`: how many signals stand there, null when the look fell in the pause between FT8's slots. */
export interface Look { stations: Station[]; ft8: number | null }

export const LOOK_MS = 2_500, AGAIN_MS = 1_000;
const BIN_HZ = 117, BLOCK_MS = 17;

const db = (x: number): number => 10 * Math.log10(Math.max(x, 1e-9));
const at = (sorted: ArrayLike<number>, q: number): number => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];

/** `rows`: power by bin, a row a block; bin k is `lo + k * bin` Hz. `gap`: the share of the look inside FT8's pause. */
export function readBand(rows: Float32Array[], lo: number, bin: number, p: LookPlan, gap = 0): Look {
  const T = rows.length, K = rows[0]?.length ?? 0, out: Look = { stations: [], ft8: null };
  if (T < 20 || K < 64) return out;
  // the noise around each bin: a low percentile of its 60 kHz, so a crowded band does not count as noise
  const avg = new Float32Array(K); for (const r of rows) for (let k = 0; k < K; k++) avg[k] += r[k] / T;
  const floor = new Float32Array(K), W = Math.round(30_000 / bin), S = 64;
  for (let a = 0; a < K; a += S) {
    const f = at(avg.slice(Math.max(0, a - W), Math.min(K, a + S + W)).sort(), 0.3) || 1e-9;
    floor.fill(f, a, Math.min(K, a + S));
  }
  // each block over the noise, less what the whole band did in that block
  const x = rows.map(r => { const o = new Float32Array(K); for (let k = 0; k < K; k++) o[k] = r[k] / floor[k]; return o; });
  const med = x.map(r => at(r.slice().sort(), 0.4) || 1), usual = at(med.slice().sort((a, b) => a - b), 0.5);
  x.forEach((r, t) => { const g = usual / med[t]; for (let k = 0; k < K; k++) r[k] *= g; });
  const mean = new Float32Array(K); for (const r of x) for (let k = 0; k < K; k++) mean[k] += r[k] / T;
  const base = at(mean.slice().sort(), 0.3) || 1;
  const prof = new Float32Array(K); for (let k = 0; k < K; k++) prof[k] = Math.max(0, Math.min(20, db(((mean[k - 1] ?? mean[k]) + mean[k] + (mean[k + 1] ?? mean[k])) / 3 / base)));
  const idx = (hz: number) => Math.round((hz - lo) / bin), inside = (k: number) => k >= 0 && k < K;
  /** The level of bins a..b block by block, in dB over the noise, smoothed over `n` blocks. */
  const level = (a: number, b: number, n: number): Float32Array => {
    a = Math.max(0, a); b = Math.min(K - 1, b);
    const e = x.map(r => { let s = 0; for (let k = a; k <= b; k++) s += r[k]; return s / (b - a + 1) / base; }), o = new Float32Array(T), h = n >> 1;
    for (let t = 0; t < T; t++) { let s = 0, c = 0; for (let i = Math.max(0, t - h); i <= Math.min(T - 1, t + h); i++) { s += e[i]; c++; } o[t] = db(s / c); }
    return o;
  };
  /** How many times it went from off to on, with a margin either side of the middle. */
  const starts = (e: Float32Array, mid: number, m: number): number => { let on = e[0] > mid, n = 0; for (const v of e) { if (!on && v > mid + m) { on = true; n++; } else if (on && v < mid - m) on = false; } return n; };
  const span = (a: number, b: number): number => { let s = 0, c = 0; for (let k = Math.max(0, a); k <= Math.min(K - 1, b); k++) { s += prof[k]; c++; } return c ? s / c : 0; };

  // lines that stay: carriers and spurs
  const steady: number[] = [];
  for (let k = 1; k < K - 1; k++) if (prof[k] >= 9 && mean[k] >= mean[k - 1] && mean[k] >= mean[k + 1]) {
    const e = level(k - 1, k + 1, 5).sort(); if (at(e, 0.9) - at(e, 0.08) < 5) steady.push(k);
  }

  const voices: (Station & { score: number })[] = [];
  for (const [vlo, vhi] of p.voice) {
    const side = vlo < 10e6 ? -1 : 1;   // LSB below 10 MHz, USB above
    /** bins from `f1` to `f2` Hz of audio, for a dial at bin d */
    const ch = (d: number, f1: number, f2: number): [number, number] => side > 0 ? [d + Math.round(f1 / bin), d + Math.round(f2 / bin)] : [d - Math.round(f2 / bin), d - Math.round(f1 / bin)];
    for (let d = idx(vlo); d <= idx(vhi); d++) {
      const [a, b] = ch(d, 250, 2700); if (!inside(a) || !inside(b)) continue;
      const m = span(a, b); if (m < 1.2) continue;
      const below = span(...ch(d, -500, 100)), above = span(...ch(d, 3000, 3600));
      const score = m - 0.5 * (below + above); if (score < 1) continue;
      voices.push({ kind: 'voice', hz: lo + d * bin, mode: side > 0 ? 'USB' : 'LSB', snr: 0, score });
    }
    voices.sort((a, b) => b.score - a.score);
    const kept: typeof voices = [];
    for (const v of voices) {
      if (kept.some(o => Math.abs(o.hz - v.hz) < 2_300)) continue;
      const d = idx(v.hz), [a, b] = ch(d, 250, 2700);
      let full = 0; for (let k = a; k <= b; k++) if (prof[k] > 1) full++;
      if (full < 0.5 * (b - a + 1)) continue;                                   // a line or two, not a voice
      const e = level(a, b, 3), s = e.slice().sort(), hi = at(s, 0.85), low = at(s, 0.15);
      if (hi < 3.5 || hi - low < 3.5 || starts(e, (hi + low) / 2, 0.8) < 3) continue;   // data and noise hold their level
      let rest = 0; for (let k = a; k <= b; k++) rest += mean[k];
      const [ca, cb] = ch(d, -700, 3400);
      if (steady.some(k => k >= Math.min(ca, cb) && k <= Math.max(ca, cb) && mean[k - 1] + mean[k] + mean[k + 1] > 0.5 * rest)) continue;   // AM: its carrier outweighs it
      const far = Math.min(span(...ch(d, -3200, -700)), span(...ch(d, 3700, 6200)));
      if (far > 0.6 * span(a, b)) continue;                                     // wider than a voice
      v.snr = hi; kept.push(v);
    }
    voices.length = 0;
    for (const v of kept) out.stations.push({ kind: 'voice', hz: snapDial(v.hz), mode: v.mode, snr: Math.round(v.snr) });
  }

  for (const [clo, chi] of p.cw) {
    const found: Station[] = [];
    for (let k = Math.max(4, idx(clo)); k <= Math.min(K - 5, idx(chi)); k++) {
      if (prof[k] < 4 || mean[k] < mean[k - 1] || mean[k] < mean[k + 1]) continue;
      const e = level(k - 1, k + 1, 1), s = e.slice().sort(), hi = at(s, 0.9), low = at(s, 0.1), mid = (hi + low) / 2;
      if (hi < 9 || hi - low < 8) continue;
      let on = 0, mids = 0; for (const v of e) { if (v > mid) on++; if (Math.abs(v - mid) < (hi - low) * 0.2) mids++; }
      const n = starts(e, mid, 1.5), share = on / T, wide = Math.max(span(k - 5, k - 4), span(k + 4, k + 5));
      if (share < 0.12 || share > 0.85 || mids > 0.35 * T || n < 4 || n > T / 4 || wide > prof[k] - 5) continue;
      if (found.some(f => Math.abs(f.hz - (lo + k * bin)) < 300)) continue;
      const sum = mean[k - 1] + mean[k] + mean[k + 1], c = (mean[k + 1] - mean[k - 1]) / sum;
      found.push({ kind: 'cw', hz: Math.round((lo + (k + c) * bin) / 10) * 10, mode: 'CW', snr: Math.round(hi) });
    }
    out.stations.push(...found);
  }

  if (p.ft8 && gap < 0.3) {
    const count = (f1: number, f2: number): number => { let n = 0; for (let k = Math.max(1, idx(f1)); k <= Math.min(K - 2, idx(f2)); k++) if (prof[k] > 3 && mean[k] >= mean[k - 1] && mean[k] > mean[k + 1]) n++; return n; };
    const here = count(p.ft8 + 200, p.ft8 + 3_000), beside = Math.max(0, count(p.ft8 + 6_000, p.ft8 + 8_800));
    out.ft8 = Math.max(0, here - beside);
  }
  return out;
}

/** The dial people would have set: most sit on a whole kilohertz, the rest on a half. */
export function snapDial(hz: number): number {
  const k = Math.round(hz / 1000) * 1000;
  return Math.abs(hz - k) <= 300 ? k : Math.round(hz / 500) * 500;
}
/** The share of the `ms` up to `now` that lies in the pause between FT8's transmissions (12.9 s into a slot to 0.6 s into the next). */
export function ft8Gap(now: number, ms: number): number {
  let n = 0; for (let i = 0; i < 20; i++) { const s = ((now - ms * i / 20) / 1000) % 15; if (s > 12.9 || s < 0.6) n++; }
  return n / 20;
}

/** Collects a band's samples and says what is on it, first after LOOK_MS and then every AGAIN_MS until told to stop. */
export class BandLook {
  id = 0;
  private plan: LookPlan | null = null;
  private n = 0; private re = new Float32Array(0); private im = new Float32Array(0);
  private rows: Float32Array[] = []; private row: Float32Array | null = null; private frames = 0; private per = 2;
  private carry = new Int8Array(0); private held = 0; private rate = 0; private lo = 0; private bin = 0; private first = 0; private bins = 0; private since = 0;
  constructor(private readonly emit: (id: number, look: Look) => void, private readonly clock: () => number = Date.now) {}
  /** `every`: transform one frame in this many (a phone does half the work). */
  start(id: number, plan: LookPlan | null, every = 1): void { this.id = id; this.plan = plan; this.rate = 0; this.every = Math.max(1, every); }
  get on(): boolean { return !!this.plan; }
  private setup(rate: number, centre: number): void {
    const p = this.plan!, n = this.n = 2 ** Math.round(Math.log2(rate / BIN_HZ));
    this.rate = rate; this.bin = rate / n; this.re = new Float32Array(n); this.im = new Float32Array(n);
    this.per = Math.max(1, Math.round(BLOCK_MS / 1000 * rate / n / this.every));
    this.first = Math.max(0, Math.round((p.lo - centre) / this.bin) + n / 2);
    this.bins = Math.max(0, Math.min(n - 1, Math.round((p.hi - centre) / this.bin) + n / 2) - this.first);
    this.lo = centre + (this.first - n / 2) * this.bin;
    this.carry = new Int8Array(2 * n); this.held = 0; this.rows = []; this.row = null; this.frames = 0; this.since = 0; this.turn = 0; this.at = centre;
  }
  private turn = 0; private at = 0; private every = 1;
  push(iq: Int8Array, rate: number, centre: number): void {
    if (!this.plan) return;
    if (rate !== this.rate || centre !== this.at) this.setup(rate, centre);
    const need = 2 * this.n; let o = 0;
    while (o < iq.length) {
      const take = Math.min(need - this.held, iq.length - o);
      this.carry.set(iq.subarray(o, o + take), this.held); this.held += take; o += take;
      if (this.held < need) break;
      this.held = 0; if (this.turn++ % this.every === 0) this.frame();
    }
  }
  private frame(): void {
    const { re, im, n, first, bins } = this, h = n >> 1;
    loadIqAt(this.carry, 0, re, im, hann(n)); fft(re, im);
    const r = this.row ??= new Float32Array(bins);
    for (let k = 0; k < bins; k++) { const s = (first + k + h) % n; r[k] += re[s] * re[s] + im[s] * im[s]; }
    if (++this.frames < this.per) return;
    this.rows.push(r); this.row = null; this.frames = 0; this.since++;
    const block = this.per * this.every * n / this.rate * 1000, full = Math.round(LOOK_MS / block);
    if (this.rows.length > full) this.rows.shift();
    if (this.rows.length < full || (this.since < full && this.since * block < AGAIN_MS)) return;
    this.since = 0;
    this.emit(this.id, readBand(this.rows, this.lo, this.bin, this.plan!, ft8Gap(this.clock(), LOOK_MS)));
  }
}
