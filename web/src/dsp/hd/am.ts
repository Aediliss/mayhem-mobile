/**
 * FORK: AM HD Radio (NRSC-5 AM hybrid), receive only: block sync, the system control channel (service mode, power and
 * bandwidth indicators, block count) and the PIDS logical channel (Station Information Service: call sign, name,
 * slogan, parsed by sis.ts as for FM). From SY_IDD_1012s rev G (Layer 1 AM; NRSC, free): 3.5 parameters (181.7 Hz
 * subcarriers, 256 + 14 samples at 1488375 / 32 Hz), 5.3 the hybrid spectrum, 8 the scrambler, 9.1.4.3 the E3 code
 * (K = 9, 561 / 753 / 711, rate 1/3, tail-biting), 10.3.2 / 10.4 / figure 10-5 the PIDS interleaver, 11.2 the system
 * control sequence, 12.2.3 the reference subcarriers, 13 symbol shaping. Receiver structure after nrsc5 (GPL-3.0-or-
 * later: acquire.c, sync.c, decode.c: cyclic-prefix timing, the AM carrier as phase reference, the lower sideband as
 * the negative conjugate of the upper, training cells at rows 8 and 24, the block sync pattern and parities).
 */
import { fft } from '../../fft.js';
import { descramble } from './fec.js';
import { parseSis, type SisPdu } from './sis.js';

export const FS_AM = 1_488_375 / 32, N = 256, CP = 14, SYM = N + CP, BLK = 32;
const SHAPE = Float32Array.from({ length: SYM }, (_, i) => i < CP ? Math.sin(Math.PI / 2 * i / CP) : i < N ? 1 : Math.cos(Math.PI / 2 * (i - N) / CP));
const OFFSET = (N - CP) / 2;   // the pulse is centred on its symbol: sample 135 is time 0
const PIDS1 = 27, PIDS2 = 53;
const IL_POS = [0, 1, 12, 13, 6, 5, 18, 17, 11, 7, 23, 19], IU_POS = [2, 4, 14, 16, 3, 8, 15, 20, 9, 10, 21, 22];
const row = (k: number) => (11 * (k + Math.floor(k / 15)) + 3) % 32;
const TRAIN = [8, 24];
/** System control: sync bits (bit 31 first) and the fields nrsc5 checks. */
const SYNC: number[] = [0, 1, 1, 0, 0, 1, 0, -1, -1, 1, -1, -1, -1, -1, 0, -1, -1, -1, -1, -1, -1, 1, 1, -1, -1, -1, -1, -1, -1, -1, -1, -1];

// ---- E3 code: K = 9, rate 1/3, tail-biting -----------------------------------------------------------------------------
const NS9 = 256, G9 = [0o561, 0o753, 0o711];
const par = (x: number) => { x ^= x >> 8; x ^= x >> 4; x ^= x >> 2; x ^= x >> 1; return x & 1; };
/** OUT9[state * 2 + u]: g1 g2 g3 for the register [u, state bits newest first]. */
const OUT9 = /*#__PURE__*/ (() => { const o = new Uint8Array(NS9 * 2); for (let s = 0; s < NS9; s++) for (let u = 0; u < 2; u++) { const reg = (u << 8) | s; o[s * 2 + u] = (par(reg & G9[0]) << 2) | (par(reg & G9[1]) << 1) | par(reg & G9[2]); } return o; })();
const next9 = (s: number, u: number) => (u << 7) | (s >> 1);
export function e3Encode(bits: Uint8Array): Uint8Array {
  let s = 0; for (let i = bits.length - 8; i < bits.length; i++) s = next9(s, bits[i]);
  const out = new Uint8Array(bits.length * 3);
  for (let i = 0; i < bits.length; i++) { const c = OUT9[s * 2 + bits[i]]; out[3 * i] = c >> 2; out[3 * i + 1] = (c >> 1) & 1; out[3 * i + 2] = c & 1; s = next9(s, bits[i]); }
  return out;
}
/** Tail-biting Viterbi: the frame three times round, the middle copy kept. Soft in (positive = 1), bits out. */
export function e3Decode(soft: ArrayLike<number>, n: number): Uint8Array {
  const L = 3 * n, prev = new Uint8Array(L * NS9), inp = new Uint8Array(L * NS9);
  let m = new Float64Array(NS9), nm = new Float64Array(NS9);
  for (let t = 0; t < L; t++) {
    const i = t % n, a = soft[3 * i], b = soft[3 * i + 1], c = soft[3 * i + 2];
    nm.fill(-1e30);
    for (let s = 0; s < NS9; s++) for (let u = 0; u < 2; u++) {
      const o = OUT9[s * 2 + u], v = m[s] + ((o & 4) ? a : -a) + ((o & 2) ? b : -b) + ((o & 1) ? c : -c), ns = next9(s, u);
      if (v > nm[ns]) { nm[ns] = v; prev[t * NS9 + ns] = s; inp[t * NS9 + ns] = u; }
    }
    [m, nm] = [nm, m];
  }
  let s = 0; for (let i = 1; i < NS9; i++) if (m[i] > m[s]) s = i;
  const out = new Uint8Array(n);
  for (let t = L - 1; t >= 0; t--) { if (t >= n && t < 2 * n) out[t - n] = inp[t * NS9 + s]; s = prev[t * NS9 + s]; }
  return out;
}

