/**
 * FORK: Wi-Fi HaLow (IEEE 802.11ah, the S1G PHY of IEEE Std 802.11-2024 Clause 23) receiver for one 2 MHz window at
 * 2 MS/s: the S1G_SHORT 2 MHz PPDU (64-point FFT) on the whole window, and the S1G_1M PPDU (32-point FFT) on each of
 * its two 1 MHz halves. Single stream, BCC, fixed pilots, MCS 0–9 and 1 MHz MCS 10 (the two-fold repetition):
 * what beacons and most management frames use. LDPC, STBC, traveling pilots and more than one stream are reported
 * from the SIG field without their payload. Written from the standard itself (23.3.4–23.3.9): no code ported.
 *
 * Timing: the STF's 8 µs period (Schmidl-Cox at lag N/4, coarse CFO), then the LTF1 symbols by cross-correlation (fine
 * timing, fine CFO from their repetition, the channel), then the SIG (CRC-4), then the Data field (pilot phase
 * tracking per symbol, soft demapping weighted by the channel, the deinterleaver, depuncturing, the K=7 Viterbi and
 * the descrambler seeded from SERVICE).
 */
import { viterbi, scramblerSeq, POLARITY, LTF_F } from '../wlan/ofdm.js';
import { fcsOk } from '../wlan/mac.js';
import { fft } from '../../fft.js';

// ---- the two bandwidths -----------------------------------------------------------------------------------------
export interface Bw {
  mhz: 1 | 2; n: number; cp: number;
  /** data subcarriers in order (d0 on the lowest), pilots, and the SIG's data subcarriers (2 MHz: the legacy 48) */
  dataK: number[]; pilotK: number[]; sigK: number[]; sigPilotK: number[];
  /** the LTF on every used subcarrier, by subcarrier index + n/2 */
  ltf: Float32Array; used: number[]; ncol: number;
}
const range = (a: number, b: number, skip: number[]) => { const o: number[] = []; for (let k = a; k <= b; k++) if (!skip.includes(k)) o.push(k); return o; };
// 23.3.8.3.4: LTF_{-16..15} for 1 MHz
const LTF1M = [0, 0, 0, 1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1, 1, 0, -1, -1, -1, 1, -1, -1, -1, 1, -1, 1, 1, 1, -1, 0, 0];
export const BW1: Bw = (() => {
  const ltf = Float32Array.from(LTF1M);
  return { mhz: 1, n: 32, cp: 8, dataK: range(-13, 13, [0, -7, 7]), pilotK: [-7, 7], sigK: range(-13, 13, [0, -7, 7]), sigPilotK: [-7, 7], ltf, used: range(-13, 13, [0]), ncol: 8 };
})();
export const BW2: Bw = (() => {
  // (21-36): {1, 1, L-LTF(-26..26), -1, -1}
  const ltf = new Float32Array(64);
  for (let k = -26; k <= 26; k++) ltf[k + 32] = LTF_F[(k + 64) % 64];
  ltf[-28 + 32] = 1; ltf[-27 + 32] = 1; ltf[27 + 32] = -1; ltf[28 + 32] = -1;
  return { mhz: 2, n: 64, cp: 16, dataK: range(-28, 28, [0, -21, -7, 7, 21]), pilotK: [-21, -7, 7, 21], sigK: range(-26, 26, [0, -21, -7, 7, 21]), sigPilotK: [-21, -7, 7, 21], ltf, used: range(-28, 28, [0]), ncol: 13 };
})();

/** MCS (NSS 1) → [bits per subcarrier, puncturing: 0 = 1/2, 1 = 2/3, 2 = 3/4, 3 = 5/6]; 10 is 1 MHz BPSK 1/2 repeated. */
export const MCS: [number, number][] = [[1, 0], [2, 0], [2, 2], [4, 0], [4, 2], [6, 1], [6, 2], [6, 3], [8, 2], [8, 3], [1, 0]];
const RATE: [number, number][] = [[1, 2], [2, 3], [3, 4], [5, 6]];
/** The puncturing patterns over the A0 B0 A1 B1 … stream (1 = sent). */
export const KEEP = [[1, 1], [1, 1, 1, 0], [1, 1, 1, 0, 0, 1], [1, 1, 1, 0, 0, 1, 1, 0, 0, 1]];
/** 23.3.9.5: the second copy of an MCS 10 symbol's 12 coded bits is XORed with this. */
export const REP_S = [1, 0, 0, 0, 0, 1, 0, 1, 0, 1, 1, 1];

