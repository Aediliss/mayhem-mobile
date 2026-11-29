// FORK: a GSM C0 carrier for the tests (dsp/gsm): the 51-multiframe on timeslot 0 (FCCH, SCH, BCCH, CCCH) and normal
// bursts with random data on timeslots 1–7, differentially encoded and GMSK (BT 0.3) modulated at 4 samples a symbol.
import { SYNC_BITS, TSC, schEncode, xcchEncode } from '../../src/dsp/gsm/coding.js';
import { gaussianTaps, rng } from './iq.js';

export interface GsmCellOpts { ncc: number; bcc: number; fn0: number; frames: number; si: Uint8Array[]; seed?: number }
const SLOT = [157, 156, 156, 156, 157, 156, 156, 156];

/** SI3 with this cell identity and network (MNC of two or three digits). */
export function si3(ci: number, mcc: string, mnc: string, lac: number): Uint8Array {
  const m = Array.from(mcc, Number), n = Array.from(mnc, Number);
  const b = [0x49, 0x06, 0x1b, ci >> 8, ci & 255, (m[1] << 4) | m[0], ((n.length === 3 ? n[2] : 15) << 4) | m[2], (n[1] << 4) | n[0], lac >> 8, lac & 255,
    (1 << 3) | 0, 2, 10, 0x05, (2 << 5) | 0x05, 8, 0x80, 0x00, 0x00, 0x2b, 0x2b, 0x2b, 0x2b];
  return Uint8Array.from(b);
}
export function si4(mcc: string, mnc: string, lac: number): Uint8Array {
  const m = Array.from(mcc, Number), n = Array.from(mnc, Number);
  const b = [0x31, 0x06, 0x1c, (m[1] << 4) | m[0], ((n.length === 3 ? n[2] : 15) << 4) | m[2], (n[1] << 4) | n[0], lac >> 8, lac & 255];
  while (b.length < 23) b.push(0x2b);
  return Uint8Array.from(b);
}

/** The data bits of every symbol, frame after frame (8 timeslots, 1250 symbols a frame). */
export function gsmBits(o: GsmCellOpts): number[] {
  const r = rng(o.seed ?? 7), rb = () => (r() < 0.5 ? 1 : 0), out: number[] = [];
  const normal = (data: number[], tsc: number[]) => [0, 0, 0, ...data.slice(0, 57), 0, ...tsc, 0, ...data.slice(57), 0, 0, 0];
  const rnd = (n: number) => Array.from({ length: n }, rb);
  let block: number[][] = [], siAt = 0;
  for (let f = 0; f < o.frames; f++) {
    const fn = o.fn0 + f, t3 = fn % 51;
    for (let ts = 0; ts < 8; ts++) {
      let burst: number[];
      if (ts === 0 && t3 % 10 === 0 && t3 !== 50) burst = Array<number>(148).fill(0);
      else if (ts === 0 && t3 % 10 === 1) { const c = schEncode(o.ncc, o.bcc, fn); burst = [0, 0, 0, ...c.slice(0, 39), ...SYNC_BITS, ...c.slice(39), 0, 0, 0]; }
      else if (ts === 0 && t3 >= 2 && t3 <= 5) {
        if (t3 === 2) block = xcchEncode(o.si[siAt++ % o.si.length]);
        burst = normal(block[t3 - 2], TSC[o.bcc]);
      } else burst = normal(rnd(114), TSC[o.bcc]);
      out.push(...burst, ...Array<number>(SLOT[ts] - 148).fill(1));
    }
  }
  return out;
}

/** Bits → GMSK (BT 0.3) complex samples at 4 a symbol, a frequency offset in Hz (at 1.0833 MS/s or [rate]). */
export function gmsk(bits: number[], sps = 4, offsetHz = 0): Float32Array {
  const g = gaussianTaps(0.3, sps, 4), n = bits.length * sps, f = new Float32Array(n + g.length);
  let prev = 0;
  for (let k = 0; k < bits.length; k++) { const a = 1 - 2 * (bits[k] ^ prev); prev = bits[k]; for (let i = 0; i < sps; i++) f[k * sps + i] = a; }
  const out = new Float32Array(2 * n), rate = 1_625_000 / 6 * sps, w = 2 * Math.PI * offsetHz / rate;
  let ph = 0;
  for (let i = 0; i < n; i++) {
    let v = 0; for (let t = 0; t < g.length; t++) { const j = i - t; if (j >= 0) v += g[t] * f[j]; }
    ph += (Math.PI / 2) * v / sps + w;
    out[2 * i] = Math.cos(ph); out[2 * i + 1] = Math.sin(ph);
  }
  return out;
}
