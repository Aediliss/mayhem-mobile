/*
 * FORK: HamDRM channel coding: the multilevel coder's punctured K=7 code (four generators), its tail-bit patterns,
 * the bit interleavers, energy dispersal, the QAM maps, the FAC (48 bits on 45 cells) and the MSC level sizes; with
 * the receiver's side: a soft Viterbi for any puncturing and multistage demapping.
 *
 * Ported from QSSTV's transmitter (github.com/ON4QZ/QSSTV, src/drmtx/common), which is Dream (Copyright (c) 2001
 * Volker Fischer, Alexander Kurpiers; HamDRM changes by M. Bos PA0MBO) under the GNU General Public License version 2
 * or (at your option) any later version: tables/TableMLC.h, tables/TableQAMMapping.h, mlc/ChannelCode.cpp
 * (GenPuncPatTable), mlc/ConvEncoder.cpp, mlc/MLC.cpp (CalculateParam), mlc/QAMMapping.cpp, mlc/EnergyDispersal.cpp,
 * interleaver/BlockInterleaver.cpp, FAC/FAC.cpp. The decoders are written here. No DOM.
 */
import { interleave, prbs, crc8 } from '../drm/drm.js';
import { NUM_FAC_CELLS } from './tables.js';

// ---- the code -----------------------------------------------------------------------------------------------------------
/** Generators as Dream keeps them (bit-reversed octal: the newest bit is the LSB). */
const GEN = [0o155, 0o117, 0o123, 0o155];
const par = (x: number) => { x ^= x >> 4; x ^= x >> 2; x ^= x >> 1; return x & 1; };
/** Pattern types: which of the four outputs a step sends. */
const PP: number[][] = [[], [0, 1, 2, 3], [0, 1, 2], [0, 1], [0], [0, 2]];
/** {groups, ones, patterns...} (TableMLC.h iPuncturingPatterns). */
const PUNCT: number[][] = [[1, 4, 1], [3, 10, 1, 2, 2], [1, 3, 2], [4, 11, 2, 2, 2, 3], [1, 2, 3], [4, 7, 3, 5, 3, 4], [3, 5, 3, 4, 3], [2, 3, 3, 4],
  [8, 11, 3, 4, 4, 3, 4, 4, 3, 4], [3, 4, 3, 4, 4], [4, 5, 3, 4, 4, 4], [7, 8, 3, 4, 4, 4, 4, 4, 4], [8, 9, 3, 4, 4, 4, 4, 4, 4, 4]];
const TAIL: number[][] = [[3, 3, 3, 3, 3, 3], [2, 3, 3, 3, 3, 3], [2, 3, 3, 2, 3, 3], [2, 2, 3, 2, 3, 3], [2, 2, 3, 2, 2, 3], [2, 2, 2, 2, 2, 3],
  [2, 2, 2, 2, 2, 2], [1, 2, 2, 2, 2, 2], [1, 2, 2, 1, 2, 2], [1, 1, 2, 1, 2, 2], [1, 1, 2, 1, 2, 1], [1, 1, 1, 1, 2, 1]];
/** Code rate combinations (TableMLC.h): FAC and 4-QAM MSC, 16-QAM [protection][level], 64-QAM [protection][level]. */
export const RATE_FAC = 6, RATE_MSC4 = 6;
export const RATE_MSC16 = [[2, 7], [4, 9]], RATE_MSC64 = [[0, 4, 9], [2, 7, 10]];
/** The bit interleavers' t0 by level ([level] → 13, 21 or none). */
const INTERL: Record<number, (number | null)[]> = { 1: [21], 2: [13, 21], 3: [null, 13, 21] };

