/**
 * FORK: one JS8 speed's decoder, the way JS8Call and QSO Studio do it. A port of QSO Studio's crates/js8/src/decode.rs
 * (jbohack and the QSO Studio contributors, GPL-3.0-or-later), itself after JS8Call's JS8.cpp (Jordan Sherer KN4CRD, Allan
 * Bazinet W6BAZ, GPL-3.0). Upstream's grid decoder (decoder.ts) reads tones off a fixed grid and blanks what it has decoded.
 * This one mixes each candidate down to a baseband of its own, lines it up in time and pitch together, tries again just
 * beside that when a signal is clearly there, and takes a decoded signal out of the sound itself, following its fading,
 * so that the ones underneath can be read. Differences from the original: working rates with a power-of-two symbol, the
 * SNR as upstream measures it, and only as many second tries as a page has time for.
 */
import { fft } from '../../fft.js';
import { checkInfo, dataSym, frameTones, ldpcDecode, type Frame } from './codec.js';
import { dtRange, rawText, type Js8Decode } from './decoder.js';
import { SYMBOLS, symSamples, type Js8Mode } from './modes.js';
import { unpackFrame } from './message.js';

const F_LO = 100, F_HI = 3100, TAU = 2 * Math.PI;
/** The weakest synchronization worth a try, relative to the band's usual. */
const MIN_SYNC = 1.5, MAX_CANDS = 300;
/** Sync symbols, of 21, that must come through to go on, and that show a signal is really there. */
const SOME = 7, CLEAR = 9;
/** The most wrong bits, of 174, in a frame that is believed: straight, with symbols left out, and off to the side. */
const ERRORS = 60, ERRORS_LESS = 39, ERRORS_LEAST = 30, ERRORS_ASIDE = 40;
/** Samples a symbol in the baseband, and symbols in the long transform. */
const DOWN = 32, LONG = 128;
/** The filter that follows a signal's fading when it is taken out: a cosine-squared this long, seconds. */
const TRACK_S = 0.117;

interface Cand { hz: number; at: number; sync: number }
interface Copy { frame: Frame; tones: Uint8Array; hz: number; at: number; snr: number; drift: number }

/** A frame carries at least one character; anything else decoded is chance. */
const plausible = (f: Frame): boolean => { const u = unpackFrame(f); return u.kind !== 'data' || !!u.text; };

export class DeepDecoder {
  /** Samples past the frame the slot's buffer must hold. */
  readonly nfft: number;
  private readonly sym: number; private readonly size: number; private readonly win: Float32Array; private readonly winPower: number;
  private readonly re: Float32Array; private readonly im: Float32Array;
  private readonly lr: Float32Array; private readonly li: Float32Array;
  private readonly br = new Float32Array(LONG * DOWN); private readonly bi = new Float32Array(LONG * DOWN);
  private readonly cos = new Float64Array(DOWN); private readonly sin = new Float64Array(DOWN);
  private readonly amp = new Float64Array(SYMBOLS * 8);
  private readonly pr = new Float64Array(21 * DOWN); private readonly pi = new Float64Array(21 * DOWN);
  private noise = 1;
  constructor(readonly mode: Js8Mode) {
    const n = this.sym = symSamples(mode); this.nfft = 2 * n; this.size = n * LONG;
    this.win = new Float32Array(2 * n); let p = 0;
    for (let i = 0; i < 2 * n; i++) { const x = TAU * i / (2 * n), w = 0.3635819 - 0.4891775 * Math.cos(x) + 0.1365995 * Math.cos(2 * x) - 0.0106411 * Math.cos(3 * x); this.win[i] = w; p += w * w; }
    this.winPower = p;
    this.re = new Float32Array(2 * n); this.im = new Float32Array(2 * n);
    this.lr = new Float32Array(this.size); this.li = new Float32Array(this.size);
    for (let i = 0; i < DOWN; i++) { this.cos[i] = Math.cos(TAU * i / DOWN); this.sin[i] = -Math.sin(TAU * i / DOWN); }
  }

