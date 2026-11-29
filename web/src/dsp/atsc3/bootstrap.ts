/**
 * FORK: ATSC 3.0 bootstrap (the 2 ms signal that starts every ATSC 3.0 physical-layer frame), receive only. Written
 * from ATSC A/321:2026-06, System Discovery and Signaling (sections 5 and 6): 6.144 MS/s, 2048-point symbols of
 * 3072 samples (parts C 520, A 2048, B 504: CAB for symbol 0, BCA after), a Zadoff-Chu sequence (length 1499, root
 * 137 for major version 0, 197 for 1) times a PN sequence (16-stage LFSR x^16 + x^15 + x^14 + x + 1, its seed the minor
 * version, tables 6.1 / 6.6) mirrored about DC; each later symbol carries 8 bits as a Gray-coded cyclic shift relative
 * to the one before; the last symbol is phase inverted. Fields (version 0 / 1, minor 0): emergency alert wake-up
 * (2 bits), minimum time to the next frame, system bandwidth, post-bootstrap sample rate, preamble structure.
 */
import { fft } from '../../fft.js';

export const FS = 6_144_000, N = 2048, NZC = 1499, NH = (NZC - 1) / 2, SYM = 3072;
const ROOT = [137, 197];
const SEEDS = [[0x019D, 0x00ED, 0x01E8, 0x00E8, 0x00FB, 0x0021, 0x0054, 0x00EC], [0xF110, 0x3D21, 0xE550, 0xBD49, 0x23CF, 0x0B50, 0x3D3C, 0xA216]];

/** PN bits p(0..n-1) from a seed (figure 5.2: output r0, feedback r15 ⊕ r14 ⊕ r1 ⊕ r0 into r15, shifting right). */
export function pn(seed: number, n: number): Uint8Array {
  const out = new Uint8Array(n); let r = seed;
  for (let i = 0; i < n; i++) { out[i] = r & 1; const fb = ((r >> 15) ^ (r >> 14) ^ (r >> 1) ^ r) & 1; r = (r >> 1) | (fb << 15); }
  return out;
}
/** The frequency-domain sequence of symbol [n] (bins, index k mod N), before any inversion. */
export function symbolSeq(major: number, minor: number, n: number, pnBits = pn(SEEDS[major][minor], (n + 2) * NH)): { re: Float32Array; im: Float32Array } {
  const q = ROOT[major], re = new Float32Array(N), im = new Float32Array(N), c = (i: number) => 1 - 2 * pnBits[i];
  for (let k = -NH; k <= NH; k++) {
    if (k === 0) continue;
    const m = k + NH, ph = -Math.PI * q * m * (m + 1) / NZC, cc = k < 0 ? c((n + 1) * NH + k) : c((n + 1) * NH - k), j = (k + N) % N;
    re[j] = Math.cos(ph) * cc; im[j] = Math.sin(ph) * cc;
  }
  return { re, im };
}
/** Bits of a symbol (b0 first, the given count) → its relative cyclic shift (5.3.2). */
export function relShift(bits: number[]): number {
  const nb = bits.length; let m = 0;
  for (let i = 10; i >= 0; i--) {
    let v = 0;
    if (i > 10 - nb) { for (let k = 0; k <= 10 - i; k++) v ^= bits[k]; } else if (i === 10 - nb) v = 1;
    m |= v << i;
  }
  return m;
}
/** A relative cyclic shift (as measured) → the 8 bits it most likely carries. */
export function bitsFromShift(m: number): number[] {
  // with 8 valid bits the shift is (gray code << 3) | 4: round to the nearest
  const code = ((Math.round((m - 4) / 8) % 256) + 256) % 256, bits: number[] = [];
  let prev = 0; for (let i = 7; i >= 0; i--) { const g = (code >> i) & 1; bits.push(g ^ prev); prev = g; }
  return bits;
}

