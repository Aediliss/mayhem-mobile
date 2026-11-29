/**
 * FORK: DRM (Digital Radio Mondiale) robustness modes A and B, receive only: frame sync and the Fast Access Channel
 * (what is on the air: bandwidth, interleaving, MSC / SDC modulation, the services, their language and programme
 * type). Written from ETSI ES 201 980 V4.2.1 (free from ETSI; facts and tables): OFDM parameters (table 47), carriers
 * (table 49), frequency, time and gain references (8.4: tables 51-60 and the gain phase formula), FAC cell positions
 * (tables 62, 63), the FAC's coding (7.2.2 energy dispersal, 7.3.2 the rate 1/6 K=7 mother code punctured to 3/5,
 * 7.3.3 the bit interleaver, 7.4 4-QAM), its fields (6.3) and CRC-8 (annex D).
 * The receiver works on complex baseband at 48 kHz with the reference frequency (the DRM "DC") at 0 Hz: mode A is
 * 1152 + 128 samples a symbol, mode B 1024 + 256; both are 15 symbols a frame (400 ms).
 */
const FS = 48_000;
export type DrmMode = 'A' | 'B';
interface ModeDef { tu: number; tg: number; ns: number; freqRef: number[]; timeRef: [number, number][]; fac: number[][]; gain: (s: number) => [number, number]; x: number; y: number; k0: number; W: number[][]; Z: number[][]; Q: number }
export const MODES: Record<DrmMode, ModeDef> = {
  A: {
    tu: 1152, tg: 128, ns: 15, freqRef: [18, 54, 72],
    timeRef: [[17, 973], [18, 205], [19, 717], [21, 264], [28, 357], [29, 357], [32, 952], [33, 440], [39, 856], [40, 88], [41, 88], [53, 68], [54, 836], [55, 836], [56, 836], [60, 1008], [61, 1008], [63, 752], [71, 215], [72, 215], [73, 727]],
    fac: [[], [], [26, 46, 66, 86], [10, 30, 50, 70, 90], [14, 22, 34, 62, 74, 94], [26, 38, 58, 66, 78], [22, 30, 42, 62, 70, 82], [26, 34, 46, 66, 74, 86], [10, 30, 38, 50, 58, 70, 78, 90], [14, 22, 34, 42, 62, 74, 82, 94], [26, 38, 46, 66, 86], [10, 30, 50, 70, 90], [14, 34, 74, 94], [38, 58, 78], []],
    gain: s => [2 + 4 * (s % 5), 20], x: 4, y: 5, k0: 2,
    W: [[228, 341, 455], [455, 569, 683], [683, 796, 910], [910, 0, 114], [114, 228, 341]],
    Z: [[0, 81, 248], [18, 106, 106], [122, 116, 31], [129, 129, 39], [33, 32, 111]], Q: 36,
  },
  B: {
    tu: 1024, tg: 256, ns: 15, freqRef: [16, 48, 64],
    timeRef: [[14, 304], [16, 331], [18, 108], [20, 620], [24, 192], [26, 704], [32, 44], [36, 432], [42, 588], [44, 844], [48, 651], [49, 651], [50, 651], [54, 460], [56, 460], [62, 944], [64, 555], [66, 940], [68, 428]],
    fac: [[], [], [13, 25, 43, 55, 67], [15, 27, 45, 57, 69], [17, 29, 47, 59, 71], [19, 31, 49, 61, 73], [9, 21, 33, 51, 63, 75], [11, 23, 35, 53, 65, 77], [13, 25, 37, 55, 67, 79], [15, 27, 39, 57, 69, 81], [17, 29, 41, 59, 71, 83], [19, 31, 43, 61, 73], [21, 33, 45, 63, 75], [23, 35, 47, 65, 77], []],
    gain: s => [1 + 2 * (s % 3), 6], x: 2, y: 3, k0: 1,
    W: [[512, 0, 512, 0, 512], [0, 512, 0, 512, 0], [512, 0, 512, 0, 512]],
    Z: [[0, 57, 164, 64, 12], [168, 255, 161, 106, 118], [25, 232, 132, 233, 38]], Q: 12,
  },
};
/** Table 49: Kmin, Kmax by spectrum occupancy 0-5. */
const KRANGE: Record<DrmMode, [number, number][]> = {
  A: [[2, 102], [2, 114], [-102, 102], [-114, 114], [-98, 314], [-110, 350]],
  B: [[1, 91], [1, 103], [-91, 91], [-103, 103], [-87, 279], [-99, 311]],
};
/** Table 59: the gain references boosted to amplitude 2 (the band edges). */
const BOOST: Record<DrmMode, number[][]> = {
  A: [[2, 6, 98, 102], [2, 6, 110, 114], [-102, -98, 98, 102], [-114, -110, 110, 114], [-98, -94, 310, 314], [-110, -106, 346, 350]],
  B: [[1, 3, 89, 91], [1, 3, 101, 103], [-91, -89, 89, 91], [-103, -101, 101, 103], [-87, -85, 277, 279], [-99, -97, 309, 311]],
};

