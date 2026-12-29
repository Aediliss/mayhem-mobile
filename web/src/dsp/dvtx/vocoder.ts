/**
 * FORK: the talking side of the digital voice modes: 20 ms of 8 kHz speech to the parameter bits of IMBE (P25 Phase 1),
 * AMBE+2 half rate (DMR, NXDN, Fusion), the older AMBE (D-STAR) and Codec 2 3200 (M17).
 *
 * All four describe speech the same way, so one analysis serves them: the pitch (a normalized autocorrelation, refined
 * on the spectrum), and per harmonic its strength and whether it is a tone or noise. Each encoder then picks the
 * quantizer values the app's own decoder for that mode (ham/mbe.ts, ham/imbe.ts, ham/ambe-dstar.ts, hamid/codec2.ts)
 * turns back into the nearest thing, following that decoder from frame to frame because every frame is sent as a
 * difference from the one before. The order of steps for AMBE is OP25's ambe_encoder.cc (Max H. Parke KA1RBI, GPL-3.0 or
 * later); for Codec 2 3200 codec2_encode_3200 (David Rowe, LGPL 2.1). Written for this app, in floating point.
 */
import { fft } from '../../fft.js';
import { AmbeDecoder, copyParms } from '../ham/mbe.js';
import { AmbeDstarDecoder, DSTAR_W, DSTAR_X } from '../ham/ambe-dstar.js';
import { ImbeDecoder } from '../ham/imbe.js';
import { rW, rX, rY, rZ } from '../ham/dmr.js';
import { W0, LTAB, VUV, LMPRBL, DG, PRBA24, PRBA58, HOC5, HOC6, HOC7, HOC8 } from '../ham/mbe-tables.js';
import { DS_LTAB, DS_VUV, DS_LMPRBL, DS_DG, DS_PRBA24, DS_PRBA58, DS_HOC5, DS_HOC6, DS_HOC7, DS_HOC8 } from '../ham/ambe-dstar-tables.js';
import { QUANT_STEP, STAND_DEV, B2, BA_BITS, BA_STEP, HOBA, JI } from '../ham/imbe-tables.js';
import { LSPD_CB, WO_MIN, WO_MAX, C2_P } from '../hamid/codec2.js';
import { ambeFrame, golay23, c1Mask } from '../voicekey/ambe.js';
import { imbeFrame } from '../voicekey/imbe.js';

const N = 160, NFFT = 1024, HALF = 120, PI = Math.PI;
/** Samples held: a frame's middle has this much on each side of it for the pitch. */
const HIST = 480, MID = 240;
const WIN = Float64Array.from({ length: 2 * HALF + 1 }, (_, i) => 0.54 - 0.46 * Math.cos(PI * i / HALF)), WE = WIN.reduce((s, w) => s + w * w, 0);
/** What the vocoders call 1 is 7 steps of 16-bit audio. */
const TO_MODEL = 32768 / 7;

