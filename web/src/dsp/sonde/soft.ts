/**
 * FORK: a better ear for weather balloons. An FM discriminator needs a strong signal: below about 10 dB in the whole channel
 * it clicks, and the clicks are wrong bits. Here a sonde's two tones are found in the channel's own averaged spectrum, each is
 * listened to through a filter exactly one symbol long, and three symbols at a time are compared with every way they could
 * have been sent (non-coherent multi-symbol detection of a continuous-phase FSK). The symbol timing comes from the line at the
 * symbol rate in how different the two tones are, so it holds through noise that would have a zero-crossing clock slipping.
 * Frames go to upstream's own frame decoders. Written from the textbook method; no code taken from elsewhere.
 */
import { fft, hann } from '../../fft.js';
import type { SondeFrame, SondeSink } from './types.js';
import { Rs41Decoder, RS41_BAUD, RS41_HEADER, RS41_SYMS } from './rs41.js';
import { DfmDecoder, dfmHamming, DFM_BAUD, DFM_HEADER, DFM_SYMS } from './dfm.js';
import { M10Decoder, M10_HEADER, M10_SYMS } from './m10.js';
import { Mts01Decoder, MTS01_BAUD, MTS01_HEADER, MTS01_SYMS } from './mts01.js';
import { Lms6Decoder, LmsxDecoder, LMS6_BLOCK, LMS6_HEADER, LMS6_SYMS, LMSX_SYMS } from './lms6.js';
import { MrzDecoder, MRZ_BAUD, MRZ_HEADER, MRZ_SYMS } from './mrz.js';

const NF = 512;

/** The channel's averaged spectrum, and where in it a pair of tones sits. */
export class ToneFinder {
  private readonly win = hann(NF);
  private readonly bi = new Float32Array(NF); private readonly bq = new Float32Array(NF); private fill = 0;
  private readonly re = new Float32Array(NF); private readonly im = new Float32Array(NF);
  /** Power by bin, 0 Hz at NF / 2. */
  readonly p = new Float32Array(NF);
  private readonly cum = new Float64Array(NF + 1);
  /** Spectra averaged so far (it takes a few before the picture means anything). */
  looks = 0;
  readonly binHz: number;
  constructor(rate: number, private readonly half: number, private readonly alpha = 1 / 32) { this.binHz = rate / NF; }

