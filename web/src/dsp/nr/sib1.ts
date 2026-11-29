/**
 * FORK: 5G NR SIB1, receive only: from a cell's MIB to its SIB1. Written from 3GPP TS 38.213 13 (CORESET#0, Tables
 * 13-1 / 13-4, and the Type0-PDCCH monitoring occasions, Table 13-11; aggregation levels, Table 10.1-1), TS 38.211
 * 7.3.2 / 7.4.1.3 (PDCCH: REG bundles, the interleaver, scrambling, DM-RS), 7.3.1 / 7.4.1.1 (PDSCH: scrambling, DM-RS
 * type 1, VRB-to-PRB mapping), TS 38.212 7.3 (DCI 1_0 with SI-RNTI, its CRC and polar code), 7.2 / 5 (DL-SCH: CRC16,
 * one LDPC base graph 2 block, rate matching), TS 38.214 5.1.2 / 5.1.3 (time domain allocation A, MCS table 1, the TBS);
 * the tables checked against ETSI TS 138 21x V15.3.0. No code used. No DOM.
 *
 * The radio is retuned to CORESET#0's centre at fs = nfft × the SCS (19.2 MS/s: 640 or 1280 points); the SSB (somewhere
 * in that span) is found again for the timing and the frame number, the monitoring slots of its SSB index are searched
 * for a DCI 1_0 with SI-RNTI, and the PDSCH it points to is decoded.
 */
import { gold, crcBits, CRC16 } from '../cell/common.js';
import { dft } from './dft.js';
import { pss, SsbRx, type SsbHit } from './ssb.js';
import { polarCode, polarDecode, polarEncode, crc24c } from './polar.js';
import { ldpcBg2, ldpcDecode, rateRecover, ldpcEncode, rateMatch } from './ldpc.js';
import { parseSib1, type Sib1 } from './sib1asn.js';

export const SI_RNTI = 0xffff;
export const SIB1_FS = 19_200_000;
// ---- 38.213 tables ------------------------------------------------------------------------------------------------------
/** Tables 13-1 (SSB and PDCCH at 15 kHz) and 13-4 (30 / 30), minimum channel bandwidth 5 or 10 MHz: [RBs, symbols, offset]. */
const T13_1: [number, number, number][] = [[24, 2, 0], [24, 2, 2], [24, 2, 4], [24, 3, 0], [24, 3, 2], [24, 3, 4], [48, 1, 12], [48, 1, 16], [48, 2, 12], [48, 2, 16], [48, 3, 12], [48, 3, 16], [96, 1, 38], [96, 2, 38], [96, 3, 38]];
const T13_4: [number, number, number][] = [[24, 2, 0], [24, 2, 1], [24, 2, 2], [24, 2, 3], [24, 2, 4], [24, 3, 0], [24, 3, 1], [24, 3, 2], [24, 3, 3], [24, 3, 4], [48, 1, 12], [48, 1, 14], [48, 1, 16], [48, 2, 12], [48, 2, 14], [48, 2, 16]];
/** Table 13-11 (pattern 1, FR1): [O, search space sets per slot, M, first symbol (−1: 0 for even i, N_symb for odd)]. */
const T13_11: [number, number, number, number][] = [[0, 1, 1, 0], [0, 2, 0.5, -1], [2, 1, 1, 0], [2, 2, 0.5, -1], [5, 1, 1, 0], [5, 2, 0.5, -1], [7, 1, 1, 0], [7, 2, 0.5, -1], [0, 1, 2, 0], [5, 1, 2, 0], [0, 1, 1, 1], [0, 1, 1, 2], [2, 1, 1, 1], [2, 1, 1, 2], [5, 1, 1, 1], [5, 1, 1, 2]];
export interface Coreset0 { nrb: number; nsym: number; offset: number }
export function coreset0(scs: 15 | 30, index: number): Coreset0 | null { const t = (scs === 15 ? T13_1 : T13_4)[index]; return t ? { nrb: t[0], nsym: t[1], offset: t[2] } : null; }
/** The monitoring slots (n0, n0 + 1), the frame parity and the first symbol for SSB index [i] (38.213 13). */
export function type0Occasion(ss0: number, i: number, mu: number, nsym: number): { n0: number; parity: number; first: number } {
  const [O, , M, f] = T13_11[ss0], slots = 10 << mu, v = O * (1 << mu) + Math.floor(i * M);
  return { n0: v % slots, parity: Math.floor(v / slots) % 2, first: f >= 0 ? f : i % 2 ? nsym : 0 };
}
/** Where CORESET#0 sits: its subcarrier 0 relative to the SSB's centre (Hz), from k_SSB (in 15 kHz units in FR1) and the offset. */
export const coreset0StartHz = (scs: number, kSsb: number, cs: Coreset0) => -120 * scs * 1e3 - kSsb * 15e3 - cs.offset * 12 * scs * 1e3;
/** The tuning for SIB1: CORESET#0's middle subcarrier, and the SSB's centre relative to it (Hz). */
export function sib1Tuning(ssbHz: number, scs: 15 | 30, kSsb: number, cs: Coreset0): { tuneHz: number; ssbShiftHz: number } {
  const tune = ssbHz + coreset0StartHz(scs, kSsb, cs) + 6 * cs.nrb * scs * 1e3;
  return { tuneHz: tune, ssbShiftHz: ssbHz - tune };
}

