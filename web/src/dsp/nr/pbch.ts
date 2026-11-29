/**
 * FORK: the 5G NR broadcast channel, bits only (3GPP TS 38.212 7.1: payload generation, the payload interleaver G,
 * the first scrambling, CRC24C, polar coding into 864 bits; TS 38.211 7.3.3.1: the second scrambling; TS 38.331 MIB).
 * Written from the spec; no code used. No DOM.
 */
import { gold } from '../cell/common.js';
import { polarCode, polarEncode, polarDecode, crc24c } from './polar.js';

const G = [16, 23, 18, 17, 8, 30, 10, 6, 24, 7, 0, 5, 3, 2, 1, 4, 9, 11, 12, 13, 14, 15, 19, 20, 21, 22, 25, 26, 27, 28, 29, 31];
const A = 32, E = 864;
const CODE = polarCode(56, E, 9, true);

export interface Mib {
  sfn: number; hrf: number; scsCommon: 15 | 30; kSsb: number; dmrsTypeAPos: 2 | 3; coreset0: number; ss0: number;
  cellBarred: boolean; intraFreqReselection: boolean; ssbIndexMsb: number;
}
/** The 24-bit BCH transport block (CHOICE mib + the MIB) from the fields. */
export function mibBits(m: Omit<Mib, 'sfn' | 'hrf' | 'ssbIndexMsb'> & { sfn: number }): number[] {
  const f = (v: number, n: number) => Array.from({ length: n }, (_, i) => (v >> (n - 1 - i)) & 1);
  return [0, ...f(m.sfn >> 4, 6), m.scsCommon === 30 ? 1 : 0, ...f(m.kSsb & 15, 4), m.dmrsTypeAPos === 3 ? 1 : 0, ...f(m.coreset0, 4), ...f(m.ss0, 4), m.cellBarred ? 0 : 1, m.intraFreqReselection ? 0 : 1, 0];
}
/** Which of the 32 interleaved bits stay unscrambled, and the scrambling (7.1.2) for SFN bits 2–3 [v]. */
function firstScrambling(pci: number, lmax: number, v: number): Uint8Array {
  const M = lmax === 64 ? A - 6 : A - 3, c = gold(pci, 4 * M + A), s = new Uint8Array(A);
  const skip = new Set([G[10], G[7], G[8], ...(lmax === 64 ? [G[11], G[12], G[13]] : [])]);
  for (let i = 0, j = 0; i < A; i++) if (!skip.has(i)) s[i] = c[j++ + v * M];
  return s;
}
/** 38.212 7.1.1–7.1.5: the 24-bit transport block + SFN, half frame, the extra bits → 864 coded bits (before 7.3.3.1). */
export function bchEncode(tb: ArrayLike<number>, sfn: number, hrf: number, lmax: number, extra: number, pci: number): Uint8Array {
  const a = new Uint8Array(A).fill(0); let jS = 0, jO = 14;
  for (let i = 0; i < 24; i++) { if (i >= 1 && i <= 6) a[G[jS++]] = tb[i] & 1; else a[G[jO++]] = tb[i] & 1; }
  for (let b = 3; b >= 0; b--) a[G[jS++]] = (sfn >> b) & 1;
  a[G[10]] = hrf & 1;
  for (let i = 0; i < 3; i++) a[G[11 + i]] = (extra >> (2 - i)) & 1;
  const v = 2 * a[G[7]] + a[G[8]], s = firstScrambling(pci, lmax, v);
  for (let i = 0; i < A; i++) a[i] ^= s[i];
  return polarEncode([...a, ...crc24c(a)], CODE);
}
/** The second scrambling (7.3.3.1): c_init = PCI, offset v·864, v the SSB index's 2 (L 4) or 3 (L 8, 64) LSBs. */
export function pbchScrambling(pci: number, lmax: number, ssbIndex: number): Uint8Array {
  const v = lmax === 4 ? ssbIndex & 3 : ssbIndex & 7;
  return gold(pci, (v + 1) * E).subarray(v * E);
}
/** 864 LLRs (after the second descrambling; positive = 0) → the MIB and the payload's extra bits, or null. */
export function bchDecode(llr: ArrayLike<number>, lmax: number, pci: number): Mib | null {
  const c = polarDecode(llr, CODE, 8);
  if (!c) return null;
  const a = c.slice(0, A), v = 2 * a[G[7]] + a[G[8]], s = firstScrambling(pci, lmax, v);
  for (let i = 0; i < A; i++) a[i] ^= s[i];
  const tb = new Uint8Array(24); let jS = 0, jO = 14;
  for (let i = 0; i < 24; i++) tb[i] = i >= 1 && i <= 6 ? a[G[jS++]] : a[G[jO++]];
  if (tb[0]) return null;   // messageClassExtension: not a MIB
  let sfn = 0; for (let i = 1; i <= 6; i++) sfn = 2 * sfn + tb[i];
  for (let b = 0; b < 4; b++) sfn = 2 * sfn + a[G[jS++]];
  const extra = (a[G[11]] << 2) | (a[G[12]] << 1) | a[G[13]];
  const n = (from: number, len: number) => { let x = 0; for (let i = 0; i < len; i++) x = 2 * x + tb[from + i]; return x; };
  const kLsb = n(8, 4);
  return {
    sfn, hrf: a[G[10]], scsCommon: tb[7] ? 30 : 15, kSsb: lmax === 64 ? kLsb : kLsb + 16 * (extra >> 2), dmrsTypeAPos: tb[12] ? 3 : 2,
    coreset0: n(13, 4), ss0: n(17, 4), cellBarred: !tb[21], intraFreqReselection: !tb[22], ssbIndexMsb: lmax === 64 ? extra : 0,
  };
}
