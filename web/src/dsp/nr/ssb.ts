/**
 * FORK: the 5G NR SS/PBCH block (3GPP TS 38.211 7.4.2 PSS / SSS, 7.4.1.4 PBCH DM-RS, 7.4.3 the block's resource
 * grid: 4 OFDM symbols × 240 subcarriers), the sync raster (TS 38.104 5.4.3) and a receiver for a block of samples at
 * 256 × the subcarrier spacing (the SSB centred on the tuned frequency): PSS by FFT correlation over a few frequency
 * offsets, timing and offset refined, SSS → the PCI, the DM-RS → the SSB index (and half frame), the channel, PBCH
 * LLRs → bchDecode. Written from the spec; no code used. No DOM.
 */
import { fft } from '../../fft.js';
import { dft } from './dft.js';
import { gold } from '../cell/common.js';
import { bchDecode, pbchScrambling, type Mib } from './pbch.js';

export const NFFT = 256, CP = 18, SYM = NFFT + CP;
const mseq = (init: number[], taps: [number, number]) => { const x = [...init]; for (let i = 0; x.length < 127; i++) x.push((x[i + taps[0]] + x[i + taps[1]]) & 1); return x; };
const X_PSS = mseq([0, 1, 1, 0, 1, 1, 1], [4, 0]), X0 = mseq([1, 0, 0, 0, 0, 0, 0], [4, 0]), X1 = mseq([1, 0, 0, 0, 0, 0, 0], [1, 0]);
export const pss = (nid2: number) => Int8Array.from({ length: 127 }, (_, n) => 1 - 2 * X_PSS[(n + 43 * nid2) % 127]);
export function sss(pci: number): Int8Array {
  const n1 = Math.floor(pci / 3), n2 = pci % 3, m0 = 15 * Math.floor(n1 / 112) + 5 * n2, m1 = n1 % 112;
  return Int8Array.from({ length: 127 }, (_, n) => (1 - 2 * X0[(n + m0) % 127]) * (1 - 2 * X1[(n + m1) % 127]));
}
/** PBCH DM-RS (144 QPSK values) for the cell and ī_SSB (0–7). */
export function dmrs(pci: number, ibar: number): [Float32Array, Float32Array] {
  const c = gold(2048 * (ibar + 1) * (Math.floor(pci / 4) + 1) + 64 * (ibar + 1) + (pci % 4), 288), re = new Float32Array(144), im = new Float32Array(144);
  for (let m = 0; m < 144; m++) { re[m] = (1 - 2 * c[2 * m]) * Math.SQRT1_2; im[m] = (1 - 2 * c[2 * m + 1]) * Math.SQRT1_2; }
  return [re, im];
}
/** The PBCH's REs (symbol 1–3, subcarrier) in mapping order: DM-RS (144) and data (432). */
export function pbchRes(pci: number): { dm: [number, number][]; data: [number, number][] } {
  const v = pci % 4, dm: [number, number][] = [], data: [number, number][] = [];
  for (const l of [1, 2, 3]) for (let k = 0; k < 240; k++) {
    if (l === 2 && k >= 48 && k < 192) continue;
    ((k % 4) === v ? dm : data).push([l, k]);
  }
  return { dm, data };
}
/** Subcarrier k of the SSB (0–239) → FFT bin, the SSB centred (k = 120 at DC). */
export const bin = (k: number) => (k - 120 + NFFT) % NFFT;