/** What one frame holds: the pitch in radians a sample, and a reading of the strength of any harmonic of any pitch. */
class Speech {
  private readonly x = new Float64Array(HIST);
  private readonly re = new Float32Array(NFFT); private readonly im = new Float32Array(NFFT);
  private readonly pw = new Float64Array(NFFT / 2 + 1);
  private dc = 0; private last = 0;
  w0 = 0.09; quiet = true; tone = 0;
  /** The last [HIST] samples, for Codec 2's own window. */
  get samples(): Float64Array { return this.x; }
  push(pcm: ArrayLike<number>): void {
    const x = this.x; x.copyWithin(0, N);
    for (let i = 0; i < N; i++) { let v = +pcm[i]; if (!(Math.abs(v) <= 1)) v = v > 1 ? 1 : v < -1 ? -1 : 0; this.dc += 0.01 * (v - this.dc); x[HIST - N + i] = v - this.dc; }
    this.re.fill(0); this.im.fill(0); let e = 0;
    for (let i = 0; i <= 2 * HALF; i++) { const v = x[MID - HALF + i] * WIN[i]; this.re[(i - HALF + NFFT) % NFFT] = v; e += v * v; }
    fft(this.re, this.im);
    for (let k = 0; k <= NFFT / 2; k++) this.pw[k] = this.re[k] ** 2 + this.im[k] ** 2;
    this.quiet = e / WE < 1e-7;     // -70 dB under full scale
    if (!this.quiet) this.pitch(); else this.tone = 0;
  }
  private corr(l: number): number {
    const x = this.x, n = 280, a = MID - ((n + l) >> 1); let c = 0, p = 1e-12, q = 1e-12;
    for (let i = 0; i < n; i++) { const u = x[a + i], v = x[a + i + l]; c += u * v; p += u * u; q += v * v; }
    return c / Math.sqrt(p * q);
  }
  private pitch(): void {
    const c = new Float64Array(126); let top = 0;
    for (let l = 19; l <= 125; l++) c[l] = this.corr(l);
    const peak = (l: number) => l > 19 && l < 125 && c[l] >= c[l - 1] && c[l] > c[l + 1];
    // the pitch of the frame before is a little more likely than another
    const s = (l: number) => c[l] + (this.last && Math.abs(l - this.last) < 0.15 * this.last ? 0.06 : 0);
    for (let l = 20; l <= 124; l++) if (peak(l)) top = Math.max(top, s(l));
    let at = 0; for (let l = 20; l <= 124 && !at; l++) if (peak(l) && s(l) > 0.86 * top) at = l;   // a multiple of the period scores as well as the period
    if (!at || top < 0.3) { this.tone = 0; this.w0 = 2 * PI / (this.last || 60); return; }
    this.tone = c[at];
    const d = c[at - 1] - 2 * c[at] + c[at + 1], frac = d < 0 ? 0.5 * (c[at - 1] - c[at + 1]) / d : 0;
    let best = -1, w = 2 * PI / (at + frac);
    for (let k = -8; k <= 8; k++) { const t = 2 * PI / (at + frac) * (1 + k * 0.0025); let fit = 0; for (let l = 1; l * t < 2.2; l++) fit += this.explained(l * t, t).in; if (fit > best) { best = fit; w = t; } }
    this.w0 = w; this.last = at;
  }
  /** Of the energy within half a harmonic of [w]: how much a steady tone at [w] accounts for, and all of it. */
  private explained(w: number, w0: number): { in: number; all: number } {
    const b = NFFT / (2 * PI), a = Math.max(1, Math.ceil((w - w0 / 2) * b)), z = Math.min(NFFT / 2, Math.ceil((w + w0 / 2) * b)); let sr = 0, si = 0, ww = 1e-9, all = 0;
    for (let k = a; k < z; k++) { const g = winAt(k - w * b); sr += g * this.re[k]; si += g * this.im[k]; ww += g * g; all += this.pw[k]; }
    return { in: (sr * sr + si * si) / ww, all };
  }
  /** Harmonics 1 to [L] of pitch [w0]: amplitudes in the decoders' units, and how tone-like each is (0 to 1). */
  harmonics(w0: number, L: number): { m: Float64Array; v: Float64Array; e: Float64Array } {
    const m = new Float64Array(L + 1), v = new Float64Array(L + 1), e = new Float64Array(L + 1);
    for (let l = 1; l <= L; l++) { const x = this.explained(l * w0, w0); e[l] = x.all; m[l] = TO_MODEL * Math.sqrt(4 * x.all / (NFFT * WE)); v[l] = x.all > 0 ? x.in / x.all : 0; }
    return { m, v, e };
  }
  /** Whether a group of harmonics is voiced: most of its energy explained, more easily for a clear pitch and low down. */
  voiced(inside: number, all: number, w: number): boolean { return !this.quiet && this.tone > 0.35 && inside > all * (0.52 + 0.12 * w / PI + 0.25 * Math.max(0, 0.75 - this.tone)); }
}
/** The analysis window's transform, [b] bins from its middle. */
const WT = (() => { const n = 1024, t = new Float64Array(n + 2); for (let i = 0; i <= n + 1; i++) { const w = 2 * PI * i / 16 / NFFT; for (let k = -HALF; k <= HALF; k++) t[i] += WIN[k + HALF] * Math.cos(w * k); } return t; })();
const winAt = (b: number) => { const x = Math.abs(b) * 16, i = Math.floor(x); return i > 1023 ? 0 : WT[i] + (WT[i + 1] - WT[i]) * (x - i); };