export interface Pilot { a: number; phase: number }
/** Every reference cell of symbol [s]: carrier → amplitude and phase (in 1024ths), for spectrum occupancy [occ]. */
export function pilots(mode: DrmMode, occ: number, s: number): Map<number, Pilot> {
  const m = MODES[mode], [kmin, kmax] = KRANGE[mode][occ], out = new Map<number, Pilot>();
  // gain references (the formula of 8.4.4.3.1)
  const [first, step] = m.gain(s);
  for (let k = first + Math.ceil((kmin - first) / step) * step; k <= kmax; k += step) {
    if (k === 0 || (mode === 'A' && Math.abs(k) <= 1)) continue;
    const n = s % m.y, mm = Math.floor(s / m.y), p = (k - m.k0 - n * m.x) / (m.x * m.y);
    const ph = (((4 * m.Z[n][mm] + p * m.W[n][mm] + p * p * (1 + s) * m.Q) % 1024) + 1024) % 1024;
    out.set(k, { a: BOOST[mode][occ].includes(k) ? 2 : Math.SQRT2, phase: ph });
  }
  for (const k of m.freqRef) out.set(k, { a: Math.SQRT2, phase: MODES[mode].timeRef.find(t => t[0] === k)![1] });
  if (s === 0) for (const [k, ph] of m.timeRef) out.set(k, { a: Math.SQRT2, phase: ph });
  return out;
}

// ---- FAC coding ---------------------------------------------------------------------------------------------------------
const parity = (x: number) => { x ^= x >> 4; x ^= x >> 2; x ^= x >> 1; return x & 1; };
const OUT2 = Array.from({ length: 128 }, (_, r) => [parity(r & 0o133), parity(r & 0o171)]);
/** 3/5 over all 78 steps: per 3 steps b0 b1, b0, b0 b1. */
const PUNCT35 = [[1, 1], [1, 0], [1, 1]];
export function interleave(xin: number, t: number): Int32Array {
  const s = 1 << Math.ceil(Math.log2(xin)), q = s / 4 - 1, P = new Int32Array(xin);
  for (let i = 1; i < xin; i++) { let v = (t * P[i - 1] + q) % s; while (v >= xin) v = (t * v + q) % s; P[i] = v; }
  return P;
}
const FAC_PI = /*#__PURE__*/ interleave(130, 21);
export function prbs(n: number): Uint8Array { const o = new Uint8Array(n); let r = 0x1ff; for (let i = 0; i < n; i++) { const b = ((r >> 8) ^ (r >> 4)) & 1; o[i] = b; r = ((r << 1) | b) & 0x1ff; } return o; }
const PR72 = /*#__PURE__*/ prbs(72);
export function crc8(bits: ArrayLike<number>, n: number): number {
  let c = 0xff; for (let i = 0; i < n; i++) { const fb = ((c >> 7) ^ bits[i]) & 1; c = (c << 1) & 0xff; if (fb) c ^= 0x1d; } return c ^ 0xff;
}
/** 72 FAC bits (CRC included) → the 130 interleaved code bits (2 a cell). */
export function facEncode(bits: Uint8Array): Uint8Array {
  const v: number[] = []; let reg = 0;
  for (let t = 0; t < 78; t++) { reg = (reg >> 1) | ((t < 72 ? bits[t] ^ PR72[t] : 0) << 6); const o = OUT2[reg], p = PUNCT35[t % 3]; v.push(o[0]); if (p[1]) v.push(o[1]); }
  const y = new Uint8Array(130); for (let i = 0; i < 130; i++) y[i] = v[FAC_PI[i]]; return y;
}
/** 130 soft bits (positive = 1, interleaved) → 72 bits, or null when the CRC fails. */
export function facDecode(y: ArrayLike<number>): Uint8Array | null {
  const v = new Float32Array(130); for (let i = 0; i < 130; i++) v[FAC_PI[i]] = y[i];
  const m: number[][] = []; let k = 0;
  for (let t = 0; t < 78; t++) { const p = PUNCT35[t % 3]; m.push([v[k++], p[1] ? v[k++] : 0]); }
  const NS = 64, prev = new Uint8Array(78 * NS); let cur = new Float64Array(NS).fill(-1e30), nxt = new Float64Array(NS); cur[0] = 0;
  for (let t = 0; t < 78; t++) {
    nxt.fill(-1e30); const [a, b] = m[t];
    for (let s = 0; s < NS; s++) { if (cur[s] <= -1e29) continue; for (let bit = 0; bit <= 1; bit++) { const R = (bit << 6) | s, o = OUT2[R], ns = R >> 1, val = cur[s] + (o[0] ? a : -a) + (o[1] ? b : -b); if (val > nxt[ns]) { nxt[ns] = val; prev[t * NS + ns] = s; } } }
    [cur, nxt] = [nxt, cur];
  }
  const out = new Uint8Array(78); let s = 0; for (let t = 77; t >= 0; t--) { out[t] = (s >> 5) & 1; s = prev[t * NS + s]; }
  const bits = out.slice(0, 72); for (let i = 0; i < 72; i++) bits[i] ^= PR72[i];
  let c = 0; for (let i = 64; i < 72; i++) c = (c << 1) | bits[i];
  return crc8(bits, 64) === c ? bits : null;
}

