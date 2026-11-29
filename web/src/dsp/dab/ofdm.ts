/**
 * FORK: DAB transmission mode I, receive side (and a transmit side for tests), from ETSI EN 300 401 V2.1.1 clause 14:
 * 2.048 Msps, frames of 196 608 samples: a 2656-sample null symbol then 76 symbols of 2552 (a 504-sample guard and
 * 2048), 1536 carriers 1 kHz apart (k = -768..768, not 0), π/4 D-QPSK. Symbol 1 is the phase reference (14.3.2,
 * tables 23 and 24), 2-4 carry the FIC, 5-76 the MSC. Carriers are frequency interleaved (14.6.1).
 * Receiver: the null found by its low power; the frame's carrier offset from the guard intervals (fraction of a
 * carrier) and the phase reference (whole carriers); timing from the channel's impulse response (the phase
 * reference against its known values); each symbol's carriers against the previous symbol's.
 */
import { fft } from '../../fft.js';

export const FS = 2_048_000, TU = 2048, TG = 504, TS = TU + TG, TNULL = 2656, NSYM = 76, K = 1536, FRAME = TNULL + NSYM * TS;

// table 23: for each 32-carrier range, k', i, n (negative carriers then positive)
const T23: [number, number, number, number][] = [
  [-768, -768, 0, 1], [-736, -736, 1, 2], [-704, -704, 2, 0], [-672, -672, 3, 1], [-640, -640, 0, 3], [-608, -608, 1, 2], [-576, -576, 2, 2], [-544, -544, 3, 3],
  [-512, -512, 0, 2], [-480, -480, 1, 1], [-448, -448, 2, 2], [-416, -416, 3, 3], [-384, -384, 0, 1], [-352, -352, 1, 2], [-320, -320, 2, 3], [-288, -288, 3, 3],
  [-256, -256, 0, 2], [-224, -224, 1, 2], [-192, -192, 2, 2], [-160, -160, 3, 1], [-128, -128, 0, 1], [-96, -96, 1, 3], [-64, -64, 2, 1], [-32, -32, 3, 2],
  [1, 1, 0, 3], [33, 33, 3, 1], [65, 65, 2, 1], [97, 97, 1, 1], [129, 129, 0, 2], [161, 161, 3, 2], [193, 193, 2, 1], [225, 225, 1, 0],
  [257, 257, 0, 2], [289, 289, 3, 2], [321, 321, 2, 3], [353, 353, 1, 3], [385, 385, 0, 0], [417, 417, 3, 2], [449, 449, 2, 1], [481, 481, 1, 3],
  [513, 513, 0, 3], [545, 545, 3, 3], [577, 577, 2, 3], [609, 609, 1, 0], [641, 641, 0, 3], [673, 673, 3, 0], [705, 705, 2, 1], [737, 737, 1, 1],
];
// table 24 (h[i][j], j 0..31: the second 16 repeat the first)
const H = ['0200000112000221', '0323013021232330', '0002021322022013', '0121033223212132'].map(r => { const a = Array.from(r, Number); return [...a, ...a]; });

/** The phase reference symbol's carriers (index k + 768, k = 0 is zero). */
export const PRS: { re: Float32Array; im: Float32Array } = /*#__PURE__*/ (() => {
  const re = new Float32Array(K + 1), im = new Float32Array(K + 1);
  for (let k = -768; k <= 768; k++) {
    if (k === 0) continue;
    const row = T23.find(([a]) => k >= a && k < a + 32)!, [, kp, i, n] = row;
    const ph = Math.PI / 2 * (H[i][k - kp] + n); re[k + 768] = Math.cos(ph); im[k + 768] = Math.sin(ph);
  }
  return { re, im };
})();

/** QPSK symbol index n (0..1535) → carrier k (14.6.1). */
export const FREQ_MAP: Int16Array = /*#__PURE__*/ (() => {
  const out = new Int16Array(K); let p = 0, n = 0;
  for (let i = 0; i < 2048; i++) { if (i) p = (13 * p + 511) % 2048; if (p >= 256 && p <= 1792 && p !== 1024) out[n++] = p - 1024; }
  return out;
})();

/** Bins (FFT index) of carrier k with the receiver's whole-carrier offset [shift]. */
const bin = (k: number, shift: number) => ((k + shift) % TU + TU) % TU;

export interface DabFrameSoft { fic: Float32Array; msc: Float32Array[]; cfoHz: number; snrDb: number }

