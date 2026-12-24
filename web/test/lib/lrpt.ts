// Meteor-M LRPT as the satellites send it now: RS(255,223) x4, randomizer, NRZ-M, K=7 code, OQPSK (RRC 0.5) at 240 ksps.
import { SYNCWORD, descramble } from '../../src/dsp/ham/lrpt-fec.js';

const EXP = new Uint8Array(510), LOG = new Uint8Array(256);
{ let x = 1; for (let i = 0; i < 255; i++) { EXP[i] = EXP[i + 255] = x; LOG[x] = i; x <<= 1; if (x & 256) x ^= 0x187; } }
const mul = (a: number, b: number) => a && b ? EXP[LOG[a] + LOG[b]] : 0;
/** Generator polynomial with roots alpha^(11 * (112 + i)), highest power first. */
const GEN = (() => { let g = [1]; for (let i = 0; i < 32; i++) { const r = EXP[(11 * (112 + i)) % 255], n = [...g, 0]; for (let k = 0; k < g.length; k++) n[k + 1] ^= mul(g[k], r); g = n; } return g; })();
function parity(msg: Uint8Array): Uint8Array {
  const r = new Uint8Array(32);
  for (const m of msg) { const f = m ^ r[0]; r.copyWithin(0, 1); r[31] = 0; for (let k = 0; k < 32; k++) r[k] ^= mul(f, GEN[k + 1]); }
  return r;
}
/** The 892 data bytes of a frame -> the whole CADU as sent (randomized, with its sync word). The app's codeword byte 0 is the lowest power. */
export function cadu(data: Uint8Array, lowFirst = false): Uint8Array {
  const c = new Uint8Array(1024);
  for (let k = 0; k < 4; k++) c[k] = (SYNCWORD >>> (24 - 8 * k)) & 255;
  c.set(data, 4);
  for (let i = 0; i < 4; i++) {
    const m = Uint8Array.from({ length: 223 }, (_, j) => data[4 * j + i]);
    const p = parity(lowFirst ? m.reverse() : m); for (let j = 0; j < 32; j++) c[4 + 4 * (223 + j) + i] = p[j];
  }
  descramble(c);   // its own inverse
  return c;
}
/** CADUs -> complex baseband at 240 ksps, about 0.5 in amplitude. `ramp` is a drift in Hz a second. */
export function lrptIq(frames: Uint8Array[], o: { hz?: number; ramp?: number; phase?: number; oqpsk?: boolean; nrzm?: boolean; swap?: boolean } = {}): Float32Array {
  const enc = (() => { const t = new Uint8Array(128); const par = (x: number) => { let r = 0; for (; x; x >>= 1) r ^= x & 1; return r; }; for (let s = 0; s < 128; s++) t[s] = par(s & 0x79) << 1 | par(s & 0x5b); return t; })();
  const I: number[] = [], Q: number[] = []; let st = 0, last = 0;
  for (const f of frames) for (const b of f) for (let k = 7; k >= 0; k--) {
    const d = (b >> k) & 1; last = o.nrzm === false ? d : last ^ d;
    st = (st >> 1) | (last << 6); const p = enc[st]; I.push(p & 2 ? 1 : -1); Q.push(p & 1 ? 1 : -1);
  }
  const sps = 240 / 72, a = 0.5, half = 6, stag = o.oqpsk === false ? 0 : 0.5;
  const rrc = (t: number) => Math.abs(t) < 1e-6 ? 1 - a + 4 * a / Math.PI
    : Math.abs(Math.abs(4 * a * t) - 1) < 1e-6 ? a / Math.SQRT2 * ((1 + 2 / Math.PI) * Math.sin(Math.PI / (4 * a)) + (1 - 2 / Math.PI) * Math.cos(Math.PI / (4 * a)))
      : (Math.sin(Math.PI * t * (1 - a)) + 4 * a * t * Math.cos(Math.PI * t * (1 + a))) / (Math.PI * t * (1 - 16 * a * a * t * t));
  // ten samples hold three symbols, so the pulse only ever falls on thirtieths of a symbol (sixtieths with the stagger)
  const P = new Float32Array(2 * half * 60 + 121); const at = (t: number) => P[Math.round((t + half + 1) * 60)] ?? 0;
  for (let k = 0; k < P.length; k++) P[k] = rrc(k / 60 - half - 1);
  const n = Math.floor(I.length * sps), out = new Float32Array(2 * n);
  for (let k = 0; k < n; k++) {
    const t = k / sps; let x = 0, y = 0;
    for (let j = Math.max(0, Math.floor(t) - half + 1); j <= Math.min(I.length - 1, Math.floor(t) + half); j++) { x += I[j] * at(t - j); y += Q[j] * at(t - j - stag); }
    if (o.swap) { const z = x; x = y; y = z; }
    const s = k / 240_000, ph = (o.phase ?? 0) + 2 * Math.PI * ((o.hz ?? 0) * s + (o.ramp ?? 0) * s * s / 2), c = Math.cos(ph), d = Math.sin(ph);
    out[2 * k] = 0.5 * (x * c - y * d); out[2 * k + 1] = 0.5 * (x * d + y * c);
  }
  return out;
}