export function rates(bw: Bw, mcs: number): { nbpsc: number; ncbps: number; ndbps: number; punct: number } {
  const [nbpsc, punct] = MCS[mcs], ncbps = bw.dataK.length * nbpsc, [a, b] = RATE[punct];
  return { nbpsc, ncbps, ndbps: mcs === 10 ? 6 : ncbps * a / b, punct };
}
/** Data symbols of an S1G SU PPDU with BCC, no STBC (23.4.3): SERVICE 8 bits, 6 tail bits. */
export const nSym = (bw: Bw, mcs: number, len: number) => Math.ceil((8 * len + 8 + 6) / rates(bw, mcs).ndbps);

const permCache = new Map<string, Int32Array>();
/** The BCC interleaver (17.3.5.7 with S1G's columns): perm[k] = where coded bit k sits in the symbol. */
export function interleaver(ncbps: number, nbpsc: number, ncol: number): Int32Array {
  const key = `${ncbps}/${nbpsc}/${ncol}`; let p = permCache.get(key); if (p) return p;
  p = new Int32Array(ncbps); const nrow = ncbps / ncol, s = Math.max(nbpsc >> 1, 1);
  for (let k = 0; k < ncbps; k++) { const i = nrow * (k % ncol) + Math.floor(k / ncol); p[k] = s * Math.floor(i / s) + (i + ncbps - Math.floor(ncol * i / ncbps)) % s; }
  permCache.set(key, p); return p;
}

/** 23.3.8.2.2.6: the 4-bit CRC over the SIG bits (MSB first, as transmitted: c3 c2 c1 c0). */
export function sigCrc(bits: ArrayLike<number>, n: number): number {
  let r = 0xF;
  for (let i = 0; i < n; i++) { const fb = ((r >> 3) & 1) ^ bits[i]; r = ((r << 1) & 0xF) ^ (fb ? 0x3 : 0); }
  return ~r & 0xF;
}

/** Soft bits (positive = 1) of one subcarrier's constellation point, Gray coded per axis as 17.3.5.8 / 21.3.10.9. */
function demap(i: number, q: number, nbpsc: number, w: number, out: Float32Array, at: number): void {
  if (nbpsc === 1) { out[at] = i * w; return; }
  const m = nbpsc >> 1, sc = [0, Math.SQRT2, 3.1622776601683795, 6.48074069840786, 13.038404810405298][m];
  for (let ax = 0; ax < 2; ax++) {
    const a = (ax ? q : i) * sc, o = at + ax * m;
    out[o] = a * w;
    if (m >= 2) out[o + 1] = (2 ** (m - 1) - Math.abs(a)) * w;
    if (m >= 3) out[o + 2] = (2 ** (m - 2) - Math.abs(Math.abs(a) - 2 ** (m - 1))) * w;
    if (m >= 4) out[o + 3] = (2 - Math.abs(Math.abs(Math.abs(a) - 8) - 4)) * w;
  }
}

// ---- the PPDU as decoded ------------------------------------------------------------------------------------------
export interface S1gSig {
  format: 'S1G_1M' | 'S1G_SHORT'; mcs: number; len: number; aggregation: boolean; nsts: number; sgi: boolean; ldpc: boolean;
  stbc: boolean; travelingPilots: boolean; ndp: boolean; responseInd: number;
  /** S1G_SHORT only */
  bw?: number; uplink?: boolean; id?: number;
}
export interface S1gPpdu {
  bw: 1 | 2; /** MHz from the window's center */ offsetMhz: number; at: number; sig: S1gSig; snrDb: number; cfoHz: number;
  /** the PSDU (FCS included) when the Data field was decoded; fcsOk tells whether it checks */
  psdu?: Uint8Array; fcsOk?: boolean; why?: string;
}