  /** Channel samples; true each time a new spectrum went in. */
  push(oi: Float32Array, oq: Float32Array, n: number): boolean {
    let done = false;
    for (let k = 0; k < n; k++) {
      this.bi[this.fill] = oi[k]; this.bq[this.fill] = oq[k];
      if (++this.fill < NF) continue;
      this.fill = 0; done = true; this.looks++;
      const re = this.re, im = this.im, w = this.win;
      for (let j = 0; j < NF; j++) { re[j] = this.bi[j] * w[j]; im[j] = this.bq[j] * w[j]; }
      fft(re, im);
      const a = Math.max(this.alpha, 1 / this.looks);
      for (let j = 0; j < NF; j++) { const s = (j + NF / 2) & (NF - 1); this.p[s] += (re[j] * re[j] + im[j] * im[j] - this.p[s]) * a; }
    }
    return done;
  }
  /** The channel moved by `hz`: keep the picture, shifted. */
  shift(hz: number): void {
    const by = Math.round(hz / this.binHz); if (!by) return;
    const old = this.p.slice();
    for (let k = 0; k < NF; k++) { const j = k + by; this.p[k] = j >= 0 && j < NF ? old[j] : 0; }
  }
  /**
   * Where the signal's middle is, within `off` of the channel's. Tones a symbol rate apart and more make two humps: the best
   * pair of equal ones, `devLo`..`devHi` either side of the middle. Closer ones (`devLo` under half the rate) melt into a
   * single hump, whose middle is where a window about as wide holds the most; `dev` is then 0.
   * `score` is the strength over the floor (0 = nothing there).
   */
  find(baud: number, devLo: number, devHi: number, off: number): { mid: number; dev: number; score: number } {
    const b = this.binHz, C = NF / 2, cum = this.cum, edge = Math.floor(this.half / b);
    for (let k = 0; k < NF; k++) cum[k + 1] = cum[k] + this.p[k];
    let w = Math.max(1, Math.round(0.15 * baud / b));
    const at = (k: number) => (cum[k + w + 1] - cum[k - w]) / (2 * w + 1);
    // the floor: the quieter quarter of what the channel filter lets through
    const lv: number[] = []; for (let k = C - edge; k <= C + edge; k += w) lv.push(at(k));
    lv.sort((x, y) => x - y);
    const floor = lv[lv.length >> 2] || 1e-20;
    const d0 = Math.max(1, Math.round(devLo / b)), d1 = Math.round(devHi / b), o = Math.round(off / b);
    let best = 0, bc = 0, bd = 0;
    if (devLo < 0.4 * baud) {
      w = Math.round(0.55 * baud / b);
      for (let c = -o; c <= o; c++) { if (Math.abs(c) + w > edge) continue; const v = at(C + c); if (v > best) { best = v; bc = c; } }
      return { mid: bc * b, dev: 0, score: Math.max(0, best / floor - 1) };
    }
    for (let c = -o; c <= o; c++) for (let d = d0; d <= d1; d++) {
      if (Math.abs(c) + d > edge) break;
      const x = at(C + c - d) - floor, y = at(C + c + d) - floor;
      if (x <= 0 || y <= 0) continue;
      const s = x * y; if (s > best) { best = s; bc = c; bd = d; }
    }
    return { mid: bc * b, dev: bd * b, score: Math.sqrt(best) / floor };
  }
  /** A bare carrier: nearly all that stands over the floor is one spike. Every sonde spreads itself over kilohertz. */
  plain(): boolean {
    const C = NF / 2, edge = Math.floor(this.half / this.binHz), v = this.p.slice(C - edge, C + edge + 1), floor = Float32Array.from(v).sort()[v.length >> 2] || 1e-20;
    let pk = 0; for (let k = 1; k < v.length; k++) if (v[k] > v[pk]) pk = k;
    if (v[pk] < 8 * floor) return false;
    // twice the floor and more counts as signal, so that the noise's own ups and downs do not
    let all = 0, spike = 0;
    for (let k = 0; k < v.length; k++) { const x = v[k] - floor; if (x < floor) continue; all += x; if (Math.abs(k - pk) <= 3) spike += x; }
    return spike > 0.93 * all;
  }
}

/** Milliseconds a carrier may go without any modulation before it is taken for what it is: interference, not a sonde. */
export const PLAIN_MS = 6000;

/** What to look for in the symbols of one modem. */
export interface SoftSpec {
  name: string; header: string; syms: number;
  /** Wrong symbols allowed in the header. */
  maxErr: number;
  /**
   * Frames follow each other without a gap, so a header stands on both sides of every one. This many wrong in the two
   * together start a chain; one being followed is held through far worse. Data can look like a header, and repeat from frame
   * to frame, so a few chains are followed side by side until one gives a decoded frame: then only that one counts.
   */
  chain?: number;
  /** Whether a frame's own error correction finds it whole: a chain is only started and held by such frames. */
  sound?(soft: Float32Array): boolean;
  /** Symbols come in pairs of opposites (Manchester), the first pair starting this many symbols after the header: decided together. */
  pairs?: number;
  /** The frame can end before `syms`, half way through a pair: two sure symbols that are alike stand against the pair. */
  ends?: boolean;
  /**
   * Soft symbols after the header, positive = the header's 1. `upper`: the header's 1 is the upper tone. `at`: symbols counted
   * at the header. `lane`, `fresh`: which chain the frame belongs to, and whether it is that chain's first. True = it decoded.
   */
  onFrame(soft: Float32Array, upper: boolean, at: number, lane: number, fresh: boolean): boolean;
}
interface Match { hi: number; lo: number; mHi: number; mLo: number; len: number }
interface Pending { spec: number; at: number; up: boolean; err: number; lane: number }
/** A chain of frames being followed: its last good one, and whether any has decoded. */
interface Chain { at: number; up: boolean; err: number; proven: boolean }
/** Chains followed side by side. */
export const LANES = 3;
/** Wrong symbols in two headers that a chain being followed is held through (a quarter of them; chance makes half). */
const CHAIN_HOLD = 16;
/** Frames waiting for their last symbols; a full list lets the worst header go. */
const MAX_PEND = 16;

function pop32(x: number): number {
  x = x - ((x >>> 1) & 0x55555555); x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  return Math.imul((x + (x >>> 4)) & 0x0f0f0f0f, 0x01010101) >>> 24;
}
/** Symbols between looks at the tuning and the tone spacing. */
const LOOP = 64;

