/** P25 builders for the tests. */
import { crcCcitt } from '../../src/dsp/fleet/codes.js';
import { rng } from './iq.js';
import { nidWord } from '../../src/dsp/ham/p25.js';
/** A 12-octet trunking block from its first ten octets: the CRC goes in the last two. */
export function crc12Fill(ten: ArrayLike<number>): Uint8Array {
  const b = new Uint8Array(12); for (let i = 0; i < 10; i++) b[i] = ten[i];
  const c = crcCcitt(b, 10); b[10] = c >> 8; b[11] = c & 255; return b;
}

// ------------------------------------------------------------------------------------------------ voice frames
const chance = rng(25);
const EXP = new Uint8Array(126), LOG = new Uint8Array(64);
{ let x = 1; for (let i = 0; i < 63; i++) { EXP[i] = EXP[i + 63] = x; LOG[x] = i; x <<= 1; if (x & 64) x ^= 0x43; } }
const mul = (a: number, b: number) => a && b ? EXP[LOG[a] + LOG[b]] : 0;
/** Systematic Reed-Solomon over GF(64) with [roots] parity symbols (the first consecutive root is alpha). */
function rs(data: number[], roots: number): number[] {
  let g = [1]; for (let r = 1; r <= roots; r++) { const n = new Array(g.length + 1).fill(0); g.forEach((c, i) => { n[i] ^= c; n[i + 1] ^= mul(c, EXP[r]); }); g = n; }
  const rem = [...data, ...new Array(roots).fill(0)];
  for (let i = 0; i < data.length; i++) { const c = rem[i]; if (c) for (let k = 0; k < g.length; k++) rem[i + k] ^= mul(g[k], c); }
  return [...data, ...rem.slice(data.length)];
}
const HAM = [0x0e, 0x0d, 0x0b, 0x07, 0x03, 0x0c];
const hamming = (d: number) => { let p = 0; for (let i = 0; i < 6; i++) if (d & (32 >> i)) p ^= HAM[i]; return (d << 4) | p; };
/** An octet of low speed data in its (16,8,5) code, generator x^8 + x^5 + x^4 + x^3 + 1. */
export function lsdWord(d: number): number { let r = d << 8; for (let i = 15; i >= 8; i--) if (r & (1 << i)) r ^= 0x139 << (i - 8); return (d << 8) | r; }
/** The 24 hex symbols of a link control (9 octets) or of an encryption sync (12 octets: the sync, algorithm, key). */
const hexSyms = (b: ArrayLike<number>, roots: number) => { const s: number[] = []; for (let i = 0; i < b.length * 8; i += 6) { let v = 0; for (let k = 0; k < 6; k++) v = v * 2 + ((b[(i + k) >> 3] >> (7 - ((i + k) & 7))) & 1); s.push(v); } return rs(s, roots); };
/** One frame's dibits, status symbols in: sync, Network ID, and [body]. */
function frame(nac: number, duid: number, body: number[]): number[] {
  const w = nidWord(nac, duid), info: number[] = [];
  for (const h of '5575F5FF77FF') { const v = parseInt(h, 16); info.push(v >> 2, v & 3); }
  for (const x of [w.hi, w.lo]) for (let i = 30; i >= 0; i -= 2) info.push((x >>> i) & 3);
  info.push(...body);
  const out: number[] = []; for (const d of info) { if (out.length % 36 === 35) out.push(2); out.push(d); }
  while (out.length % 36) out.push(out.length % 36 === 35 ? 2 : 0);
  return out;
}
/** An encryption sync: the message indicator (9 octets), the algorithm and the key ID. */
export const encSync = (mi: ArrayLike<number>, alg: number, kid: number) => Uint8Array.from([...Array.from({ length: 9 }, (_, i) => mi[i] ?? 0), alg, kid >> 8, kid & 255]);
/** A voice frame with its low speed data: LDU1 with link control [lc] (9 octets), or LDU2 in the clear or with [lc] as its encryption sync. The voice is chance dibits, or nine frames of 144 bits. */
export function ldu(nac: number, one: boolean, lsd: [number, number], lc?: ArrayLike<number>, voice?: Uint8Array[]): number[] {
  const es = Uint8Array.from(!one && lc?.length === 12 ? lc : encSync([], 0x80, 0)); let at = 0;
  const words = one ? hexSyms(lc ?? new Uint8Array(9), 12) : hexSyms(es, 8), side: number[] = [];
  for (const h of words) { const c = hamming(h); for (let i = 8; i >= 0; i -= 2) side.push((c >> i) & 3); }
  const v = () => { const f = voice?.[at++]; return Array.from({ length: 72 }, (_, i) => f ? 2 * f[2 * i] + f[2 * i + 1] : chance() * 4 | 0); }, body: number[] = [...v(), ...v()];
  for (let k = 0; k < 6; k++) body.push(...side.slice(20 * k, 20 * k + 20), ...v());
  for (const o of lsd) { const c = lsdWord(o); for (let i = 14; i >= 0; i -= 2) body.push((c >> i) & 3); }
  return frame(nac, one ? 5 : 10, [...body, ...v()]);
}
export const tdu = (nac: number) => frame(nac, 3, new Array(14).fill(0));
/** A group voice link control: talkgroup, source, service options. */
export const groupLc = (tg: number, src: number, svc = 0) => Uint8Array.from([0, 0, svc, 0, tg >> 8, tg & 255, src >> 16, (src >> 8) & 255, src & 255]);
/** The levels dibits are sent at: 01 +3, 00 +1, 10 -1, 11 -3. */
export const levelOf = (d: number) => [1, 3, -1, -3][d];
/**
 * Dibits as a C4FM signal, interleaved I and Q at [fs]: the transmit filter of TIA-102.BAAA (a raised cosine, flat to
 * 1920 Hz and zero from 2880 Hz, times the inverse of the receiver's one-symbol integration), 600 Hz a level.
 */
export function c4fm(d: ArrayLike<number>, fs: number): Float32Array {
  const sps = fs / 4800, half = Math.round(5 * sps), h = new Float64Array(2 * half + 1);
  for (let k = -half; k <= half; k++) {
    let v = 0;
    for (let f = 5; f < 2880; f += 10) { const x = Math.PI * f / 4800, a = f < 1920 ? 1 : 0.5 + 0.5 * Math.cos(Math.PI * (f - 1920) / 960); v += a * x / Math.sin(x) * Math.cos(2 * Math.PI * f * k / fs) * 20; }
    h[k + half] = v / 4800;
  }
  const n = Math.round(d.length * sps), out = new Float32Array(2 * n); let ph = 0;
  for (let i = 0; i < n; i++) {
    let v = 0;
    for (let s = Math.max(0, Math.ceil((i - half) / sps)); s < d.length && s * sps <= i + half; s++) v += levelOf(d[s]) * h[Math.round(i - s * sps) + half];
    ph += 2 * Math.PI * 600 * v / fs; out[2 * i] = Math.cos(ph); out[2 * i + 1] = Math.sin(ph);
  }
  return out;
}
