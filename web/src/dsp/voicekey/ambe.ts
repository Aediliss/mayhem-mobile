/**
 * FORK: the half rate voice frame (AMBE+2 3600x2450: DMR, P25 Phase 2, NXDN EHR and the like) between the 72 bits sent
 * and the 49 bits of the vocoder: C0 a Golay (24,12) word, C1 a Golay (23,12) word under a pseudo random mask seeded by
 * C0's data, 25 bits as they are. A voice cipher works on the 49. No vocoder here, only the error correction.
 */
import { rW, rX, rY, rZ } from '../ham/dmr.js';
import { golay2312, popcount } from '../ham/mbe.js';

const GEN = 0xc75;
/** A Golay (23,12) word: twelve data bits first. */
export function golay23(data: number): number {
  let r = data << 11;
  for (let b = 22; b >= 11; b--) if (r & (1 << b)) r ^= GEN << (b - 11);
  return (data << 11) | r;
}
/** The 23 bits laid over C1, first bit highest, from C0's twelve data bits. */
export function c1Mask(u0: number): number {
  let p = 16 * u0, m = 0;
  for (let i = 0; i < 23; i++) { p = (173 * p + 13849) & 0xffff; m = (m << 1) | (p >> 15); }
  return m;
}
/** Position in the 72 bits sent of C0 (24, first bit first), C1 (23), C2 (11) and C3 (14), one after the other. */
const AT = (() => {
  const at = new Uint8Array(72), from = [0, 24, 47, 58], top = [23, 22, 10, 13];
  for (let i = 0; i < 36; i++) { at[from[rW[i]] + top[rW[i]] - rX[i]] = 2 * i; at[from[rY[i]] + top[rY[i]] - rZ[i]] = 2 * i + 1; }
  return at;
})();

/** The 49 vocoder bits of a frame of 72, corrected; null when C0 is past its code. */
export function ambeBits(fr: ArrayLike<number>): Uint8Array | null {
  let c0 = 0, c1 = 0;
  for (let i = 0; i < 23; i++) { c0 = (c0 << 1) | fr[AT[i]]; c1 = (c1 << 1) | fr[AT[24 + i]]; }
  const f0 = golay2312(c0); if (f0 < 0) return null;
  const u0 = f0 >>> 11, f1 = golay2312(c1 ^ c1Mask(u0)), u1 = f1 < 0 ? (c1 ^ c1Mask(u0)) >>> 11 : f1 >>> 11;
  const out = new Uint8Array(49);
  for (let i = 0; i < 12; i++) { out[i] = (u0 >> (11 - i)) & 1; out[12 + i] = (u1 >> (11 - i)) & 1; }
  for (let i = 0; i < 25; i++) out[24 + i] = fr[AT[47 + i]];
  return out;
}
/** The 72 bits sent for 49 vocoder bits. */
export function ambeFrame(b: ArrayLike<number>): Uint8Array {
  let u0 = 0, u1 = 0;
  for (let i = 0; i < 12; i++) { u0 = (u0 << 1) | b[i]; u1 = (u1 << 1) | b[12 + i]; }
  const c0 = golay23(u0), c1 = golay23(u1) ^ c1Mask(u0), out = new Uint8Array(72);
  for (let i = 0; i < 23; i++) { out[AT[i]] = (c0 >> (22 - i)) & 1; out[AT[24 + i]] = (c1 >> (22 - i)) & 1; }
  out[AT[23]] = popcount(c0) & 1;
  for (let i = 0; i < 25; i++) out[AT[47 + i]] = b[24 + i];
  return out;
}
