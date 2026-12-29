/**
 * FORK: the full rate voice frame (IMBE 7200x4400: P25 Phase 1 and NXDN's full rate) from its 88 vocoder bits to the 144
 * sent: four Golay (23,12) words, three Hamming (15,11) and seven bits alone, all but the first and last under a mask
 * seeded by the first (TIA-102.BABA). The way back is ham/imbe.ts.
 */
import { golay23 } from './ambe.js';

const HAM = [0b11111110000, 0b11110001110, 0b11001101101, 0b10101011011];
const ham = (d: number) => { let w = d << 4; for (let i = 0; i < 4; i++) { let p = 0; for (let x = d & HAM[i]; x; x >>= 1) p ^= x & 1; w |= p << (3 - i); } return w; };
export function imbeFrame(b: ArrayLike<number>): Uint8Array {
  const u = (at: number, n: number) => { let v = 0; for (let i = 0; i < n; i++) v = (v << 1) | b[at + i]; return v; };
  const w = [0, 12, 24, 36].map(at => golay23(u(at, 12))).concat([48, 59, 70].map(at => ham(u(at, 11))), u(81, 7)), len = [23, 23, 23, 23, 15, 15, 15, 7];
  let pr = 16 * u(0, 12);
  for (let k = 1; k < 7; k++) for (let i = len[k] - 1; i >= 0; i--) { pr = (173 * pr + 13849) & 0xffff; w[k] ^= (pr >> 15) << i; }
  const flat: number[] = []; w.forEach((v, k) => { for (let i = len[k] - 1; i >= 0; i--) flat.push((v >> i) & 1); });
  const out = new Uint8Array(144);
  for (let i = 0; i < 144; i++) { const j = (i / 6) | 0, r = i % 6; out[i] = flat[j + 24 * (j & 1 ? r ^ 1 : r)]; }
  return out;
}