const nearest = (t: ArrayLike<number>, w: number, n: number, x: ArrayLike<number>, used = w) => { let best = 0, d = Infinity; for (let i = 0; i < n; i++) { let e = 0; for (let k = 0; k < used; k++) e += (t[i * w + k] - x[k]) ** 2; if (e < d) { d = e; best = i; } } return best; };
/** The frame before as the decoder has it, spread over [L] harmonics. */
const predict = (p: { L: number; log2Ml: ArrayLike<number> }, L: number) => { const at = (i: number) => p.log2Ml[Math.min(p.L, Math.max(1, i))]; return Float64Array.from({ length: L + 1 }, (_, l) => { const f = p.L / L * l, k = Math.floor(f); return (1 - f + k) * at(k) + (f - k) * at(k + 1); }); };
/** The first [n] cosine terms of T over a block. */
const dct = (t: ArrayLike<number>, from: number, J: number) => Float64Array.from({ length: J }, (_, k) => { let s = 0; for (let j = 0; j < J; j++) s += t[from + j] * Math.cos(PI * k * (j + 0.5) / J); return s / J; });

// The decoders without their voice: they follow the frames sent, and lend the encoder what the next is measured against.
class ImbeTrack extends ImbeDecoder { protected override process(): Float32Array { if (!this.decodeParms()) copyParms(this.cur, this.prev); return this.out; } get p() { return this.prev; } }
class AmbeTrack extends AmbeDecoder { protected override process(): Float32Array { if (!this.decodeParms()) copyParms(this.cur, this.prev); return this.out; } get p() { return this.prev; } }
class DstarTrack extends AmbeDstarDecoder { protected override process(): Float32Array { if (!this.decodeParms()) copyParms(this.cur, this.prev); return this.out; } get p() { return this.prev; } }

/** A vocoder's talking half: 160 samples (-1 to 1) in, a frame's parameters out, about [delay] samples behind. */
export interface VoiceEncoder { push(pcm: ArrayLike<number>): Uint8Array; readonly delay: number }
const DELAY = HIST - MID;