export interface Bootstrap {
  major: number; minor: number; symbols: number; eaWakeUp: number; minTimeToNextMs: number; systemBandwidth: string;
  sampleRateMHz: number; preambleStructure: number; cfoHz: number; quality: number;
}
const MIN_TIME = (x: number) => x < 8 ? 50 * x + 50 : x < 16 ? 100 * (x - 8) + 500 : x < 24 ? 200 * (x - 16) + 1300 : 400 * (x - 24) + 2900;
export function parseFields(major: number, minor: number, b1: number[], b2: number[], b3: number[], symbols: number, cfoHz: number, quality: number): Bootstrap {
  const v = (b: number[], from: number, n: number) => b.slice(from, from + n).reduce((a, x) => a * 2 + x, 0);
  const bw = ['6 MHz', '7 MHz', '8 MHz', '> 8 MHz'][v(b1, 6, 2)], nsr = v(b2, 1, 7);
  return { major, minor, symbols, eaWakeUp: (b1[0] << 1) | b2[0], minTimeToNextMs: MIN_TIME(v(b1, 1, 5)), systemBandwidth: bw,
    sampleRateMHz: Math.round((nsr + (major === 0 ? 16 : 10)) * 0.384 * 1000) / 1000, preambleStructure: v(b3, 0, 8), cfoHz, quality };
}

/** IFFT (unscaled) via the forward FFT. */
function ifft(re: Float32Array, im: Float32Array): void { for (let i = 0; i < re.length; i++) im[i] = -im[i]; fft(re, im); for (let i = 0; i < re.length; i++) im[i] = -im[i]; }