// ---- 16-QAM (nrsc5's Gray levels) --------------------------------------------------------------------------------------
const gray4 = (f: number) => f < -1 ? 0 : f < 0 ? 2 : f < 1 ? 3 : 1;
const LEVEL = [-1.5, 1.5, -0.5, 0.5];   // value → level (the inverse of gray4)
export const qam16 = (r: number, i: number) => gray4(r) | (gray4(i) << 2);

/** PIDS: 80 bits → the two 32-row columns of 4-bit values (training rows included). */
export function pidsBlock(bits80: Uint8Array): [Uint8Array, Uint8Array] {
  const g = e3Encode(descramble(bits80)), il = new Uint8Array(120), iu = new Uint8Array(120);
  for (let i = 0; i < 10; i++) for (let j = 0; j < 12; j++) { il[i * 12 + j] = g[i * 24 + IL_POS[j]]; iu[i * 12 + j] = g[i * 24 + IU_POS[j]]; }
  const c0 = new Uint8Array(32), c1 = new Uint8Array(32);
  for (let n = 0; n < 120; n++) { const p = n % 4; c0[row((n + Math.floor(n / 60) + 11) % 30)] |= il[n] << p; c1[row((n + Math.floor(n / 60)) % 30)] |= iu[n] << p; }
  for (const r of TRAIN) { c0[r] = qam16(1.5, -0.5); c1[r] = qam16(1.5, -0.5); }
  return [c0, c1];
}
/** The two columns (4-bit values) → 80 bits (descrambled). */
export function pidsDecode(c0: ArrayLike<number>, c1: ArrayLike<number>): Uint8Array {
  const soft = new Float32Array(240);
  for (let n = 0; n < 120; n++) {
    const p = n % 4, a = (c0[row((n + Math.floor(n / 60) + 11) % 30)] >> p) & 1, b = (c1[row((n + Math.floor(n / 60)) % 30)] >> p) & 1, i = Math.floor(n / 12), j = n % 12;
    soft[i * 24 + IL_POS[j]] = a ? 1 : -1; soft[i * 24 + IU_POS[j]] = b ? 1 : -1;
  }
  return descramble(e3Decode(soft, 80));
}