export interface DrmFac {
  identity: number; occupancy: number; bandwidthKhz: number; interleaver: '2 s' | '400 ms'; msc: string; sdc: string; services: string;
  serviceId: string; shortId: number; audioCa: boolean; language: string; audio: boolean; descriptor: number; programme: string;
}
const LANG = ['none', 'Arabic', 'Bengali', 'Chinese (Mandarin)', 'Dutch', 'English', 'French', 'German', 'Hindi', 'Japanese', 'Javanese', 'Korean', 'Portuguese', 'Russian', 'Spanish', 'other'];
const PTY = ['none', 'News', 'Current Affairs', 'Information', 'Sport', 'Education', 'Drama', 'Culture', 'Science', 'Varied', 'Pop Music', 'Rock Music', 'Easy Listening', 'Light Classical', 'Serious Classical', 'Other Music', 'Weather', 'Finance', "Children's", 'Social Affairs', 'Religion', 'Phone In', 'Travel', 'Leisure', 'Jazz', 'Country', 'National Music', 'Oldies', 'Folk', 'Documentary', 'ALARM', 'skip (test)'];
const NSERV: Record<number, string> = { 0: '4 audio', 1: '1 data', 2: '2 data', 3: '3 data', 4: '1 audio', 5: '1 audio + 1 data', 6: '1 audio + 2 data', 7: '1 audio + 3 data', 8: '2 audio', 9: '2 audio + 1 data', 10: '2 audio + 2 data', 12: '3 audio', 13: '3 audio + 1 data', 15: '4 data' };
export function parseFac(b: Uint8Array): DrmFac {
  const n = (at: number, len: number) => { let v = 0; for (let i = 0; i < len; i++) v = v * 2 + b[at + i]; return v; };
  const occ = n(4, 3), audio = n(51, 1) === 0, d = n(52, 5);   // service parameters from bit 20: SId 24, short Id 2, audio CA 1, language 4, audio/data 1, descriptor 5
  return {
    identity: n(1, 2), occupancy: occ, bandwidthKhz: [4.5, 5, 9, 10, 18, 20][occ] ?? 0, interleaver: n(7, 1) ? '400 ms' : '2 s',
    msc: n(8, 2) === 0 ? '64-QAM' : n(8, 2) === 3 ? '16-QAM' : '?', sdc: n(10, 1) ? '4-QAM' : '16-QAM', services: NSERV[n(11, 4)] ?? '?',
    serviceId: n(20, 24).toString(16).toUpperCase().padStart(6, '0'), shortId: n(44, 2), audioCa: n(46, 1) === 1, language: LANG[n(47, 4)], audio, descriptor: d,
    programme: audio ? PTY[d] : `application ${d}`,
  };
}
/** For tests: FAC fields → 72 bits. */
export function makeFac(f: { occ: number; interleaver: 0 | 1; msc: number; sdc: number; nserv: number; sid: number; short: number; lang: number; audio: boolean; desc: number; identity: number }): Uint8Array {
  const b = new Uint8Array(72); let p = 0; const put = (v: number, n: number) => { for (let i = n - 1; i >= 0; i--) b[p++] = (v >> i) & 1; };
  put(0, 1); put(f.identity, 2); put(0, 1); put(f.occ, 3); put(f.interleaver, 1); put(f.msc, 2); put(f.sdc, 1); put(f.nserv, 4); put(0, 3); put(0, 1); put(0, 1);
  put(f.sid, 24); put(f.short, 2); put(0, 1); put(f.lang, 4); put(f.audio ? 0 : 1, 1); put(f.desc, 5); put(0, 1); put(0, 6);
  const c = crc8(b, 64); put(c, 8); return b;
}

