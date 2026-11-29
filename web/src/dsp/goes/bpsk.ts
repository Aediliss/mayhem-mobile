/**
 * FORK: a BPSK demodulator for the satellite downlinks (GOES HRIT, Meteor HRPT): AGC, a root-raised-cosine matched
 * filter, coarse carrier acquisition from the line that squaring BPSK leaves at twice the offset, a Costas loop, and
 * Gardner symbol timing on cubic (Farrow) interpolation, so any rate of two samples a symbol or more works (an
 * RTL-SDR at 2.4 MS/s gives 2.59 for HRIT's 927 kbaud). Our own; no code used. No DOM.
 */
import { fft } from '../../fft.js';

export function rrcTaps(alpha: number, sps: number, span: number): Float32Array {
  const n = Math.round(span * sps) | 1, h = new Float32Array(n), m = (n - 1) / 2; let sum = 0;
  for (let i = 0; i < n; i++) {
    const t = (i - m) / sps; let v: number;
    if (Math.abs(t) < 1e-9) v = 1 - alpha + 4 * alpha / Math.PI;
    else if (Math.abs(Math.abs(t) - 1 / (4 * alpha)) < 1e-6) v = (alpha / Math.SQRT2) * ((1 + 2 / Math.PI) * Math.sin(Math.PI / (4 * alpha)) + (1 - 2 / Math.PI) * Math.cos(Math.PI / (4 * alpha)));
    else v = (Math.sin(Math.PI * t * (1 - alpha)) + 4 * alpha * t * Math.cos(Math.PI * t * (1 + alpha))) / (Math.PI * t * (1 - 16 * alpha * alpha * t * t));
    h[i] = v; sum += v;
  }
  for (let i = 0; i < n; i++) h[i] /= sum;
  return h;
}

