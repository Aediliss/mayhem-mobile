/**
 * FORK: IEEE 802.11 legacy OFDM (802.11a / g, "non-HT"), receive only, at 20 MS/s: every rate from 6 to 54 Mbit/s.
 * Written from IEEE 802.11-2020 clause 17 (no code used): the short training field (ten 0.8 µs repeats) finds the packet
 * and the coarse frequency offset; the long training field (two 3.2 µs symbols) the timing, the fine offset and the
 * channel; the SIGNAL symbol (BPSK, rate 1/2) the rate and length; the DATA symbols (BPSK / QPSK / 16-QAM / 64-QAM, the
 * K=7 code 133/171 punctured to 2/3 or 3/4, the two-step interleaver, four pilots with their polarity sequence) give the
 * PSDU, descrambled (x^7 + x^4 + 1, seeded from the SERVICE field) and checked by its FCS (CRC-32).
 */
import { fft } from '../../fft.js';

export const OFDM_FS = 20_000_000;
/** Data subcarrier k (0..47) → subcarrier number −26..26. */
export const DATA_SC: number[] = [];
for (let s = -26; s <= 26; s++) if (s !== 0 && Math.abs(s) !== 7 && Math.abs(s) !== 21) DATA_SC.push(s);
export const PILOT_SC = [-21, -7, 7, 21], PILOT_VAL = [1, 1, 1, -1];
/** The long training sequence L(−26..26). */
export const LTF = [1, 1, -1, -1, 1, 1, -1, 1, -1, 1, 1, 1, 1, 1, 1, -1, -1, 1, 1, -1, 1, -1, 1, 1, 1, 1, 0, 1, -1, -1, 1, 1, -1, 1, -1, 1, -1, -1, -1, -1, -1, 1, 1, -1, -1, 1, -1, 1, -1, 1, 1, 1, 1];
/** Pilot polarity p0..p126: the scrambler's output from all ones, 0 → +1. */
export const POLARITY: number[] = (() => { let s = 0x7f; const out: number[] = []; for (let i = 0; i < 127; i++) { const b = ((s >> 6) ^ (s >> 3)) & 1; s = ((s << 1) | b) & 0x7f; out.push(b ? -1 : 1); } return out; })();

export interface Rate { mbps: number; bits: number; bpsc: number; cbps: number; dbps: number; punct: '1/2' | '2/3' | '3/4' }
/** RATE field (R1..R4 as sent, R1 first) → parameters. */
export const RATES: Record<number, Rate> = {
  0b1101: { mbps: 6, bits: 0b1101, bpsc: 1, cbps: 48, dbps: 24, punct: '1/2' }, 0b1111: { mbps: 9, bits: 0b1111, bpsc: 1, cbps: 48, dbps: 36, punct: '3/4' },
  0b0101: { mbps: 12, bits: 0b0101, bpsc: 2, cbps: 96, dbps: 48, punct: '1/2' }, 0b0111: { mbps: 18, bits: 0b0111, bpsc: 2, cbps: 96, dbps: 72, punct: '3/4' },
  0b1001: { mbps: 24, bits: 0b1001, bpsc: 4, cbps: 192, dbps: 96, punct: '1/2' }, 0b1011: { mbps: 36, bits: 0b1011, bpsc: 4, cbps: 192, dbps: 144, punct: '3/4' },
  0b0001: { mbps: 48, bits: 0b0001, bpsc: 6, cbps: 288, dbps: 192, punct: '2/3' }, 0b0011: { mbps: 54, bits: 0b0011, bpsc: 6, cbps: 288, dbps: 216, punct: '3/4' },
};
export const rateOf = (mbps: number): Rate => Object.values(RATES).find(r => r.mbps === mbps)!;