// ---- receiver ---------------------------------------------------------------------------------------------------------
/** A DFT of [tu] samples at the carriers of interest only (Tu is not a power of two in mode A). */
class Dft {
  readonly cos: Float32Array; readonly sin: Float32Array;
  constructor(readonly tu: number, readonly kmin: number, readonly kmax: number) {
    const nk = kmax - kmin + 1; this.cos = new Float32Array(nk * tu); this.sin = new Float32Array(nk * tu);
    for (let k = kmin; k <= kmax; k++) for (let n = 0; n < tu; n++) { const w = -2 * Math.PI * k * n / tu, i = (k - kmin) * tu + n; this.cos[i] = Math.cos(w); this.sin[i] = Math.sin(w); }
  }
  run(re: Float32Array, im: Float32Array, at: number, outR: Float32Array, outI: Float32Array): void {
    const tu = this.tu;
    for (let k = 0; k <= this.kmax - this.kmin; k++) {
      let r = 0, i = 0; const o = k * tu;
      for (let n = 0; n < tu; n++) { const c = this.cos[o + n], s = this.sin[o + n], x = re[at + n], y = im[at + n]; r += x * c - y * s; i += x * s + y * c; }
      outR[k] = r / tu; outI[k] = i / tu;
    }
  }
}

export interface DrmStatus { mode: DrmMode | null; cfoHz: number; frames: number; facOk: number; facBad: number; fac: DrmFac | null; services: Map<string, DrmFac> }