// ---- the receiver for one bandwidth at fs = mhz MS/s ------------------------------------------------------------------
const MAX_BUF = 1 << 17;
export class S1gRx {
  onPpdu: (p: S1gPpdu) => void = () => {};
  /** PPDUs seen (any SIG that checks) and decoded with a good FCS */
  readonly st = { sig: 0, ok: 0, bad: 0 };
  private re = new Float32Array(MAX_BUF); private im = new Float32Array(MAX_BUF);
  private n = 0;          // samples held
  private pos = 0;        // next sample to examine for a preamble
  private base = 0;       // absolute index of re[0]
  private readonly L: number; private readonly W: number;
  private readonly tRe: Float32Array; private readonly tIm: Float32Array;   // the LTF symbol in time
  private readonly fs: number;
  constructor(readonly bw: Bw, readonly offsetMhz = 0) {
    this.fs = bw.mhz * 1e6; this.L = bw.n / 4; this.W = bw.n;
    // the LTF's time-domain symbol, for the cross-correlation
    const re = new Float32Array(bw.n), im = new Float32Array(bw.n);
    for (const k of bw.used) re[(k + bw.n) % bw.n] = bw.ltf[k + bw.n / 2];
    for (let i = 0; i < bw.n; i++) im[i] = -im[i];
    fft(re, im); this.tRe = re; this.tIm = Float32Array.from(im, v => -v);
  }

  push(re: Float32Array, im: Float32Array, len = re.length): void {
    for (let i = 0; i < len; i++) {
      if (this.n >= MAX_BUF) this.compact(true);
      this.re[this.n] = re[i]; this.im[this.n] = im[i]; this.n++;
    }
    this.scan();
  }

  private compact(force = false): void {
    // keep from a little before pos (a preamble may straddle it)
    const keep = Math.max(0, this.pos - 2 * this.bw.n);
    if (!force && keep < MAX_BUF / 2) return;
    const drop = force && keep === 0 ? MAX_BUF / 2 : keep;
    this.re.copyWithin(0, drop, this.n); this.im.copyWithin(0, drop, this.n);
    this.n -= drop; this.pos = Math.max(0, this.pos - drop); this.base += drop;
  }

  /** The preamble search: the STF's period-L autocorrelation over W samples, normalized. */
  private scan(): void {
    const { L, W } = this, re = this.re, im = this.im, bw = this.bw;
    const stfLen = 160, need = stfLen + 160 + (bw.mhz === 1 ? 240 : 160) + 4 * bw.n;   // STF, LTF1, SIG, a margin
    while (this.pos + need < this.n) {
      // running sums at pos
      let cr = 0, ci = 0, p = 0;
      const s0 = this.pos;
      for (let i = 0; i < W; i++) { const a = s0 + i, b = a + L; cr += re[a] * re[b] + im[a] * im[b]; ci += im[a] * re[b] - re[a] * im[b]; p += re[b] * re[b] + im[b] * im[b]; }
      let i = s0, run = 0, sumR = 0, sumI = 0, found = -1;
      const lim = this.n - need;
      for (; i < lim; i++) {
        const m = (cr * cr + ci * ci) / (p * p + 1e-12);
        if (m > 0.3 && p > 1e-6 * W) {
          run++; sumR += cr; sumI += ci;
          // an STF's plateau is 160 - W - L samples; a carrier (periodic at every lag) holds it for good
          if (run > stfLen) { found = -2; }
          else if (run >= stfLen / 2 - W / 2 && found === -1) found = i - run + 1;
        } else {
          if (found >= 0) break;
          run = 0; sumR = 0; sumI = 0; found = -1;
        }
        const a = i, b = i + L, a2 = i + W, b2 = a2 + L;
        cr += re[a2] * re[b2] + im[a2] * im[b2] - (re[a] * re[b] + im[a] * im[b]);
        ci += im[a2] * re[b2] - re[a2] * im[b2] - (im[a] * re[b] - re[a] * im[b]);
        p += re[b2] * re[b2] + im[b2] * im[b2] - (re[b] * re[b] + im[b] * im[b]);
      }
      if (found < 0 || i >= lim) {
        // nothing, a carrier still going, or a plateau not yet over: come back with more samples
        this.pos = found >= 0 ? Math.max(this.pos, found - 1) : run > 0 && found !== -2 ? i - run : i; this.compact(); return;
      }
      // a continuous carrier is periodic at every lag: an STF is 160 samples long and then stops
      const coarse = -Math.atan2(sumI, sumR) / (2 * Math.PI * L);   // cycles per sample
      const r = this.tryPpdu(found, coarse);
      if (r === 'wait') return;
      this.pos = r === 'none' ? found + bw.n : r;
    }
    this.compact();
  }