/** GenPuncPatTable for part B only (HamDRM): the pattern type of each of the nIn + 6 steps. */
export function puncTable(nIn: number, rate: number, n2: number, fac: boolean): number[] {
  const p = PUNCT[rate], len = p[0], tailIdx = 2 * n2 - 12 - p[1] * Math.trunc((2 * n2 - 12) / p[1]);
  const out: number[] = [];
  for (let i = 0, c = 0; i < nIn + 6; i++) {
    if (i < nIn || fac) { out.push(p[2 + c]); if (++c === len) c = 0; }
    else out.push(TAIL[tailIdx][i - nIn]);
  }
  return out;
}
/** ConvEncoder::Encode: bits in, punctured code bits out. */
export function convEncode(bits: ArrayLike<number>, pat: number[]): number[] {
  const out: number[] = []; let reg = 0;
  for (let i = 0; i < pat.length; i++) {
    reg = (reg << 1) & 0x7f; if (i < bits.length) reg |= bits[i] & 1;
    for (const g of PP[pat[i]]) out.push(par(reg & GEN[g]));
  }
  return out;
}
/** Soft Viterbi for [pat]: [llr] positive means 1, in the order convEncode sends; returns the nIn data bits. */
export function viterbi(llr: ArrayLike<number>, pat: number[], nIn: number): Uint8Array {
  const NS = 64, steps = pat.length, prev = new Uint8Array(steps * NS);
  let cur = new Float64Array(NS).fill(-1e30), nxt = new Float64Array(NS); cur[0] = 0;
  const outBits = Array.from({ length: 128 }, (_, r) => GEN.map(g => par(r & g)));
  let k = 0;
  for (let t = 0; t < steps; t++) {
    nxt.fill(-1e30);
    const gs = PP[pat[t]], l = gs.map((_, j) => llr[k + j] ?? 0); k += gs.length;
    const maxBit = t < nIn ? 1 : 0;
    for (let s = 0; s < NS; s++) {
      if (cur[s] <= -1e29) continue;
      for (let b = 0; b <= maxBit; b++) {
        const r = ((s << 1) | b) & 0x7f, ns = r & 0x3f, o = outBits[r];
        let m = cur[s]; for (let j = 0; j < gs.length; j++) m += o[gs[j]] ? l[j] : -l[j];
        if (m > nxt[ns]) { nxt[ns] = m; prev[t * NS + ns] = s; }
      }
    }
    [cur, nxt] = [nxt, cur];
  }
  // terminated: state 0; walk back
  const out = new Uint8Array(steps); let s = 0;
  for (let t = steps - 1; t >= 0; t--) { out[t] = s & 1; s = prev[t * NS + s]; }
  return out.subarray(0, nIn);
}

// ---- energy dispersal, interleavers, QAM ------------------------------------------------------------------------------------
export function disperse(bits: Uint8Array): void { const p = prbs(bits.length); for (let i = 0; i < bits.length; i++) bits[i] ^= p[i]; }
const tables = new Map<string, Int32Array>();
export function interlTable(n: number, t: number): Int32Array { const key = `${n}/${t}`; let v = tables.get(key); if (!v) { v = interleave(n, t); tables.set(key, v); } return v; }
export const QAM4 = [0.7071067811, -0.7071067811];
export const QAM16 = [0.948683298, -0.316227766, 0.316227766, -0.948683298];
export const QAM64 = [1.0801234497, -0.1543033499, 0.4629100498, -0.7715167498, 0.7715167498, -0.4629100498, 0.1543033499, -1.0801234497];

// ---- MLC parameters ----------------------------------------------------------------------------------------------------------
export interface Mlc { levels: number; rates: number[]; nIn: number[]; nMux: number; total: number }
/** MLC::CalculateParam for the MSC: [qam] 4 / 16 / 64, protection 0 / 1, N_MUX cells. */
export function mscParams(qam: 4 | 16 | 64, prot: number, nMux: number): Mlc {
  const rates = qam === 4 ? [RATE_MSC4] : qam === 16 ? RATE_MSC16[prot] : RATE_MSC64[prot];
  const nIn = rates.map(r => PUNCT[r][0] * Math.trunc((2 * nMux - 12) / PUNCT[r][1]));
  return { levels: rates.length, rates, nIn, nMux, total: nIn.reduce((a, b) => a + b, 0) };
}

/** MLC encoder (tests): data bits → [nMux] cells (re, im interleaved). */
export function mlcEncode(m: Mlc, data: Uint8Array): Float32Array {
  const d = data.slice(); disperse(d);
  const levels: number[][] = []; let at = 0;
  for (let j = 0; j < m.levels; j++) {
    const bits = d.subarray(at, at + m.nIn[j]); at += m.nIn[j];
    const enc = convEncode(bits, puncTable(m.nIn[j], m.rates[j], m.nMux, false));
    const t = INTERL[m.levels][j];
    if (t !== null) { const P = interlTable(2 * m.nMux, t), c = enc.slice(); for (let i = 0; i < 2 * m.nMux; i++) enc[i] = c[P[i]]; }
    levels.push(enc);
  }
  const map = m.levels === 1 ? QAM4 : m.levels === 2 ? QAM16 : QAM64, out = new Float32Array(2 * m.nMux);
  for (let i = 0; i < 2 * m.nMux; i++) { let idx = 0; for (let j = 0; j < m.levels; j++) idx = (idx << 1) | levels[j][i]; out[i] = map[idx]; }
  return out;
}

/**
 * Multistage MLC decoder: [y] the 2·nMux equalized axis values (re, im interleaved), [w] each one's weight (|H|² over
 * the noise). Level j's soft bits by max-log over the points the lower levels' decisions leave; each level is
 * decoded, re-encoded and interleaved before the next. Returns the data bits (energy dispersal removed).
 */