  /** Every frame in a buffer whose sample 0 is `t0` seconds after the slot began (t0 = delay + the early edge of the search). */
  decode(buf: Float32Array, t0: number, slotMs: number): Js8Decode[] {
    const m = this.mode, dd = Float32Array.from(buf), found: Copy[] = [];
    let any = false; for (let i = 0; i < dd.length; i++) if (dd[i]) { any = true; break; }
    if (!any) return [];
    for (let pass = 0; pass < 3; pass++) {
      const cands = this.search(dd, pass === 0); if (!cands.length) break;
      this.transform(dd);
      let more = false; const here: Copy[] = [];
      for (const c of cands) {
        // the rest of a signal just read, still in this pass's transform
        if (here.some(h => Math.abs(h.hz - c.hz) < 0.7 * m.spacing && Math.abs(h.at - c.at) < this.sym / 2)) continue;
        const d = this.copy(c); if (!d) continue;
        here.push(d); if (pass < 2) this.subtract(dd, d);
        if (found.some(o => o.frame.flags === d.frame.flags && o.frame.payload.every((b, i) => b === d.frame.payload[i]))) continue;
        found.push(d); more = true;
      }
      if (!more) break;
    }
    return found.map(d => ({
      mode: m.id, slotMs, hz: Math.round(d.hz * 10) / 10, snr: Math.max(-30, Math.min(40, Math.round(d.snr))), dt: Math.round((t0 + d.at / m.fs - m.delay) * 100) / 100,
      drift: Math.round(d.drift * 10) / 10, raw: rawText(d.frame.payload), flags: d.frame.flags, frame: unpackFrame(d.frame), tones: [...d.tones],
    })).sort((a, b) => a.hz - b.hz);
  }

  /** Places where the sync tones stand out, strongest first; also measures the noise. */
  private search(dd: Float32Array, first: boolean): Cand[] {
    const m = this.mode, n = this.sym, step = n / 4, binHz = m.spacing / 2, [early, late] = dtRange(m);
    const lags = Math.round((late - early) * m.fs / step) + 1, rows = Math.min(Math.floor((dd.length - 2 * n) / step) + 1, lags + 4 * SYMBOLS);
    const b0 = Math.round(F_LO / binHz), band = Math.round((F_HI - F_LO) / binHz) - 14, bins = band + 14;
    const power = new Float32Array(rows * bins), seven = new Float32Array(rows * band), { re, im, win } = this;
    for (let j = 0; j + 1 < rows + 1; j += 2) {   // two real rows in one transform
      const a = j * step, two = j + 1 < rows;
      for (let i = 0; i < 2 * n; i++) { re[i] = dd[a + i] * win[i]; im[i] = two ? dd[a + step + i] * win[i] : 0; }
      fft(re, im);
      for (let k = 0; k < bins; k++) {
        const p = b0 + k, q = 2 * n - p, ar = re[p] + re[q], ai = im[p] - im[q], cr = im[p] + im[q], ci = re[q] - re[p];
        power[j * bins + k] = (ar * ar + ai * ai) / 4; if (two) power[(j + 1) * bins + k] = (cr * cr + ci * ci) / 4;
      }
    }
    for (let j = 0; j < rows; j++) for (let k = 0; k < band; k++) { const r = j * bins + k; seven[j * band + k] = power[r] + power[r + 2] + power[r + 4] + power[r + 6] + power[r + 8] + power[r + 10] + power[r + 12]; }
    if (first) {
      const s: number[] = [], stride = Math.max(1, Math.floor(power.length / 4000)); for (let i = 0; i < power.length; i += stride) s.push(power[i]);
      s.sort((a, b) => a - b); this.noise = Math.max(1e-20, s[s.length >> 1] / Math.LN2 / this.winPower * n);   // power of the noise in one tone over one symbol
    }
    // the power on the expected tones against that on the other six, over the whole frame or without its first or last block
    const syncs = new Float32Array(lags * band), on = [0, 1, 2].map(() => new Float32Array(band)), all = [0, 1, 2].map(() => new Float32Array(band));
    for (let lag = 0; lag < lags; lag++) {
      for (let blk = 0; blk < 3; blk++) {
        const o = on[blk].fill(0), l = all[blk].fill(0);
        for (let i = 0; i < 7; i++) {
          const at = lag + 4 * (i + 36 * blk); if (at >= rows) continue;
          const r = at * bins + 2 * m.costas[blk][i], q = at * band;
          for (let k = 0; k < band; k++) { o[k] += power[r + k]; l[k] += seven[q + k]; }
        }
      }
      const [o0, o1, o2] = on, [a0, a1, a2] = all;
      for (let k = 0; k < band; k++) {
        const o = o0[k] + o1[k], a = a0[k] + a1[k], p = o1[k] + o2[k], b = a1[k] + a2[k], w = o + o2[k], c = a + a2[k];
        syncs[lag * band + k] = 6 * Math.max(w / (c - w + 1e-30), o / (a - o + 1e-30), p / (b - p + 1e-30));
      }
    }
    // the best time at each pitch, and the best that is not next to it: the first may be chance, or another station
    const best = (but: Int32Array | null): [Float32Array, Int32Array] => {
      const v = new Float32Array(band).fill(-1), at = new Int32Array(band);
      for (let lag = 0; lag < lags; lag++) for (let k = 0; k < band; k++) { const s = syncs[lag * band + k]; if (s > v[k] && (!but || Math.abs(lag - but[k]) > 4)) { v[k] = s; at[k] = lag; } }
      return [v, at];
    };
    const one = best(null), two = best(one[1]), ref = Float32Array.from(one[0]).sort()[Math.floor(band * 0.4)];
    if (!(ref > 0)) return [];
    const kept: Cand[] = [], apart = 0.64 * m.spacing;
    for (const [v, at] of [one, two]) {
      const list: Cand[] = [], from = kept.length;
      for (let k = 0; k < band; k++) if (v[k] / ref >= MIN_SYNC) list.push({ hz: (b0 + k) * binHz, at: (at[k] + 0.5) * step, sync: v[k] / ref });
      list.sort((a, b) => b.sync - a.sync);
      for (const c of list) { if (kept.length - from >= MAX_CANDS) break; let near = false; for (let i = from; i < kept.length; i++) if (Math.abs(kept[i].hz - c.hz) <= apart) { near = true; break; } if (!near) kept.push(c); }
    }
    return kept;
  }