// ---- numerology --------------------------------------------------------------------------------------------------------------
export class Numer {
  readonly N: number; readonly cp: number; readonly ext: number; readonly per: number; readonly block: number; readonly mu: number;
  constructor(readonly scs: 15 | 30, readonly fs = SIB1_FS) {
    this.N = fs / (scs * 1e3); this.cp = 144 * this.N / 2048; this.ext = 16 * this.N / 2048; this.mu = scs === 30 ? 1 : 0;
    this.per = 7 << this.mu; this.block = this.per * (this.N + this.cp) + this.ext;   // samples in 0.5 ms
  }
  /** The start of symbol j's useful part (j counted from a half frame's first symbol, may be negative). */
  symAt(j: number): number {
    const b = Math.floor(j / this.per), w = j - b * this.per;
    return b * this.block + this.ext + w * (this.N + this.cp) + this.cp;
  }
}
/** First symbols of the SSBs in a half frame (case A at 15 kHz, case C at 30 kHz). */
export const SSB_START = [2, 8, 16, 22, 30, 36, 44, 50];

// ---- PDCCH (CORESET#0: interleaved, L 6, R 2, n_shift = PCI) ---------------------------------------------------------------
/** The REGs (RB, symbol offset) of CCE [j]. */
export function cceRegs(j: number, cs: Coreset0, pci: number): [number, number][] {
  const nreg = cs.nrb * cs.nsym, nb = nreg / 6, C = nreg / 12, c = Math.floor(j / 2), r = j % 2, b = (r * C + c + pci) % nb, out: [number, number][] = [];
  for (let q = 6 * b; q < 6 * b + 6; q++) out.push([Math.floor(q / cs.nsym), q % cs.nsym]);
  return out;
}
/** The candidates of the Type0 CSS: [aggregation level, first CCE] (38.213 10.1, Y = 0). */
export function type0Candidates(cs: Coreset0): [number, number][] {
  const ncce = cs.nrb * cs.nsym / 6, out: [number, number][] = [];
  for (const [L, M] of [[4, 4], [8, 2], [16, 1]] as const) {
    if (L > ncce) continue;
    for (let m = 0; m < M; m++) out.push([L, L * (Math.floor(m * ncce / (L * M)) % Math.floor(ncce / L))]);
  }
  return out;
}
/** A candidate's data REs in mapping order (symbol, then subcarrier within the CORESET), and its DM-RS REs. */
export function pdcchRes(L: number, cce0: number, cs: Coreset0, pci: number): { data: [number, number][]; dm: [number, number][] } {
  const regs: [number, number][] = []; for (let j = cce0; j < cce0 + L; j++) regs.push(...cceRegs(j, cs, pci));
  const data: [number, number][] = [], dm: [number, number][] = [];
  for (const [rb, l] of regs) for (let s = 0; s < 12; s++) (s % 4 === 1 ? dm : data).push([l, 12 * rb + s]);
  data.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  return { data, dm };
}
/** PDCCH DM-RS value at CORESET subcarrier k (≡ 1 mod 4) of symbol l in slot ns (reference: the CORESET's subcarrier 0). */
export function pdcchDmrs(ns: number, l: number, pci: number, nsc: number): [Float32Array, Float32Array] {
  const ci = ((2 ** 17) * (14 * ns + l + 1) * (2 * pci + 1) + 2 * pci) % 2 ** 31, n = nsc / 4, c = gold(ci, 2 * n), re = new Float32Array(n), im = new Float32Array(n);
  for (let m = 0; m < n; m++) { re[m] = (1 - 2 * c[2 * m]) * Math.SQRT1_2; im[m] = (1 - 2 * c[2 * m + 1]) * Math.SQRT1_2; }
  return [re, im];
}
/** DCI 1_0 with SI-RNTI: its payload size, fields, the code. */
export const fdraBits = (nrb: number) => Math.ceil(Math.log2(nrb * (nrb + 1) / 2));
export const dciSize = (nrb: number) => fdraBits(nrb) + 28;
export interface Dci10 { rbStart: number; nrb: number; tdra: number; vrbInterleaved: boolean; mcs: number; rv: number; sii: number }
export function dciFields(a: ArrayLike<number>, nBwp: number): Dci10 | null {
  let p = 0; const u = (n: number) => { let v = 0; for (let i = 0; i < n; i++) v = 2 * v + a[p++]; return v; };
  const riv = u(fdraBits(nBwp)), tdra = u(4), vrb = u(1), mcs = u(5), rv = u(2), sii = u(1);
  let L = Math.floor(riv / nBwp) + 1, s = riv % nBwp;
  if (s + L > nBwp) { L = nBwp - L + 2; s = nBwp - 1 - s; }
  if (L < 1 || s + L > nBwp || mcs > 28) return null;
  return { rbStart: s, nrb: L, tdra, vrbInterleaved: !!vrb, mcs, rv, sii };
}
export function dciBits(d: Dci10, nBwp: number): number[] {
  const L = d.nrb, s = d.rbStart, riv = L - 1 <= Math.floor(nBwp / 2) ? nBwp * (L - 1) + s : nBwp * (nBwp - L + 1) + (nBwp - 1 - s);
  const f = (v: number, n: number) => Array.from({ length: n }, (_, i) => Math.floor(v / 2 ** (n - 1 - i)) & 1);
  return [...f(riv, fdraBits(nBwp)), ...f(d.tdra, 4), d.vrbInterleaved ? 1 : 0, ...f(d.mcs, 5), ...f(d.rv, 2), d.sii, ...new Array(15).fill(0)];
}
const dciCrc = (a: ArrayLike<number>, rnti: number) => { const p = crc24c([...new Array(24).fill(1), ...Array.from(a)]); for (let i = 0; i < 16; i++) p[8 + i] ^= (rnti >> (15 - i)) & 1; return p; };
/** DCI → E coded bits (for the tests). */
export function dciEncode(a: number[], E: number, rnti = SI_RNTI): Uint8Array { return polarEncode([...a, ...dciCrc(a, rnti)], polarCode(a.length + 24, E, 9, true)); }
export function dciDecode(llr: ArrayLike<number>, A: number, rnti = SI_RNTI): Uint8Array | null {
  const code = polarCode(A + 24, llr.length, 9, true);
  return polarDecode(llr, code, 8, c => { const p = dciCrc(c.subarray(0, A), rnti); for (let i = 0; i < 24; i++) if (p[i] !== c[A + i]) return false; return true; });
}