  /** The symbol at `at` (its FFT window's first sample), derotated by `cfo` cycles/sample: Y[k + n/2]. */
  private sym(at: number, cfo: number, oRe: Float32Array, oIm: Float32Array): void {
    const N = this.bw.n, re = new Float32Array(N), im = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const ph = -2 * Math.PI * cfo * (at + i), c = Math.cos(ph), s = Math.sin(ph), x = this.re[at + i], y = this.im[at + i];
      re[i] = x * c - y * s; im[i] = x * s + y * c;
    }
    fft(re, im);
    for (let k = -N / 2; k < N / 2; k++) { oRe[k + N / 2] = re[(k + N) % N]; oIm[k + N / 2] = im[(k + N) % N]; }
  }

  // the LTF search region, derotated once per candidate
  private gRe = new Float32Array(0); private gIm = new Float32Array(0); private g0 = 0; private tE = 0;
  private derotate(from: number, len: number, cfo: number): void {
    if (this.gRe.length < len) { this.gRe = new Float32Array(len); this.gIm = new Float32Array(len); }
    const w = -2 * Math.PI * cfo; let c = Math.cos(w * from), s = Math.sin(w * from); const dc = Math.cos(w), ds = Math.sin(w);
    for (let i = 0; i < len; i++) {
      const x = this.re[from + i], y = this.im[from + i]; this.gRe[i] = x * c - y * s; this.gIm[i] = x * s + y * c;
      const nc = c * dc - s * ds; s = c * ds + s * dc; c = nc;
    }
    this.g0 = from;
    if (!this.tE) for (let i = 0; i < this.bw.n; i++) this.tE += this.tRe[i] ** 2 + this.tIm[i] ** 2;
  }
  /** Normalized cross-correlation with the LTF symbol at d, in the derotated region. */
  private ltfCorr(d: number): number {
    const N = this.bw.n, gr = this.gRe, gi = this.gIm, tr = this.tRe, ti = this.tIm; let cr = 0, ci = 0, e = 0;
    for (let i = 0, j = d - this.g0; i < N; i++, j++) { const x = gr[j], y = gi[j]; cr += x * tr[i] + y * ti[i]; ci += y * tr[i] - x * ti[i]; e += x * x + y * y; }
    return (cr * cr + ci * ci) / (e * this.tE + 1e-12);
  }

  /** From an STF found at `stf`: the LTF, the SIG, the Data field. Returns where to look next, 'none', or 'wait'. */
  private tryPpdu(stf: number, coarse: number): number | 'none' | 'wait' {
    const bw = this.bw, N = bw.n, one = bw.mhz === 1;
    // LTF1's symbols relative to the first (d): 1 MHz d, d+32, d+72, d+112; 2 MHz d, d+64. d ≈ stf + 160 + N/2.
    const offs = one ? [0, 32, 72, 112] : [0, 64];
    let best = 0, d = -1;
    const t0 = stf + 160 + N / 2 - 3 * N / 4, t1 = stf + 160 + N / 2 + 3 * N / 4, last = offs[offs.length - 1];
    if (t1 + last + N + 2 > this.n) return 'wait';
    this.derotate(t0, t1 - t0 + last + N + 2, coarse);
    for (let t = t0; t <= t1; t++) {
      // a symbol's energy splits between two neighbouring lags when the timing falls between samples
      let c = 0; for (const o of offs) c += this.ltfCorr(t + o) + this.ltfCorr(t + o + 1);
      c /= offs.length; if (c > best) { best = c; d = t; }
    }
    if (d >= 0 && this.ltfCorr(d + 1) > this.ltfCorr(d)) d++;
    if (best < 0.5 || d < 0) return 'none';
    // back off into the guard interval a little; the channel estimate absorbs the phase ramp
    d -= N / 16;
    // fine CFO from the LTF repetition (lag N)
    let pr = 0, pi = 0;
    for (let i = 0; i < N; i++) {
      const a = d + i, b = a + N;
      pr += this.re[a] * this.re[b] + this.im[a] * this.im[b]; pi += this.re[a] * this.im[b] - this.im[a] * this.re[b];
    }
    // relative to the coarse estimate (the repetition alone is ambiguous beyond ±1/2N cycles per sample)
    let dph = Math.atan2(pi, pr) - 2 * Math.PI * coarse * N; dph -= 2 * Math.PI * Math.round(dph / (2 * Math.PI));
    const cfo = coarse + dph / (2 * Math.PI * N);
    // the channel from LTF1's symbols
    const Hr = new Float32Array(N), Hi = new Float32Array(N), yr = new Float32Array(N), yi = new Float32Array(N);
    for (const o of offs) { this.sym(d + o, cfo, yr, yi); for (const k of bw.used) { const j = k + N / 2, l = bw.ltf[j]; Hr[j] += yr[j] * l / offs.length; Hi[j] += yi[j] * l / offs.length; } }
    // noise from the LTF symbols' differences
    let sig = 0, noise = 0;
    if (offs.length >= 2) {
      const ar = new Float32Array(N), ai = new Float32Array(N); this.sym(d + offs[0], cfo, ar, ai); this.sym(d + offs[1], cfo, yr, yi);
      for (const k of bw.used) { const j = k + N / 2; noise += ((ar[j] - yr[j]) ** 2 + (ai[j] - yi[j]) ** 2) / 2; sig += Hr[j] ** 2 + Hi[j] ** 2; }
    }
    const nv = Math.max(noise / bw.used.length, 1e-9), snrDb = 10 * Math.log10(Math.max(sig / bw.used.length / nv, 1e-3));
    const sigAt = one ? d + 152 : d + 144, sigStep = one ? 40 : 80, nsig = one ? 6 : 2;
    if (sigAt + nsig * sigStep + N > this.n) return 'wait';
    // the SIG symbols: 1 MHz BPSK with MCS 10's repetition; 2 MHz QBPSK
    const sigK = bw.sigK, ncb = one ? 24 : 48, soft = new Float32Array(nsig * ncb);
    let onI = 0, onQ = 0;
    for (let s = 0; s < nsig; s++) {
      const cpe = this.track(sigAt + s * sigStep, cfo, Hr, Hi, bw.sigPilotK, one ? [1, 1] : [1, 1, 1, -1], POLARITY[s % 127], yr, yi);
      const perm = interleaver(ncb, 1, one ? 8 : 16), raw = new Float32Array(ncb);
      sigK.forEach((k, di) => {
        const j = k + N / 2, h2 = Hr[j] ** 2 + Hi[j] ** 2; if (h2 < 1e-12) return;
        // y / H rotated back by the common phase
        const er = (yr[j] * Hr[j] + yi[j] * Hi[j]) / h2, ei = (yi[j] * Hr[j] - yr[j] * Hi[j]) / h2;
        const xr = er * cpe[0] + ei * cpe[1], xi = ei * cpe[0] - er * cpe[1];
        onI += Math.abs(xr); onQ += Math.abs(xi);
        raw[di] = (one ? xr : xi) * h2 / nv;
      });
      for (let k = 0; k < ncb; k++) soft[s * ncb + k] = raw[perm[k]];
    }
    if (one ? onQ > onI : onI > onQ) return 'none';   // the other format's preamble
    let coded: Float32Array;
    if (one) {
      // undo the repetition: each symbol's 24 = 12 + 12 XOR s
      coded = new Float32Array(72);
      for (let s = 0; s < 6; s++) for (let k = 0; k < 12; k++) coded[s * 12 + k] = soft[s * 24 + k] + (REP_S[k] ? -1 : 1) * soft[s * 24 + 12 + k];
    } else coded = soft;
    const nb = coded.length / 2, la = new Float32Array(nb), lb = new Float32Array(nb);
    for (let i = 0; i < nb; i++) { la[i] = coded[2 * i]; lb[i] = coded[2 * i + 1]; }
    const b = viterbi(la, lb, nb);
    const sigx = one ? parseSig1M(b) : parseSigShort(b);
    if (!sigx) return 'none';
    const ppdu: S1gPpdu = { bw: bw.mhz, offsetMhz: this.offsetMhz, at: this.base + stf, sig: sigx, snrDb, cfoHz: cfo * this.fs };
    const dataAt = one ? d + 384 : d + 288;   // symbol 0's guard interval
    const mcsOk = sigx.mcs <= 9 || (one && sigx.mcs === 10);
    if (sigx.ndp) { ppdu.why = 'NDP'; this.st.sig++; this.onPpdu(ppdu); return dataAt; }
    if (!mcsOk || sigx.ldpc || sigx.stbc || sigx.nsts || sigx.travelingPilots || (!one && sigx.bw)) {
      ppdu.why = !mcsOk ? `MCS ${sigx.mcs}` : sigx.ldpc ? 'LDPC' : sigx.stbc ? 'STBC' : sigx.nsts ? `${sigx.nsts + 1} streams` : sigx.travelingPilots ? 'traveling pilots' : `${2 << sigx.bw!} MHz`;
      this.st.sig++; this.onPpdu(ppdu); return dataAt;
    }
    const { nbpsc, ncbps, ndbps, punct } = rates(bw, sigx.mcs);
    const ns = sigx.aggregation ? sigx.len : nSym(bw, sigx.mcs, sigx.len);
    if (ns > 4000) return 'none';
    const gi = (s: number) => (s === 0 || !sigx.sgi ? N / 4 : N / 8);
    let end = dataAt; for (let s = 0; s < ns; s++) end += N + gi(s);
    if (end + N > this.n) { if (end - stf > MAX_BUF - 4 * N) return 'none'; return 'wait'; }
    this.st.sig++;
    // the Data field
    const perm = interleaver(sigx.mcs === 10 ? 24 : ncbps, nbpsc, bw.ncol), all = new Float32Array(ns * (sigx.mcs === 10 ? 12 : ncbps));
    const sym = new Float32Array(ncbps), pil = one ? [1, 1] : [1, 1, 1, -1];
    let cp = dataAt;
    for (let s = 0; s < ns; s++) {
      const at = cp + gi(s); cp = at + N;
      // pilots: 1 MHz {ψ(n mod 2), ψ((n+1) mod 2)} = {1, 1}; 2 MHz {Ψ(n mod 4), …} rotating 1 1 1 -1; polarity p(n+6) / p(n+2)
      const pv = one ? pil : [0, 1, 2, 3].map(q => pil[(s + q) % 4]);
      const cpe = this.track(at, cfo, Hr, Hi, bw.pilotK, pv, POLARITY[(s + (one ? 6 : 2)) % 127], yr, yi);
      bw.dataK.forEach((k, di) => {
        const j = k + N / 2, h2 = Hr[j] ** 2 + Hi[j] ** 2;
        const er = h2 ? (yr[j] * Hr[j] + yi[j] * Hi[j]) / h2 : 0, ei = h2 ? (yi[j] * Hr[j] - yr[j] * Hi[j]) / h2 : 0;
        demap(er * cpe[0] + ei * cpe[1], ei * cpe[0] - er * cpe[1], nbpsc, h2 / nv, sym, di * nbpsc);
      });
      if (sigx.mcs === 10) {
        for (let k = 0; k < 12; k++) all[s * 12 + k] = sym[perm[k]] + (REP_S[k] ? -1 : 1) * sym[perm[12 + k]];
      } else for (let k = 0; k < ncbps; k++) all[s * ncbps + k] = sym[perm[k]];
    }
    // depuncture into the mother code's two streams, then Viterbi
    const nbits = ns * ndbps, keep = KEEP[punct], A = new Float32Array(nbits), B = new Float32Array(nbits);
    let j = 0;
    for (let i = 0; i < 2 * nbits; i++) { const v = keep[i % keep.length] ? (j < all.length ? all[j++] : 0) : 0; if (i & 1) B[i >> 1] = v; else A[i >> 1] = v; }
    const bits = viterbi(A, B, nbits);
    // descramble: SERVICE B0–B6 are zero, so the first seven received bits are the scrambler's own output
    const scr = scramblerSeq(scramblerState(bits), nbits);
    const plen = sigx.aggregation ? Math.floor((nbits - 8 - 6) / 8) : sigx.len;
    const psdu = new Uint8Array(plen);
    for (let i = 0; i < plen * 8; i++) psdu[i >> 3] |= (bits[8 + i] ^ scr[8 + i]) << (i & 7);
    ppdu.psdu = psdu; ppdu.fcsOk = !sigx.aggregation && plen >= 4 && fcsOk(psdu);
    if (sigx.aggregation) ppdu.why = 'A-MPDU';
    if (ppdu.fcsOk) this.st.ok++; else this.st.bad++;
    this.onPpdu(ppdu);
    return end;
  }

  /** One symbol (FFT window at `at`) into yr/yi; returns the common phase as [cos, sin] from the pilots. */
  private track(at: number, cfo: number, Hr: Float32Array, Hi: Float32Array, pk: number[], pv: number[], pol: number, yr: Float32Array, yi: Float32Array): [number, number] {
    this.sym(at, cfo, yr, yi);
    const N = this.bw.n; let cr = 0, ci = 0;
    pk.forEach((k, q) => {
      const j = k + N / 2, v = pv[q] * pol;
      // y · conj(H · v)
      cr += (yr[j] * Hr[j] + yi[j] * Hi[j]) * v; ci += (yi[j] * Hr[j] - yr[j] * Hi[j]) * v;
    });
    const m = Math.hypot(cr, ci) || 1;
    return [cr / m, ci / m];
  }
}