/** System control bits for block [bc] (bit 31 first). */
export function controlWord(bc: number, smi: number, f: { pli?: number; hppi?: number; aabi?: number; rdbi?: number } = {}): number[] {
  const w = new Array<number>(32).fill(0); let p = 0; const put = (v: number, n: number) => { for (let i = n - 1; i >= 0; i--) w[p++] = (v >> i) & 1; };
  const pli = f.pli ?? 0, hppi = f.hppi ?? 0, aabi = f.aabi ?? 0, rdbi = f.rdbi ?? 0;
  put(0b0110010, 7); put(pli, 1); put(pli, 1); put(1, 1); put(0, 1); put(hppi, 1); put(aabi, 1); put(hppi ^ aabi, 1); put(0, 1); put(rdbi, 1); put(0, 1);
  put(bc, 3); put(rdbi ^ (bc >> 2) ^ ((bc >> 1) & 1) ^ (bc & 1), 1); put(0b11, 2); put(0, 3); put(smi, 5); put((smi >> 4 ^ smi >> 3 ^ smi >> 2 ^ smi >> 1 ^ smi) & 1, 1);
  return w;
}
function checkControl(d: number[]): { bc: number; smi: number; pli: number; hppi: number; aabi: number; rdbi: number } | null {
  for (let i = 0; i < 32; i++) if (SYNC[i] >= 0 && d[i] !== SYNC[i]) return null;
  if (d[7] ^ d[8]) return null;
  if (d[10] ^ d[11] ^ d[12] ^ d[13]) return null;
  if (d[15] ^ d[16] ^ d[17] ^ d[18] ^ d[19] ^ d[20]) return null;
  if (d[23] ^ d[24] ^ d[25] ^ d[26] ^ d[27] ^ d[28] ^ d[29] ^ d[30] ^ d[31]) return null;
  return { bc: (d[17] << 2) | (d[18] << 1) | d[19], smi: (d[26] << 4) | (d[27] << 3) | (d[28] << 2) | (d[29] << 1) | d[30], pli: d[7], hppi: d[11], aabi: d[12], rdbi: d[15] };
}

export interface AmHdStatus { locked: boolean; mode: string; blocks: number; pidsOk: number; pidsBad: number; cfoHz: number; aab: string; power: string }