  private transform(dd: Float32Array): void { this.lr.fill(0); this.li.fill(0); this.lr.set(dd.subarray(0, this.size)); fft(this.lr, this.li); }

  /** The signal around `hz` in br/bi, DOWN samples a symbol, its lowest tone at 0; one symbol's sum is as over the full rate. */
  private narrow(hz: number): void {
    const n = LONG * DOWN, df = this.mode.fs / this.size, { br, bi, lr, li } = this, c = Math.round(hz / df);
    const from = Math.max(0, Math.round((hz - 1.5 * this.mode.spacing) / df)), to = Math.min(this.size / 2, Math.round((hz + 8.5 * this.mode.spacing) / df)), count = to - from + 1;
    br.fill(0); bi.fill(0);
    for (let i = 0; i < count; i++) {
      const edge = Math.min(i, count - 1 - i), g = (edge < LONG ? 0.5 - 0.5 * Math.cos(Math.PI * edge / LONG) : 1) / n, k = (from + i - c + n) % n;
      br[k] = lr[from + i] * g; bi[k] = -li[from + i] * g;   // conjugated, so the forward transform goes back
    }
    fft(br, bi); for (let i = 0; i < n; i++) bi[i] = -bi[i];
  }
  /** The sync tones, `offset` Hz up, conjugated. */
  private pattern(offset: number): void {
    const w = -TAU * offset / (this.mode.spacing * DOWN);
    for (let s = 0; s < 21; s++) { const tone = this.mode.costas[Math.floor(s / 7)][s % 7]; for (let i = 0; i < DOWN; i++) { const a = -TAU * tone * i / DOWN + w * i; this.pr[s * DOWN + i] = Math.cos(a); this.pi[s * DOWN + i] = Math.sin(a); } }
  }
  private sync(start: number): number {
    const { br, bi, pr, pi } = this; let total = 0;
    for (let s = 0; s < 21; s++) {
      const at = start + (Math.floor(s / 7) * 36 + s % 7) * DOWN; if (at < 0 || at + DOWN > br.length) continue;
      let re = 0, im = 0; for (let i = 0, p = s * DOWN; i < DOWN; i++, p++) { const x = br[at + i], y = bi[at + i]; re += x * pr[p] - y * pi[p]; im += x * pi[p] + y * pr[p]; }
      total += re * re + im * im;
    }
    return total;
  }
  private turn(hz: number): void {
    const { br, bi } = this, w = -TAU * hz / (this.mode.spacing * DOWN), cw = Math.cos(w), sw = Math.sin(w); let c = 1, s = 0;
    for (let i = 0; i < br.length; i++) { const x = br[i], y = bi[i]; br[i] = x * c - y * s; bi[i] = x * s + y * c; const t = c * cw - s * sw; s = s * cw + c * sw; c = t; }
  }