/** The scrambler state that emits b0..b6 next (17.3.5.5: the output is x7 ⊕ x4 of the state, which then shifts it in). */
export function scramblerState(b: ArrayLike<number>): number {
  // try all 127 seeds: cheap, and exact
  for (let s = 1; s < 128; s++) { const q = scramblerSeq(s, 7); let ok = true; for (let i = 0; i < 7 && ok; i++) ok = q[i] === b[i]; if (ok) return s; }
  return 0x7F;
}

const field = (b: ArrayLike<number>, at: number, n: number) => { let v = 0; for (let i = 0; i < n; i++) v |= b[at + i] << i; return v; };
/** Table 23-19: the 36 decoded bits of the 1 MHz SIG (B0 first); null when the CRC or the tail fails. */
export function parseSig1M(b: ArrayLike<number>): S1gSig | null {
  if (sigCrc(b, 26) !== field4(b, 26)) return null;
  for (let i = 30; i < 36; i++) if (b[i]) return null;
  return { format: 'S1G_1M', nsts: field(b, 0, 2), sgi: !!b[2], ldpc: !!b[3], stbc: !!b[5], mcs: field(b, 7, 4), aggregation: !!b[11], len: field(b, 12, 9), responseInd: field(b, 21, 2), travelingPilots: !!b[24], ndp: !!b[25] };
}
/** Table 23-12: the 48 decoded bits of the 2 MHz SIG (SIG-1 B0–B23, SIG-2 B0–B23). */
export function parseSigShort(b: ArrayLike<number>): S1gSig | null {
  if (sigCrc(b, 38) !== field4(b, 38)) return null;
  for (let i = 42; i < 48; i++) if (b[i]) return null;
  return { format: 'S1G_SHORT', stbc: !!b[1], uplink: !!b[2], bw: field(b, 3, 2), nsts: field(b, 5, 2), id: field(b, 7, 9), sgi: !!b[16], ldpc: !!b[17], mcs: field(b, 19, 4), aggregation: !!b[24], len: field(b, 25, 9), responseInd: field(b, 34, 2), travelingPilots: !!b[36], ndp: !!b[37] };
}
/** The CRC as sent, c3 first. */
const field4 = (b: ArrayLike<number>, at: number) => (b[at] << 3) | (b[at + 1] << 2) | (b[at + 2] << 1) | b[at + 3];