/** Complex baseband at FS_AM, the AM carrier at 0 Hz → system control and SIS PDUs. */
export class AmHdRx {
  onSis: (p: SisPdu) => void = () => {};
  readonly status: AmHdStatus = { locked: false, mode: '', blocks: 0, pidsOk: 0, pidsBad: 0, cfoHz: 0, aab: '', power: '' };
  private buf = new Float32Array(2 * SYM * 80); private n = 0;
  private at = -1; private eps = 0; private shift = 0;
  private readonly cols: { re: Float32Array; im: Float32Array }[] = [];   // the last 32 symbols' bins (after the AM fold)
  private bcHist: number[] = []; private smi = 1;
  private readonly re = new Float32Array(N); private readonly im = new Float32Array(N);
  reset(): void { this.n = 0; this.at = -1; this.cols.length = 0; this.bcHist = []; Object.assign(this.status, { locked: false, blocks: 0, pidsOk: 0, pidsBad: 0 }); }
  push(iq: ArrayLike<number>, nIq = iq.length >> 1): void {
    for (let i = 0; i < nIq; i++) {
      if (2 * this.n + 2 > this.buf.length) { const keep = SYM * 4; this.buf.copyWithin(0, 2 * (this.n - keep), 2 * this.n); if (this.at >= 0) this.at -= this.n - keep; this.n = keep; }
      this.buf[2 * this.n] = iq[2 * i]; this.buf[2 * this.n + 1] = iq[2 * i + 1]; this.n++;
      if (this.at < 0) { if (this.n >= SYM * 40) this.acquire(); }
      else if (this.n >= this.at + SYM + 1) { this.symbol(this.at); this.at += SYM; }
    }
  }
  /** Timing and the fraction of a subcarrier from the shaped cyclic prefix (nrsc5 acquire.c), the carrier for whole ones. */
  private acquire(): void {
    const raw = this.buf, len = SYM * 40, start = this.n - len;
    // the AM carrier first: the peak of a long spectrum (within ±53 subcarriers), then mixed to 0 Hz
    const L = 8192, fr = new Float32Array(L), fi = new Float32Array(L);
    for (let i = 0; i < L; i++) { const w = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / L), p = start + i; fr[i] = raw[2 * p] * w; fi[i] = raw[2 * p + 1] * w; }
    fft(fr, fi);
    const lim = Math.round(PIDS2 * L / N); let pk = 0, pv = -1;
    for (let k = -lim; k <= lim; k++) { const j2 = (k + L) % L, v = fr[j2] * fr[j2] + fi[j2] * fi[j2]; if (v > pv) { pv = v; pk = k; } }
    const mag = (k: number) => { const j2 = (k + L) % L; return Math.hypot(fr[j2], fi[j2]); }, a = mag(pk - 1), b0 = mag(pk), c = mag(pk + 1);
    const fc = (pk + 0.5 * (a - c) / (a - 2 * b0 + c || 1)) * N / L;   // in subcarriers
    // without the carrier: mixed down, minus a 256-sample running mean (which passes only 0 Hz: every subcarrier is on a null)
    const b = new Float32Array(2 * len), mx = new Float32Array(2 * len), w = -2 * Math.PI * fc / N;
    for (let i = 0; i < len; i++) { const p = start + i, cs = Math.cos(w * i), sn = Math.sin(w * i); mx[2 * i] = raw[2 * p] * cs - raw[2 * p + 1] * sn; mx[2 * i + 1] = raw[2 * p] * sn + raw[2 * p + 1] * cs; }
    let mr = 0, mi = 0;
    for (let i = 0; i < len; i++) {
      mr += mx[2 * i]; mi += mx[2 * i + 1]; if (i >= N) { mr -= mx[2 * (i - N)]; mi -= mx[2 * (i - N) + 1]; }
      const cc = i - (N >> 1); if (i >= N - 1 && cc >= 0) { b[2 * cc] = mx[2 * cc] - mr / N; b[2 * cc + 1] = mx[2 * cc + 1] - mi / N; }
    }
    const sums = new Float64Array(2 * SYM);
    for (let i = 0; i < SYM; i++) for (let j = 0; j < 37; j++) { const p = i + j * SYM, q = p + N; sums[2 * i] += b[2 * p] * b[2 * q] + b[2 * p + 1] * b[2 * q + 1]; sums[2 * i + 1] += b[2 * p + 1] * b[2 * q] - b[2 * p] * b[2 * q + 1]; }
    let best = 0, bv = -1, br = 0, bi = 0;
    for (let i = 0; i < SYM; i++) {
      let vr = 0, vi = 0; for (let j = 0; j < CP; j++) { const ww = SHAPE[j] * SHAPE[j + N], k = (i + j) % SYM; vr += sums[2 * k] * ww; vi += sums[2 * k + 1] * ww; }
      const m = vr * vr + vi * vi; if (m > bv) { bv = m; best = i; br = vr; bi = vi; }
    }
    // the carrier's frequency plus what the guard intervals still see (x · conj(x + N) turns by −2π ε)
    const F = fc - Math.atan2(bi, br) / (2 * Math.PI);
    this.shift = Math.round(F); this.eps = F - this.shift; this.at = start + best;
    this.status.cfoHz = Math.round(F * FS_AM / N);
  }
  /** One shaped symbol from [at] → bins in re / im (fraction of a subcarrier taken out; centred: sample 135 is time 0). */
  private dft(at: number): void {
    const b = this.buf; this.re.fill(0); this.im.fill(0);
    for (let j = 0; j < SYM; j++) {
      const p = at + j, w = 2 * Math.PI * this.eps * (p - this.at) / N, c = Math.cos(w), s = Math.sin(w), x = b[2 * p] * c + b[2 * p + 1] * s, y = b[2 * p + 1] * c - b[2 * p] * s, k = (j + OFFSET) % N;
      this.re[k] += SHAPE[j] * x; this.im[k] += SHAPE[j] * y;
    }
    fft(this.re, this.im);
  }
  private bin(k: number): [number, number] { const j = ((k + this.shift) % N + N) % N; return [this.re[j], this.im[j]]; }
  private symbol(at: number): void {
    this.dft(at);
    // the carrier's phase is the reference for every subcarrier
    const [cr, ci] = this.bin(0), cm = Math.hypot(cr, ci) || 1e-12, ur = cr / cm, ui = -ci / cm;
    const re = new Float32Array(N), im = new Float32Array(N);
    for (let k = -81; k <= 81; k++) {
      let [x, y] = this.bin(k); [x, y] = [(x * ur - y * ui) / cm, (x * ui + y * ur) / cm];
      if (k < 0) { x = -x; }   // the lower half is −conj(upper): −conj → (−x, +y)
      re[k + 128] = x; im[k + 128] = k < 0 ? y : y;
    }
    // MA1 sends the same thing on both halves of the reference and PIDS subcarriers: add them
    for (const k of [1, PIDS1, PIDS2]) { re[k + 128] += re[128 - k]; im[k + 128] += im[128 - k]; }
    this.cols.push({ re, im }); if (this.cols.length > BLK) this.cols.shift();
    if (this.cols.length === BLK) this.block();
  }
  private block(): void {
    const d = this.cols.map(c => c.im[129] > 0 ? 1 : 0), cw = checkControl(d);
    if (!cw) { if (this.status.locked && this.bcHist.length && this.cols.length === BLK) { /* mid-block: wait */ } return; }
    this.smi = cw.smi; this.status.blocks++; this.status.locked = true;
    this.status.mode = cw.smi === 1 ? 'MA1' : cw.smi === 2 ? 'MA3' : `MA${cw.smi}`;
    this.status.aab = cw.aabi ? '8 kHz analog audio' : '5 kHz analog audio'; this.status.power = cw.pli ? 'high' : 'low';
    // PIDS: training rows 8 and 24 hold 1.5 − 0.5 j; scale each column by them
    const col = (k: number) => {
      const t = this.cols[8], u = this.cols[24], sr = t.re[k + 128] + u.re[k + 128], si = t.im[k + 128] + u.im[k + 128], dn = sr * sr + si * si || 1e-12;
      const mr = (2 * 1.5 * sr + 2 * -0.5 * si) / dn, mi = (2 * -0.5 * sr - 2 * 1.5 * si) / dn;   // 2 (1.5 − 0.5j) / (t + u)
      return this.cols.map(c => { const x = c.re[k + 128], y = c.im[k + 128]; return qam16(x * mr - y * mi, x * mi + y * mr); });
    };
    const ma3 = this.smi === 2, c0 = col(ma3 ? -PIDS1 : PIDS1), c1 = col(ma3 ? PIDS1 : PIDS2);
    const bits = pidsDecode(c0, c1), pdu = parseSis(bits);
    if (pdu.crcOk) { this.status.pidsOk++; this.onSis(pdu); } else this.status.pidsBad++;
    this.cols.length = 0;
  }
}