// ---- PDSCH ----------------------------------------------------------------------------------------------------------------
/** 38.214 Table 5.1.2.1.1-2 (normal CP): [type A?, S, L] for dmrs-TypeA-Position 2, then 3. */
const TDRA: [boolean, number, number][][] = [
  [[true, 2, 12], [true, 3, 11]], [[true, 2, 10], [true, 3, 9]], [[true, 2, 9], [true, 3, 8]], [[true, 2, 7], [true, 3, 6]], [[true, 2, 5], [true, 3, 4]],
  [[false, 9, 4], [false, 10, 4]], [[false, 4, 4], [false, 6, 4]], [[false, 5, 7]], [[false, 5, 2]], [[false, 9, 2]], [[false, 12, 2]], [[true, 1, 13]], [[true, 1, 6]], [[true, 2, 4]], [[false, 4, 7]], [[false, 8, 4]]];
export function tdra(row: number, dmrsPos: 2 | 3): { typeA: boolean; S: number; L: number } { const r = TDRA[row], [a, S, L] = r.length > 1 && dmrsPos === 3 ? r[1] : r[0]; return { typeA: a, S, L }; }
/** DM-RS symbols in the slot (single symbol, dmrs-AdditionalPosition pos2: 38.211 Table 7.4.1.1.2-3). */
export function dmrsSymbols(t: { typeA: boolean; S: number; L: number }, dmrsPos: 2 | 3): number[] {
  if (t.typeA) { const ld = t.S + t.L, l0 = dmrsPos; return ld <= 7 ? [l0] : ld <= 9 ? [l0, 7] : ld <= 12 ? [l0, 6, 9] : [l0, 7, 11]; }
  const d = t.L; return (d === 2 || d === 4 || d === 6 || d === 7 ? (d >= 6 ? [0, 4] : [0]) : [0]).map(x => x + t.S);
}
const MCS1: [number, number][] = [[2, 120], [2, 157], [2, 193], [2, 251], [2, 308], [2, 379], [2, 449], [2, 526], [2, 602], [2, 679], [4, 340], [4, 378], [4, 434], [4, 490], [4, 553], [4, 616], [4, 658], [6, 438], [6, 466], [6, 517], [6, 567], [6, 616], [6, 666], [6, 719], [6, 772], [6, 822], [6, 873], [6, 910], [6, 948]];
export const mcs = (i: number) => ({ qm: MCS1[i][0], r: MCS1[i][1] / 1024 });
const TBS = [24, 32, 40, 48, 56, 64, 72, 80, 88, 96, 104, 112, 120, 128, 136, 144, 152, 160, 168, 176, 184, 192, 208, 224, 240, 256, 272, 288, 304, 320, 336, 352, 368, 384, 408, 432, 456, 480, 504, 528, 552, 576, 608, 640, 672, 704, 736, 768, 808, 848, 888, 928, 984, 1032, 1064, 1128, 1160, 1192, 1224, 1256, 1288, 1320, 1352, 1416, 1480, 1544, 1608, 1672, 1736, 1800, 1864, 1928, 2024, 2088, 2152, 2216, 2280, 2408, 2472, 2536, 2600, 2664, 2728, 2792, 2856, 2976, 3104, 3240, 3368, 3496, 3624, 3752, 3824];
/** 38.214 5.1.3.2 for N_info ≤ 3824 (bigger is not a SIB1 here): null above. */
export function tbs(nsym: number, ndmrs: number, nprb: number, m: { qm: number; r: number }): number | null {
  const nre = Math.min(156, 12 * nsym - 12 * ndmrs) * nprb, ninfo = nre * m.r * m.qm;
  if (ninfo > 3824) return null;
  const n = Math.max(3, Math.floor(Math.log2(ninfo)) - 6), q = Math.max(24, 2 ** n * Math.floor(ninfo / 2 ** n));
  return TBS.find(t => t >= q) ?? null;
}
/** VRB → PRB (within CORESET#0's RBs): non-interleaved, or bundles of 2 interleaved (38.211 7.3.1.6, Type0 CSS). */
export function vrbToPrb(v: number, nBwp: number, interleaved: boolean): number {
  if (!interleaved) return v;
  const nb = Math.ceil(nBwp / 2), j = Math.floor(v / 2);
  if (j === nb - 1) return v;
  const C = Math.floor(nb / 2), c = Math.floor(j / 2), r = j % 2, f = r * C + c;
  return 2 * f + (v % 2);
}
/** The PDSCH's data REs (symbol in slot, subcarrier within CORESET#0's span) in mapping order, and its DM-RS REs. */
export function pdschRes(d: Dci10, t: { typeA: boolean; S: number; L: number }, dmrsPos: 2 | 3, nBwp: number, blocked: (l: number, prb: number) => boolean = () => false): { data: [number, number][]; dm: [number, number][]; ndmrs: number } {
  const dmr = dmrsSymbols(t, dmrsPos), oneGroup = !t.typeA && t.L === 2, data: [number, number][] = [], dm: [number, number][] = [];
  for (let l = t.S; l < t.S + t.L; l++) for (let v = d.rbStart; v < d.rbStart + d.nrb; v++) {
    const prb = vrbToPrb(v, nBwp, d.vrbInterleaved);
    if (dmr.includes(l)) { for (let s = 0; s < 12; s += 2) dm.push([l, 12 * prb + s]); if (oneGroup) for (let s = 1; s < 12; s += 2) data.push([l, 12 * prb + s]); continue; }
    if (blocked(l, prb)) continue;
    for (let s = 0; s < 12; s++) data.push([l, 12 * prb + s]);
  }
  return { data, dm, ndmrs: dmr.length };
}
/** PDSCH DM-RS r(m) for symbol l of slot ns, m = K / 2 for CORESET#0 subcarrier K (even). */
export function pdschDmrs(ns: number, l: number, pci: number, nsc: number): [Float32Array, Float32Array] {
  const ci = ((2 ** 17) * (14 * ns + l + 1) * (2 * pci + 1) + 2 * pci) % 2 ** 31, n = nsc / 2, c = gold(ci, 2 * n), re = new Float32Array(n), im = new Float32Array(n);
  for (let m = 0; m < n; m++) { re[m] = (1 - 2 * c[2 * m]) * Math.SQRT1_2; im[m] = (1 - 2 * c[2 * m + 1]) * Math.SQRT1_2; }
  return [re, im];
}
export const pdschScrambling = (pci: number, n: number, rnti = SI_RNTI) => gold(rnti * 2 ** 15 + pci, n);
/** Gray QAM (38.211 5.1): the per-axis amplitude of bits (b0, b2, b4) for Qm 2, 4, 6. */
const pam = (qm: number, b: number[]) => qm === 2 ? (1 - 2 * b[0]) : qm === 4 ? (1 - 2 * b[0]) * (2 - (1 - 2 * b[1])) : (1 - 2 * b[0]) * (4 - (1 - 2 * b[1]) * (2 - (1 - 2 * b[2])));
const NORM: Record<number, number> = { 2: Math.SQRT1_2, 4: 1 / Math.sqrt(10), 6: 1 / Math.sqrt(42) };
export function modulate(bits: ArrayLike<number>, qm: number): [Float32Array, Float32Array] {
  const n = bits.length / qm, re = new Float32Array(n), im = new Float32Array(n), h = qm / 2;
  for (let i = 0; i < n; i++) { const bI: number[] = [], bQ: number[] = []; for (let j = 0; j < h; j++) { bI.push(bits[i * qm + 2 * j]); bQ.push(bits[i * qm + 2 * j + 1]); } re[i] = pam(qm, bI) * NORM[qm]; im[i] = pam(qm, bQ) * NORM[qm]; }
  return [re, im];
}
/** Max-log LLRs (positive = 0) of equalised symbols z with noise variance nv (per complex symbol). */
export function demodulate(zr: ArrayLike<number>, zi: ArrayLike<number>, qm: number, nv: number[] | number): Float32Array {
  const h = qm / 2, lv: [number, number[]][] = [];
  for (let v = 0; v < 1 << h; v++) { const b = Array.from({ length: h }, (_, j) => (v >> (h - 1 - j)) & 1); lv.push([pam(qm, b) * NORM[qm], b]); }
  const out = new Float32Array(zr.length * qm);
  for (let i = 0; i < zr.length; i++) {
    const s2 = Array.isArray(nv) ? nv[i] : nv;
    for (const [ax, val] of [[0, zr[i]], [1, zi[i]]] as const) for (let j = 0; j < h; j++) {
      let d0 = Infinity, d1 = Infinity;
      for (const [a, b] of lv) { const d = (val - a) ** 2; if (b[j]) { if (d < d1) d1 = d; } else if (d < d0) d0 = d; }
      out[i * qm + 2 * j + ax] = (d1 - d0) / s2;
    }
  }
  return out;
}
/** SIB1 bytes (TBS / 8) → G coded bits (one LDPC block). */
export function dlschEncode(tb: ArrayLike<number>, G: number, rv: number, qm: number): Uint8Array {
  const bits: number[] = []; for (let i = 0; i < tb.length; i++) for (let k = 7; k >= 0; k--) bits.push((tb[i] >> k) & 1);
  const b = [...bits, ...crcBits(bits, CRC16)], p = ldpcBg2(b.length), c = new Uint8Array(p.K); c.set(b);
  return rateMatch(ldpcEncode(c, p), p, G, rv, qm);
}
export function dlschDecode(llr: Float32Array, tbsBits: number, rv: number, qm: number): Uint8Array | null {
  const p = ldpcBg2(tbsBits + 16), d = ldpcDecode(rateRecover(llr, p, rv, qm), p);
  if (!d) return null;
  const crc = crcBits(d, CRC16, tbsBits); for (let i = 0; i < 16; i++) if (crc[i] !== d[tbsBits + i]) return null;
  const out = new Uint8Array(tbsBits / 8); for (let i = 0; i < tbsBits; i++) out[i >> 3] |= d[i] << (7 - (i & 7));
  return out;
}