export class ImbeEncoder implements VoiceEncoder {
  private readonly s = new Speech(); private readonly t = new ImbeTrack();
  readonly delay = DELAY - 80;
  push(pcm: ArrayLike<number>): Uint8Array {
    const s = this.s; s.push(pcm);
    const b0 = Math.max(0, Math.min(207, Math.round(4 * PI / s.w0 - 39.5))), w0 = 4 * PI / (b0 + 39.5);
    const L = Math.max(9, Math.min(56, Math.floor(0.9254 * Math.floor(PI / w0 + 0.25)))), L9 = L - 9, K = L < 37 ? Math.floor((L + 2) / 3) : 12, h = s.harmonics(w0, L);
    let b1 = 0;
    for (let k = 0; k < K; k++) { let a = 0, e = 0; for (let l = 3 * k + 1; l <= (k === 11 ? L : Math.min(L, 3 * k + 3)); l++) { a += h.v[l] * h.e[l]; e += h.e[l]; } b1 = (b1 << 1) | Number(s.voiced(a, e, (3 * k + 2) * w0)); }
    // the difference from the frame before, block by block
    const p = this.t.p, rho = L <= 15 ? 0.4 : L <= 24 ? 0.03 * L - 0.05 : 0.7, pr = predict(p, L); let mean = 0; for (let l = 1; l <= L; l++) mean += rho * pr[l] / L;
    const T = Float64Array.from({ length: L }, (_, i) => Math.log2(Math.max(s.quiet ? 0.02 : 0.05, h.m[i + 1])) - rho * pr[i + 1] + mean);
    const C: Float64Array[] = []; for (let i = 0, at = 0; i < 6; at += JI[L9][i++]) C.push(dct(T, at, JI[L9][i]));
    const val: number[] = [0, b1, 0], width: number[] = [0, K, 6], G = dct(C.map(c => c[0]), 0, 6);
    val[2] = nearest(B2, 1, 64, [G[0]]);
    const q = (v: number, step: number, bits: number) => bits ? Math.max(0, Math.min((1 << bits) - 1, Math.floor(v / step + (1 << (bits - 1))))) : 0;
    for (let i = 1; i < 6; i++) { val.push(q(G[i], BA_STEP[L9 * 5 + i - 1], BA_BITS[L9][i - 1])); width.push(BA_BITS[L9][i - 1]); }
    for (let i = 0, m = 0; i < 6; i++) for (let k = 1; k < JI[L9][i]; k++, m++) { const b = HOBA[L9][m]; val.push(b ? q(C[i][k], QUANT_STEP[b - 1] * STAND_DEV[k - 1], b) : 0); width.push(b); }
    // ImbeDecoder.scatter the other way: most significant bits of everything first
    const o = new Uint8Array(88), order: number[] = []; for (let b = 9; b >= 0; b--) for (let m = 3; m <= L + 1; m++) if (width[m] > b) order.push((val[m] >> b) & 1);
    for (let i = 0; i < 6; i++) o[i] = (b0 >> (7 - i)) & 1; o[85] = (b0 >> 1) & 1; o[86] = b0 & 1;
    for (let i = 0; i < 3; i++) { o[6 + i] = (val[2] >> (5 - i)) & 1; } o[48 + K] = (val[2] >> 2) & 1; o[49 + K] = (val[2] >> 1) & 1; o[84] = val[2] & 1;
    let r = 0; for (let i = 9; i < 48; i++) o[i] = order[r++] ?? 0;
    for (let i = 0; i < K; i++) o[48 + i] = (b1 >> (K - 1 - i)) & 1;
    for (let i = 50 + K; i < 84; i++) o[i] = order[r++] ?? 0;
    this.t.decodeVoice(imbeFrame(o));
    return o;
  }
}

/** The two AMBE codecs differ in their tables and in where each bit goes. */
interface AmbeSet { pitches: Float64Array; L: ArrayLike<number>; vuv: ArrayLike<number>; nv: number; J: ArrayLike<number>; dg: ArrayLike<number>; p24: ArrayLike<number>; p58: ArrayLike<number>; hoc: ArrayLike<number>[]; nh: number[]; at: number[][] }
const PLUS: AmbeSet = { pitches: Float64Array.from({ length: 120 }, (_, i) => W0[i]), L: LTAB, vuv: VUV, nv: 17, J: LMPRBL, dg: DG, p24: PRBA24, p58: PRBA58, hoc: [HOC5, HOC6, HOC7, HOC8], nh: [32, 16, 16, 8],
  at: [[0, 1, 2, 3, 37, 38, 39], [4, 5, 6, 7, 35], [8, 9, 10, 11, 36], [12, 13, 14, 15, 16, 17, 18, 19, 40], [20, 21, 22, 23, 41, 42, 43], [24, 25, 26, 27, 44], [28, 29, 30, 45], [31, 32, 33, 46], [34, 47, 48]] };
