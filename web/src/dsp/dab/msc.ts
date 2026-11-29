/**
 * FORK: DAB Main Service Channel and DAB+ audio super frames, receive only (and the transmit side, for tests). From
 * ETSI EN 300 401 V2.1.1: a CIF is 864 capacity units of 64 bits (55 296 bits; four a frame in mode I, 14.4.2); a
 * sub-channel is time interleaved over 16 CIFs (clause 12, table 21), coded with Equal Error Protection (11.3.2,
 * tables 17-20: profiles A and B), scrambled (10.3). From ETSI TS 102 563 V2.1.1 (DAB+): five logical frames make an
 * audio super frame, Reed-Solomon (120, 110) over virtually interleaved rows (clause 6), a Fire-code protected header
 * (5.2: x^16 + x^14 + x^13 + x^12 + x^11 + x^5 + x^3 + x^2 + x + 1), each AU with a CRC-16.
 */
import { ReedSolomon } from '../sonde/rs.js';
import { crc16, prbs, PUNCT, VT } from './fic.js';

export const CU_BITS = 64, CIF_BITS = 864 * CU_BITS;
const DELAY = [0, 8, 4, 12, 2, 10, 6, 14, 1, 9, 5, 13, 3, 11, 7, 15];
const POLYS = [0o133, 0o171, 0o145, 0o133];
const parity = (x: number) => { x ^= x >> 4; x ^= x >> 2; x ^= x >> 1; return x & 1; };
const OUT = Array.from({ length: 128 }, (_, r) => POLYS.map(p => parity(r & p)));

export interface Eep { set: 'A' | 'B'; level: number; sizeCu: number }
/** An EEP sub-channel's logical frame: I bits and the puncturing plan over the mother code. */
export function eepPlan(e: Eep): { bits: number; plan: Uint8Array } | null {
  const per = e.set === 'A' ? [12, 8, 6, 4][e.level - 1] : [27, 21, 18, 15][e.level - 1];
  if (!per || e.sizeCu % per) return null;
  const n = e.sizeCu / per;
  let L1: number, L2: number, P1: number, P2: number;
  if (e.set === 'A') {
    if (e.level === 4) [L1, L2, P1, P2] = [4 * n - 3, 2 * n + 3, 3, 2];
    else if (e.level === 3) [L1, L2, P1, P2] = [6 * n - 3, 3, 8, 7];
    else if (e.level === 2) [L1, L2, P1, P2] = n === 1 ? [5, 1, 13, 12] : [2 * n - 3, 4 * n + 3, 14, 13];
    else [L1, L2, P1, P2] = [6 * n - 3, 3, 24, 23];
  } else {
    [L1, L2] = [24 * n - 3, 3];
    [P1, P2] = [[10, 9], [6, 5], [4, 3], [2, 1]][e.level - 1];
  }
  const bits = e.set === 'A' ? 192 * n : 768 * n, plan: number[] = [];
  for (let b = 0; b < L1 + L2; b++) { const v = PUNCT[(b < L1 ? P1 : P2) - 1]; for (let s = 0; s < 4; s++) plan.push(...v); }
  plan.push(...VT);
  return { bits, plan: Uint8Array.from(plan) };
}

/** Soft bits (positive = 1) of a punctured codeword → the I data bits, by a full Viterbi (terminated). */
export function viterbiPlan(soft: ArrayLike<number>, plan: Uint8Array, nBits: number): Uint8Array {
  const steps = nBits + 6, m = new Float32Array(4 * steps); let k = 0;
  for (let i = 0; i < plan.length; i++) if (plan[i]) m[i] = soft[k++];
  const NS = 64, prev = new Uint8Array(steps * NS);
  let cur = new Float64Array(NS).fill(-1e30), nxt = new Float64Array(NS); cur[0] = 0;
  for (let t = 0; t < steps; t++) {
    nxt.fill(-1e30); const s0 = m[4 * t], s1 = m[4 * t + 1], s2 = m[4 * t + 2], s3 = m[4 * t + 3];
    for (let s = 0; s < NS; s++) {
      const base = cur[s]; if (base <= -1e29) continue;
      for (let b = 0; b <= 1; b++) {
        const R = (b << 6) | s, o = OUT[R], ns = R >> 1;
        const v = base + (o[0] ? s0 : -s0) + (o[1] ? s1 : -s1) + (o[2] ? s2 : -s2) + (o[3] ? s3 : -s3);
        if (v > nxt[ns]) { nxt[ns] = v; prev[t * NS + ns] = s; }
      }
    }
    [cur, nxt] = [nxt, cur];
  }
  const bits = new Uint8Array(steps); let s = 0;
  for (let t = steps - 1; t >= 0; t--) { bits[t] = (s >> 5) & 1; s = prev[t * NS + s]; }
  return bits.subarray(0, nBits);
}
export function convPlan(a: ArrayLike<number>, plan: Uint8Array): Uint8Array {
  const out: number[] = []; let reg = 0, i = 0;
  for (let t = 0; t < a.length + 6; t++) { reg = (reg >> 1) | ((t < a.length ? a[t] : 0) << 6); for (const o of OUT[reg]) { if (plan[i++]) out.push(o); } }
  return Uint8Array.from(out);
}