export interface BpskStats { lock: boolean; freqHz: number; level: number; sps: number; snrDb: number }
export class BpskDemod {
  /** Each symbol's soft value (positive = the carrier's phase 0), scaled to about ±100 at the mean amplitude. */
  onSymbol: (soft: number) => void = () => undefined;
  readonly sps: number;
  private readonly h: Float32Array; private readonly hr: Float32Array; private readonly hi: Float32Array; private hp = 0;
  private agc = 1; private th = 0; private w = 0;
  private readonly yr = new Float32Array(8); private readonly yi = new Float32Array(8); private yn = 0;
  private n = 0; private next: number; private period: number; private pr = 0; private pi = 0;
  private rms = 0.5; private err = 0.1; private lockN = 0;
  private readonly acq: Float32Array; private acqN = 0; private lastAcq = -1e12; private acquired = false;
  constructor(readonly fs: number, readonly baud: number, alpha = 0.3, readonly maxOffsetHz = 60_000) {
    this.sps = fs / baud; this.next = this.sps; this.period = this.sps;
    this.h = rrcTaps(alpha, this.sps, 8); this.hr = new Float32Array(this.h.length); this.hi = new Float32Array(this.h.length);
    this.acq = new Float32Array(2 * 8192);
  }
  stats(): BpskStats { return { lock: this.lockN > 200, freqHz: this.w * this.fs / (2 * Math.PI), level: this.rms, sps: this.period, snrDb: 10 * Math.log10(Math.max(1e-6, this.rms * this.rms / Math.max(1e-9, this.err))) }; }
  /** Interleaved complex samples. */
  push(iq: ArrayLike<number>, m = iq.length >> 1): void {
    const h = this.h, L = h.length;
    for (let k = 0; k < m; k++) {
      let a = iq[2 * k] * this.agc, b = iq[2 * k + 1] * this.agc;
      const mag = Math.hypot(a, b); this.agc += 0.0005 * this.agc * (1 - mag); if (this.agc > 1e7) this.agc = 1e7;
      this.hr[this.hp] = a; this.hi[this.hp] = b;
      let fr = 0, fi = 0; for (let t = 0, p = this.hp; t < L; t++) { fr += h[t] * this.hr[p]; fi += h[t] * this.hi[p]; if (--p < 0) p = L - 1; }
      if (++this.hp >= L) this.hp = 0;
      if (!this.acquired && this.acqN < 8192) { this.acq[2 * this.acqN] = fr; this.acq[2 * this.acqN + 1] = fi; this.acqN++; }
      const c = Math.cos(this.th), s = Math.sin(this.th); a = fr * c + fi * s; b = fi * c - fr * s;
      this.th += this.w; if (this.th > Math.PI) this.th -= 2 * Math.PI; else if (this.th < -Math.PI) this.th += 2 * Math.PI;
      const j = this.yn & 7; this.yr[j] = a; this.yi[j] = b; this.yn++;
      while (this.next <= this.n) {
        const back = this.n - this.next, [ci, cq] = this.cubic(back), [mi, mq] = this.cubic(back + this.period / 2);
        const te = ((ci - this.pr) * mi + (cq - this.pi) * mq) / Math.max(0.02, this.rms * this.rms);
        this.period -= 0.0002 * te; this.period = Math.min(this.sps * 1.002, Math.max(this.sps * 0.998, this.period));
        this.next -= 0.03 * te; this.pr = ci; this.pi = cq;
        // Costas (BPSK): the quadrature arm against the decision
        const pe = (ci >= 0 ? cq : -cq) / Math.max(0.05, this.rms);
        this.th += 0.03 * pe; this.w += 0.0004 * pe;
        const wm = 2 * Math.PI * this.maxOffsetHz / this.fs; if (this.w > wm) this.w = wm; else if (this.w < -wm) this.w = -wm;
        this.rms += 0.002 * (Math.abs(ci) - this.rms); this.err += 0.002 * (cq * cq - this.err);
        if (this.rms * this.rms > 4 * this.err) this.lockN = Math.min(this.lockN + 1, 10_000); else this.lockN = Math.max(0, this.lockN - 4);
        this.onSymbol(Math.max(-127, Math.min(127, Math.round(100 * ci / Math.max(1e-4, this.rms)))));
        this.next += this.period;
      }
      this.n++;
      if (!this.acquired && this.acqN >= 8192 && this.n - this.lastAcq > this.fs / 10) { this.acquire(); this.lastAcq = this.n; this.acqN = 0; }
    }
  }
  /** The derotated matched filter's output [back] samples before the newest (Catmull-Rom cubic). */
  private cubic(back: number): [number, number] {
    const i = Math.floor(back), f = back - i;
    const g = (q: number) => (this.yn - 1 - i - q) & 7;
    const p0 = g(-1), p1 = g(0), p2 = g(1), p3 = g(2);
    // samples newest first: p1 is at `i` back, p2 at i+1; interpolate from p1 towards p2 by f
    const cr = (y0: number, y1: number, y2: number, y3: number) => y1 + 0.5 * f * (y2 - y0 + f * (2 * y0 - 5 * y1 + 4 * y2 - y3 + f * (3 * (y1 - y2) + y3 - y0)));
    if (i < 1) { const a = this.yr[p1] * (1 - f) + this.yr[p2] * f, b = this.yi[p1] * (1 - f) + this.yi[p2] * f; return [a, b]; }
    return [cr(this.yr[p0], this.yr[p1], this.yr[p2], this.yr[p3]), cr(this.yi[p0], this.yi[p1], this.yi[p2], this.yi[p3])];
  }
  /** The square of BPSK is a line at twice the offset: its FFT peak sets the loop's frequency. */
  private acquire(): void {
    const N = 8192, re = new Float32Array(N), im = new Float32Array(N);
    for (let k = 0; k < N; k++) { const a = this.acq[2 * k], b = this.acq[2 * k + 1]; re[k] = a * a - b * b; im[k] = 2 * a * b; }
    fft(re, im);
    let best = 0, bp = -1; for (let k = 0; k < N; k++) { const p = re[k] * re[k] + im[k] * im[k]; if (p > bp) { bp = p; best = k; } }
    const bin = best > N / 2 ? best - N : best, df = bin * this.fs / N / 2;
    if (Math.abs(df) <= this.maxOffsetHz) { this.w = 2 * Math.PI * df / this.fs; this.acquired = true; }
  }
  reset(): void { this.acquired = false; this.acqN = 0; this.w = 0; this.th = 0; this.lockN = 0; this.agc = 1; this.hr.fill(0); this.hi.fill(0); }
}