const FIRST: AmbeSet = { pitches: Float64Array.from({ length: 126 }, (_, i) => 2 ** (-4.311767578125 - 2.1336e-2 * (i + 0.5))), L: DS_LTAB, vuv: DS_VUV, nv: 16, J: DS_LMPRBL, dg: DS_DG, p24: DS_PRBA24, p58: DS_PRBA58, hoc: [DS_HOC5, DS_HOC6, DS_HOC7, DS_HOC8], nh: [16, 16, 16, 16],
  at: [[0, 1, 2, 3, 4, 5, 48], [38, 39, 40, 41], [6, 7, 8, 9, 42, 43], [10, 11, 12, 13, 14, 15, 16, 44, 45], [17, 18, 19, 20, 21, 46, 47], [22, 23, 25, 26], [27, 28, 29, 30], [31, 32, 33, 34], [35, 36, 37]] };
function ambeBitsOf(s: Speech, p: { L: number; log2Ml: ArrayLike<number>; gamma: number }, c: AmbeSet): Uint8Array {
  const f = s.w0 / (2 * PI), b: number[] = [nearest(c.pitches.map(Math.log2), 1, c.pitches.length, [Math.log2(f)])];
  const f0 = c.pitches[b[0]], w0 = 2 * PI * f0, L = c.L[b[0]], h = s.harmonics(w0, L);
  // voicing: the pattern that is wrong about the least energy
  let least = Infinity; b[1] = 0;
  const v = Array.from({ length: L + 1 }, (_, l) => { if (!l) return false; const g = l <= 36 ? Math.floor((l + 2) / 3) : 12, a = 3 * g - 2, z = g === 12 ? L : Math.min(L, 3 * g); let i = 0, e = 0; for (let k = a; k <= z; k++) { i += h.v[k] * h.e[k]; e += h.e[k]; } return s.voiced(i, e, l * w0); });
  for (let n = 0; n < c.nv; n++) { let e = 0; for (let l = 1; l <= L; l++) if (!!c.vuv[n * 8 + Math.floor(l * 16 * f0)] !== v[l]) e += h.e[l]; if (e < least) { least = e; b[1] = n; } }
  const un = Math.log2(0.2046 / Math.sqrt(w0)); let mean = 0;
  const lsa = Float64Array.from({ length: L }, (_, i) => { const x = Math.log2(Math.max(s.quiet ? 0.02 : 0.05, h.m[i + 1])) - (c.vuv[b[1] * 8 + Math.floor((i + 1) * 16 * f0)] ? 0 : un); mean += x / L; return x; });
  b[2] = nearest(c.dg, 1, c.dg.length, [mean + 0.5 * Math.log2(L) - 0.5 * p.gamma]);
  const pr = predict(p, L); let pm = 0; for (let l = 1; l <= L; l++) pm += 0.65 * pr[l] / L;
  const T = lsa.map((x, i) => x - mean - 0.65 * pr[i + 1] + pm), C: Float64Array[] = [], R: number[] = [];
  for (let i = 0, at = 0; i < 4; at += c.J[4 * L + i++]) { const d = dct(T, at, c.J[4 * L + i]); C.push(d); R.push(d[0] + Math.SQRT2 * (d[1] ?? 0), d[0] - Math.SQRT2 * (d[1] ?? 0)); }
  const G = dct(R, 0, 8);
  b[3] = nearest(c.p24, 3, 512, G.subarray(1, 4)); b[4] = nearest(c.p58, 4, 128, G.subarray(4, 8));
  for (let i = 0; i < 4; i++) { const J = Math.min(4, C[i].length - 2); b[5 + i] = J > 0 ? nearest(c.hoc[i], 4, c.nh[i], C[i].subarray(2), J) : 0; }
  if (c === FIRST) b[8] = J8(C[3], c) >> 1;     // the last vector's lowest bit is not sent
  const o = new Uint8Array(49); c.at.forEach((at, k) => at.forEach((pos, i) => { o[pos] = (b[k] >> (at.length - 1 - i)) & 1; }));
  return o;
}
const J8 = (x: Float64Array, c: AmbeSet) => { const J = Math.min(4, x.length - 2); let best = 0, d = Infinity; for (let i = 0; i < 16 && J > 0; i += 2) { let e = 0; for (let k = 0; k < J; k++) e += (c.hoc[3][4 * i + k] - x[2 + k]) ** 2; if (e < d) { d = e; best = i; } } return best; };