/** Complex baseband at 6.144 MS/s → bootstraps. */
export class BootstrapRx {
  onBootstrap: (b: Bootstrap) => void = () => {};
  private buf = new Float32Array(2 * SYM * 16); private n = 0; private hold = 0;
  // running correlation of the C part (520) against the end of A (2048 later), and the power
  private cr = 0; private ci = 0; private pw = 0;
  private refs = [0, 1].map(major => Array.from({ length: 8 }, (_, minor) => symbolSeq(major, minor, 0)));
  /** Candidate starts of a C part waiting for their symbols to arrive; the peak being followed. */
  private queue: number[] = []; private peak = -1; private peakM = 0; private since = 0; private filled = 0;
  push(iq: ArrayLike<number>, nIq = iq.length >> 1): void {
    for (let i = 0; i < nIq; i++) {
      if (2 * this.n + 2 > this.buf.length) { const keep = SYM * 6, by = this.n - keep; this.buf.copyWithin(0, 2 * by, 2 * this.n); this.n = keep; this.queue = this.queue.map(q => q - by).filter(q => q >= 0); if (this.peak >= 0) this.peak -= by; }
      const b = this.buf; b[2 * this.n] = iq[2 * i]; b[2 * this.n + 1] = iq[2 * i + 1]; this.n++;
      if (this.n < 2048 + 2) continue;
      // the pair (t, t + 2048) ending now joins the 520-long window, the one 520 back leaves it
      const t = this.n - 1 - 2048, u = t - 520;
      const add = (s2: number, sign: number) => { const xr = b[2 * s2], xi = b[2 * s2 + 1], yr = b[2 * (s2 + 2048)], yi = b[2 * (s2 + 2048) + 1]; this.cr += sign * (xr * yr + xi * yi); this.ci += sign * (xi * yr - xr * yi); this.pw += sign * 0.5 * (xr * xr + xi * xi + yr * yr + yi * yi); };
      add(t, 1); if (u >= 0) add(u, -1);
      if (++this.filled < 520) continue;
      if ((this.filled & 4095) === 0) { this.cr = this.ci = this.pw = 0; for (let k = t - 519; k <= t; k++) add(k, 1); }   // no drift
      if (this.hold > 0) { this.hold--; continue; }
      // the C part repeats the end of A: at 0 dB SNR the correlation is half the power, noise gives about 0.05.
      // Follow a crossing to its peak, then queue it.
      const m = this.pw > 1e-12 ? Math.hypot(this.cr, this.ci) / this.pw : 0;
      if (m > 0.45) { if (this.peak < 0 || m > this.peakM) { this.peak = t - 519; this.peakM = m; this.since = 0; } }
      if (this.peak >= 0 && (m <= 0.45 || ++this.since > 600)) { this.queue.push(this.peak); this.peak = -1; this.peakM = 0; this.hold = SYM; }
    }
    this.flush();
  }
  /** C starts at [c0] (roughly): check the versions, then read symbols 1.. */
  private candidate(c0: number): void {
    const b = this.buf; let eps = 0, quality = 0;
    const spec = (at: number) => { const re = new Float32Array(N), im = new Float32Array(N); for (let i = 0; i < N; i++) { const p = at + i, w = -2 * Math.PI * eps * (p - c0) / N, c = Math.cos(w), s = Math.sin(w); re[i] = b[2 * p] * c - b[2 * p + 1] * s; im[i] = b[2 * p] * s + b[2 * p + 1] * c; } fft(re, im); return { re, im }; };
    // symbol 0's A part: which version, the timing (its correlation peak) and the reference phase
    const y0 = spec(c0 + 520);
    let best = { major: -1, minor: -1, mag: 0, pk: 0, pr: 0, pi: 0 };
    for (let major = 0; major < 2; major++) for (let minor = 0; minor < 8; minor++) {
      const s = this.refs[major][minor], re = new Float32Array(N), im = new Float32Array(N);
      for (let k = 0; k < N; k++) { re[k] = y0.re[k] * s.re[k] + y0.im[k] * s.im[k]; im[k] = y0.im[k] * s.re[k] - y0.re[k] * s.im[k]; }
      ifft(re, im);
      for (let t = 0; t < N; t++) { const m = re[t] * re[t] + im[t] * im[t]; if (m > best.mag) best = { major, minor, mag: m, pk: t, pr: re[t], pi: im[t] }; }
    }
    // the peak's share of the energy: a true bootstrap concentrates it
    let tot = 0; for (let k = 0; k < N; k++) tot += y0.re[k] * y0.re[k] + y0.im[k] * y0.im[k];
    if (best.mag / (tot * (NZC - 1) || 1) < 0.15) return;   // a first look, before the frequency is corrected
    // a window that opened [off] samples early sees A delayed by that much: the correlation peaks at +off
    const off = best.pk > N / 2 ? best.pk - N : best.pk;
    const start = c0 + off;
    // the fraction of a subcarrier, now from the aligned C part against the end of A (x · conj(x + 2048) turns by −2π ε)
    { let cr = 0, ci = 0; for (let i = 0; i < 520; i++) { const p = start + i, q = p + 2048; cr += b[2 * p] * b[2 * q] + b[2 * p + 1] * b[2 * q + 1]; ci += b[2 * p + 1] * b[2 * q] - b[2 * p] * b[2 * q + 1]; } eps = -Math.atan2(ci, cr) / (2 * Math.PI); }
    { const y = spec(start + 520), s0 = this.refs[best.major][best.minor], re = new Float32Array(N), im = new Float32Array(N);
      for (let k = 0; k < N; k++) { re[k] = y.re[k] * s0.re[k] + y.im[k] * s0.im[k]; im[k] = y.im[k] * s0.re[k] - y.re[k] * s0.im[k]; }
      ifft(re, im); best.pr = re[0]; best.pi = im[0]; best.mag = re[0] * re[0] + im[0] * im[0];
      let t2 = 0; for (let k = 0; k < N; k++) t2 += y.re[k] * y.re[k] + y.im[k] * y.im[k]; quality = best.mag / (t2 * (NZC - 1) || 1); }
    if (quality < 0.3) return;
    const seq = pn(SEEDS[best.major][best.minor], 12 * NH);
    let Mprev = 0; const bits: number[][] = []; let symbols = 1, last = false;
    for (let n = 1; n < 8 && !last; n++) {
      const at = start + n * SYM + 1024; if (at + N > this.n) break;
      const y = spec(at), s = symbolSeq(best.major, best.minor, n, seq), re = new Float32Array(N), im = new Float32Array(N);
      for (let k = 0; k < N; k++) { re[k] = y.re[k] * s.re[k] + y.im[k] * s.im[k]; im[k] = y.im[k] * s.re[k] - y.re[k] * s.im[k]; }
      ifft(re, im);
      let pk = 0, pm = 0; for (let t = 0; t < N; t++) { const m = re[t] * re[t] + im[t] * im[t]; if (m > pm) { pm = m; pk = t; } }
      if (pm < 0.2 * best.mag) break;
      // the cyclic shift: e^{j2πkM/N} back in time peaks at −M; the sign against symbol 0's says whether this is the last
      const M = (N - pk) % N, rel = ((M - Mprev) % N + N) % N; Mprev = M;
      bits.push(bitsFromShift(rel)); symbols++;
      last = re[pk] * best.pr + im[pk] * best.pi < 0;
    }
    this.hold = SYM * symbols;
    if (bits.length < 3) return;
    this.onBootstrap(parseFields(best.major, best.minor, bits[0], bits[1], bits[2], symbols, Math.round(eps * FS / N), Math.round(quality * 100) / 100));
  }
  /** Candidates whose symbols have all arrived are read. */
  flush(): void { while (this.queue.length && this.queue[0] + 5 * SYM <= this.n) this.candidate(this.queue.shift()!); }
}