/** Complex baseband at 48 kHz → mode, frame sync, FAC. */
export class DrmRx {
  onFac: (f: DrmFac) => void = () => {};
  onStatus: (s: DrmStatus) => void = () => {};
  readonly status: DrmStatus = { mode: null, cfoHz: 0, frames: 0, facOk: 0, facBad: 0, fac: null, services: new Map() };
  private re = new Float32Array(4 * FS); private im = new Float32Array(4 * FS); private n = 0;
  private readonly dft: Partial<Record<DrmMode, Dft>> = {};
  private nextAt = -1; private mode: DrmMode | null = null; private cfo = 0; private syms: { r: Float32Array; i: Float32Array }[] = [];
  reset(): void { this.n = 0; this.nextAt = -1; this.mode = null; this.syms = []; this.status.mode = null; this.status.frames = 0; this.status.facOk = this.status.facBad = 0; this.status.fac = null; this.status.services.clear(); }
  push(iq: ArrayLike<number>, nIq = iq.length >> 1): void {
    for (let i = 0; i < nIq; i++) {
      if (this.n === this.re.length) { const keep = 2 * FS; this.re.copyWithin(0, this.n - keep); this.im.copyWithin(0, this.n - keep); if (this.nextAt >= 0) this.nextAt -= this.n - keep; this.n = keep; if (this.nextAt < 0) this.nextAt = -1; }
      this.re[this.n] = iq[2 * i]; this.im[this.n] = iq[2 * i + 1]; this.n++;
      if (this.mode === null) { if (this.n >= FS) { this.acquire(); } }
      else if (this.n >= this.nextAt + MODES[this.mode].tu + MODES[this.mode].tg + 8) this.symbol();
    }
  }
  /** Mode, symbol timing and the fraction of a carrier: the guard interval's correlation with the end of the symbol. */
  private acquire(): void {
    let best: { mode: DrmMode; metric: number; at: number; cfo: number } | null = null;
    const end = this.n;
    for (const mode of ['A', 'B'] as DrmMode[]) {
      const { tu, tg } = MODES[mode], ts = tu + tg, start = end - 12 * ts;
      if (start < 0) continue;
      const acc = new Float64Array(2 * ts), pw = new Float64Array(ts);
      for (let t = start; t + tu + tg < end; t++) {
        const ph = (t - start) % ts;
        // the sum over a guard's length starting at t: built from per-sample products
        const xr = this.re[t], xi = this.im[t], yr = this.re[t + tu], yi = this.im[t + tu];
        acc[2 * ph] += xr * yr + xi * yi; acc[2 * ph + 1] += xr * yi - xi * yr; pw[ph] += xr * xr + xi * xi + yr * yr + yi * yi;
      }
      // a moving sum of tg phases (circular) gives the guard correlation at each start
      let sr = 0, si = 0, sp = 0; for (let j = 0; j < tg; j++) { sr += acc[2 * j]; si += acc[2 * j + 1]; sp += pw[j]; }
      for (let ph = 0; ph < ts; ph++) {
        const metric = 2 * Math.hypot(sr, si) / (sp || 1);
        if (!best || metric > best.metric) best = { mode, metric, at: ph, cfo: Math.atan2(si, sr) / (2 * Math.PI) };
        const o = ph, a = (ph + tg) % ts; sr += acc[2 * a] - acc[2 * o]; si += acc[2 * a + 1] - acc[2 * o + 1]; sp += pw[a] - pw[o];
      }
    }
    if (!best || best.metric < 0.25) { this.shiftOut(FS / 2); return; }
    const m = MODES[best.mode], ts = m.tu + m.tg;
    this.mode = best.mode; this.cfo = best.cfo; this.status.mode = best.mode;
    this.dft[best.mode] ??= new Dft(m.tu, -120, 360);
    // the first symbol start at or after the oldest kept sample
    this.nextAt = (end - 12 * ts) + best.at; this.syms = [];
  }
  private shiftOut(by: number): void { this.re.copyWithin(0, by, this.n); this.im.copyWithin(0, by, this.n); this.n -= by; }
  /** One symbol: derotate (the fraction of a carrier), DFT, keep the last frame's worth; look for symbol 0. */
  private symbol(): void {
    const mode = this.mode!, m = MODES[mode], at = this.nextAt + m.tg, d = this.dft[mode]!;
    const w = -2 * Math.PI * this.cfo / m.tu, r = new Float32Array(m.tu), i = new Float32Array(m.tu);
    for (let n = 0; n < m.tu; n++) { const c = Math.cos(w * (at + n)), s = Math.sin(w * (at + n)); r[n] = this.re[at + n] * c - this.im[at + n] * s; i[n] = this.re[at + n] * s + this.im[at + n] * c; }
    const yr = new Float32Array(481), yi = new Float32Array(481); d.run(r, i, 0, yr, yi);
    this.syms.push({ r: yr, i: yi }); if (this.syms.length > 2 * m.ns) this.syms.shift();
    this.nextAt += m.tu + m.tg;
    if (this.syms.length >= m.ns + 1) this.tryFrame();
  }
  /** Is the symbol [ns] back symbol 0 (its time references fit), and which whole-carrier shift? Then the FAC. */
  private tryFrame(): void {
    const mode = this.mode!, m = MODES[mode], s0 = this.syms.length - m.ns, sym = this.syms[s0];
    let best = 0, bestM = 0, total = 0;
    for (let sh = -60; sh <= 60; sh++) {
      let cr = 0, ci = 0, e = 0;
      for (let j = 0; j + 1 < m.timeRef.length; j++) {
        const [k1, p1] = m.timeRef[j], [k2, p2] = m.timeRef[j + 1], a = k1 + sh + 120, b = k2 + sh + 120;
        if (a < 0 || b > 480) continue;
        // Y1 conj(Y2) against U1 conj(U2): a common phase and the channel's slow tilt cancel
        const xr = sym.r[a] * sym.r[b] + sym.i[a] * sym.i[b], xi = sym.i[a] * sym.r[b] - sym.r[a] * sym.i[b], ph = 2 * Math.PI * (p1 - p2) / 1024;
        cr += xr * Math.cos(ph) + xi * Math.sin(ph); ci += xi * Math.cos(ph) - xr * Math.sin(ph); e += Math.hypot(xr, xi);
      }
      const v = cr / (e || 1); total += Math.max(0, v); if (v > bestM) { bestM = v; best = sh; }
    }
    if (bestM < 0.6) return;
    // symbol 0 found: the frame's FAC, channel from the gain references of each symbol
    const occ = this.status.fac?.occupancy ?? 3, cells: number[] = [];
    for (let s = 0; s < m.ns; s++) {
      const fac = m.fac[s]; if (!fac.length) continue;
      const y = this.syms[s0 + s], pil = pilots(mode, occ, s), pk = [...pil.keys()].sort((a, b) => a - b);
      const H = (k: number): [number, number] => {
        // linear between the nearest references below and above
        let lo = pk[0], hi = pk[pk.length - 1]; for (const p of pk) { if (p <= k) lo = p; if (p >= k) { hi = p; break; } }
        const h = (q: number): [number, number] => { const P = pil.get(q)!, j = q + best + 120, ur = Math.cos(2 * Math.PI * P.phase / 1024) * P.a, ui = Math.sin(2 * Math.PI * P.phase / 1024) * P.a, dn = ur * ur + ui * ui; return [(y.r[j] * ur + y.i[j] * ui) / dn, (y.i[j] * ur - y.r[j] * ui) / dn]; };
        const a = h(lo); if (hi === lo) return a; const b = h(hi), f = (k - lo) / (hi - lo); return [a[0] + f * (b[0] - a[0]), a[1] + f * (b[1] - a[1])];
      };
      for (const k of fac) {
        const [hr, hi] = H(k), j = k + best + 120, dn = hr * hr + hi * hi || 1e-12;
        const zr = (y.r[j] * hr + y.i[j] * hi) / dn, zi = (y.i[j] * hr - y.r[j] * hi) / dn;
        cells.push(-zr, -zi);   // 4-QAM: a 0 is +, so a 1 is positive here
      }
    }
    this.status.frames++; this.status.cfoHz = Math.round((best + this.cfo) * FS / m.tu * 10) / 10;
    const bits = facDecode(cells);
    if (bits) {
      const f = parseFac(bits); this.status.facOk++; this.status.fac = f; this.status.services.set(f.serviceId, f); this.onFac(f);
    } else this.status.facBad++;
    this.onStatus(this.status);
    this.syms.splice(0, s0 + m.ns - 1);   // keep the last symbol: the next frame's symbol 0 follows
    void total;
  }
}