export function mlcDecode(m: Mlc, y: Float32Array, w: Float32Array): Uint8Array {
  const map = m.levels === 1 ? QAM4 : m.levels === 2 ? QAM16 : QAM64, L = m.levels, n = 2 * m.nMux;
  const known = new Uint8Array(n);   // decided bits of the lower levels, as the index's high part
  const out = new Uint8Array(m.total); let at = 0;
  for (let j = 0; j < L; j++) {
    const llr = new Float32Array(n), shift = L - 1 - j;
    for (let i = 0; i < n; i++) {
      let b0 = Infinity, b1 = Infinity;
      for (let idx = 0; idx < map.length; idx++) {
        if (j > 0 && (idx >> (L - j)) !== known[i]) continue;
        const e = (y[i] - map[idx]) ** 2;
        if ((idx >> shift) & 1) { if (e < b1) b1 = e; } else if (e < b0) b0 = e;
      }
      llr[i] = (b0 - b1) * w[i];
    }
    const t = INTERL[L][j], deint = new Float32Array(n);
    if (t !== null) { const P = interlTable(n, t); for (let i = 0; i < n; i++) deint[P[i]] = llr[i]; } else deint.set(llr);
    const pat = puncTable(m.nIn[j], m.rates[j], m.nMux, false), bits = viterbi(deint, pat, m.nIn[j]);
    out.set(bits, at); at += m.nIn[j];
    if (j < L - 1) {
      const enc = convEncode(bits, pat);
      if (t !== null) { const P = interlTable(n, t), c = enc.slice(); for (let i = 0; i < n; i++) enc[i] = c[P[i]]; }
      for (let i = 0; i < n; i++) known[i] = (known[i] << 1) | enc[i];
    }
  }
  disperse(out);
  return out;
}

// ---- FAC ------------------------------------------------------------------------------------------------------------------
export const FAC_BITS = 48;
const FAC_PAT = /*#__PURE__*/ puncTable(FAC_BITS, RATE_FAC, NUM_FAC_CELLS, true);
/** 48 FAC bits (CRC included) → 90 interleaved code bits. */
export function facEncode(bits: Uint8Array): number[] {
  const b = bits.slice(); disperse(b);
  const enc = convEncode(b, FAC_PAT), P = interlTable(2 * NUM_FAC_CELLS, 21);
  return Array.from({ length: 2 * NUM_FAC_CELLS }, (_, i) => enc[P[i]]);
}
/** 90 soft values (positive = 1) → 48 bits, or null when the CRC fails. */
export function facDecode(llr: ArrayLike<number>): Uint8Array | null {
  const P = interlTable(2 * NUM_FAC_CELLS, 21), d = new Float32Array(2 * NUM_FAC_CELLS);
  for (let i = 0; i < d.length; i++) d[P[i]] = llr[i];
  const bits = viterbi(d, FAC_PAT, FAC_BITS).slice(); disperse(bits);
  let c = 0; for (let i = 40; i < 48; i++) c = (c << 1) | bits[i];
  return crc8(bits, 40) === c ? bits : null;
}

export interface HamFac { identity: number; so: number; longInterleave: boolean; qam: 4 | 16 | 64; prot: number; data: boolean; packetId: number; label: string }
export function parseFac(b: Uint8Array): HamFac {
  const n = (at: number, len: number) => { let v = 0; for (let i = 0; i < len; i++) v = v * 2 + b[at + i]; return v; };
  const data = b[6] === 1, msc = b[4] + (data ? 2 * b[9] : 0);
  let label = ''; for (let k = 0; k < 3; k++) { const c = n(10 + 7 * k, 7); if (c >= 32 && c < 127) label += String.fromCharCode(c); }
  return { identity: n(0, 2) % 3, so: b[2], longInterleave: b[3] === 0, qam: msc === 0 ? 64 : msc === 1 ? 16 : 4, prot: b[5], data, packetId: n(7, 2), label };
}
/** For tests: FACParam. [frame] 0..2 sets the identity (3, 1, 2) and which three label characters ride along. */
export function makeFac(f: { frame: number; so: number; longInterleave: boolean; qam: 4 | 16 | 64; prot: number; packetId: number; label: string }): Uint8Array {
  const b = new Uint8Array(FAC_BITS); let p = 0; const put = (v: number, n: number) => { for (let i = n - 1; i >= 0; i--) b[p++] = (v >> i) & 1; };
  put([3, 1, 2][f.frame], 2); put(f.so, 1); put(f.longInterleave ? 0 : 1, 1); put(f.qam === 64 ? 0 : 1, 1); put(f.prot, 1);
  put(1, 1); put(f.packetId, 2); put(f.qam === 4 ? 1 : 0, 1);
  for (let i = 3 * f.frame; i < 3 * f.frame + 3; i++) put(i < Math.min(9, f.label.length) ? f.label.charCodeAt(i) & 127 : 0, 7);
  p = 40; put(crc8(b, 40), 8);
  return b;
}