/** The bytes a DFM's Hamming code can correct (all but one bit right). */
const DFM_OK = Uint8Array.from({ length: 256 }, (_, v) => { for (let n = 0; n < 16; n++) { let x = v ^ dfmHamming(n), c = 0; while (x) { x &= x - 1; c++; } if (c < 2) return 1; } return 0; });
/** A true DFM frame has (nearly) all of its 33 interleaved codewords in order; chance leaves about 19. */
export function dfmSound(soft: Float32Array): boolean {
  let ok = 0;
  for (const [start, L] of [[0, 7], [56, 13], [160, 13]]) for (let i = 0; i < L; i++) {
    let v = 0; for (let j = 0; j < 8; j++) { const b = 2 * (start + L * j + i); v = (v << 1) | (soft[b + 1] >= soft[b] ? 1 : 0); }
    ok += DFM_OK[v];
  }
  return ok >= 27;
}

/**
 * One symbol rate: a filter one symbol long on each tone, the symbol clock, and the header search of every type that uses
 * the rate. A sonde's phase never jumps, so what a symbol does to it shows in the next one: each symbol is decided together
 * with its two neighbors (the best of eight ways through three symbols), which is worth several dB over one at a time when
 * the tones are close together, as an RS41's are. The same phases tell how far off the tuning and the spacing are.
 */
export class SoftFsk {
  private readonly len: number; private readonly inc: number;
  /** The middle and half the spacing of the tones, radians a sample; `h` is the spacing over the symbol rate. */
  private wMid = 0; private h: number;
  // down to the middle of the tones, then a running one-symbol sum on each tone: they drive the clock
  private oc = 1; private os = 0; private pc = 1; private ps = 0; private rc = 1; private rs = 0; private qc = 1; private qs = 0;
  private readonly ring: Float32Array[]; private rp = 0; private readonly sum = new Float64Array(4); private fix = 0;
  // the clock: `ph` runs 0..1 over a symbol; the timing line is measured against a free-running phase
  private ph = 0; private tr = 1; private ti = 0; private readonly sr: number; private readonly si: number;
  private lr = 0; private li = 0; private la = 0; private readonly leak: number; private n = 0;
  // this symbol's sum on each tone, its phase counted from the symbol's start
  private ac = 1; private as = 0; private up = 0; private uq = 0; private dp = 0; private dq = 0;
  /** Per symbol: both sums (upper re, im, lower re, im) and the soft decision. */
  private readonly z: Float32Array; private readonly soft: Float32Array; private readonly mask: number;
  private hi = 0; private lo = 0; private count = 0; private last = 1;
  private readonly match: Match[] = []; private pend: Pending[] = []; private readonly chains: (Chain | null)[][];
  // the tuning loop
  private readonly loop = new Float64Array(9); private loopN = 0;
  /** How well the phases hang together (1 = perfectly, 0 = noise or a wrong tuning), and symbols since they last did. */
  hold = 0; private lost = 1e9;
  constructor(readonly baud: number, private readonly rate: number, readonly devLo: number, readonly devHi: number, dev: number, private readonly specs: SoftSpec[]) {
    this.len = Math.max(2, Math.round(rate / baud)); this.inc = baud / rate;
    this.ring = [0, 1, 2, 3].map(() => new Float32Array(this.len));
    this.sr = Math.cos(2 * Math.PI * this.inc); this.si = -Math.sin(2 * Math.PI * this.inc);
    this.leak = Math.exp(-this.inc / 120);
    let need = 0; for (const s of specs) need = Math.max(need, s.syms + 2 * s.header.length);
    let size = 256; while (size < need + 64) size *= 2;
    this.soft = new Float32Array(size); this.z = new Float32Array(4 * size); this.mask = size - 1;
    for (const s of specs) {
      let h = 0, l = 0; const n = s.header.length;
      for (let i = 0; i < n; i++) { h = ((h << 1) | (l >>> 31)) >>> 0; l = ((l << 1) | (s.header.charCodeAt(i) === 49 ? 1 : 0)) >>> 0; }
      this.match.push({ hi: h, lo: l, len: n, mLo: n >= 32 ? 0xffffffff : ((1 << n) >>> 0) - 1, mHi: n >= 64 ? 0xffffffff : n > 32 ? ((1 << (n - 32)) >>> 0) - 1 : 0 });
    }
    this.chains = specs.map(() => new Array<Chain | null>(LANES).fill(null));
    this.h = 2 * dev / baud; this.retune();
  }
  /** Hz: the middle of the tones in the channel, and half their spacing. */
  get mid(): number { return this.wMid * this.rate / (2 * Math.PI); }
  get dev(): number { return this.h * this.baud / 2; }
  get locked(): boolean { return this.lost < this.baud; }
  private retune(): void {
    this.pc = Math.cos(this.wMid); this.ps = -Math.sin(this.wMid);
    const w = Math.PI * this.h * this.inc; this.qc = Math.cos(w); this.qs = Math.sin(w);
  }
  /** Start looking around `mid` Hz (the loop takes over from there); `dev` only when it is far from the one in use. */
  tune(mid: number, dev = 0): void {
    this.wMid = 2 * Math.PI * mid / this.rate;
    // the loop finds the spacing by itself from within one symbol rate of it, not from further
    if (dev && Math.abs(2 * dev / this.baud - this.h) > 0.7) this.h = 2 * dev / this.baud;
    this.retune();
  }

