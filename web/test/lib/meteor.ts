// FORK: a Meteor-M HRPT downlink for the tests (dsp/meteor): MSU-MR lines (sync, 6 channels × 1572 10-bit pixels)
// spread over the four MSU-MR slices of 1024-byte CADUs, the bits Manchester coded (or NRZ), phase modulated on a
// residual carrier at any sample rate.
import { CADU, MSU_FRAME, MSU_SLICES, MSU_W } from '../../src/dsp/meteor/hrpt.js';

export function msuFrame(px: (c: number, x: number) => number): Uint8Array {
  const f = new Uint8Array(MSU_FRAME); f.set([0x02, 0x18, 0xa7, 0xa3, 0x92, 0xdd, 0x9a, 0xbf]);
  for (let i = 8; i < 50; i++) f[i] = (i * 29) & 255;
  for (let l = 0; l < 393; l++) for (let c = 0; c < 6; c++) {
    const v = [0, 1, 2, 3].map(k => px(c, 4 * l + k) & 1023), p = 50 + l * 30 + c * 5;
    f[p] = v[0] >> 2; f[p + 1] = ((v[0] & 3) << 6) | (v[1] >> 4); f[p + 2] = ((v[1] & 15) << 4) | (v[2] >> 6); f[p + 3] = ((v[2] & 63) << 2) | (v[3] >> 8); f[p + 4] = v[3] & 255;
  }
  return f;
}
/** MSU-MR frames → CADUs (their slices filled in order; the other bytes as other instruments would leave them). */
export function cadus(frames: Uint8Array[]): Uint8Array[] {
  const stream: number[] = []; for (const f of frames) stream.push(...f);
  const out: Uint8Array[] = []; let at = 0, n = 0;
  while (at < stream.length) {
    const c = new Uint8Array(CADU).map((_, i) => (i * 13 + n) & 255); c.set([0x1a, 0xcf, 0xfc, 0x1d]);
    for (const [o, len] of MSU_SLICES) for (let k = 0; k < len; k++) c[o + k] = stream[at++] ?? 0;
    out.push(c); n++;
  }
  return out;
}
/** CADUs → PM complex samples at [fs]: chips at 2 × 665.4k (Manchester) or bits (NRZ), index [beta] rad, an offset [hz]. */
export function hrptIq(cs: Uint8Array[], fs: number, o: { manchester?: boolean; beta?: number; hz?: number; lead?: number } = {}): Float32Array {
  const man = o.manchester ?? true, beta = o.beta ?? 1.0, rate = man ? 2 * 665_400 : 665_400, lead = o.lead ?? 3000;
  const chips: number[] = [];
  for (const c of cs) for (let i = 0; i < CADU * 8; i++) { const b = (c[i >> 3] >> (7 - (i & 7))) & 1; if (man) chips.push(b ? 1 : -1, b ? -1 : 1); else chips.push(b ? 1 : -1); }
  const n = Math.ceil(chips.length * fs / rate) + 2 * lead, out = new Float32Array(2 * n), w = 2 * Math.PI * (o.hz ?? 0) / fs;
  // a little smoothing of the chip edges (a 3-tap average at the sample rate)
  let pr = 0;
  for (let s = 0; s < n; s++) {
    const k = Math.floor((s - lead) * rate / fs), m = k >= 0 && k < chips.length ? chips[k] : 0, v = 0.5 * m + 0.5 * pr; pr = m;
    const ph = beta * v + w * s; out[2 * s] = Math.cos(ph); out[2 * s + 1] = Math.sin(ph);
  }
  return out;
}
export { MSU_W };