/** AMBE+2's own silence frame, sent for a microphone with nothing in it. */
const SILENCE = [0xf8, 0x01, 0xa9, 0x9f, 0x8c, 0xe0, 0x80];
export class AmbeEncoder implements VoiceEncoder {
  private readonly s = new Speech(); private readonly t = new AmbeTrack();
  private readonly fr = [0, 1, 2, 3].map(() => new Uint8Array(24)) as [Uint8Array, Uint8Array, Uint8Array, Uint8Array];
  readonly delay = DELAY - 80;
  push(pcm: ArrayLike<number>): Uint8Array {
    this.s.push(pcm);
    const o = this.s.quiet ? Uint8Array.from({ length: 49 }, (_, i) => (SILENCE[i >> 3] >> (7 - (i & 7))) & 1) : ambeBitsOf(this.s, this.t.p, PLUS), w = ambeFrame(o);
    for (const r of this.fr) r.fill(0);
    for (let i = 0; i < 36; i++) { this.fr[rW[i]][rX[i]] = w[2 * i]; this.fr[rY[i]][rZ[i]] = w[2 * i + 1]; }
    this.t.decode(this.fr); return o;
  }
}
/** The 72 bits of a D-STAR voice frame, first sent first. */
export function dstarVoiceBits(b: ArrayLike<number>): Uint8Array {
  let u0 = 0, u1 = 0; for (let i = 0; i < 12; i++) { u0 = (u0 << 1) | b[i]; u1 = (u1 << 1) | b[12 + i]; }
  const c0 = golay23(u0), c1 = golay23(u1) ^ c1Mask(u0); let par = 0; for (let x = c0; x; x >>= 1) par ^= x & 1;
  const row = [(c0 << 1) | par, c1, 0, 0]; for (let i = 0; i < 11; i++) row[2] = (row[2] << 1) | b[24 + i]; for (let i = 0; i < 14; i++) row[3] = (row[3] << 1) | b[35 + i];
  return Uint8Array.from({ length: 72 }, (_, i) => (row[DSTAR_W[i]] >> DSTAR_X[i]) & 1);
}
export class DstarEncoder implements VoiceEncoder {
  private readonly s = new Speech(); private readonly t = new DstarTrack();
  readonly delay = DELAY - 80;
  push(pcm: ArrayLike<number>): Uint8Array { this.s.push(pcm); const o = ambeBitsOf(this.s, this.t.p, FIRST); this.t.decodeVoice(dstarVoiceBits(o)); return o; }
}