  private copy(cand: Cand): Copy | null {
    this.narrow(cand.hz);
    // time and pitch together: apart, the first settles wrongly when the signal lies between two of the search's bins
    const near = Math.round(cand.at / this.sym * DOWN), fine = 0.08 * this.mode.spacing, reach = 3 * DOWN / 8;
    let best = -1, start = near, offset = 0;
    const look = (i: number, step: number, a: number, b: number): void => { this.pattern(i * fine); for (let at = a; at <= b; at += step) { const s = this.sync(at); if (s > best) { best = s; start = at; offset = i * fine; } } };
    for (let i = -6; i <= 6; i += 2) look(i, 3, near - reach, near + reach);
    { const i0 = Math.round(offset / fine), s0 = start; for (let i = i0 - 1; i <= i0 + 1; i++) look(i, 1, s0 - 2, s0 + 2); }
    this.turn(offset);
    const hz = cand.hz + offset, hits = this.symbols(start); if (hits < SOME) return null;
    const got = this.read(hz, start, ERRORS, true); if (got || hits < CLEAR) return got;
    // fading, drift and interference put the data's best place slightly off the sync's: a clear signal gets tries all around it
    let turned = 0;
    for (const hop of [0, fine, -fine, 2 * fine, -2 * fine]) {
      this.turn(hop - turned); turned = hop;
      for (const shift of [0, 2, -2, 3, -3]) {
        if (!hop && !shift) continue;
        this.symbols(start + shift); const d = this.read(hz + hop, start + shift, hop ? ERRORS_ASIDE : ERRORS, false); if (d) return d;
      }
    }
    // not in the original: another station on the same pitch, a moment earlier or later. Heartbeat replies often land so
    this.turn(-turned); this.pattern(0);
    let other = -1, there = 0;
    for (let at = start - DOWN; at <= start + DOWN; at++) { if (Math.abs(at - start) < DOWN / 4) continue; const s = this.sync(at); if (s > other && s >= this.sync(at - 1) && s >= this.sync(at + 1)) { other = s; there = at; } }
    if (other < 0) return null;
    for (const shift of [0, 2, -2]) if (this.symbols(there + shift) >= SOME) { const d = this.read(hz, there + shift, ERRORS_ASIDE, false); if (d) return d; }
    return null;
  }
  /** Each symbol's strength on the eight tones, into `amp`; returns how many sync symbols came through. */
  private symbols(start: number): number {
    const { br, bi, cos, sin, amp } = this; let hits = 0;
    for (let k = 0; k < SYMBOLS; k++) {
      const at = start + k * DOWN, ok = at >= 0 && at + DOWN <= br.length;
      for (let t = 0; t < 8; t++) {
        let re = 0, im = 0; if (ok) for (let i = 0, p = 0; i < DOWN; i++, p = (p + t) & (DOWN - 1)) { const x = br[at + i], y = bi[at + i]; re += x * cos[p] - y * sin[p]; im += x * sin[p] + y * cos[p]; }
        amp[k * 8 + t] = Math.sqrt(re * re + im * im);
      }
    }
    for (let b = 0; b < 3; b++) for (let i = 0; i < 7; i++) { const r = (36 * b + i) * 8, v = amp[r + this.mode.costas[b][i]]; let top = v > 0; for (let t = 0; t < 8; t++) if (amp[r + t] > v) top = false; if (top) hits++; }
    return hits;
  }
  /** The frame in `amp`. From strengths, from their logs, and without the first symbols, then the next: either may be trampled. */
  private read(hz: number, start: number, most: number, full: boolean): Copy | null {
    const lin = new Float32Array(174), log = new Float32Array(174), { amp } = this;
    for (let j = 0; j < 58; j++) {
      const r = dataSym(j) * 8;
      for (let b = 0; b < 3; b++) { let one = 0, zero = 0; for (let t = 0; t < 8; t++) { const x = amp[r + t]; if (t >> (2 - b) & 1) { if (x > one) one = x; } else if (x > zero) zero = x; } lin[3 * j + b] = one - zero; log[3 * j + b] = Math.log((one + 1e-30) / (zero + 1e-30)); }
    }
    normalize(lin); normalize(log);
    for (let pass = 0; pass < (full ? 4 : 2); pass++) {
      if (pass === 2) lin.fill(0, 0, 24); else if (pass === 3) lin.fill(0, 24, 48);
      const llr = pass === 1 ? log : lin, cw = ldpcDecode(llr, 30); if (!cw) continue;
      let errors = 0; for (let i = 0; i < 174; i++) if (cw[i] ? llr[i] < 0 : llr[i] > 0) errors++;
      if (errors >= most || (pass > 1 && errors > ERRORS_LESS) || (pass === 3 && errors > ERRORS_LEAST)) continue;
      const frame = checkInfo(cw.subarray(87)); if (!frame || !plausible(frame)) continue;
      return this.result(frame, hz, start);
    }
    return null;
  }
  private result(frame: Frame, hz: number, start: number): Copy {
    const m = this.mode, tones = frameTones(frame, m.costas), { amp, br, bi } = this;
    let p = 0; for (let k = 0; k < SYMBOLS; k++) p += amp[k * 8 + tones[k]] ** 2;
    p /= SYMBOLS;
    // drift: how fast the phase turns within symbols of the first third against the last third
    const slip = (a: number, b: number): number => {
      let re = 0, im = 0;
      for (let k = a; k < b; k++) {
        const at = start + k * DOWN; if (at < 0 || at + DOWN > br.length) continue;
        const h = [0, 0, 0, 0]; for (let i = 0; i < DOWN; i++) { const q = tones[k] * i & (DOWN - 1), c = this.cos[q], s = this.sin[q], x = br[at + i], y = bi[at + i], o = i < DOWN / 2 ? 0 : 2; h[o] += x * c - y * s; h[o + 1] += x * s + y * c; }
        re += h[2] * h[0] + h[3] * h[1]; im += h[3] * h[0] - h[2] * h[1];
      }
      return Math.atan2(im, re) / Math.PI * m.spacing;
    };
    const drift = (slip(53, 79) - slip(0, 26)) / (53 * m.symbol) * 60;
    const snr = 10 * Math.log10(Math.max(1e-6, (p - this.noise) / this.noise)) + 10 * Math.log10(m.spacing / 2500);
    return { frame, tones, hz, at: start / DOWN * this.sym, snr, drift: Math.abs(drift) < 60 ? drift : 0 };
  }