// ---- the receiver ---------------------------------------------------------------------------------------------------------
export interface Sib1Ctx { scs: 15 | 30; pci: number; lmax: number; kSsb: number; coreset0: number; ss0: number; dmrsTypeAPos: 2 | 3; ssbShiftHz: number; cfoHz: number }
export interface Sib1Result { sib1: Sib1; bytes: Uint8Array; ssb: SsbHit; slot: number; frame: number; dci: Dci10; al: number; tbs: number; qm: number; snrDb: number }
export class Sib1Rx {
  readonly num: Numer;
  constructor(readonly ctx: Sib1Ctx, fs = SIB1_FS) { this.num = new Numer(ctx.scs, fs); }
  /** One OFDM symbol's FFT: the useful part starting at sample [t] (a few samples into the CP), the offset taken out. */
  private symbol(xr: Float32Array, xi: Float32Array, t: number): [Float32Array, Float32Array] | null {
    const { N } = this.num, back = Math.round(this.num.cp / 4), s0 = Math.round(t) - back;
    if (s0 < 0 || s0 + N > xr.length) return null;
    const re = new Float32Array(N), im = new Float32Array(N), w = -2 * Math.PI * this.ctx.cfoHz / this.num.fs;
    for (let i = 0; i < N; i++) { const c = Math.cos(w * (s0 + i)), s = Math.sin(w * (s0 + i)); re[i] = xr[s0 + i] * c - xi[s0 + i] * s; im[i] = xr[s0 + i] * s + xi[s0 + i] * c; }
    dft(re, im);
    // the early start turns the phase along the bins: undo it
    for (let k = 0; k < N; k++) { const f = k < N / 2 ? k : k - N, a = 2 * Math.PI * f * back / N, c = Math.cos(a), s = Math.sin(a), x = re[k], y = im[k]; re[k] = x * c - y * s; im[k] = x * s + y * c; }
    return [re, im];
  }
  /** The PSS of the cell, FFT correlated over the capture at the SSB's place: candidate block starts. */
  findSsb(xr: Float32Array, xi: Float32Array): number[] {
    const { N, fs } = this.num, d = pss(this.ctx.pci % 3), f0 = this.ctx.ssbShiftHz + this.ctx.cfoHz, B = 1 << Math.ceil(Math.log2(8 * N));
    const pr = new Float32Array(B), pi = new Float32Array(B); let e = 0;
    for (let n = 0; n < N; n++) { let a = 0, b = 0; for (let q = 0; q < 127; q++) { const ph = 2 * Math.PI * ((56 + q - 120) * this.ctx.scs * 1e3 + f0) * n / fs; a += d[q] * Math.cos(ph); b += d[q] * Math.sin(ph); } pr[n] = a; pi[n] = b; e += a * a + b * b; }
    dft(pr, pi);
    const cum = new Float64Array(xr.length + 1); for (let i = 0; i < xr.length; i++) cum[i + 1] = cum[i] + xr[i] * xr[i] + xi[i] * xi[i];
    const peaks: [number, number][] = [], br = new Float32Array(B), bi = new Float32Array(B);
    for (let s = 0; s + N < xr.length; s += B - N) {
      br.fill(0); bi.fill(0); for (let i = 0; i < B && s + i < xr.length; i++) { br[i] = xr[s + i]; bi[i] = xi[s + i]; }
      dft(br, bi);
      for (let k = 0; k < B; k++) { const a = br[k] * pr[k] + bi[k] * pi[k], b = bi[k] * pr[k] - br[k] * pi[k]; br[k] = a; bi[k] = -b; }
      dft(br, bi);
      for (let t = 0; t < B - N && s + t + N <= xr.length; t++) { const m = (br[t] ** 2 + bi[t] ** 2) / (B * B) / (e * (cum[s + t + N] - cum[s + t]) + 1e-9); if (m > 0.05) peaks.push([s + t, m]); }
    }
    peaks.sort((a, b) => b[1] - a[1]);
    const out: number[] = []; for (const [p] of peaks) { if (out.length >= 8) break; if (!out.some(q => Math.abs(q - p) < N)) out.push(p); }
    return out;
  }
  decode(xr: Float32Array, xi: Float32Array): Sib1Result | null {
    const c = this.ctx, cs = coreset0(c.scs, c.coreset0), { N, mu, fs } = this.num;
    if (!cs) return null;
    const ssbRx = new SsbRx(c.scs, c.lmax), hits: SsbHit[] = [];
    for (const at of this.findSsb(xr, xi)) { const h = ssbRx.block(xr, xi, at, c.pci % 3, c.cfoHz, 1, { nfft: N, shiftHz: c.ssbShiftHz, fs }); if (h && h.pci === c.pci) hits.push(h); }
    hits.sort((a, b) => b.snrDb - a.snrDb);
    const nsc = 12 * cs.nrb, slots = 10 << mu, half = 5 << mu, cand = type0Candidates(cs), A = dciSize(cs.nrb);
    const binOf = (m: number) => (m - 6 * cs.nrb + N) % N;
    for (const h of hits) {
      const hf = h.pos - this.num.symAt(SSB_START[h.ssbIndex]), occ = type0Occasion(c.ss0, h.ssbIndex, mu, cs.nsym);
      for (let k = -slots; k < 2 * slots; k++) {
        const u = h.hrf * half + k, frame = (h.mib.sfn + Math.floor(u / slots) + 1024) % 1024, ns = ((u % slots) + slots) % slots;
        if (ns !== occ.n0 && ns !== (occ.n0 + 1) % slots) continue;
        if (frame % 2 !== occ.parity) continue;
        const symT = (l: number) => hf + this.num.symAt(14 * k + l);
        const grid = new Map<number, [Float32Array, Float32Array]>();
        const sym = (l: number) => { let g = grid.get(l); if (!g) { const s = this.symbol(xr, xi, symT(l)); if (!s) return null; g = s; grid.set(l, g); } return g; };
        const Y = (l: number, m: number): [number, number] => { const g = sym(l)!; const q = binOf(m); return [g[0][q], g[1][q]]; };
        let ok = true; for (let l = occ.first; l < occ.first + cs.nsym; l++) if (!sym(l)) ok = false;
        if (!ok) continue;
        for (const [L, cce0] of cand) {
          const { data, dm } = pdcchRes(L, cce0, cs, c.pci);
          // the channel per RB: the mean of its DM-RS over the CORESET's symbols
          const hRb = new Map<number, [number, number, number]>();
          const ref = new Map<number, [Float32Array, Float32Array]>();
          for (const [l, m] of dm) {
            const li = occ.first + l; let r = ref.get(li); if (!r) { r = pdcchDmrs(ns, li, c.pci, nsc); ref.set(li, r); }
            const [yr, yi] = Y(li, m), j = (m - 1) / 4, a = yr * r[0][j] + yi * r[1][j], b = yi * r[0][j] - yr * r[1][j], rb = Math.floor(m / 12), acc = hRb.get(rb) ?? [0, 0, 0];
            hRb.set(rb, [acc[0] + a, acc[1] + b, acc[2] + 1]);
          }
          let nv = 0, cnt = 0, sig = 0;
          for (const [l, m] of dm) {
            const li = occ.first + l, r = ref.get(li)!, [yr, yi] = Y(li, m), j = (m - 1) / 4, a = yr * r[0][j] + yi * r[1][j], b = yi * r[0][j] - yr * r[1][j], hh = hRb.get(Math.floor(m / 12))!;
            nv += (a - hh[0] / hh[2]) ** 2 + (b - hh[1] / hh[2]) ** 2; sig += (hh[0] / hh[2]) ** 2 + (hh[1] / hh[2]) ** 2; cnt++;
          }
          nv = Math.max(1e-9, nv / cnt * 1.2);
          if (sig / cnt / nv < 0.5) continue;
          const llr = new Float32Array(2 * data.length), sc = gold(c.pci, 2 * data.length);
          data.forEach(([l, m], i) => { const hh = hRb.get(Math.floor(m / 12))!, hr = hh[0] / hh[2], hi = hh[1] / hh[2], [yr, yi] = Y(occ.first + l, m); llr[2 * i] = 2 * Math.SQRT2 * (yr * hr + yi * hi) / nv * (sc[2 * i] ? -1 : 1); llr[2 * i + 1] = 2 * Math.SQRT2 * (yi * hr - yr * hi) / nv * (sc[2 * i + 1] ? -1 : 1); });
          const dci = dciDecode(llr, A);
          if (!dci) continue;
          const f = dciFields(dci, cs.nrb);
          if (!f) continue;
          const res = this.pdsch(f, ns, frame, Y, sym, cs, h, k, hf);
          if (res) return { ...res, ssb: h, slot: ns, frame, dci: f, al: L };
        }
      }
    }
    return null;
  }
  private pdsch(f: Dci10, ns: number, _frame: number, Y: (l: number, m: number) => [number, number], sym: (l: number) => unknown, cs: Coreset0, h: SsbHit, k: number, _hf: number): Omit<Sib1Result, 'ssb' | 'slot' | 'frame' | 'dci' | 'al'> | null {
    const c = this.ctx, t = tdra(f.tdra, c.dmrsTypeAPos), m = mcs(f.mcs), nsc = 12 * cs.nrb;
    for (let l = t.S; l < t.S + t.L; l++) if (!sym(l)) return null;
    // REs of an SSB in this slot are not PDSCH: the RBs overlapping it, in its four symbols
    const ssbSlotSym = [{ s: SSB_START[h.ssbIndex] }].filter(x => Math.floor(x.s / 14) === k);   // the block found, in its own half frame (others are not known)
    const ssbLo = (c.ssbShiftHz - 120 * c.scs * 1e3) / (c.scs * 1e3) + 6 * cs.nrb, ssbRb0 = Math.floor(ssbLo / 12), ssbRb1 = Math.ceil((ssbLo + 240) / 12);
    const blocked = (l: number, prb: number) => ssbSlotSym.some(x => l >= x.s % 14 && l < x.s % 14 + 4) && prb >= ssbRb0 && prb < ssbRb1;
    const { data, dm, ndmrs } = pdschRes(f, t, c.dmrsTypeAPos, cs.nrb, blocked);
    const T = tbs(t.L, ndmrs, f.nrb, m);
    if (!T) return null;
    // the channel: DM-RS LS (amplitude √2 over data), mean over its symbols, smoothed over ±3 DM-RS in frequency
    const byK = new Map<number, [number, number, number]>(), refs = new Map<number, [Float32Array, Float32Array]>();
    for (const [l, K] of dm) {
      let r = refs.get(l); if (!r) { r = pdschDmrs(ns, l, c.pci, nsc); refs.set(l, r); }
      const [yr, yi] = Y(l, K), j = K / 2, a = (yr * r[0][j] + yi * r[1][j]) / Math.SQRT2, b = (yi * r[0][j] - yr * r[1][j]) / Math.SQRT2, acc = byK.get(K) ?? [0, 0, 0];
      byK.set(K, [acc[0] + a, acc[1] + b, acc[2] + 1]);
    }
    const ks = [...byK.keys()].sort((a, b) => a - b), raw = ks.map(K => { const v = byK.get(K)!; return [v[0] / v[2], v[1] / v[2]]; });
    const sm = raw.map((_, i) => { let a = 0, b = 0, n = 0; for (let j = Math.max(0, i - 3); j <= Math.min(raw.length - 1, i + 3); j++) { if (Math.abs(ks[j] - ks[i]) > 6) continue; a += raw[j][0]; b += raw[j][1]; n++; } return [a / n, b / n]; });
    let nv = 0; raw.forEach((v, i) => { nv += (v[0] - sm[i][0]) ** 2 + (v[1] - sm[i][1]) ** 2; }); nv = Math.max(1e-9, nv / raw.length * 1.4 * 2);   // ×2: the DM-RS's own boost
    let sig = 0; sm.forEach(v => { sig += v[0] ** 2 + v[1] ** 2; });
    const hAt = (K: number): [number, number] => {
      let i = 0; while (i < ks.length - 1 && ks[i + 1] <= K) i++;
      if (K <= ks[0]) return [sm[0][0], sm[0][1]]; if (i >= ks.length - 1) return [sm[ks.length - 1][0], sm[ks.length - 1][1]];
      if (ks[i + 1] - ks[i] > 2) return [sm[i][0], sm[i][1]];
      const w = (K - ks[i]) / (ks[i + 1] - ks[i]); return [sm[i][0] + w * (sm[i + 1][0] - sm[i][0]), sm[i][1] + w * (sm[i + 1][1] - sm[i][1])];
    };
    const zr = new Float32Array(data.length), zi = new Float32Array(data.length), nvs: number[] = [];
    data.forEach(([l, K], i) => { const [hr, hi] = hAt(K), g = hr * hr + hi * hi + 1e-12, [yr, yi] = Y(l, K); zr[i] = (yr * hr + yi * hi) / g; zi[i] = (yi * hr - yr * hi) / g; nvs.push(nv / g); });
    const llr = demodulate(zr, zi, m.qm, nvs), sc = pdschScrambling(c.pci, llr.length);
    for (let i = 0; i < llr.length; i++) if (sc[i]) llr[i] = -llr[i];
    const bytes = dlschDecode(llr, T, f.rv, m.qm);
    if (!bytes) return null;
    const sib1 = parseSib1(bytes);
    return sib1 ? { sib1, bytes, tbs: T, qm: m.qm, snrDb: Math.round(10 * Math.log10(sig / sm.length / (nv / 2)) * 10) / 10 } : null;
  }
}
