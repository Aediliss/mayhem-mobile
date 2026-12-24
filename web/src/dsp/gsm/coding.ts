/**
 * FORK: GSM channel coding for the downlink's broadcast channels, receive side (with the encoders the tests use).
 * Written from 3GPP TS 45.003 (SCH: 25 bits + CRC-10 + tail, rate 1/2 K=5; xCCH: 184 bits + Fire code + tail, the same
 * code, 456 bits block-interleaved over four normal bursts) and TS 45.002 (training sequences); the bit orders,
 * polynomials and the SCH field layout as libosmocore's gsm0503 coding and gr-gsm's decode_sch (GPL-2.0-or-later /
 * GPL-3.0-or-later) use them. No DOM.
 */
/** SCH extended training sequence (64) and the eight normal-burst training sequences (26 each, TSC 0–7). */
export const SYNC_BITS = [1, 0, 1, 1, 1, 0, 0, 1, 0, 1, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1,
  0, 0, 1, 0, 1, 1, 0, 1, 0, 1, 0, 0, 0, 1, 0, 1, 0, 1, 1, 1, 0, 1, 1, 0, 0, 0, 0, 1, 1, 0, 1, 1];
export const TSC = ['00100101110000100010010111', '00101101110111100010110111', '01000011101110100100001110', '01000111101101000100011110',
  '00011010111001000001101011', '01001110101100000100111010', '10100111110110001010011111', '11101111000100101110111100'].map(s => Array.from(s, Number));

// ---- the K=5 rate 1/2 code: G0 = 1 + D^3 + D^4, G1 = 1 + D + D^3 + D^4 -----------------------------------------------
const par = (x: number) => { x ^= x >> 4; x ^= x >> 2; x ^= x >> 1; return x & 1; };
/** Register: newest bit at bit 0, D^k at bit k. */
const G0 = 0b11001, G1 = 0b11011;
export function convEncode(u: ArrayLike<number>): number[] {
  const out: number[] = []; let r = 0;
  for (let i = 0; i < u.length; i++) { r = ((r << 1) | (u[i] & 1)) & 0x1f; out.push(par(r & G0), par(r & G1)); }
  return out;
}
/** Soft Viterbi (positive = 1); the code is terminated by four zeros, so the walk back starts at state 0. */
export function viterbi(soft: ArrayLike<number>, n: number): Uint8Array {
  const NS = 16, prev = new Uint8Array(n * NS);
  let cur = new Float64Array(NS).fill(-1e30), nxt = new Float64Array(NS); cur[0] = 0;
  for (let t = 0; t < n; t++) {
    nxt.fill(-1e30); const a = soft[2 * t], b = soft[2 * t + 1];
    for (let s = 0; s < NS; s++) {
      if (cur[s] <= -1e29) continue;
      for (let bit = 0; bit < 2; bit++) {
        const r = ((s << 1) | bit) & 0x1f, ns = r & 0xf, m = cur[s] + (par(r & G0) ? a : -a) + (par(r & G1) ? b : -b);
        if (m > nxt[ns]) { nxt[ns] = m; prev[t * NS + ns] = s; }
      }
    }
    [cur, nxt] = [nxt, cur];
  }
  const out = new Uint8Array(n); let s = 0;
  for (let t = n - 1; t >= 0; t--) { out[t] = s & 1; s = prev[t * NS + s]; }
  return out;
}

/** A CRC over bits (MSB-first register), its [n] bits as sent, after the final inversion (libosmocore's crcgen). */
function crcBits(d: ArrayLike<number>, len: number, n: number, poly: bigint, rem: bigint): number[] {
  let c = 0n; const top = 1n << BigInt(n - 1), mask = (1n << BigInt(n)) - 1n;
  for (let i = 0; i < len; i++) { const fb = ((c & top) !== 0n) !== (d[i] === 1); c = (c << 1n) & mask; if (fb) c ^= poly; }
  c ^= rem;
  return Array.from({ length: n }, (_, i) => Number((c >> BigInt(n - 1 - i)) & 1n));
}
const SCH_POLY = 0x175n, FIRE_POLY = 0x0004820009n;