// ---- the sync raster ------------------------------------------------------------------------------------------------------
/** GSCN → SS_REF (Hz). */
export function gscnHz(g: number): number {
  if (g >= 7499) return 3_000_000_000 + (g - 7499) * 1_440_000;
  const N = Math.round(g / 3), M = 2 * (g - 3 * N) + 3;
  return N * 1_200_000 + M * 50_000;
}
export function hzGscn(f: number): number {
  if (f >= 3_000_000_000) return 7499 + Math.round((f - 3e9) / 1.44e6);
  const N = Math.round(f / 1.2e6), M = Math.round((f - N * 1.2e6) / 50e3);
  return 3 * N + (Math.max(1, Math.min(5, M)) - 3) / 2;
}
export interface NrBand { id: string; lo: number; hi: number; scs: 15 | 30; tdd: boolean }
export const NR_BANDS: NrBand[] = [
  { id: 'n71', lo: 617e6, hi: 652e6, scs: 15, tdd: false }, { id: 'n28', lo: 758e6, hi: 803e6, scs: 15, tdd: false },
  { id: 'n20', lo: 791e6, hi: 821e6, scs: 15, tdd: false }, { id: 'n5', lo: 869e6, hi: 894e6, scs: 15, tdd: false },
  { id: 'n8', lo: 925e6, hi: 960e6, scs: 15, tdd: false }, { id: 'n3', lo: 1805e6, hi: 1880e6, scs: 15, tdd: false },
  { id: 'n2/n25', lo: 1930e6, hi: 1995e6, scs: 15, tdd: false }, { id: 'n1', lo: 2110e6, hi: 2170e6, scs: 15, tdd: false },
  { id: 'n66', lo: 2110e6, hi: 2200e6, scs: 15, tdd: false }, { id: 'n40', lo: 2300e6, hi: 2400e6, scs: 30, tdd: true },
  { id: 'n41', lo: 2496e6, hi: 2690e6, scs: 30, tdd: true }, { id: 'n7', lo: 2620e6, hi: 2690e6, scs: 15, tdd: false },
  { id: 'n78', lo: 3300e6, hi: 3800e6, scs: 30, tdd: true }, { id: 'n77', lo: 3300e6, hi: 4200e6, scs: 30, tdd: true },
  { id: 'n79', lo: 4400e6, hi: 5000e6, scs: 30, tdd: true },
];
/** The GSCNs whose block (240 subcarriers) fits in the band. */
export function bandGscns(b: NrBand): number[] {
  const half = 120 * b.scs * 1e3, out: number[] = [];
  for (let g = hzGscn(b.lo + half) - 1; g <= hzGscn(b.hi - half) + 1; g++) { const f = gscnHz(g); if (f - half >= b.lo && f + half <= b.hi) out.push(g); }
  return out;
}
/** L_max (38.213 4.1): 4 at or below 3 GHz (2.4 GHz for unpaired spectrum), else 8. */
export const lmaxFor = (hz: number, tdd: boolean) => hz <= (tdd ? 2.4e9 : 3e9) ? 4 : 8;

// ---- the receiver -------------------------------------------------------------------------------------------------------
export interface SsbHit { pci: number; ssbIndex: number; hrf: number; mib: Mib; pos: number; cfoHz: number; snrDb: number; pssScore: number; lmax: number }
const BLK = 4096, HALFN = 128;
/** The PSS of [nid2] as 128 time samples at half rate (its 127 subcarriers centred), spectrum conjugated for correlation. */
const replicas = [0, 1, 2].map(nid2 => {
  const d = pss(nid2), re = new Float32Array(HALFN), im = new Float32Array(HALFN);
  for (let n = 0; n < 127; n++) re[(n - 64 + HALFN) % HALFN] = d[n];
  // to time (inverse FFT by conjugation), then the correlation filter's spectrum on BLK
  for (let i = 0; i < HALFN; i++) im[i] = -im[i];
  fft(re, im); for (let i = 0; i < HALFN; i++) im[i] = -im[i];
  const fr = new Float32Array(BLK), fi = new Float32Array(BLK); let e = 0;
  for (let i = 0; i < HALFN; i++) { fr[i] = re[i]; fi[i] = im[i]; e += re[i] * re[i] + im[i] * im[i]; }
  fft(fr, fi);
  return { fr, fi, e, td: [re, im] as [Float32Array, Float32Array] };
});