/** One sub-channel: each CIF's slice in, logical frames (bytes, descrambled) out after the 15-CIF interleaver delay. */
export class SubChannelRx {
  onFrame: (bytes: Uint8Array) => void = () => {};
  private readonly ring: Float32Array[] = []; private readonly plan: Uint8Array; private readonly bits: number; private readonly pr: Uint8Array;
  constructor(readonly startCu: number, readonly e: Eep) {
    const p = eepPlan(e); if (!p) throw new Error('not an EEP size');
    this.plan = p.plan; this.bits = p.bits; this.pr = prbs(this.bits);
  }
  /** A whole CIF (55 296 soft bits). */
  pushCif(cif: Float32Array): void {
    const n = this.e.sizeCu * CU_BITS;
    this.ring.push(cif.slice(this.startCu * CU_BITS, this.startCu * CU_BITS + n));
    if (this.ring.length > 16) this.ring.shift();
    if (this.ring.length < 16) return;
    // logical frame r = the oldest; bit i of it was sent in CIF r + DELAY[i % 16]
    const soft = new Float32Array(n);
    for (let i = 0; i < n; i++) soft[i] = this.ring[DELAY[i % 16]][i];
    const b = viterbiPlan(soft, this.plan, this.bits), out = new Uint8Array(this.bits >> 3);
    for (let i = 0; i < this.bits; i++) if (b[i] ^ this.pr[i]) out[i >> 3] |= 0x80 >> (i & 7);
    this.onFrame(out);
  }
}

// ---- DAB+ ---------------------------------------------------------------------------------------------------------------
const RS = /*#__PURE__*/ new ReedSolomon(0x11d, 0, 1, 10);
export function firecode(b: ArrayLike<number>, at: number): number {
  let c = 0;
  for (let i = 0; i < 9; i++) for (let k = 7; k >= 0; k--) { const fb = ((c >> 15) ^ (b[at + i] >> k)) & 1; c = (c << 1) & 0xffff; if (fb) c ^= 0x782f; }
  return c;
}
export interface DabPlusParams { dac48: boolean; sbr: boolean; stereo: boolean; ps: boolean; surround: number }
export interface DabPlusAu { au: Uint8Array; params: DabPlusParams }