// ---- coding ---------------------------------------------------------------------------------------------------------------
const par = (x: number) => { x ^= x >> 4; x ^= x >> 2; x ^= x >> 1; return x & 1; };
/** The mother code: newest bit at bit 6, A = 133 (octal), B = 171. */
export function convEncode(bits: ArrayLike<number>): number[] {
  const out: number[] = []; let r = 0;
  for (let i = 0; i < bits.length; i++) { r = (r >> 1) | ((bits[i] & 1) << 6); out.push(par(r & 0o133), par(r & 0o171)); }
  return out;
}
/** Which of each (A, B) pair is sent, over the puncturing period. */
const KEEP: Record<Rate['punct'], number[][]> = { '1/2': [[1, 1]], '2/3': [[1, 1], [1, 0]], '3/4': [[1, 1], [1, 0], [0, 1]] };
export function puncture(c: number[], p: Rate['punct']): number[] {
  const k = KEEP[p], out: number[] = [];
  for (let i = 0; i < c.length / 2; i++) { const m = k[i % k.length]; if (m[0]) out.push(c[2 * i]); if (m[1]) out.push(c[2 * i + 1]); }
  return out;
}
/** Soft Viterbi over [n] input bits; [llr] as sent (punctured), positive = 1. */
export function viterbi(llr: ArrayLike<number>, n: number, p: Rate['punct']): Uint8Array {
  const k = KEEP[p], A = new Float32Array(n), B = new Float32Array(n);
  for (let i = 0, q = 0; i < n; i++) { const m = k[i % k.length]; if (m[0]) A[i] = llr[q++] ?? 0; if (m[1]) B[i] = llr[q++] ?? 0; }
  const NS = 64, prev = new Uint8Array(n * NS), oA = new Uint8Array(128), oB = new Uint8Array(128);
  for (let r = 0; r < 128; r++) { oA[r] = par(r & 0o133); oB[r] = par(r & 0o171); }
  let cur = new Float64Array(NS).fill(-1e30), nxt = new Float64Array(NS); cur[0] = 0;
  for (let t = 0; t < n; t++) {
    nxt.fill(-1e30); const a = A[t], b = B[t];
    for (let s = 0; s < NS; s++) {
      const m0 = cur[s]; if (m0 <= -1e29) continue;
      for (let bit = 0; bit < 2; bit++) {
        const r = s | (bit << 6), ns = r >> 1, m = m0 + (oA[r] ? a : -a) + (oB[r] ? b : -b);
        if (m > nxt[ns]) { nxt[ns] = m; prev[t * NS + ns] = s; }
      }
    }
    [cur, nxt] = [nxt, cur];
  }
  let s = 0, best = -Infinity; for (let i = 0; i < NS; i++) if (cur[i] > best) { best = cur[i]; s = i; }
  const out = new Uint8Array(n);
  for (let t = n - 1; t >= 0; t--) { out[t] = (s >> 5) & 1; s = prev[t * NS + s]; }
  return out;
}
/** Interleaver: coded bit k of a symbol goes to position j(k). */
const ilv = new Map<number, Int32Array>();
export function interleaveMap(cbps: number, bpsc: number): Int32Array {
  const key = cbps * 8 + bpsc; let t = ilv.get(key); if (t) return t;
  t = new Int32Array(cbps); const s = Math.max(bpsc / 2, 1);
  for (let k = 0; k < cbps; k++) { const i = (cbps / 16) * (k % 16) + Math.floor(k / 16); t[k] = s * Math.floor(i / s) + ((i + cbps - Math.floor(16 * i / cbps)) % s); }
  ilv.set(key, t); return t;
}
/** Gray levels per axis (bits b0.. of the axis → level), normalisation. */
const LEVELS: Record<number, number[]> = { 1: [-1, 1], 2: [-1, 1], 4: [-3, -1, 3, 1], 6: [-7, -5, -1, -3, 7, 5, 1, 3] };
const NORM: Record<number, number> = { 1: 1, 2: Math.SQRT1_2, 4: 1 / Math.sqrt(10), 6: 1 / Math.sqrt(42) };
/** One subcarrier's bits (bpsc of them) → complex point. */
export function mapPoint(bits: ArrayLike<number>, bpsc: number): [number, number] {
  if (bpsc === 1) return [bits[0] ? 1 : -1, 0];
  const h = bpsc / 2; let i = 0, q = 0;
  for (let b = 0; b < h; b++) { i = (i << 1) | bits[b]; q = (q << 1) | bits[h + b]; }
  return [LEVELS[bpsc][i] * NORM[bpsc], LEVELS[bpsc][q] * NORM[bpsc]];
}
/** Max-log soft bits (positive = 1) of an equalized point, scaled by [w]. */
function demap(re: number, im: number, bpsc: number, w: number, out: number[]): void {
  if (bpsc === 1) { out.push(re * w); return; }
  const h = bpsc / 2, L = LEVELS[bpsc], n = NORM[bpsc];
  for (const v of [re, im]) for (let b = 0; b < h; b++) {
    let d0 = Infinity, d1 = Infinity;
    for (let idx = 0; idx < L.length; idx++) { const e = (v - L[idx] * n) ** 2; if ((idx >> (h - 1 - b)) & 1) { if (e < d1) d1 = e; } else if (e < d0) d0 = e; }
    out.push((d0 - d1) * w);
  }
}
export function crc32(b: ArrayLike<number>, n: number): number {
  let c = 0xffffffff;
  for (let i = 0; i < n; i++) { c ^= b[i]; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1; }
  return (c ^ 0xffffffff) >>> 0;
}