  push(oi: Float32Array, oq: Float32Array, n: number): void {
    const { sum: s, ring: r, len, inc, leak } = this;
    for (let k = 0; k < n; k++) {
      const x = oi[k] * this.oc - oq[k] * this.os, y = oi[k] * this.os + oq[k] * this.oc;
      const oc = this.oc * this.pc - this.os * this.ps; this.os = this.oc * this.ps + this.os * this.pc; this.oc = oc;
      // the running sums: the lower tone's oscillator is the upper one's mirror image
      const p = this.rp, xc = x * this.rc, ys = y * this.rs, yc = y * this.rc, xs = x * this.rs;
      const a = xc + ys, b = yc - xs, c = xc - ys, d = yc + xs;
      s[0] += a - r[0][p]; s[1] += b - r[1][p]; s[2] += c - r[2][p]; s[3] += d - r[3][p];
      r[0][p] = a; r[1][p] = b; r[2][p] = c; r[3][p] = d;
      const rc = this.rc * this.qc - this.rs * this.qs; this.rs = this.rc * this.qs + this.rs * this.qc; this.rc = rc;
      this.rp = p + 1 === len ? 0 : p + 1;
      // the timing line: the difference between the tones swings once a symbol, largest when the sums hold exactly one
      let df = s[0] * s[0] + s[1] * s[1] - s[2] * s[2] - s[3] * s[3]; if (df < 0) df = -df;
      this.lr = this.lr * leak + df * this.tr; this.li = this.li * leak + df * this.ti; this.la = this.la * leak + df;
      const tr = this.tr * this.sr - this.ti * this.si; this.ti = this.tr * this.si + this.ti * this.sr; this.tr = tr;
      // this symbol's own sums, the sample a boundary falls in shared between two symbols
      const was = this.ph; this.ph += inc;
      const f = this.ph >= 1 ? (1 - was) / inc : 1;
      this.up += f * (x * this.ac + y * this.as); this.uq += f * (y * this.ac - x * this.as);
      this.dp += f * (x * this.ac - y * this.as); this.dq += f * (y * this.ac + x * this.as);
      if (this.ph >= 1) {
        this.ph -= 1;
        this.symbol();
        this.track();
        const g = Math.max(0, Math.min(1, this.ph / inc));                      // the rest of the sample, the start of the next symbol
        this.up = g * x; this.uq = g * y; this.dp = g * x; this.dq = g * y;
        const t = Math.PI * this.h * (this.ph + inc / 2); this.ac = Math.cos(t); this.as = Math.sin(t);
      } else { const ac = this.ac * this.qc - this.as * this.qs; this.as = this.ac * this.qs + this.as * this.qc; this.ac = ac; }
    }
    // rounding: put the oscillators back on the unit circle and rebuild the sums now and then
    let m = 1 / Math.hypot(this.oc, this.os); this.oc *= m; this.os *= m;
    m = 1 / Math.hypot(this.rc, this.rs); this.rc *= m; this.rs *= m;
    m = 1 / Math.hypot(this.tr, this.ti); this.tr *= m; this.ti *= m;
    if ((this.fix += n) > 20_000) { this.fix = 0; for (let t = 0; t < 4; t++) { let v = 0; for (const q of r[t]) v += q; s[t] = v; } }
  }