// ---- transmit side, for tests -----------------------------------------------------------------------------------------
/** Frames of complex baseband (interleaved) at 48 kHz: pilots, the FAC, random 4-QAM in every other cell. */
export function drmFrames(mode: DrmMode, occ: number, facs: Uint8Array[], seed = 1): Float32Array {
  const m = MODES[mode], [kmin, kmax] = KRANGE[mode][occ], ts = m.tu + m.tg, out = new Float32Array(2 * facs.length * m.ns * ts);
  let rs = seed; const rnd = () => { rs = (rs * 1664525 + 1013904223) >>> 0; return rs >>> 31; };
  for (let f = 0; f < facs.length; f++) {
    const y = facEncode(facs[f]); let c = 0;
    for (let s = 0; s < m.ns; s++) {
      const pil = pilots(mode, occ, s), facK = new Set(m.fac[s]), cr = new Map<number, [number, number]>();
      for (let k = kmin; k <= kmax; k++) {
        if (k === 0 || (mode === 'A' && Math.abs(k) <= 1)) continue;
        const p = pil.get(k);
        if (p) cr.set(k, [p.a * Math.cos(2 * Math.PI * p.phase / 1024), p.a * Math.sin(2 * Math.PI * p.phase / 1024)]);
        else if (facK.has(k)) { cr.set(k, [(1 - 2 * y[c]) / Math.SQRT2, (1 - 2 * y[c + 1]) / Math.SQRT2]); c += 2; }
        else cr.set(k, [(1 - 2 * rnd()) / Math.SQRT2, (1 - 2 * rnd()) / Math.SQRT2]);
      }
      const at = (f * m.ns + s) * ts;
      for (let n = 0; n < ts; n++) {
        let r = 0, i = 0; const t = n - m.tg;
        for (const [k, [a, b]] of cr) { const w = 2 * Math.PI * k * t / m.tu, cs = Math.cos(w), sn = Math.sin(w); r += a * cs - b * sn; i += a * sn + b * cs; }
        out[2 * (at + n)] = r / 16; out[2 * (at + n) + 1] = i / 16;
      }
    }
  }
  return out;
}