/** Finds frames in 2.048 Msps IQ and turns each into soft bits (positive = 1): the FIC (9216) and 72 MSC symbols. */
export class DabOfdm {
  onFrame: (f: DabFrameSoft) => void = () => {};
  /** Decode the MSC symbols too (for audio); the FIC alone when false. */
  wantMsc = false;
  private buf = new Float32Array(2 * 2 * FRAME); private n = 0;
  private pwr = 0; private quiet = 0; private nullEnd = -1; private blk = 0; private blkN = 0;
  private cfo = 0;   // carriers, fraction and whole
  private readonly re = new Float32Array(TU); private readonly im = new Float32Array(TU);
  reset(): void { this.n = 0; this.pwr = 0; this.quiet = 0; this.nullEnd = -1; this.blk = 0; this.blkN = 0; }
  /** Interleaved IQ in any scale. */
  push(iq: ArrayLike<number>, nIq = iq.length >> 1): void {
    for (let i = 0; i < nIq; i++) {
      const x = iq[2 * i], y = iq[2 * i + 1];
      if (this.n * 2 + 2 > this.buf.length) this.shift(this.nullEnd >= 0 ? this.nullEnd - TS : this.n - 4 * TS);   // keep a frame being gathered
      this.buf[2 * this.n] = x; this.buf[2 * this.n + 1] = y; this.n++;
      // the null: blocks of 64 samples well under the average
      this.blk += x * x + y * y;
      if (++this.blkN === 64) {
        const p = this.blk / 64; this.blk = 0; this.blkN = 0;
        if (p < 0.35 * this.pwr) this.quiet++;
        else {
          if (this.quiet >= 28 && this.nullEnd < 0) this.nullEnd = this.n - 64;   // ≥ 1800 quiet samples, then signal
          this.quiet = 0; this.pwr += (p > this.pwr ? 0.05 : 0.002) * (p - this.pwr);   // the signal's level: up quickly, down slowly
        }
      }
      if (this.nullEnd >= 0 && this.n >= this.nullEnd + NSYM * TS + TG + 256) { const at = this.nullEnd; this.nullEnd = -1; this.frame(at); }
    }
  }
  private shift(by: number): void {
    if (by <= 0) return;
    this.buf.copyWithin(0, 2 * by, 2 * this.n); this.n -= by; if (this.nullEnd >= 0) this.nullEnd -= by;
    if (this.nullEnd < 0 && this.nullEnd !== -1) this.nullEnd = -1;
  }
  /** FFT of the 2048 samples from [at] (after the guard), the fine offset [eps] (carriers) taken out first. */
  private sym(at: number, eps: number): void {
    const b = this.buf, w = -2 * Math.PI * eps / TU;
    for (let i = 0; i < TU; i++) { const j = at + i, c = Math.cos(w * j), s = Math.sin(w * j), x = b[2 * j], y = b[2 * j + 1]; this.re[i] = x * c - y * s; this.im[i] = x * s + y * c; }
    fft(this.re, this.im);
  }
  private frame(start: number): void {
    // the null's end is found to 64 samples: back off a little so the phase reference's FFT window stays in its guard
    let s0 = Math.max(0, start - 32);
    // the fraction of a carrier: the guard against the symbol's end, over a few symbols
    let cr = 0, ci = 0;
    for (let l = 0; l < 8; l++) {
      const a = s0 + l * TS;
      for (let i = 0; i < TG - 64; i++) { const p = a + 32 + i, q = p + TU; const xr = this.buf[2 * p], xi = this.buf[2 * p + 1], yr = this.buf[2 * q], yi = this.buf[2 * q + 1]; cr += xr * yr + xi * yi; ci += xr * yi - xi * yr; }
    }
    const frac = Math.atan2(ci, cr) / (2 * Math.PI);
    // whole carriers: the phase reference's carrier-to-carrier products against the known ones
    this.sym(s0 + TG, frac);
    let best = 0, bestM = -1;
    for (let sh = -32; sh <= 32; sh++) {
      let mr = 0, mi = 0;
      for (let k = -768; k < 768; k++) {
        if (k === 0 || k === -1) continue;
        const a = bin(k, sh), b2 = bin(k + 1, sh);
        // Y_k conj(Y_k+1) against P_k conj(P_k+1)
        const yr = this.re[a] * this.re[b2] + this.im[a] * this.im[b2], yi = this.im[a] * this.re[b2] - this.re[a] * this.im[b2];
        const pr = PRS.re[k + 768] * PRS.re[k + 769] + PRS.im[k + 768] * PRS.im[k + 769], pi = PRS.im[k + 768] * PRS.re[k + 769] - PRS.re[k + 768] * PRS.im[k + 769];
        mr += yr * pr + yi * pi; mi += yi * pr - yr * pi;
      }
      const m = Math.hypot(mr, mi); if (m > bestM) { bestM = m; best = sh; }
    }
    this.cfo = best + frac;
    // from here on the whole offset is taken out in time (a whole-carrier shift alone would leave each symbol's phase
    // turned by its guard: 2π · shift · 504 / 2048 a symbol)
    this.sym(s0 + TG, this.cfo);
    // timing: the impulse response's peak (the phase reference's carriers over the known ones, back to time)
    const hr = new Float32Array(TU), hi = new Float32Array(TU);
    for (let k = -768; k <= 768; k++) {
      if (k === 0) continue; const a = bin(k, 0);
      const pr = PRS.re[k + 768], pi = PRS.im[k + 768];
      hr[(k + TU) % TU] = this.re[a] * pr + this.im[a] * pi; hi[(k + TU) % TU] = -(this.im[a] * pr - this.re[a] * pi);   // conj, for an inverse FFT by a forward one
    }
    fft(hr, hi);
    let pk = 0, pv = -1; for (let i = 0; i < TU; i++) { const v = hr[i] * hr[i] + hi[i] * hi[i]; if (v > pv) { pv = v; pk = i; } }
    const tau = pk > TU / 2 ? pk - TU : pk;   // the window starts tau samples early (positive) or late
    s0 = s0 + tau - 16;   // and 16 samples into the guard, for margin
    if (s0 < 0 || s0 + NSYM * TS + TG > this.n) return;
    // symbols: each against the one before
    const nOut = this.wantMsc ? NSYM : 4;   // symbol indices 1..76 (the phase reference, 3 FIC, 72 MSC)
    let pr = new Float32Array(K + 1), pim = new Float32Array(K + 1), cr2 = new Float32Array(K + 1), ci2 = new Float32Array(K + 1);
    const fic = new Float32Array(3 * 2 * K), msc: Float32Array[] = [];
    let sig = 0, noise = 0;
    for (let l = 0; l < nOut; l++) {
      this.sym(s0 + l * TS + TG, this.cfo);
      for (let k = -768; k <= 768; k++) { if (k === 0) continue; const a = bin(k, 0); cr2[k + 768] = this.re[a]; ci2[k + 768] = this.im[a]; }
      if (l > 0) {
        const out = l <= 3 ? fic.subarray((l - 1) * 2 * K, l * 2 * K) : new Float32Array(2 * K);
        let norm = 0;
        for (let n = 0; n < K; n++) {
          const k = FREQ_MAP[n] + 768;
          const dr = cr2[k] * pr[k] + ci2[k] * pim[k], di = ci2[k] * pr[k] - cr2[k] * pim[k];
          // q = ((1 - 2p) + j(1 - 2p')) / √2: a positive part is a 0
          out[n] = -dr; out[n + K] = -di; norm += Math.abs(dr) + Math.abs(di);
          const m = Math.hypot(dr, di); sig += m; noise += Math.abs(Math.abs(dr) - Math.abs(di));
        }
        norm = (2 * K) / (norm || 1); for (let i = 0; i < 2 * K; i++) out[i] *= norm;
        if (l > 3) msc.push(out);
      }
      [pr, cr2] = [cr2, pr]; [pim, ci2] = [ci2, pim];
      // after the swap, cr2/ci2 hold the older symbol, overwritten next time
    }
    this.onFrame({ fic, msc, cfoHz: this.cfo * 1000, snrDb: Math.round(20 * Math.log10(sig / (noise || 1e-9)) * 10) / 10 });
    this.shift(s0 + NSYM * TS - TS);   // keep the end: the next null follows
  }
}