  /** Every few symbols: nudge the clock so its boundaries fall on the timing line's crest. */
  private track(): void {
    if (++this.n < 4) return; this.n = 0;
    // through a long run of one symbol there is no line to follow: the clock runs on as it was
    if (Math.abs(this.lr) + Math.abs(this.li) < 0.04 * this.la) return;
    // the free-running phase is one sample ahead by now, and sums a whole number of samples long crest a little off the boundary
    const now = -Math.atan2(this.ti, this.tr) / (2 * Math.PI) - this.inc, crest = -Math.atan2(this.li, this.lr) / (2 * Math.PI) - (this.len * this.inc - 1) / 2;
    let e = crest - (now - this.ph); e -= Math.round(e);
    this.ph -= e * 0.12;   // just under 0 is fine (this symbol starts a little later); held at 0 the clock could never go back
  }

  /** A symbol's sums are in: decide the one before it, with its neighbors. */
  private symbol(): void {
    const M = this.mask, z = this.z, i = 4 * (this.count & M);
    z[i] = this.up; z[i + 1] = this.uq; z[i + 2] = this.dp; z[i + 3] = this.dq;
    const c = this.count++ - 1;
    if (c < 1) return;
    const A = 4 * ((c - 1) & M), B = 4 * (c & M), w = Math.PI * this.h, r1 = Math.cos(w), s1 = Math.sin(w), r2 = Math.cos(2 * w), s2 = Math.sin(2 * w);
    let best0 = 0, best1 = 0;
    for (let a = 0; a < 2; a++) for (let b = 0; b < 2; b++) {
      // turn the later symbols back by what the earlier ones did to the phase: +w for the upper tone, -w for the lower
      const sa = a ? -s1 : s1;
      const x0 = z[A + (a ? 0 : 2)], y0 = z[A + (a ? 1 : 3)], x1 = z[B + (b ? 0 : 2)], y1 = z[B + (b ? 1 : 3)];
      const re = x0 + x1 * r1 - y1 * sa, im = y0 + x1 * sa + y1 * r1;
      const net = a + b - 1, cr = net ? r2 : 1, ci = net ? (net > 0 ? -s2 : s2) : 0;
      for (let q = 0; q < 2; q++) {
        const x2 = z[i + (q ? 0 : 2)], y2 = z[i + (q ? 1 : 3)], u = re + x2 * cr - y2 * ci, v = im + x2 * ci + y2 * cr, e = u * u + v * v;
        if (b) { if (e > best1) best1 = e; } else if (e > best0) best0 = e;
      }
    }
    const v = Math.sqrt(best1) - Math.sqrt(best0);
    this.adapt(A, B, v > 0 ? 1 : 0);
    this.decided(c, v);
  }

  /**
   * The turn from one symbol to the next against what the decisions say it should be. Every turn shows the tuning; only a
   * symbol that repeats shows the spacing (after a change of tone the two halves of the error cancel), so the four kinds of
   * step are kept apart. Their agreement is the lock: a wrong spacing or tuning turns some of them against the others.
   */
  private adapt(A: number, B: number, bit: number): void {
    const z = this.z, L = this.loop, a = this.last ? 0 : 2, b = bit ? 0 : 2, k = 4 * this.last + 2 * bit;
    const x0 = z[A + a], y0 = z[A + a + 1], x1 = z[B + b], y1 = z[B + b + 1];
    L[k] += x1 * x0 + y1 * y0; L[k + 1] += y1 * x0 - x1 * y0; L[8] += (x0 * x0 + y0 * y0 + x1 * x1 + y1 * y1) / 2;
    this.last = bit; this.lost++;
    if (++this.loopN < LOOP) return;
    this.loopN = 0;
    const c = Math.cos(Math.PI * this.h), s = Math.sin(Math.PI * this.h);
    let re = 0, im = 0;
    for (let j = 0; j < 8; j += 2) { const t = j < 4 ? s : -s, x = L[j] * c - L[j + 1] * t; L[j + 1] = L[j] * t + L[j + 1] * c; L[j] = x; re += x; im += L[j + 1]; }
    const now = L[8] > 0 ? re / L[8] : 0;
    this.hold += (now - this.hold) * 0.2;
    if (this.hold > 0.7) this.lost = 0;
    if (now > 0.3) {
      const off = Math.atan2(im, re), turn = (v: number) => v - 2 * Math.PI * Math.round(v / (2 * Math.PI));
      this.wMid += 0.25 * off * this.inc;
      const dd = Math.hypot(L[0], L[1]), uu = Math.hypot(L[6], L[7]);
      if (dd + uu > 0.05 * L[8]) this.h += 0.15 * (uu * turn(Math.atan2(L[7], L[6]) - off) - dd * turn(Math.atan2(L[1], L[0]) - off)) / (Math.PI * (uu + dd));
      this.h = Math.max(2 * this.devLo / this.baud, Math.min(2 * this.devHi / this.baud, this.h));
      this.retune();
    }
    L.fill(0);
  }

