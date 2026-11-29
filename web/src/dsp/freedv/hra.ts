/**
 * FORK: the LDPC codes of FreeDV 700D (HRA_112_112: 112 data + 112 parity bits) and 700E (HRA_56_56), codec2's
 * ldpc_codes.c / HRA_*.c: H = [H_rows | the dual diagonal] (a repeat-accumulate code: parity p = the information bits
 * H_rows names (1-based, 0 unused, NumberParityBits × max row weight, column-major) plus parity p − 1), mpdecode_core.c
 * encode(); our own sum-product decoder. Codec 2 by David Rowe, LGPL-2.1. No DOM.
 */
export interface HraCode { name: string; k: number; rows: number[][] }
const mk = (name: string, k: number, flat: number[]): HraCode => ({ name, k, rows: Array.from({ length: k }, (_, p) => [0, 1, 2].map(i => flat[p + i * k]).filter(x => x > 0).map(x => x - 1)) });
export const HRA_112_112 = mk('HRA_112_112', 112, [22, 18, 15, 63, 16, 13, 1, 2, 29, 25, 28, 4, 36, 10, 38, 7, 60, 23, 11, 38, 28, 1, 12, 31, 57, 45, 57, 30, 23, 59, 67, 14, 16, 4, 14, 62, 15, 50, 7, 70, 64, 6, 42, 48, 9, 31, 19, 40, 49, 2, 25, 3, 41, 49, 36, 9, 29, 39, 31, 5, 17, 1, 29, 25, 11, 21, 18, 2, 8, 22, 39, 15, 8, 22, 13, 3, 19, 4, 21, 62, 34, 43, 6, 24, 17, 60, 8, 74, 6, 44, 60, 10, 33, 12, 26, 24, 45, 81, 69, 80, 41, 28, 23, 5, 10, 20, 52, 18, 13, 86, 3, 7, 59, 21, 65, 72, 34, 37, 26, 55, 47, 48, 34, 5, 44, 47, 68, 96, 82, 111, 61, 74, 30, 17, 55, 98, 81, 66, 89, 35, 74, 82, 91, 51, 55, 51, 30, 89, 61, 75, 40, 71, 73, 11, 56, 54, 19, 47, 94, 69, 64, 20, 64, 12, 54, 77, 42, 88, 36, 52, 90, 63, 70, 27, 32, 73, 91, 32, 56, 46, 9, 78, 51, 68, 88, 67, 20, 43, 40, 14, 66, 86, 39, 97, 38, 27, 50, 84, 54, 92, 61, 46, 67, 24, 58, 35, 58, 37, 98, 85, 73, 84, 48, 35, 57, 16, 26, 37, 65, 32, 72, 95, 107, 33, 77, 33, 85, 105, 106, 75, 56, 71, 79, 59, 52, 105, 79, 90, 93, 100, 88, 112, 86, 80, 65, 42, 106, 100, 93, 94, 99, 97, 93, 101, 111, 99, 83, 53, 85, 95, 108, 107, 41, 109, 84, 78, 104, 101, 69, 110, 98, 103, 80, 83, 77, 71, 76, 78, 87, 102, 104, 95, 96, 83, 87, 50, 110, 103, 112, 45, 58, 70, 94, 91, 89, 81, 101, 82, 63, 72, 100, 97, 76, 112, 53, 105, 49, 75, 109, 102, 66, 111, 68, 87, 92, 79, 96, 43, 90, 44, 110, 99, 102, 92, 103, 106, 62, 53, 27, 46, 108, 104, 107, 108, 109, 76]);
export const HRA_56_56 = mk('HRA_56_56', 56, [4, 33, 22, 2, 7, 12, 15, 41, 6, 2, 8, 4, 1, 7, 20, 10, 2, 1, 28, 7, 3, 25, 18, 19, 17, 15, 8, 13, 9, 12, 39, 6, 17, 32, 3, 6, 10, 18, 4, 34, 1, 14, 9, 5, 15, 12, 5, 35, 5, 17, 16, 36, 20, 9, 34, 33, 14, 46, 39, 27, 43, 22, 19, 45, 16, 23, 31, 52, 3, 8, 51, 13, 31, 11, 31, 36, 11, 28, 30, 21, 38, 26, 42, 29, 23, 33, 45, 19, 28, 40, 10, 23, 41, 25, 29, 36, 29, 49, 38, 11, 30, 42, 16, 37, 49, 35, 18, 47, 24, 25, 54, 34, 41, 55, 47, 44, 56, 46, 20, 55, 21, 40, 37, 53, 13, 32, 52, 22, 32, 24, 44, 42, 49, 38, 48, 24, 56, 48, 50, 39, 26, 50, 54, 26, 37, 56, 14, 27, 46, 44, 45, 43, 53, 52, 40, 21, 51, 47, 30, 50, 51, 43, 27, 54, 53, 48, 55, 35]);

