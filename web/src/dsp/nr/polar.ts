/**
 * FORK: 5G NR polar code, downlink (3GPP TS 38.212 5.3.1, 5.4.1): the reliability sequence Q (Table 5.3.1.2-1, here
 * as base-36 pairs; transcribed via Sionna's polar_5G.csv, NVIDIA, Apache-2.0), the input interleaver (Table
 * 5.3.1.1-1), the sub-block interleaver (Table 5.4.1.1-1), encoding u·F^⊗n, rate matching by repetition, puncturing or
 * shortening; a CRC-aided successive cancellation list decoder. Written from the spec; no code used. No DOM.
 */
import { crcBits } from '../cell/common.js';

const QS = '00010204080g0w03051s09060h0a0i3k0c0x1t0k740y0o10073l1ue80b141w3m0j0d1c0e20750l3o0z760qe928110p0m3s787c12ea2o1v15400s1x16ec1d227k4geg80eo5cf41y183n291e210f8w3p1g0n3qao243t2a1k0r2p13772c3u41790t172qeb2g3w0u421z7a7d4hg0192shs1f441a237e7led2w4i1h5d48254klc7g7mee1i2b1leh343r26815e2d7oei1m4o3v2r2e1o7s2h82epek5g3x2t434w3yeq8x0v5k2if5848yes7b452u2x8g884j2k1b7fapf6905saq46494l2y1j94ewg1f8354a277h30g2684meffc5f7ihtej7ng4831n4pfk367p4c2f5h384q1perelhu7t7qem4x85as2jg8ld5i4s3c5l9c1q7u3z2v4y862lhw5mgg8zaw89le2z50475t7wi02m5o8ab4gw9s91et4b5u8hf78c3154euex374n69928ilg4di89532395w4rlk966af9eyar8k60bk7j7r4e9dfaio3a98g3f0at4t3dfd5jls4z6c9e8ojkau4ufeg5ax7v3ecg9tfl5n1r9gayeng6fg51877x6g3g5p52hvfm7yg98b9u5vb555b09kgahxghev6o5q2n93fom8b69w8j8dbl5xfsn4gc56hyb86bowgibm8ei1lfa0ez33975y8l58ch61bcgxgkfbi26d4fbo8mf1lhgyi9993bgo9f62a8i46eav8pcif29a6hffli4v3fiah09hll648qbsazipg79v7z536i3hfhich49i8s6plmfn9lckb1b75riqfiltc09x576kighcgblojl3i6qfpb29mco9yb98fft6sgj59fqisa1jmgd5zluhz9obnbacwiwm9a2gebdfulwglfw638njogmgpi3bpm0magzgqbe6fj4i56wa95aa4i6ib9bdc8r65aah1bqbtcjh2f36jbg9jaclj8t66bucl6lfjn5mcjsn6idmglnh5gsc1k0mon89nox6riecm8uirh6oylpagbwihkgfrnchd6m9zcpb3lvgfiuc2it9p6tcqiih8a33j5blqbbc4hefvcxix6ujn9qgniklycs6xiyfxbfmblxjpa5c8hgj5aebrcym16yabddfybhgra6d0i7p0mdh3j0jqbxm270adgtnkj6jthkdemebvp4bi67ifj8n7h7d4cnm4mhjuk1n9jwo0migupck2jcahc3mp8vh9mkdgbynaijdk6naicrhahfc5akmqctdsilivk4ndhh9rczc6kh6zcucac9d16viznekiozimlrnlmsk8pslza7p1hij1nghljr71j7mwp2j2kknmafccd2dfbjdhp5m3d5hmkonoqoo1j9m5p6jvmfd6hoja72jxfzpdm6mjajjdbzgvdlo2k3dip8jymld8nsnbk5jepekwo4mrmmc7ptdmhbinkjpgcvnfaldtpumtk6qpo8dohjk9jgcbklnhpkammunnkaduogkmcdd3hnpwj3p3mxdwnikpmykcceqqq0d7npo3hpp7djjbkqn0kxnqnte0m773qsp9jzd9pfhqksq8o5dnjfkynudaqwanpamnr4o6phk7dpo9jhpvl0nwdvkbmvpmoapidypxknl4ohdqjipldxocnjrkcfkdmzpyoiq1qrkre1nrpoken1qtq2oke2ktq9qukznvq4n2pbo7hroodbqakuqxe4nxl1qypjobnyl2qcr5pnr0l5odqgdrjjpzr6ojl6dzppoekfrlolq3rmr8pql8q5qvomn3qbe3oprckvq6roqzoqe5qdr1rsosqenzl3s0e6r7qhl7r2qiofr9raprrnl9qkonrdrpreq7orrqlae7rgrtqfruotr3ous1qjrws2qlrbqmrfs4rrs8lbrhrvrirxqns3s5ovrys6s9sarjscrzs7sbsdsesf';
/** Q_0..Q_1023: bit indices from least to most reliable. */
export const POLAR_Q = Int16Array.from({ length: 1024 }, (_, i) => parseInt(QS.slice(2 * i, 2 * i + 2), 36));
const PIL = [0, 2, 4, 7, 9, 14, 19, 20, 24, 25, 26, 28, 31, 34, 42, 45, 49, 50, 51, 53, 54, 56, 58, 59, 61, 62, 65, 66, 67, 69, 70, 71, 72, 76, 77, 81, 82, 83, 87, 88, 89, 91, 93, 95, 98, 101, 104, 106, 108, 110, 111, 113, 115, 118, 119, 120, 122, 123, 126, 127, 129, 132, 134, 138, 139, 140, 1, 3, 5, 8, 10, 15, 21, 27, 29, 32, 35, 43, 46, 52, 55, 57, 60, 63, 68, 73, 78, 84, 90, 92, 94, 96, 99, 102, 105, 107, 109, 112, 114, 116, 121, 124, 128, 130, 133, 135, 141, 6, 11, 16, 22, 30, 33, 36, 44, 47, 64, 74, 79, 85, 97, 100, 103, 117, 125, 131, 136, 142, 12, 17, 23, 37, 48, 75, 80, 86, 137, 143, 13, 18, 38, 144, 39, 145, 40, 146, 41, 147, 148, 149, 150, 151, 152, 153, 154, 155, 156, 157, 158, 159, 160, 161, 162, 163];
const PSB = [0, 1, 2, 4, 3, 5, 6, 7, 8, 16, 9, 17, 10, 18, 11, 19, 12, 20, 13, 21, 14, 22, 15, 23, 24, 25, 26, 28, 27, 29, 30, 31];
/** CRC24C (D^24+D^23+D^21+D^20+D^17+D^15+D^13+D^12+D^8+D^4+D^2+D+1). */
export const CRC24C = [24, 23, 21, 20, 17, 15, 13, 12, 8, 4, 2, 1, 0];
export const crc24c = (b: ArrayLike<number>, n = b.length) => crcBits(b, CRC24C, n);

