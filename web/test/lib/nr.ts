// FORK: a 5G NR downlink for the tests (dsp/nr): SS/PBCH blocks at their case A / C positions in each half frame
// with an SSB (every 20 ms), random QPSK traffic in the other symbols, OFDM at 256 × the subcarrier spacing.
import { pss, sss, dmrs, pbchRes, bin, NFFT } from '../../src/dsp/nr/ssb.js';
import { bchEncode, mibBits, pbchScrambling, type Mib } from '../../src/dsp/nr/pbch.js';
import { fft } from '../../src/fft.js';
import { rng } from './iq.js';

export interface NrOpts { pci: number; scs: 15 | 30; lmax: 4 | 8; beams: number[]; sfn0: number; ms: number; mib: Omit<Mib, 'sfn' | 'hrf' | 'ssbIndexMsb'>; traffic?: number; seed?: number; ssbGain?: number[] }
/** The block's 4 × 240 grid (re, im per symbol). */
export function ssbGrid(pci: number, ssbIndex: number, hrf: number, sfn: number, lmax: number, mib: NrOpts['mib']): [Float32Array, Float32Array][] {
  const g = [0, 1, 2, 3].map(() => [new Float32Array(240), new Float32Array(240)] as [Float32Array, Float32Array]);
  const p = pss(pci % 3), s = sss(pci);
  for (let n = 0; n < 127; n++) { g[0][0][56 + n] = p[n]; g[2][0][56 + n] = s[n]; }
  const ibar = lmax === 4 ? ssbIndex + 4 * hrf : ssbIndex, [rr, ri] = dmrs(pci, ibar), { dm, data } = pbchRes(pci);
  dm.forEach(([l, k], j) => { g[l][0][k] = rr[j]; g[l][1][k] = ri[j]; });
  const e = bchEncode(mibBits({ ...mib, sfn }), sfn, hrf, lmax, (mib.kSsb >> 4) << 2, pci), c = pbchScrambling(pci, lmax, ssbIndex);
  data.forEach(([l, k], j) => { g[l][0][k] = (1 - 2 * (e[2 * j] ^ c[2 * j])) * Math.SQRT1_2; g[l][1][k] = (1 - 2 * (e[2 * j + 1] ^ c[2 * j + 1])) * Math.SQRT1_2; });
  return g;
}
/** Complex samples (interleaved) of [ms] milliseconds from the start of frame sfn0, an offset in Hz. */
export function nrSignal(o: NrOpts, cfoHz = 0): Float32Array {
  const r = rng(o.seed ?? 3), perMs = 14 * (o.scs / 15), perHalfMs = perMs / 2, fs = o.scs * 1e3 * NFFT;
  const nsym = Math.ceil(o.ms * perMs), out: number[] = [];
  const starts = [2, 8, 16, 22, 30, 36, 44, 50];   // case A (L 4: the first four) and case C
  for (let s = 0; s < nsym; s++) {
    const ms = Math.floor(s / perMs), frame = Math.floor(ms / 10), sfn = (o.sfn0 + frame) % 1024, inHalf = s % (5 * perMs), hrf = Math.floor((ms % 10) / 5);
    const re = new Float32Array(NFFT), im = new Float32Array(NFFT);
    // an SSB burst in the first half frame of every second frame
    let beam = -1, l = -1;
    if (hrf === 0 && ((o.sfn0 + frame) % 2 === 0)) for (const b of o.beams) { const st = starts[b]; if (inHalf >= st && inHalf < st + 4) { beam = b; l = inHalf - st; } }
    if (beam >= 0) {
      const g = ssbGrid(o.pci, beam, hrf, sfn, o.lmax, o.mib)[l], a = o.ssbGain?.[beam] ?? 1;
      for (let k = 0; k < 240; k++) { re[bin(k)] = a * g[0][k]; im[bin(k)] = a * g[1][k]; }
    } else if (o.traffic) for (let k = 0; k < 240; k++) { re[bin(k)] = o.traffic * (r() < 0.5 ? -1 : 1) * Math.SQRT1_2; im[bin(k)] = o.traffic * (r() < 0.5 ? -1 : 1) * Math.SQRT1_2; }
    // to time: an inverse FFT by conjugation, scaled so a full grid is near unit power
    for (let i = 0; i < NFFT; i++) im[i] = -im[i];
    fft(re, im);
    const sc = 1 / Math.sqrt(240), cp = s % perHalfMs === 0 ? 20 : 18;
    for (let i = NFFT - cp; i < NFFT; i++) out.push(re[i] * sc, -im[i] * sc);
    for (let i = 0; i < NFFT; i++) out.push(re[i] * sc, -im[i] * sc);
  }
  const x = Float32Array.from(out), w = 2 * Math.PI * cfoHz / fs;
  if (cfoHz) for (let n = 0; n < x.length / 2; n++) { const c = Math.cos(w * n), s = Math.sin(w * n), a = x[2 * n], b = x[2 * n + 1]; x[2 * n] = a * c - b * s; x[2 * n + 1] = a * s + b * c; }
  return x;
}