  /** Symbol `c` is decided: look for headers, hand over the frames that are complete. */
  private decided(c: number, v: number): void {
    this.soft[c & this.mask] = v;
    this.hi = ((this.hi << 1) | (this.lo >>> 31)) >>> 0; this.lo = ((this.lo << 1) | (v > 0 ? 1 : 0)) >>> 0;
    for (let i = 0; i < this.match.length; i++) {
      const m = this.match[i], s = this.specs[i];
      if (c + 1 < m.len) continue;
      const e = pop32(((this.hi ^ m.hi) & m.mHi) >>> 0) + pop32(((this.lo ^ m.lo) & m.mLo) >>> 0);
      let on = false;
      if (s.chain !== undefined) for (let l = 0; l < LANES; l++) {
        const ch = this.chains[i][l];
        if (ch && (c - ch.at) % (s.syms + m.len) === 0) { this.wait({ spec: i, at: c, up: ch.up, err: ch.up ? e : m.len - e, lane: l }); on = true; }
      }
      if (on) continue;
      const up = e * 2 <= m.len, err = up ? e : m.len - e;
      if (err > s.maxErr) continue;
      // the same header a symbol early or late: keep the better fit
      const old = this.pend.find(p => p.spec === i && c - p.at < 4);
      if (old) { if (old.lane < 0 && err < old.err) { old.at = c; old.err = err; old.up = up; } continue; }
      this.wait({ spec: i, at: c, up, err, lane: -1 });
    }
    if (!this.pend.length) return;
    let gone = false;
    for (const p of this.pend) {
      const s = this.specs[p.spec], need = s.syms + (s.chain !== undefined ? s.header.length : 0) + 2;
      if (c - p.at < need) continue;
      gone = true;
      const out = new Float32Array(s.syms);
      if (s.pairs !== undefined) this.inPairs(p.at + 1, s.syms, s.pairs, out, s.ends);
      else for (let k = 0; k < s.syms; k++) out[k] = this.soft[(p.at + 1 + k) & this.mask];
      if (!p.up) for (let k = 0; k < s.syms; k++) out[k] = -out[k];
      const i = p.spec; p.spec = -1;
      if (s.chain === undefined) { s.onFrame(out, p.up, p.at, 0, false); continue; }
      const fresh = p.lane < 0, l = this.linked(i, p, s, out);
      if (l < 0 || !s.onFrame(out, p.up, p.at, l, fresh)) continue;
      // it decoded: this is the chain, the others were look-alikes
      this.chains[i].forEach((ch, k) => { if (k === l) ch!.proven = true; else this.chains[i][k] = null; });
    }
    if (gone) this.pend = this.pend.filter(p => p.spec >= 0);
  }
  private wait(p: Pending): void {
    if (this.pend.length >= MAX_PEND) {
      let w = 0; for (let k = 1; k < this.pend.length; k++) if (this.pend[k].lane < 0 && (this.pend[w].lane >= 0 || this.pend[k].err > this.pend[w].err)) w = k;
      if (p.lane < 0 && this.pend[w].err <= p.err) return;
      this.pend.splice(w, 1);
    }
    this.pend.push(p);
  }
  /** The chain that a frame of a type that sends them back to back belongs to or starts; -1 = none. */
  private linked(i: number, p: Pending, s: SoftSpec, frame: Float32Array): number {
    const L = s.header.length, P = s.syms + L, ch = this.chains[i];
    let e = p.err;
    for (let k = 0; k < L; k++) if ((this.soft[(p.at + 1 + s.syms + k) & this.mask] > 0) !== (p.up === (s.header.charCodeAt(k) === 49))) e++;
    const sound = !s.sound || s.sound(frame);
    if (p.lane >= 0) {
      const c = ch[p.lane];
      if (!c) return -1;
      if (e <= CHAIN_HOLD && sound) { c.at = p.at; c.err += (e - c.err) * 0.3; return p.lane; }
      if (p.at - c.at > 4 * P) ch[p.lane] = null;
      return -1;
    }
    if (e > s.chain! || !sound || ch.some(c => c?.proven)) return -1;
    let l = ch.indexOf(null);
    if (l < 0) { l = 0; for (let k = 1; k < LANES; k++) if (ch[k]!.err > ch[l]!.err) l = k; if (e + 1 >= ch[l]!.err) return -1; }
    ch[l] = { at: p.at, up: p.up, err: e, proven: false };
    return l;
  }