  /** Takes a decoded signal out of the sound, following its strength and phase. */
  private subtract(dd: Float32Array, d: Copy): void {
    const n = this.sym, total = SYMBOLS * n, from = Math.round(d.at), fs = this.mode.fs, T = Math.round(TRACK_S * fs / 2) * 2, half = T / 2;
    const rr = new Float32Array(total), ri = new Float32Array(total), mr = new Float64Array(total + T), mi = new Float64Array(total + T);
    let c = 1, s = 0;
    for (let k = 0, j = 0; k < SYMBOLS; k++) {
      const w = TAU * (d.hz + d.tones[k] * this.mode.spacing) / fs, cw = Math.cos(w), sw = Math.sin(w);
      for (let i = 0; i < n; i++, j++) { rr[j] = c; ri[j] = s; const x = from + j, v = x >= 0 && x < dd.length ? dd[x] : 0; mr[j] = v * c; mi[j] = -v * s; const t = c * cw - s * sw; s = s * cw + c * sw; c = t; }
      const g = 1 / Math.hypot(c, s); c *= g; s *= g;
    }
    // cos²(πx/T) = (1 + cos(2πx/T)) / 2: a running sum, and one that turns with it
    const a = TAU / T, ca = Math.cos(a), sa = Math.sin(a);
    const smooth = (m: Float64Array): Float32Array => {
      const out = new Float32Array(total); let sum = 0, zr = 0, zi = 0;
      for (let j = 0; j < total + half; j++) {
        const add = (j < total ? m[j] : 0), sub = j >= T ? m[j - T] : 0;
        sum += add - sub; const x = zr * ca - zi * sa + add - sub, y = zr * sa + zi * ca; zr = x; zi = y;   // z = sum of m[j-q] e^{iaq}, q = 0..T-1
        const k = j - half; if (k < 0) continue;
        const span = Math.min(k + half, total - 1) - Math.max(0, k - half + 1) + 1, w = span >= T ? T : weight(Math.max(0, half - 1 - (total - 1 - k)), Math.min(T - 1, k + half), T, a);
        out[k] = (sum - zr) / w;
      }
      return out;
    };
    const er = smooth(mr), ei = smooth(mi);
    for (let j = 0; j < total; j++) { const x = from + j; if (x >= 0 && x < dd.length) dd[x] -= 2 * (er[j] * rr[j] - ei[j] * ri[j]); }
  }
}
/** The filter's own sum over lags q0..q1, so the ends of a frame are not read as fading. */
function weight(q0: number, q1: number, T: number, a: number): number {
  if (q0 <= 0 && q1 >= T - 1) return T;
  const f = (q: number): number => q + 1 - (Math.sin(a * (q + 0.5)) / Math.sin(a / 2) + 1) / 2;   // sum of 1 - cos(a q) from 0 to q
  return Math.max(1, f(q1) - (q0 > 0 ? f(q0 - 1) : 0));
}
function normalize(l: Float32Array): void {
  let s1 = 0, s2 = 0; for (let i = 0; i < l.length; i++) { s1 += l[i]; s2 += l[i] * l[i]; }
  const v = s2 / l.length - (s1 / l.length) ** 2, g = v > 0 ? 2.83 / Math.sqrt(v) : 0; for (let i = 0; i < l.length; i++) l[i] *= g;
}