// ---- transmit side, for tests -----------------------------------------------------------------------------------------
/** One frame of IQ (interleaved) from the FIC bits (9216) and MSC bits (72 × 3072, or random when omitted). */
export function dabFrame(ficBits: Uint8Array, mscBits?: Uint8Array[], seed = 1): Float32Array {
  const out = new Float32Array(2 * FRAME); let s = seed;
  const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s >>> 31; };
  let zr = Float32Array.from(PRS.re), zi = Float32Array.from(PRS.im);
  const re = new Float32Array(TU), im = new Float32Array(TU);
  for (let l = 1; l <= NSYM; l++) {
    if (l > 1) {
      const bits = l <= 4 ? ficBits.subarray((l - 2) * 2 * K, (l - 1) * 2 * K) : (mscBits?.[l - 5] ?? Uint8Array.from({ length: 2 * K }, rnd));
      const nr = new Float32Array(K + 1), ni = new Float32Array(K + 1);
      for (let n = 0; n < K; n++) {
        const k = FREQ_MAP[n] + 768, yr = (1 - 2 * bits[n]) / Math.SQRT2, yi = (1 - 2 * bits[n + K]) / Math.SQRT2;
        nr[k] = zr[k] * yr - zi[k] * yi; ni[k] = zr[k] * yi + zi[k] * yr;
      }
      zr = nr; zi = ni;
    }
    re.fill(0); im.fill(0);
    for (let k = -768; k <= 768; k++) if (k) { re[(k + TU) % TU] = zr[k + 768]; im[(k + TU) % TU] = -zi[k + 768]; }
    fft(re, im);   // conj → forward FFT → conj = inverse FFT (unscaled)
    const at = TNULL + (l - 1) * TS, g = 1 / Math.sqrt(K);
    for (let i = 0; i < TS; i++) { const j = (i - TG + TU) % TU; out[2 * (at + i)] = re[j] * g; out[2 * (at + i) + 1] = -im[j] * g; }
  }
  return out;
}