  /** Manchester pairs: each is upper-lower or lower-upper, so three pairs in a row have eight ways through six symbols. */
  private inPairs(from: number, n: number, skip: number, out: Float32Array, ends = false): void {
    const M = this.mask, z = this.z, w = Math.PI * this.h, r = Math.cos(w), s = Math.sin(w);
    for (let k = 0; k < skip; k++) out[k] = this.soft[(from + k) & M];
    // a pair turns the phase there and back, so every pair starts where the last one did
    const pr = (at: number, hiFirst: boolean): [number, number] => {
      const a = 4 * (at & M), b = 4 * ((at + 1) & M), i = hiFirst ? 0 : 2, j = 2 - i, q = hiFirst ? -s : s;
      return [z[a + i] + z[b + j] * r - z[b + j + 1] * q, z[a + i + 1] + z[b + j] * q + z[b + j + 1] * r];
    };
    const np = (n - skip) >> 1, P = new Float32Array(4 * (np + 2));
    for (let k = -1; k <= np; k++) { const u = pr(from + skip + 2 * k, true), d = pr(from + skip + 2 * k, false); P.set([u[0], u[1], d[0], d[1]], 4 * (k + 1)); }
    let sure = Infinity;
    if (ends) { sure = 0; for (let k = 0; k < n; k++) sure += Math.abs(this.soft[(from + k) & M]); sure *= 0.6 / n; }
    for (let k = 0; k < np; k++) {
      const s0 = this.soft[(from + skip + 2 * k) & M], s1 = this.soft[(from + skip + 2 * k + 1) & M];
      if (s0 * s1 > 0 && Math.abs(s0) > sure && Math.abs(s1) > sure) { out[skip + 2 * k] = s0; out[skip + 2 * k + 1] = s1; continue; }
      let b1 = 0, b0 = 0;
      for (let m = 0; m < 8; m++) {
        const a = 4 * k + (m & 1) * 2, b = 4 * (k + 1) + (m >> 1 & 1) * 2, c = 4 * (k + 2) + (m >> 2) * 2;
        const x = P[a] + P[b] + P[c], y = P[a + 1] + P[b + 1] + P[c + 1], e = x * x + y * y;
        if (m & 2) { if (e > b0) b0 = e; } else if (e > b1) b1 = e;
      }
      const v = Math.sqrt(b1) - Math.sqrt(b0);
      out[skip + 2 * k] = v; out[skip + 2 * k + 1] = -v;
    }
    for (let k = skip + 2 * np; k < n; k++) out[k] = this.soft[(from + k) & M];
  }
}

/** The types this bank reads; upstream's discriminator decoders of the same names are left out of a channel that has one. */
export const SOFT_TYPES = new Set(['RS41', 'DFM', 'M10', 'MTS01', 'LMS6', 'LMSX', 'MRZ']);