// ---- transmit side, for tests -----------------------------------------------------------------------------------------
/** A bootstrap (interleaved IQ at 6.144 MS/s) for version [major].[minor] carrying the given symbol 1-3 bits. */
export function bootstrapSignal(major: number, minor: number, sym: number[][]): Float32Array {
  const ns = 1 + sym.length, out = new Float32Array(2 * ns * SYM), seq = pn(SEEDS[major][minor], (ns + 2) * NH);
  let M = 0;
  for (let n = 0; n < ns; n++) {
    if (n > 0) M = (M + relShift(sym[n - 1])) % N;
    const s = symbolSeq(major, minor, n, seq), re = Float32Array.from(s.re), im = Float32Array.from(s.im), inv = n === ns - 1 ? -1 : 1, g = inv / Math.sqrt(NZC - 1);
    ifft(re, im);
    const A = (t: number) => { const j = ((t + M) % N + N) % N; return [re[j] * g, im[j] * g]; };
    for (let t = 0; t < SYM; t++) {
      let v: number[];
      if (n === 0) {   // CAB
        if (t < 520) v = A(t + 1528); else if (t < 2568) v = A(t - 520); else { const a = A(t - 1024), w = 2 * Math.PI * t / N; v = [a[0] * Math.cos(w) - a[1] * Math.sin(w), a[0] * Math.sin(w) + a[1] * Math.cos(w)]; }
      } else {          // BCA
        if (t < 504) { const a = A(t + 1528), w = -2 * Math.PI * (t - 520) / N; v = [a[0] * Math.cos(w) - a[1] * Math.sin(w), a[0] * Math.sin(w) + a[1] * Math.cos(w)]; }
        else if (t < 1024) v = A(t + 1024); else v = A(t - 1024);
      }
      out[2 * (n * SYM + t)] = v[0]; out[2 * (n * SYM + t) + 1] = v[1];
    }
  }
  return out;
}
/** Fields → the three symbols' bits (version 0 / 1, minor 0). */
export function fieldBits(f: { ea: number; minTime: number; bw: number; bsr: number; preamble: number }): number[][] {
  const put = (v: number, n: number) => Array.from({ length: n }, (_, i) => (v >> (n - 1 - i)) & 1);
  return [[(f.ea >> 1) & 1, ...put(f.minTime, 5), ...put(f.bw, 2)], [f.ea & 1, ...put(f.bsr, 7)], put(f.preamble, 8)];
}