/** Logical frames (each 24 × kbps / 8 bytes) → AUs. Finds the super frame start by the Fire code after the RS. */
export class SuperframeRx {
  onAu: (a: DabPlusAu) => void = () => {};
  /** RS symbols fixed, AUs good / bad, super frames found. */
  stats = { fixed: 0, auOk: 0, auBad: 0, frames: 0 };
  private readonly q: Uint8Array[] = [];
  constructor(readonly kbps: number) {}
  push(frame: Uint8Array): void {
    this.q.push(frame); if (this.q.length > 5) this.q.shift();
    // five frames that decode as a super frame are used up; otherwise slide by one frame and try again
    if (this.q.length === 5 && this.tryDecode()) this.q.length = 0;
  }
  private tryDecode(): boolean {
    const s = this.kbps / 8, n = 120 * s, sf = new Uint8Array(n); let p = 0;
    for (const f of this.q) { sf.set(f.subarray(0, Math.min(f.length, n - p)), p); p += f.length; }
    // RS over each row: row i has bytes i, i + s, i + 2s, ...: 110 data then 10 parity
    let fixed = 0;
    for (let i = 0; i < s; i++) {
      const cw = new Uint8Array(255);
      for (let j = 0; j < 120; j++) cw[119 - j] = sf[i + j * s];
      const r = RS.decode(cw); if (r < 0) { fixed = -1; break; }
      fixed += r;
      for (let j = 0; j < 110; j++) sf[i + j * s] = cw[119 - j];
    }
    if (fixed < 0 || firecode(sf, 2) !== ((sf[0] << 8) | sf[1])) return false;
    this.stats.fixed += fixed; this.stats.frames++;
    const h = sf[2], params: DabPlusParams = { dac48: !!(h & 0x40), sbr: !!(h & 0x20), stereo: !!(h & 0x10), ps: !!(h & 0x08), surround: h & 7 };
    const nAu = params.dac48 ? (params.sbr ? 3 : 6) : (params.sbr ? 2 : 4);
    const starts = [nAu === 2 ? 5 : nAu === 3 ? 6 : nAu === 4 ? 8 : 11];
    // the 12-bit starts follow byte 3
    for (let k = 1; k < nAu; k++) { const bit = 24 + 12 * (k - 1), byte = bit >> 3; starts.push(bit & 7 ? ((sf[byte] & 15) << 8) | sf[byte + 1] : (sf[byte] << 4) | (sf[byte + 1] >> 4)); }
    starts.push(110 * s);
    for (let k = 0; k < nAu; k++) {
      const a = starts[k], b = starts[k + 1]; if (!(b > a + 2 && b <= 110 * s)) { this.stats.auBad++; continue; }
      const au = sf.subarray(a, b - 2), crc = (sf[b - 2] << 8) | sf[b - 1];
      if (crc16(au, au.length) !== crc) { this.stats.auBad++; continue; }
      this.stats.auOk++; this.onAu({ au: au.slice(), params });
    }
    return true;
  }
}

/** For tests: AUs → one audio super frame (kbps / 8 × 120 bytes, RS parity in place), split into 5 logical frames. */
export function superframe(aus: Uint8Array[], params: DabPlusParams, kbps: number): Uint8Array[] {
  const s = kbps / 8, n = 120 * s, sf = new Uint8Array(n), nAu = aus.length;
  sf[2] = (params.dac48 ? 0x40 : 0) | (params.sbr ? 0x20 : 0) | (params.stereo ? 0x10 : 0) | (params.ps ? 0x08 : 0) | params.surround;
  let at = nAu === 2 ? 5 : nAu === 3 ? 6 : nAu === 4 ? 8 : 11; const starts: number[] = [];
  for (const au of aus) { starts.push(at); sf.set(au, at); const c = crc16(au, au.length); sf[at + au.length] = c >> 8; sf[at + au.length + 1] = c & 255; at += au.length + 2; }
  if (at > 110 * s) throw new Error('AUs too big');
  for (let k = 1; k < nAu; k++) { const bit = 24 + 12 * (k - 1), byte = bit >> 3, v = starts[k]; if (bit & 7) { sf[byte] |= v >> 8; sf[byte + 1] = v & 255; } else { sf[byte] = v >> 4; sf[byte + 1] |= (v & 15) << 4; } }
  const f = firecode(sf, 2); sf[0] = f >> 8; sf[1] = f & 255;
  for (let i = 0; i < s; i++) {
    const cw = new Uint8Array(255); for (let j = 0; j < 110; j++) cw[119 - j] = sf[i + j * s];
    RS.encode(cw); for (let j = 110; j < 120; j++) sf[i + j * s] = cw[119 - j];
  }
  const len = 24 * kbps / 8; return [0, 1, 2, 3, 4].map(k => sf.slice(k * len, (k + 1) * len));
}
/** For tests: logical frames of a sub-channel → each frame's CIF slice (scrambled, coded, interleaved). */
export class SubChannelTx {
  private readonly hist: Uint8Array[] = []; private readonly plan: Uint8Array; private readonly bits: number; private readonly pr: Uint8Array;
  constructor(readonly e: Eep) { const p = eepPlan(e)!; this.plan = p.plan; this.bits = p.bits; this.pr = prbs(this.bits); }
  next(bytes: Uint8Array): Uint8Array {
    const a = new Uint8Array(this.bits); for (let i = 0; i < this.bits; i++) a[i] = ((bytes[i >> 3] >> (7 - (i & 7))) & 1) ^ this.pr[i];
    this.hist.unshift(convPlan(a, this.plan)); if (this.hist.length > 16) this.hist.pop();
    const n = this.e.sizeCu * CU_BITS, out = new Uint8Array(n);
    for (let i = 0; i < n; i++) { const h = this.hist[DELAY[i % 16]]; out[i] = h ? h[i] : 0; }
    return out;
  }
}