export class SsbRx {
  /** Frequency offsets tried by the PSS search (Hz). */
  cfoHyp: number[] = [0];
  constructor(public scsKhz: 15 | 30, public lmax: number) {}
  get fs(): number { return this.scsKhz * 1e3 * NFFT; }
  /** Every block decoded in [xr, xi] (complex samples at fs). */
  search(xr: Float32Array, xi: Float32Array): SsbHit[] {
    const n = xr.length, h = n >> 1, dr = new Float32Array(h), di = new Float32Array(h);
    // halve the rate (a short half-band FIR), the PSS (127 subcarriers of 256) fits
    const T = [-0.0328, 0, 0.2826, 0.5, 0.2826, 0, -0.0328];
    for (let i = 0; i < h; i++) { let a = 0, b = 0; for (let t = 0; t < 7; t++) { const j = 2 * i + t - 3; if (j >= 0 && j < n) { a += T[t] * xr[j]; b += T[t] * xi[j]; } } dr[i] = a; di[i] = b; }
    const cum = new Float64Array(h + 1); for (let i = 0; i < h; i++) cum[i + 1] = cum[i] + dr[i] * dr[i] + di[i] * di[i];
    const peaks: { pos: number; nid2: number; cfo: number; score: number }[] = [];
    const binHz = this.fs / 2 / BLK, br = new Float32Array(BLK), bi = new Float32Array(BLK), cr = new Float32Array(BLK), ci = new Float32Array(BLK);
    for (let s = 0; s + HALFN < h; s += BLK - HALFN) {
      br.fill(0); bi.fill(0); for (let i = 0; i < BLK && s + i < h; i++) { br[i] = dr[s + i]; bi[i] = di[s + i]; }
      fft(br, bi);
      for (const cfo of this.cfoHyp) {
        const sh = Math.round(cfo / binHz);   // the signal's offset: its spectrum is [sh] bins up
        for (const [nid2, r] of replicas.entries()) {
          // correlation c[t] = Σ x[t+i] p*[i]: X(f)·conj(P(f − sh)), back by inverse FFT
          for (let f = 0; f < BLK; f++) { const g = (f - sh + BLK) % BLK, pr = r.fr[g], pi = -r.fi[g]; cr[f] = br[f] * pr - bi[f] * pi; ci[f] = -(br[f] * pi + bi[f] * pr); }
          fft(cr, ci);
          for (let t = 0; t < BLK - HALFN && s + t + HALFN <= h; t++) {
            const m = (cr[t] * cr[t] + ci[t] * ci[t]) / (BLK * BLK) / (r.e * (cum[s + t + HALFN] - cum[s + t]) + 1e-9);
            if (m > 0.12) peaks.push({ pos: s + t, nid2, cfo, score: m });
          }
        }
      }
    }
    // the strongest per neighbourhood
    peaks.sort((a, b) => b.score - a.score);
    const picked: typeof peaks = [];
    for (const p of peaks) { if (picked.length >= 16) break; if (!picked.some(q => Math.abs(q.pos - p.pos) < 64)) picked.push(p); }
    const hits: SsbHit[] = [];
    for (const p of picked) { const hit = this.block(xr, xi, 2 * p.pos, p.nid2, p.cfo, p.score); if (hit) hits.push(hit); }
    return hits;
  }
  /**
   * One block whose PSS starts near sample [at]. [o]: another FFT size (a wider capture: fs = nfft × the SCS) and the
   * block's centre [shiftHz] off the capture's centre (not a whole number of bins when k_SSB is odd at 30 kHz).
   */
  block(xr: Float32Array, xi: Float32Array, at: number, nid2: number, cfoHz: number, score: number, o: { nfft?: number; shiftHz?: number; fs?: number } = {}): SsbHit | null {
    const N = o.nfft ?? NFFT, SYMN = N + (144 * N) / 2048, shift = o.shiftHz ?? 0, binN = (k: number) => (k - 120 + N) % N;
    if (at < 8 * N / NFFT || at + 4 * SYMN + 8 * N / NFFT > xr.length) return null;
    const fs = o.fs ?? this.fs, ref = pss(nid2);
    cfoHz += shift;
    // timing ±4 samples and the fine offset from the PSS symbol's two halves (frequency domain correlation → time)
    const sym = (start: number, cfo: number): [Float32Array, Float32Array] => {
      const re = new Float32Array(N), im = new Float32Array(N), w = -2 * Math.PI * cfo / fs;
      for (let i = 0; i < N; i++) { const c = Math.cos(w * (start + i)), s = Math.sin(w * (start + i)), a = xr[start + i], b = xi[start + i]; re[i] = a * c - b * s; im[i] = a * s + b * c; }
      dft(re, im); return [re, im];
    };
    // the fine offset: PSS correlation in time, first half against second half
    const [tr, ti] = (() => { const r = new Float32Array(N), i = new Float32Array(N); for (let n = 0; n < 127; n++) r[binN(56 + n)] = ref[n]; dft(r, i); for (let q = 0; q < N; q++) { r[q] /= N; i[q] /= N; } r.reverse(); i.reverse(); const r2 = new Float32Array(N), i2 = new Float32Array(N); for (let q = 0; q < N; q++) { r2[q] = r[(q + N - 1) % N]; i2[q] = i[(q + N - 1) % N]; } return [r2, i2]; })();
    const w0 = -2 * Math.PI * cfoHz / fs;
    const corr = (t: number, from: number, to: number) => { let a = 0, b = 0; for (let i = from; i < to; i++) { const c = Math.cos(w0 * (t + i)), s = Math.sin(w0 * (t + i)), yr = xr[t + i] * c - xi[t + i] * s, yi = xr[t + i] * s + xi[t + i] * c; a += yr * tr[i] + yi * ti[i]; b += yi * tr[i] - yr * ti[i]; } return [a, b]; };
    // the timing: the full-rate correlation's peak within ±6 samples (the PSS's autocorrelation is narrow)
    let best = -1, bt = 0;
    const dw = Math.ceil(6 * N / NFFT);
    for (let d = -dw; d <= dw; d++) { const [a, b] = corr(at + d, 0, N); if (a * a + b * b > best) { best = a * a + b * b; bt = d; } }
    const t0 = at + bt;
    const half = (from: number, to: number) => { let a = 0, b = 0; for (let i = from; i < to; i++) { const c = Math.cos(w0 * (t0 + i)), s = Math.sin(w0 * (t0 + i)), yr = xr[t0 + i] * c - xi[t0 + i] * s, yi = xr[t0 + i] * s + xi[t0 + i] * c; a += yr * tr[i] + yi * ti[i]; b += yi * tr[i] - yr * ti[i]; } return [a, b]; };
    const [a1, b1] = half(0, N / 2), [a2, b2] = half(N / 2, N);
    const cfo = cfoHz + Math.atan2(b2 * a1 - a2 * b1, a2 * a1 + b2 * b1) / (2 * Math.PI * (N / 2) / fs);
    // the four symbols, 3 samples into the cyclic prefix
    const back = Math.round(3 * N / NFFT), g = [0, 1, 2, 3].map(l => sym(t0 + l * SYMN - back, cfo));
    if (!shift) for (const [re, im] of g) { re[0] = 0; im[0] = 0; }   // the DC subcarrier (a radio's DC spike)
    // the window starts [back] samples early: undo that turn along the subcarriers
    const Y = (l: number, k: number): [number, number] => { const q = binN(k), a = 2 * Math.PI * (k - 120) * back / N, c = Math.cos(a), s = Math.sin(a), x = g[l][0][q], y = g[l][1][q]; return [x * c - y * s, x * s + y * c]; };
    // the channel on the PSS's subcarriers, then the SSS: 336 hypotheses for N_ID1
    const H: [number, number][] = []; for (let n = 0; n < 127; n++) { const [a, b] = Y(0, 56 + n); H.push([a * ref[n], b * ref[n]]); }
    let bestS = -1, nid1 = 0;
    for (let c = 0; c < 336; c++) {
      const d = sss(3 * c + nid2); let a = 0, b = 0;
      for (let n = 0; n < 127; n++) { const [yr, yi] = Y(2, 56 + n), [hr, hi] = H[n]; a += (yr * hr + yi * hi) * d[n]; b += (yi * hr - yr * hi) * d[n]; }
      const m = a * a + b * b; if (m > bestS) { bestS = m; nid1 = c; }
    }
    const pci = 3 * nid1 + nid2, { dm, data } = pbchRes(pci);
    // the DM-RS: ī_SSB 0–7, scored non-coherently over groups of four
    let bestD = -1, ibar = 0;
    for (let i = 0; i < 8; i++) {
      const [rr, ri] = dmrs(pci, i); let m = 0;
      for (let gq = 0; gq < 144; gq += 4) { let a = 0, b = 0; for (let j = gq; j < gq + 4; j++) { const [yr, yi] = Y(dm[j][0], dm[j][1]); a += yr * rr[j] + yi * ri[j]; b += yi * rr[j] - yr * ri[j]; } m += a * a + b * b; }
      if (m > bestD) { bestD = m; ibar = i; }
    }
    // the channel per symbol at the DM-RS, smoothed over three, interpolated in between
    const [rr, ri] = dmrs(pci, ibar), est = new Map<number, [number, number][]>();
    const ls: [number, number, number, number][] = dm.map(([l, k], j) => { const [yr, yi] = Y(l, k); return [l, k, yr * rr[j] + yi * ri[j], yi * rr[j] - yr * ri[j]]; });
    let noise = 0, sig = 0;
    for (const l of [1, 2, 3]) {
      const pts = ls.filter(p => p[0] === l), sm = pts.map((p, i) => { let a = 0, b = 0, c = 0; for (let j = Math.max(0, i - 1); j <= Math.min(pts.length - 1, i + 1); j++) { if (Math.abs(pts[j][1] - p[1]) > 8) continue; a += pts[j][2]; b += pts[j][3]; c++; } return [p[1], a / c, b / c] as [number, number, number]; });
      pts.forEach((p, i) => { noise += (p[2] - sm[i][1]) ** 2 + (p[3] - sm[i][2]) ** 2; sig += sm[i][1] ** 2 + sm[i][2] ** 2; });
      const row: [number, number][] = [];
      for (let k = 0; k < 240; k++) {
        let lo = sm[0], hi = sm[sm.length - 1];
        for (const s of sm) { if (s[0] <= k && Math.abs(k - s[0]) <= 8) lo = s; if (s[0] >= k && Math.abs(s[0] - k) <= 8) { hi = s; break; } }
        if (Math.abs(lo[0] - k) > 8) lo = hi; if (Math.abs(hi[0] - k) > 8) hi = lo;
        const t = hi[0] === lo[0] ? 0 : (k - lo[0]) / (hi[0] - lo[0]);
        row.push([lo[1] + t * (hi[1] - lo[1]), lo[2] + t * (hi[2] - lo[2])]);
      }
      est.set(l, row);
    }
    const nv = Math.max(noise / ls.length * 1.5, 1e-9), snrDb = 10 * Math.log10(sig / ls.length / nv);
    const llr = new Float32Array(864);
    data.forEach(([l, k], j) => { const [yr, yi] = Y(l, k), [hr, hi] = est.get(l)![k]; llr[2 * j] = 2 * Math.SQRT2 * (yr * hr + yi * hi) / nv; llr[2 * j + 1] = 2 * Math.SQRT2 * (yi * hr - yr * hi) / nv; });
    for (const lmax of [this.lmax, this.lmax === 4 ? 8 : 4]) {
      const ssbIndex = lmax === 4 ? ibar & 3 : ibar, c = pbchScrambling(pci, lmax, ssbIndex), l2 = Float32Array.from(llr, (v, i) => (c[i] ? -v : v));
      const mib = bchDecode(l2, lmax, pci);
      if (mib && (lmax !== 4 || mib.hrf === ibar >> 2)) return { pci, ssbIndex, hrf: mib.hrf, mib, pos: t0, cfoHz: Math.round(cfo - shift), snrDb: Math.round(snrDb * 10) / 10, pssScore: Math.round(score * 100) / 100, lmax };
    }
    return null;
  }
}