// ------------------------------------------------------------------------------------------------ Codec 2 3200
const C2W = (() => { const w = Float64Array.from({ length: 279 }, (_, i) => 0.5 - 0.5 * Math.cos(2 * PI * (i + 0.5) / 279)), m = 1 / Math.sqrt(512 * w.reduce((s, x) => s + x * x, 0)); return w.map(x => x * m); })();
/** Line spectral frequencies (radians) of a predictor: where its symmetric and antisymmetric halves cross zero on the unit circle, in turn. */
function lspOf(a: Float64Array): Float64Array | null {
  const P = C2_P, h = P / 2, sym = [1], asy = [1];
  for (let i = 1; i <= h; i++) { sym.push(a[i] + a[P + 1 - i] - sym[i - 1]); asy.push(a[i] - a[P + 1 - i] + asy[i - 1]); }
  const at = (c: number[], w: number) => { let s = c[h]; for (let i = 0; i < h; i++) s += 2 * c[i] * Math.cos((h - i) * w); return s; };
  const out = new Float64Array(P); let w = 0;
  for (let k = 0; k < P; k++) {
    const c = k & 1 ? asy : sym; let lo = w, f = at(c, lo), hi = lo; const step = 0.008;
    for (;;) { hi = lo + step; if (hi > PI) return null; const g = at(c, hi); if (f * g <= 0 && !(f === 0 && k)) break; lo = hi; f = g; }
    for (let i = 0; i < 20; i++) { const m = (lo + hi) / 2, g = at(c, m); if (f * g <= 0) hi = m; else { lo = m; f = g; } }
    w = out[k] = (lo + hi) / 2;
  }
  return out;
}
export class Codec2Encoder implements VoiceEncoder {
  private readonly s = new Speech(); private was: Float64Array = Float64Array.from({ length: C2_P }, (_, i) => PI * (i + 1) / (C2_P + 1));
  readonly delay = DELAY;
  push(pcm: ArrayLike<number>): Uint8Array {
    const s = this.s; s.push(pcm);
    const x = Float64Array.from(C2W, (w, i) => 32768 * w * s.samples[MID - 139 + i]), R = Float64Array.from({ length: C2_P + 1 }, (_, k) => { let r = 0; for (let i = k; i < x.length; i++) r += x[i] * x[i - k]; return r; });
    let e = 1e-3; const a = new Float64Array(C2_P + 1); a[0] = 1;
    if (R[0] > 1e-3) {
      e = R[0] * 1.0001;
      for (let i = 1; i <= C2_P; i++) { let k = R[i]; for (let j = 1; j < i; j++) k += a[j] * R[i - j]; k /= -e; const p = a.slice(); for (let j = 1; j < i; j++) a[j] = p[j] + k * p[i - j]; a[i] = k; e *= 1 - k * k; }
      for (let i = 1; i <= C2_P; i++) a[i] *= 0.994 ** i;
      const l = lspOf(a); if (l) this.was = l;
    }
    const wo = Math.max(WO_MIN, Math.min(WO_MAX, s.w0)), L = Math.max(1, Math.floor(PI / wo)), h = s.harmonics(wo, L); let i4 = 0, e4 = 0;
    for (let l = 1; l <= L && l * wo < 1.6; l++) { i4 += h.v[l] * h.e[l]; e4 += h.e[l]; }
    const v = Number(s.voiced(i4, e4, 0.8)), clamp = (y: number, n: number) => Math.max(0, Math.min(n, Math.round(y)));
    const f: [number, number][] = [[v, 1], [v, 1], [clamp(128 * (wo - WO_MIN) / (WO_MAX - WO_MIN), 127), 7], [clamp(32 * (10 * Math.log10(Math.max(1e-4, e)) + 10) / 50, 31), 5]];
    let hz = 0; for (let i = 0; i < C2_P; i++) { const n = nearest(LSPD_CB[i], 1, 32, [this.was[i] * 4000 / PI - hz]); hz += LSPD_CB[i][n]; f.push([n, 5]); }
    const o = new Uint8Array(8); let p = 0; for (const [n, w] of f) { const g = n ^ (n >> 1); for (let i = w - 1; i >= 0; i--, p++) o[p >> 3] |= ((g >> i) & 1) << (7 - (p & 7)); }
    return o;
  }
}

/** The microphone brought to one level: a slow gain toward -20 dB on speech, held through pauses, and a soft limit. */
export class MicLevel {
  private gain = 1; private floor = 1e-4;
  push(pcm: Float32Array): Float32Array {
    let e = 0; for (const v of pcm) e += v * v; const rms = Math.sqrt(e / pcm.length) || 0;
    this.floor = rms < this.floor ? rms + 1e-6 : Math.min(this.floor * 1.01, 0.05);
    const from = this.gain, talk = rms > 4 * this.floor && rms > 0.002 || rms > 0.06;
    if (talk) { const want = Math.max(0.1, Math.min(20, 0.1 / rms)); this.gain += (want < this.gain ? 0.5 : 0.12) * (want - this.gain); }
    return pcm.map((v, i) => { const y = v * (from + (this.gain - from) * i / pcm.length), a = Math.abs(y); return a <= 0.7 ? y : Math.sign(y) * (0.7 + 0.3 * Math.tanh((a - 0.7) / 0.3)); });
  }
}