/** The input interleaver for K ≤ 164: c'_k = c_{Π(k)}. */
export function inputInterleaver(K: number): Int16Array { return Int16Array.from(PIL.filter(p => p >= 164 - K).map(p => p - (164 - K))); }
/** The sub-block interleaver J(n) for length N (y_n = d_{J(n)}). */
export function subblockJ(N: number): Int32Array { const b = N / 32; return Int32Array.from({ length: N }, (_, n) => PSB[Math.floor(32 * n / N)] * b + (n % b)); }

export interface PolarCode { K: number; E: number; N: number; info: Int16Array; frozen: Uint8Array; il: Int16Array | null; J: Int32Array; mode: 'repeat' | 'puncture' | 'shorten' }
/** The code for K bits (CRC included) into E, nMax 9 (downlink); input interleaving as PBCH / PDCCH use it. */
export function polarCode(K: number, E: number, nMax = 9, iil = true): PolarCode {
  const l2 = Math.ceil(Math.log2(E));
  const n1 = E <= (9 / 8) * 2 ** (l2 - 1) && K / E < 9 / 16 ? l2 - 1 : l2, n2 = Math.ceil(Math.log2(8 * K));
  const N = 2 ** Math.max(Math.min(n1, n2, nMax), 5), J = subblockJ(N), frozen = new Uint8Array(N);
  let mode: PolarCode['mode'] = 'repeat';
  if (E < N) {
    if (K / E <= 7 / 16) {
      mode = 'puncture';
      for (let n = 0; n < N - E; n++) frozen[J[n]] = 1;
      const T = E >= 3 * N / 4 ? Math.ceil(3 * N / 4 - E / 2) : Math.ceil(9 * N / 16 - E / 4);
      for (let i = 0; i < T; i++) frozen[i] = 1;
    } else { mode = 'shorten'; for (let n = E; n < N; n++) frozen[J[n]] = 1; }
  }
  const info: number[] = [];
  for (let i = 1023; i >= 0 && info.length < K; i--) { const q = POLAR_Q[i]; if (q < N && !frozen[q]) info.push(q); }
  const f = new Uint8Array(N).fill(1); for (const i of info) f[i] = 0;
  return { K, E, N, info: Int16Array.from(info.sort((a, b) => a - b)), frozen: f, il: iil ? inputInterleaver(K) : null, J, mode };
}
/** x = u·F^⊗n in place (F = [[1,0],[1,1]]). */
function transform(x: Uint8Array): void { for (let h = 1; h < x.length; h <<= 1) for (let i = 0; i < x.length; i += 2 * h) for (let j = i; j < i + h; j++) x[j] ^= x[j + h]; }
/** K bits → E coded bits. */
export function polarEncode(c: ArrayLike<number>, p: PolarCode): Uint8Array {
  const u = new Uint8Array(p.N);
  for (let k = 0; k < p.K; k++) u[p.info[k]] = c[p.il ? p.il[k] : k] & 1;
  transform(u);
  const y = Uint8Array.from(p.J, j => u[j]), e = new Uint8Array(p.E);
  if (p.mode === 'puncture') for (let k = 0; k < p.E; k++) e[k] = y[k + p.N - p.E];
  else for (let k = 0; k < p.E; k++) e[k] = y[k % p.N];
  return e;
}