// ---- receiver -------------------------------------------------------------------------------------------------------------
export interface OfdmFrame { psdu: Uint8Array; fcsOk: boolean; mbps: number; length: number; snrDb: number; cfoHz: number; rssiDb: number }

/**
 * Packet detection runs on every sample (the 16-sample autocorrelation over 48 samples against its power); a packet is
 * decoded from the kept samples as soon as all of it has arrived.
 */
export class OfdmRx {
  onFrame: (f: OfdmFrame) => void = () => undefined;
  packets = 0; headers = 0; fcsBad = 0;
  private re = new Float32Array(1 << 18); private im = new Float32Array(1 << 18); private n = 0;   // ring, absolute index n
  private cr = 0; private ci = 0; private pw = 0; private run = 0; private hold = 0;
  private pending: { at: number; need: number; cfo: number } | null = null;
  reset(): void { this.n = 0; this.cr = this.ci = this.pw = 0; this.run = 0; this.hold = 0; this.pending = null; }
  private x(i: number): number { return this.re[i & (this.re.length - 1)]; }
  private y(i: number): number { return this.im[i & (this.im.length - 1)]; }
  /** Complex samples (interleaved, any scale). */
  push(iq: ArrayLike<number>, m = iq.length >> 1): void {
    const re = this.re, im = this.im, M = re.length - 1;
    let cr = this.cr, ci = this.ci, pw = this.pw;
    for (let k = 0; k < m; k++) {
      const n = this.n++, a = iq[2 * k], b = iq[2 * k + 1];
      re[n & M] = a; im[n & M] = b;
      if (n < 64) continue;
      if (n === 64 || (n & 4095) === 0) { this.recompute(n); cr = this.cr; ci = this.ci; pw = this.pw; continue; }
      // C(n) = Σ r[t−16]·conj(r[t]), t = n−47 .. n: add the newest pair, drop the oldest; P(n) = Σ |r[t]|²
      const p = (n - 16) & M, q = (n - 64) & M, s0 = (n - 48) & M, xp = re[p], yp = im[p], xq = re[q], yq = im[q], xs = re[s0], ys = im[s0];
      cr += xp * a + yp * b - (xq * xs + yq * ys); ci += yp * a - xp * b - (yq * xs - xq * ys);
      pw += a * a + b * b - (xs * xs + ys * ys);
      if (this.pending) {
        if (n >= this.pending.need) { this.cr = cr; this.ci = ci; this.pw = pw; const p2 = this.pending; this.pending = null; this.decode(p2.at, p2.cfo); }
        continue;
      }
      if (this.hold > 0) { this.hold--; continue; }
      if (pw > 1e-9 && cr * cr + ci * ci > 0.64 * pw * pw) { if (++this.run === 32) { this.cr = cr; this.ci = ci; this.start(n); } }
      else this.run = 0;
    }
    this.cr = cr; this.ci = ci; this.pw = pw;
  }
  private recompute(n: number): void {
    let cr = 0, ci = 0, pw = 0;
    for (let i = 0; i < 48; i++) { const u = n - 63 + i, v = u + 16; cr += this.x(u) * this.x(v) + this.y(u) * this.y(v); ci += this.y(u) * this.x(v) - this.x(u) * this.y(v); }   // r[u]·conj(r[u+16]), as the running sum
    for (let i = n - 47; i <= n; i++) pw += this.x(i) ** 2 + this.y(i) ** 2;
    this.cr = cr; this.ci = ci; this.pw = pw;
  }
  /** The short training field is running: wait for the long training field and the SIGNAL symbol, then decode. */
  private start(n: number): void {
    const cfo = Math.atan2(this.ci, this.cr) / 16;   // radians per sample (r* · r later: the angle of r[n+16]·conj(r[n]))
    this.pending = { at: n - 32 - 48, need: n + 160 + 160 + 80 + 64, cfo };
    this.run = 0;
  }
  /** Samples from [at] (inside the STF) with the offset [cfo] (rad / sample) removed. */
  private grab(at: number, len: number, cfo: number): [Float32Array, Float32Array] {
    const r = new Float32Array(len), i = new Float32Array(len);
    for (let k = 0; k < len; k++) { const t = at + k, c = Math.cos(-cfo * t), s = Math.sin(-cfo * t), a = this.x(t), b = this.y(t); r[k] = a * c - b * s; i[k] = a * s + b * c; }
    return [r, i];
  }
  private fft64(r: Float32Array, i: Float32Array, at: number): [Float32Array, Float32Array] {
    const a = r.slice(at, at + 64), b = i.slice(at, at + 64); fft(a, b); return [a, b];
  }
  private decode(stfAt: number, cfo0: number): void {
    this.packets++;
    // the long training field: its 64-sample symbol against the received, around where it should start
    const span = 160 + 160 + 80 + 160;
    let [r, i] = this.grab(stfAt, span, cfo0);
    const lt = ltfTime();
    let best = -1, at = 0;
    for (let t = 100; t < 260 && t + 64 <= span; t++) {
      let cr = 0, ci = 0; for (let k = 0; k < 64; k++) { cr += r[t + k] * lt[0][k] + i[t + k] * lt[1][k]; ci += i[t + k] * lt[0][k] - r[t + k] * lt[1][k]; }
      const m = cr * cr + ci * ci; if (m > best) { best = m; at = t; }
    }
    // the peak is on the first or second long symbol: take the pair that fits the 64-sample repeat
    const repeat = (t: number) => { let cr = 0, ci = 0; for (let k = 0; k < 64; k++) { cr += r[t + 64 + k] * r[t + k] + i[t + 64 + k] * i[t + k]; ci += i[t + 64 + k] * r[t + k] - r[t + 64 + k] * i[t + k]; } return [cr, ci]; };
    const before = at - 64 >= 0 ? repeat(at - 64) : [0, 0], here = at + 128 <= span ? repeat(at) : [0, 0];
    const l1 = Math.hypot(before[0], before[1]) > Math.hypot(here[0], here[1]) ? at - 64 : at;
    const rp = l1 === at ? here : before, fine = Math.atan2(rp[1], rp[0]) / 64, cfo = cfo0 + fine;
    // again with the whole offset out, from the first long symbol on (LTF1 at l1, LTF2, SIGNAL's guard at l1 + 128)
    const ltfAbs = stfAt + l1;
    [r, i] = this.grab(ltfAbs, 128 + 80, cfo);
    const [a1, b1] = this.fft64(r, i, 0), [a2, b2] = this.fft64(r, i, 64);
    const hr = new Float32Array(64), hi = new Float32Array(64);
    let sig = 0, noise = 0;
    for (let s = -26; s <= 26; s++) {
      if (s === 0) continue; const k = (s + 64) & 63, L = LTF[s + 26];
      hr[k] = (a1[k] + a2[k]) / 2 * L; hi[k] = (b1[k] + b2[k]) / 2 * L;
      sig += hr[k] ** 2 + hi[k] ** 2; noise += ((a1[k] - a2[k]) ** 2 + (b1[k] - b2[k]) ** 2) / 4;
    }
    const snr = 10 * Math.log10(sig / Math.max(noise, 1e-12) + 1e-12), w = sig / 52 / Math.max(noise / 52, 1e-9);
    // SIGNAL
    const sym = (absAt: number, idx: number) => {
      const [sr, si] = this.grab(absAt + 16, 64, cfo), [fr, fi] = this.fft64(sr, si, 0);
      // equalize, then the common phase from the pilots
      const er = new Float32Array(64), ei = new Float32Array(64);
      for (let s = -26; s <= 26; s++) { if (!s) continue; const k = (s + 64) & 63, d = hr[k] ** 2 + hi[k] ** 2 || 1e-12; er[k] = (fr[k] * hr[k] + fi[k] * hi[k]) / d; ei[k] = (fi[k] * hr[k] - fr[k] * hi[k]) / d; }
      let pr = 0, pi = 0; const pol = POLARITY[idx % 127];
      for (let j = 0; j < 4; j++) { const k = (PILOT_SC[j] + 64) & 63, v = PILOT_VAL[j] * pol; pr += er[k] * v; pi += ei[k] * v; }
      const ph = Math.atan2(pi, pr), c = Math.cos(-ph), sn = Math.sin(-ph);
      const outR: number[] = [], outI: number[] = [];
      for (const s of DATA_SC) { const k = (s + 64) & 63; outR.push(er[k] * c - ei[k] * sn); outI.push(er[k] * sn + ei[k] * c); }
      return { outR, outI };
    };
    const sigAt = ltfAbs + 128;
    const s0 = sym(sigAt, 0), llr: number[] = [];
    for (let k = 0; k < 48; k++) demap(s0.outR[k], 0, 1, w, llr);
    const P = interleaveMap(48, 1), coded = new Array<number>(48);
    for (let k = 0; k < 48; k++) coded[k] = llr[P[k]];
    const sb = viterbi(coded, 24, '1/2');
    const rateBits = (sb[0] << 3) | (sb[1] << 2) | (sb[2] << 1) | sb[3];
    let length = 0; for (let b = 0; b < 12; b++) length |= sb[5 + b] << b;
    let parity = 0; for (let b = 0; b < 18; b++) parity ^= sb[b];
    const rate = RATES[rateBits];
    if (!rate || parity || sb[4] || length < 14 || length > 4095) { this.hold = 160; return; }
    this.headers++;
    const nsym = Math.ceil((16 + 8 * length + 6) / rate.dbps), total = 80 * (nsym + 1);
    // wait for the whole packet
    const end = sigAt + total;
    if (end > this.n) { this.pending = { at: stfAt, need: end + 2, cfo: cfo0 }; this.packets--; this.headers--; return; }   // decoded again once all of it is in
    this.data(sigAt, rate, length, nsym, cfo, hr, hi, w, snr, sym);
  }
  private data(sigAt: number, rate: Rate, length: number, nsym: number, cfo: number, hr: Float32Array, hi: Float32Array, w: number, snr: number,
    sym: (absAt: number, idx: number) => { outR: number[]; outI: number[] }): void {
    const P = interleaveMap(rate.cbps, rate.bpsc), coded: number[] = [];
    for (let s = 0; s < nsym; s++) {
      const d = sym(sigAt + 80 * (s + 1), s + 1), llr: number[] = [];
      for (let k = 0; k < 48; k++) demap(d.outR[k], d.outI[k], rate.bpsc, w, llr);
      for (let k = 0; k < rate.cbps; k++) coded.push(llr[P[k]]);
    }
    const nbits = nsym * rate.dbps, bits = viterbi(coded, nbits, rate.punct);
    // descramble: the SERVICE field's first 7 bits are zero before scrambling, so they give the scrambler's state
    const out = new Uint8Array(length);
    let sreg = seedFromOutputs(bits);
    for (let k = 0; k < 16 + 8 * length; k++) {
      const o = ((sreg >> 6) ^ (sreg >> 3)) & 1; sreg = ((sreg << 1) | o) & 0x7f;
      const v = bits[k] ^ o;
      if (k >= 16) { const j = k - 16; out[j >> 3] |= v << (j & 7); }
    }
    const fcs = crc32(out, length - 4), got = (out[length - 4] | (out[length - 3] << 8) | (out[length - 2] << 16) | (out[length - 1] << 24)) >>> 0;
    const fcsOk = fcs === got;
    if (!fcsOk) this.fcsBad++;
    this.hold = 16;   // decoded once all of it is in: the next packet can start right away
    this.onFrame({ psdu: out, fcsOk, mbps: rate.mbps, length, snrDb: Math.round(snr * 10) / 10, cfoHz: Math.round(cfo * OFDM_FS / (2 * Math.PI)), rssiDb: 0 });
  }
}
/** The scrambler state that makes the first seven outputs equal the received first seven bits (SERVICE bits are 0). */
function seedFromOutputs(bits: ArrayLike<number>): number {
  for (let s = 1; s < 128; s++) {
    let r = s, ok = true;
    for (let k = 0; k < 7 && ok; k++) { const o = ((r >> 6) ^ (r >> 3)) & 1; r = ((r << 1) | o) & 0x7f; if (o !== bits[k]) ok = false; }
    if (ok) return s;
  }
  return 0;
}
let ltfT: [Float32Array, Float32Array] | null = null;
/** The long training symbol in time (64 samples). */
export function ltfTime(): [Float32Array, Float32Array] {
  if (ltfT) return ltfT;
  const r = new Float32Array(64), i = new Float32Array(64);
  for (let s = -26; s <= 26; s++) r[(s + 64) & 63] = LTF[s + 26];
  // inverse FFT by conjugation
  for (let k = 0; k < 64; k++) i[k] = -i[k];
  fft(r, i); for (let k = 0; k < 64; k++) { r[k] /= 64; i[k] = -i[k] / 64; }
  return (ltfT = [r, i]);
}