// ---- transmit side, for tests -----------------------------------------------------------------------------------------
/** Blocks of an MA1 hybrid signal at FS_AM (interleaved IQ): carrier, reference subcarriers, PIDS, random QAM elsewhere. */
export function amHdSignal(pids: Uint8Array[], smi = 1, seed = 1): Float32Array {
  const out = new Float32Array(2 * pids.length * BLK * SYM); let s = seed;
  const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return (s >>> 30) & 3; };
  const re = new Float32Array(N), im = new Float32Array(N);
  for (let b = 0; b < pids.length; b++) {
    const w = controlWord(b % 8, smi), [c0, c1] = pidsBlock(pids[b]);
    for (let n = 0; n < BLK; n++) {
      const X = new Map<number, [number, number]>();
      X.set(0, [1, 0]);
      const ref: [number, number] = [0, w[n] ? 0.5 : -0.5]; X.set(1, ref); X.set(-1, [-ref[0], ref[1]]);
      const q = (v: number): [number, number] => [LEVEL[v & 3] * 0.1, LEVEL[(v >> 2) & 3] * 0.1];
      const p1 = q(c0[n]), p2 = q(c1[n]);
      X.set(PIDS1, p1); X.set(-PIDS1, [-p1[0], p1[1]]); X.set(PIDS2, p2); X.set(-PIDS2, [-p2[0], p2[1]]);
      for (let k = 57; k <= 81; k++) { X.set(k, [(rnd() - 1.5) * 0.05, (rnd() - 1.5) * 0.05]); X.set(-k, [(rnd() - 1.5) * 0.05, (rnd() - 1.5) * 0.05]); }
      re.fill(0); im.fill(0); for (const [k, [x, y]] of X) { re[(k + N) % N] = x; im[(k + N) % N] = -y; }
      fft(re, im);   // conj → FFT → conj: the inverse transform
      const at = (b * BLK + n) * SYM;
      for (let j = 0; j < SYM; j++) { const t = ((j - 135) % N + N) % N; out[2 * (at + j)] = SHAPE[j] * re[t]; out[2 * (at + j) + 1] = SHAPE[j] * -im[t]; }
    }
  }
  return out;
}