/** Every two-tone sonde on one channel (complex samples at `rate`, the channel filter passing ±`half`). */
export class SoftBank {
  readonly finder: ToneFinder;
  private readonly modems: SoftFsk[];
  private next = 4;
  /** The last modem to give a frame, and the samples since: it says where the signal's middle is, and the others rest. */
  private best: SoftFsk | null = null; private bestAge = 0;
  constructor(private readonly rate: number, private readonly half: number, sink: SondeSink) {
    this.finder = new ToneFinder(rate, half);
    let from: SoftFsk | null = null;
    const give = (r: SondeFrame | SondeFrame[] | null): boolean => {
      if (!r || (this.best && this.best !== from && this.bestAge < 0.5 * this.rate)) return false;   // the M10 pair can both read the first one
      let any = false;
      for (const f of Array.isArray(r) ? r : [r]) if (f.serial) { any = true; this.bestAge = 0; sink(f); }
      // of the two M10 modems the one whose rate is the sonde's own holds better, whichever of them was first
      if (any && this.best !== from) this.best = from && meteo.includes(from) ? (meteo[0].hold > meteo[1].hold ? meteo[0] : meteo[1]) : from;
      return any;
    };
    const rs41 = new Rs41Decoder(), dfm: DfmDecoder[] = [], m10 = new M10Decoder(), mts = new Mts01Decoder(), lms = new Lms6Decoder(), lmsx = new LmsxDecoder(), mrz = new MrzDecoder();
    let lastLms = -1e9;
    const modem = (baud: number, lo: number, hi: number, dev: number, specs: SoftSpec[]): SoftFsk => {
      const m: SoftFsk = new SoftFsk(baud, rate, lo, hi, dev, specs.map(s => ({ ...s, onFrame: (a, b, c, d, e) => { from = m; return s.onFrame(a, b, c, d, e); } })));
      return m;
    };
    // the M10 sends 9615 symbols a second, the M20 (and the 2025 M10) 9600
    const meteo = [9615, 9600].map(baud => modem(baud, 3500, 10_500, 5500, [{ name: 'M10', header: M10_HEADER, syms: M10_SYMS, maxErr: 3, pairs: 1, ends: true, onFrame: s => give(m10.decode(s)) }]));
    this.modems = [
      modem(RS41_BAUD, 1450, 3000, 1900, [
        { name: 'RS41', header: RS41_HEADER, syms: RS41_SYMS, maxErr: 10, onFrame: s => give(rs41.decode(s)) },
        { name: 'LMS6', header: LMS6_HEADER, syms: LMS6_SYMS, maxErr: 10, onFrame: (s, _u, at) => { const period = LMS6_BLOCK * 16, next = Math.abs(at - lastLms - period) < 0.05 * period; lastLms = at; return give(lms.decode(s, next)); } },
        { name: 'LMSX', header: LMS6_HEADER, syms: LMSX_SYMS, maxErr: 10, onFrame: s => give(lmsx.decode(s)) },
      ]),
      modem(DFM_BAUD, 1300, 3600, 2500, [{ name: 'DFM', header: DFM_HEADER, syms: DFM_SYMS, maxErr: 6, chain: 10, sound: dfmSound, pairs: 0,
        onFrame: (s, up, _at, lane, fresh) => { if (fresh) dfm[lane] = new DfmDecoder(); return give(dfm[lane].decodeSoft(s, !up)); } }]),
      ...meteo,
      modem(MRZ_BAUD, 1300, 3600, 2400, [{ name: 'MRZ', header: MRZ_HEADER, syms: MRZ_SYMS, maxErr: 3, onFrame: s => give(mrz.decode(s)) }]),
      modem(MTS01_BAUD, 700, 3600, 2400, [{ name: 'MTS01', header: MTS01_HEADER, syms: MTS01_SYMS, maxErr: 3, onFrame: s => give(mts.decode(s)) }]),
    ];
  }
  push(oi: Float32Array, oq: Float32Array, n: number): void {
    this.bestAge += n;
    // one frequency, one sonde: once its type is known only that modem listens, until it has been silent for a minute
    const only = this.has ? this.best : null;
    if (this.finder.push(oi, oq, n) && this.finder.looks >= this.next) {
      this.next = this.finder.looks + 8;
      for (const m of this.modems) {
        if (only && m !== only) continue;
        const t = this.finder.find(m.baud, m.devLo, m.devHi, Math.min(4000, this.half - m.devLo));
        if (t.score < 0.2) continue;
        // a modem that has the signal follows it by itself, and one that is near finds it; else the spectrum says where to look
        if (m.locked || (m === this.best && this.bestAge < 3 * this.rate) || (Math.abs(t.mid - m.mid) < 0.15 * m.baud && (!t.dev || Math.abs(t.dev - m.dev) < 0.35 * m.baud))) continue;
        m.tune(t.mid, t.dev);
      }
    }
    for (const m of this.modems) if (!only || m === only) m.push(oi, oq, n);
  }
  /** Whether one of these modems has the channel to itself: it gave a frame within the last minute. */
  get has(): boolean { return this.best !== null && this.bestAge < 60 * this.rate; }
  /** Where the decoding signal's middle is, Hz from the channel's (null when nothing decodes). */
  offset(): number | null { return this.best && this.bestAge < 10 * this.rate ? this.best.mid : null; }
  /** The channel moved up by `hz`. */
  moved(hz: number): void { this.finder.shift(hz); for (const m of this.modems) m.tune(m.mid - hz); }
}