/** k data bits → 2k: data, then the accumulated parity. */
export function hraEncode(c: HraCode, d: ArrayLike<number>): Uint8Array {
  const out = new Uint8Array(2 * c.k); let prev = 0;
  for (let i = 0; i < c.k; i++) out[i] = d[i] & 1;
  for (let p = 0; p < c.k; p++) { let par = prev; for (const j of c.rows[p]) par ^= d[j] & 1; out[c.k + p] = par; prev = par; }
  return out;
}
/** Every check of H: its variable indices (information bits, parity p, parity p − 1). */
function checks(c: HraCode): number[][] { return c.rows.map((r, p) => [...r, c.k + p, ...(p ? [c.k + p - 1] : [])]); }
const cache = new Map<string, number[][]>();
/** 2k LLRs (positive = 0) → the k data bits, after up to [iters] sum-product iterations; [ok] when every check holds. */
export function hraDecode(c: HraCode, llr: ArrayLike<number>, iters = 100): { bits: Uint8Array; ok: boolean; iters: number } {
  let H = cache.get(c.name); if (!H) { H = checks(c); cache.set(c.name, H); }
  const n = 2 * c.k, L = Float64Array.from({ length: n }, (_, i) => Math.max(-40, Math.min(40, llr[i])));
  const msg = H.map(h => new Float64Array(h.length)), post = Float64Array.from(L), hard = new Uint8Array(n);
  let it = 0, ok = false;
  for (; it < iters; it++) {
    for (let i = 0; i < n; i++) hard[i] = post[i] < 0 ? 1 : 0;
    ok = H.every(h => h.reduce((a, v) => a ^ hard[v], 0) === 0);
    if (ok) break;
    // check updates from extrinsic variable messages (tanh rule)
    for (let r = 0; r < H.length; r++) {
      const h = H[r], m = msg[r], t = h.map((v, j) => Math.tanh(Math.max(-30, Math.min(30, post[v] - m[j])) / 2));
      for (let j = 0; j < h.length; j++) { let p = 1; for (let q = 0; q < h.length; q++) if (q !== j) p *= t[q]; p = Math.max(-0.999999, Math.min(0.999999, p)); const nm = 2 * Math.atanh(p); post[h[j]] += nm - m[j]; m[j] = nm; }
    }
  }
  for (let i = 0; i < n; i++) hard[i] = post[i] < 0 ? 1 : 0;
  return { bits: hard.slice(0, c.k), ok, iters: it };
}
/** codec2's Golden prime interleaver (gp_interleaver.c): b the next prime above N / 1.62, output[(b i) mod N] = input[i]. */
export function gpB(n: number): number { const isP = (x: number) => { for (let i = 2; i < x; i++) if (x % i === 0) return false; return true; }; let b = Math.floor(n / 1.62) + 1; while (!isP(b)) b++; return b; }
export function gpInterleave<T>(x: ArrayLike<T>, out: T[] = []): T[] { const n = x.length, b = gpB(n); for (let i = 0; i < n; i++) out[(b * i) % n] = x[i]; return out; }
export function gpDeinterleave<T>(x: ArrayLike<T>, out: T[] = []): T[] { const n = x.length, b = gpB(n); for (let i = 0; i < n; i++) out[i] = x[(b * i) % n]; return out; }