// ---- SCH ------------------------------------------------------------------------------------------------------------------
export interface Sch { bsic: number; ncc: number; bcc: number; t1: number; t2: number; t3: number; fn: number }
/** The 78 coded bits of an SCH burst (39 + 39 around the training) as soft values → its fields, or null. */
export function schDecode(soft: ArrayLike<number>): Sch | null {
  const u = viterbi(soft, 39), crc = crcBits(u, 25, 10, SCH_POLY, 0x3ffn);
  for (let i = 0; i < 10; i++) if (crc[i] !== u[25 + i]) return null;
  const d = u;
  const ncc = (d[7] << 2) | (d[6] << 1) | d[5], bcc = (d[4] << 2) | (d[3] << 1) | d[2];
  const t1 = (d[1] << 10) | (d[0] << 9) | (d[15] << 8) | (d[14] << 7) | (d[13] << 6) | (d[12] << 5) | (d[11] << 4) | (d[10] << 3) | (d[9] << 2) | (d[8] << 1) | d[23];
  const t2 = (d[22] << 4) | (d[21] << 3) | (d[20] << 2) | (d[19] << 1) | d[18];
  const t3p = (d[17] << 2) | (d[16] << 1) | d[24], t3 = 10 * t3p + 1;
  // TS 45.002 3.3.2.2.1: FN = 51 · ((T3 − T2) mod 26) + T3 + 51 · 26 · T1
  const fn = 51 * ((((t3 - t2) % 26) + 26) % 26) + t3 + 51 * 26 * t1;
  return { bsic: (ncc << 3) | bcc, ncc, bcc, t1, t2, t3, fn };
}
/** For tests: the fields → 78 coded bits. */
export function schEncode(ncc: number, bcc: number, fn: number): number[] {
  const t1 = Math.floor(fn / (26 * 51)), t2 = fn % 26, t3 = fn % 51, t3p = Math.floor((t3 - 1) / 10), d = new Array<number>(25).fill(0);
  d[7] = (ncc >> 2) & 1; d[6] = (ncc >> 1) & 1; d[5] = ncc & 1; d[4] = (bcc >> 2) & 1; d[3] = (bcc >> 1) & 1; d[2] = bcc & 1;
  d[1] = (t1 >> 10) & 1; d[0] = (t1 >> 9) & 1; for (let i = 0; i < 8; i++) d[15 - i] = (t1 >> (8 - i)) & 1; d[23] = t1 & 1;
  for (let i = 0; i < 5; i++) d[22 - i] = (t2 >> (4 - i)) & 1;
  d[17] = (t3p >> 2) & 1; d[16] = (t3p >> 1) & 1; d[24] = t3p & 1;
  return convEncode([...d, ...crcBits(d, 25, 10, SCH_POLY, 0x3ffn), 0, 0, 0, 0]);
}

// ---- xCCH (BCCH, CCCH, SDCCH, SACCH) ----------------------------------------------------------------------------------------
/** Where coded bit k goes: burst B (0–3), position j (0–113) of that burst's 114 data bits. */
export function xcchPos(k: number): [number, number] { return [k & 3, 2 * ((49 * k) % 57) + ((k & 7) >> 2)]; }
/** Four bursts' 114 data bits each (soft, positive = 1) → the 23-byte block, or null when the Fire code fails. */
export function xcchDecode(bursts: ArrayLike<number>[]): Uint8Array | null {
  const c = new Float64Array(456);
  for (let k = 0; k < 456; k++) { const [b, j] = xcchPos(k); c[k] = bursts[b][j]; }
  const u = viterbi(c, 228), crc = crcBits(u, 184, 40, FIRE_POLY, 0xffffffffffn);
  for (let i = 0; i < 40; i++) if (crc[i] !== u[184 + i]) return null;
  const out = new Uint8Array(23);
  for (let i = 0; i < 184; i++) out[i >> 3] |= u[i] << (i & 7);
  return out;
}
/** For tests: 23 bytes → four bursts' 114 coded bits. */
export function xcchEncode(block: ArrayLike<number>): number[][] {
  const d = Array.from({ length: 184 }, (_, i) => (block[i >> 3] >> (i & 7)) & 1);
  const c = convEncode([...d, ...crcBits(d, 184, 40, FIRE_POLY, 0xffffffffffn), 0, 0, 0, 0]);
  const out = [0, 1, 2, 3].map(() => new Array<number>(114).fill(0));
  for (let k = 0; k < 456; k++) { const [b, j] = xcchPos(k); out[b][j] = c[k]; }
  return out;
}