// ---- 2 MS/s → the three receivers ----------------------------------------------------------------------------------
/** A 2 MS/s complex stream to the 2 MHz receiver and, shifted ±0.5 MHz and halved to 1 MS/s, the two 1 MHz ones. */
export class HalowRx {
  readonly rx2 = new S1gRx(BW2, 0);
  readonly lo = new S1gRx(BW1, -0.5);
  readonly hi = new S1gRx(BW1, 0.5);
  private readonly taps: Float32Array;
  private hr = new Float32Array(0); private hi2 = new Float32Array(0); private ph = 0;
  constructor() {
    // a 49-tap lowpass at 0.5 MHz (fs 2 MHz), Blackman windowed: a 24-sample delay, whole at 1 MS/s
    const n = 49, t = new Float32Array(n); let s = 0;
    for (let i = 0; i < n; i++) { const x = i - (n - 1) / 2, w = 0.42 - 0.5 * Math.cos(2 * Math.PI * i / (n - 1)) + 0.08 * Math.cos(4 * Math.PI * i / (n - 1)); t[i] = (x === 0 ? 0.5 : Math.sin(Math.PI * 0.5 * x) / (Math.PI * x)) * w; s += t[i]; }
    for (let i = 0; i < n; i++) t[i] /= s;
    this.taps = t;
  }
  set onPpdu(f: (p: S1gPpdu) => void) { this.rx2.onPpdu = f; this.lo.onPpdu = f; this.hi.onPpdu = f; }
  /** Complex samples at 2 MS/s. */
  push(re: Float32Array, im: Float32Array, len = re.length): void {
    this.rx2.push(re, im, len);
    for (const [rx, sgn] of [[this.lo, 1], [this.hi, -1]] as const) {
      // shift the half to the middle (multiply by e^{±jπn/2}), filter, keep every other sample
      const T = this.taps, nt = T.length, prevR = sgn > 0 ? this.hr : this.hi2;
      const xr = new Float32Array(prevR.length / 2 + len), xi = new Float32Array(prevR.length / 2 + len);
      const pl = prevR.length / 2; xr.set(prevR.subarray(0, pl)); xi.set(prevR.subarray(pl));
      for (let i = 0; i < len; i++) {
        const k = (this.ph + i) & 3, c = [1, 0, -1, 0][k], s = sgn * [0, 1, 0, -1][k];
        xr[pl + i] = re[i] * c - im[i] * s; xi[pl + i] = re[i] * s + im[i] * c;
      }
      const outN = Math.max(0, Math.floor((xr.length - nt) / 2) + 1), or = new Float32Array(outN), oi = new Float32Array(outN);
      for (let o = 0; o < outN; o++) { let a = 0, b = 0; const at = 2 * o; for (let t = 0; t < nt; t++) { a += xr[at + t] * T[t]; b += xi[at + t] * T[t]; } or[o] = a; oi[o] = b; }
      const used = 2 * outN, rest = xr.length - used, keep = new Float32Array(2 * rest);
      keep.set(xr.subarray(used)); keep.set(xi.subarray(used), rest);
      if (sgn > 0) this.hr = keep; else this.hi2 = keep;
      rx.push(or, oi, outN);
    }
    this.ph = (this.ph + len) & 3;
  }
}
