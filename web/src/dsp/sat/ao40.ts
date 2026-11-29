/**
 * FORK: AO-40 FEC, the frame coding of the FUNcube satellites (AO-73 / FUNcube-1, UKube-1, EO-88 / Nayif-1, JY1Sat) and
 * others, receive only. Ported from gr-satellites (GPL-3.0-or-later, Daniel Estevez: ao40_fec_deframer.py,
 * distributed_syncframe_soft, matrix_deinterleaver_soft, decode_rs; the design is Phil Karn KA9Q's): a 5200-symbol
 * frame is 65 rows of 80, the first symbol of each row a bit of the 65-bit sync vector; the rest, read down the
 * columns, are 5132 symbols of the rate-1/2 K=7 convolutional code (polynomials 0x4F and 0x6D, the second inverted),
 * terminated: 2560 bits + 6 tail. Those 320 bytes are scrambled with the CCSDS sequence and hold two interleaved
 * Reed-Solomon (160,128) codewords (the CCSDS RS(255,223), shortened, conventional basis): 256 bytes of data.
 */
import { ReedSolomon } from '../sonde/rs.js';

export const AO40_SYNC = '11111110000111011110010110010010000001000100110001011101011011000';
export const AO40_ROWS = 65, AO40_COLS = 80, AO40_SYMBOLS = AO40_ROWS * AO40_COLS, AO40_CODED = 5132, AO40_BYTES = 256;
const SYNC = Array.from(AO40_SYNC, c => c === '1' ? 1 : 0);
const P1 = 0x4F, P2 = 0x6D, K = 7, NS = 1 << (K - 1);
const parity = (x: number) => { x ^= x >> 4; x ^= x >> 2; x ^= x >> 1; return x & 1; };
/** The two coded bits for the register [reg] (the newest bit at the bottom). */
const OUT = Array.from({ length: 1 << K }, (_, r) => [parity(r & P1), 1 - parity(r & P2)]);

const RS = /*#__PURE__*/ new ReedSolomon(0x187, 112, 11, 32);
const PN = /*#__PURE__*/ (() => {
  const t = new Uint8Array(320); let st = 0xff;
  for (let i = 0; i < 320; i++) { let b = 0; for (let j = 0; j < 8; j++) { const nb = ((st >> 7) ^ (st >> 5) ^ (st >> 3) ^ st) & 1; b = (b << 1) | (st & 1); st = (st >> 1) | (nb << 7); } t[i] = b; }
  return t;
})();

/** Symbols of a frame (soft, positive = 1) → the coded symbols in order (the deinterleaver, sync row dropped). */
export function ao40Deinterleave(frame: ArrayLike<number>): Float32Array {
  const out = new Float32Array(AO40_CODED);
  for (let i = 0; i < AO40_CODED; i++) { const j = i + AO40_ROWS; out[i] = frame[AO40_COLS * (j % AO40_ROWS) + Math.floor(j / AO40_ROWS)]; }
  return out;
}

/** Full-frame soft Viterbi, terminated (it ends in state 0): 5132 symbols → 2560 bits as 320 bytes. */
export function ao40Viterbi(sym: ArrayLike<number>): Uint8Array {
  const steps = sym.length >> 1, prev = new Uint8Array(steps * NS);
  let m = new Float64Array(NS).fill(-1e30), nm = new Float64Array(NS); m[0] = 0;
  for (let t = 0; t < steps; t++) {
    const a = sym[2 * t], b = sym[2 * t + 1]; nm.fill(-1e30);
    for (let s = 0; s < NS; s++) {
      if (m[s] <= -1e29) continue;
      for (let bit = 0; bit <= 1; bit++) {
        const reg = (s << 1) | bit, o = OUT[reg], ns = reg & (NS - 1);
        const v = m[s] + (o[0] ? a : -a) + (o[1] ? b : -b);
        if (v > nm[ns]) { nm[ns] = v; prev[t * NS + ns] = s; }
      }
    }
    [m, nm] = [nm, m];
  }
  const bits = new Uint8Array(steps); let s = 0;
  for (let t = steps - 1; t >= 0; t--) { bits[t] = s & 1; s = prev[t * NS + s]; }
  const out = new Uint8Array(AO40_BYTES + 64);
  for (let i = 0; i < out.length * 8; i++) if (bits[i]) out[i >> 3] |= 0x80 >> (i & 7);
  return out;
}

/** 320 descrambled bytes → 256 data bytes and the symbols the Reed-Solomon fixed, or null when it cannot. */
export function ao40Rs(b: Uint8Array): { data: Uint8Array; fixed: number } | null {
  const data = new Uint8Array(AO40_BYTES); let fixed = 0;
  for (let j = 0; j < 2; j++) {
    // libfec's order (the first byte the highest power), 95 leading zeros of shortening; ours is by power
    const cw = new Uint8Array(255);
    for (let k = 0; k < 160; k++) cw[254 - (95 + k)] = b[j + 2 * k];
    const r = RS.decode(cw); if (r < 0) return null;
    fixed += r;
    for (let k = 0; k < 128; k++) data[j + 2 * k] = cw[254 - (95 + k)];
  }
  return { data, fixed };
}

export interface Ao40Frame { data: Uint8Array; fixed: number; viterbi: Uint8Array }
/** A whole frame (5200 soft symbols, sync first) → its 256 bytes, or null. */
export function ao40Decode(frame: ArrayLike<number>): Ao40Frame | null {
  const v = ao40Viterbi(ao40Deinterleave(frame));
  const b = v.slice(); for (let i = 0; i < b.length; i++) b[i] ^= PN[i];
  const r = ao40Rs(b); return r && { ...r, viterbi: v };
}

/** Sync errors of the frame starting at [at] (−1 = inverted, the count against the inverted vector). */
export function ao40SyncErrors(soft: ArrayLike<number>, at: number): number {
  let e = 0; for (let j = 0; j < AO40_ROWS; j++) e += (soft[at + j * AO40_COLS] > 0 ? 1 : 0) ^ SYNC[j];
  return e;
}

// ---- test signal ------------------------------------------------------------------------------------------------------
/** 256 bytes → the 5200 frame symbols (0 / 1). */
export function ao40Encode(data: Uint8Array): Uint8Array {
  const b = new Uint8Array(320);
  for (let j = 0; j < 2; j++) {
    const cw = new Uint8Array(255);
    for (let k = 0; k < 128; k++) cw[254 - (95 + k)] = data[j + 2 * k];
    RS.encode(cw);
    for (let k = 0; k < 160; k++) b[j + 2 * k] = cw[254 - (95 + k)];
  }
  for (let i = 0; i < 320; i++) b[i] ^= PN[i];
  const coded = new Uint8Array(AO40_CODED); let reg = 0;
  for (let i = 0; i < 2566; i++) {
    const bit = i < 2560 ? (b[i >> 3] >> (7 - (i & 7))) & 1 : 0;
    reg = ((reg << 1) | bit) & ((1 << K) - 1); coded[2 * i] = OUT[reg][0]; coded[2 * i + 1] = OUT[reg][1];
  }
  const frame = new Uint8Array(AO40_SYMBOLS);
  for (let r = 0; r < AO40_ROWS; r++) frame[r * AO40_COLS] = SYNC[r];
  for (let i = 0; i < AO40_CODED; i++) { const j = i + AO40_ROWS; frame[AO40_COLS * (j % AO40_ROWS) + Math.floor(j / AO40_ROWS)] = coded[i]; }
  return frame;
}