// ---- CA-SCL decoding (LLR > 0: bit 0) ------------------------------------------------------------------------------------
const fOp = (a: number, b: number) => Math.sign(a) * Math.sign(b) * Math.min(Math.abs(a), Math.abs(b));
interface Out { par: number[]; cw: Uint8Array[]; pm: number[] }
function scl(L: Float64Array[], pm: number[], u0: number, frozen: Uint8Array, maxL: number): Out {
  const n = L[0].length;
  if (n === 1) {
    if (frozen[u0]) return { par: L.map((_, i) => i), cw: L.map(() => Uint8Array.of(0)), pm: L.map((l, i) => pm[i] + (l[0] < 0 ? -l[0] : 0)) };
    const c: { p: number; b: number; m: number }[] = [];
    L.forEach((l, i) => { const v = l[0]; c.push({ p: i, b: 0, m: pm[i] + (v < 0 ? -v : 0) }, { p: i, b: 1, m: pm[i] + (v > 0 ? v : 0) }); });
    c.sort((a, b) => a.m - b.m); const keep = c.slice(0, maxL);
    return { par: keep.map(k => k.p), cw: keep.map(k => Uint8Array.of(k.b)), pm: keep.map(k => k.m) };
  }
  const h = n >> 1;
  const Lf = L.map(l => { const o = new Float64Array(h); for (let i = 0; i < h; i++) o[i] = fOp(l[i], l[i + h]); return o; });
  const r1 = scl(Lf, pm, u0, frozen, maxL);
  const Lg = r1.par.map((p, q) => { const l = L[p], c = r1.cw[q], o = new Float64Array(h); for (let i = 0; i < h; i++) o[i] = l[i + h] + (c[i] ? -l[i] : l[i]); return o; });
  const r2 = scl(Lg, r1.pm, u0 + h, frozen, maxL);
  return { par: r2.par.map(q => r1.par[q]), cw: r2.par.map((q, s) => { const a = r1.cw[q], b = r2.cw[s], o = new Uint8Array(n); for (let i = 0; i < h; i++) { o[i] = a[i] ^ b[i]; o[i + h] = b[i]; } return o; }), pm: r2.pm };
}
/** E LLRs → the K bits whose CRC24C (last 24) checks, best path first, or null. [crcInit1] prepends 24 ones (DCI). */
export function polarDecode(llr: ArrayLike<number>, p: PolarCode, listSize = 8, crcCheck = (c: Uint8Array) => { const r = crc24c(c, p.K - 24); for (let i = 0; i < 24; i++) if (r[i] !== c[p.K - 24 + i]) return false; return true; }): Uint8Array | null {
  const y = new Float64Array(p.N);
  if (p.mode === 'puncture') for (let k = 0; k < p.E; k++) y[k + p.N - p.E] += llr[k];
  else for (let k = 0; k < p.E; k++) y[k % p.N] += llr[k];
  if (p.mode === 'shorten') for (let n = p.E; n < p.N; n++) y[n] = 1e9;   // shortened bits are known zeros
  const d = new Float64Array(p.N); for (let n = 0; n < p.N; n++) d[p.J[n]] = y[n];
  const r = scl([d], [0], 0, p.frozen, listSize);
  const order = r.pm.map((m, i) => [m, i]).sort((a, b) => a[0] - b[0]);
  for (const [, i] of order) {
    const u = r.cw[i].slice(); transform(u);   // F^⊗n is its own inverse
    const c = new Uint8Array(p.K); for (let k = 0; k < p.K; k++) c[p.il ? p.il[k] : k] = u[p.info[k]];
    if (crcCheck(c)) return c;
  }
  return null;
}
