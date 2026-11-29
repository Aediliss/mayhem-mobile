/**
 * FORK: Codec 2 700C decoder (FreeDV 700D / 700E voice): 28 bits a 40 ms frame (two 9-bit VQ stages of a 20-point
 * mel-spaced log spectrum, a 4-bit mean energy, a 6-bit log pitch with 0 meaning unvoiced), the newamp1 decoder:
 * the post filter, 25 Hz → 100 Hz interpolation of the spectrum, pitch and voicing, rate K → rate L by parabolic
 * interpolation, a minimum phase from the magnitudes (real cepstrum folded, a 128-point FFT), then upstream's
 * sinusoidal synthesis (codec2.ts synthH) with 700C's gain of 1.5.
 * Ported from Codec 2 by David Rowe (github.com/drowe67/codec2): codec2.c codec2_decode_700c, newamp1.c
 * (interp_para, ftomel, mel_sample_freqs_kHz, post_filter_newamp1, interp_Wo_v, resample_rate_L, determine_phase,
 * newamp1_interpolate, newamp1_indexes_to_rate_K_vec, newamp1_indexes_to_model), phase.c mag_to_phase, quantise.c
 * decode_log_Wo; codebooks in newamp1-tables.ts. LGPL-2.1. No DOM.
 */
import { Codec2Decoder, WO_MIN, WO_MAX, type C2Model } from '../hamid/codec2.js';
import { fft } from '../../fft.js';
import { NEWAMP1_K as K, NEWAMP1_CB1, NEWAMP1_CB2, NEWAMP1_ENERGY } from './newamp1-tables.js';

const FS = 8000, M = 4, NFFT = 128;
const ftomel = (f: number) => Math.floor(2595 * Math.log10(1 + f / 700) + 0.5);
export const RATE_K_KHZ: Float32Array = (() => { const s = ftomel(200), e = ftomel(3700), step = (e - s) / (K - 1), o = new Float32Array(K); let mel = s; for (let k = 0; k < K; k++) { o[k] = 0.7 * (Math.pow(10, mel / 2595) - 1); mel += step; } return o; })();

/** y[i] at x[i] by the parabola through three neighbouring (xp, yp) points (newamp1.c interp_para). */
function interpPara(y: Float64Array | Float32Array, yAt: number, xp: ArrayLike<number>, yp: ArrayLike<number>, np: number, x: ArrayLike<number>, xAt: number, n: number): void {
  let k = 0;
  for (let i = 0; i < n; i++) {
    const xi = x[xAt + i];
    while (xp[k + 1] < xi && k < np - 3) k++;
    const x1 = xp[k], y1 = yp[k], x2 = xp[k + 1], y2 = yp[k + 1], x3 = xp[k + 2], y3 = yp[k + 2];
    const a = ((y3 - y2) / (x3 - x2) - (y2 - y1) / (x2 - x1)) / (x3 - x1), b = ((y3 - y2) / (x3 - x2) * (x2 - x1) + (y2 - y1) / (x2 - x1) * (x3 - x2)) / (x3 - x1);
    y[yAt + i] = a * (xi - x2) * (xi - x2) + b * (xi - x2) + y2;
  }
}
export const decodeLogWo = (index: number, bits = 6) => { const step = (Math.log10(WO_MAX) - Math.log10(WO_MIN)) / (1 << bits); return Math.pow(10, Math.log10(WO_MIN) + step * index); };
export function encodeLogWo(wo: number, bits = 6): number {
  const step = (Math.log10(WO_MAX) - Math.log10(WO_MIN)) / (1 << bits);
  return Math.max(1, Math.min((1 << bits) - 1, Math.floor((Math.log10(wo) - Math.log10(WO_MIN)) / step + 0.5)));
}

/** A minimum phase for the dB magnitudes at Ns = NFFT/2 + 1 points (phase.c mag_to_phase). */
function magToPhase(gdb: Float64Array): Float64Array {
  const Ns = NFFT / 2 + 1, re = new Float32Array(NFFT), im = new Float32Array(NFFT);
  re[0] = gdb[0]; for (let i = 1; i < Ns; i++) { re[i] = re[NFFT - i] = gdb[i]; }
  // the real cepstrum: an inverse FFT (by conjugation; the input is real and even), / NFFT
  fft(re, im); for (let i = 0; i < NFFT; i++) { re[i] /= NFFT; im[i] = -im[i] / NFFT; }
  // folded: non-minimum-phase zeros reflected inside the unit circle
  const fr = new Float32Array(NFFT), fi = new Float32Array(NFFT);
  fr[0] = re[0]; fi[0] = im[0];
  for (let i = 1; i < Ns - 1; i++) { fr[i] = re[i] + re[NFFT - i]; fi[i] = im[i] + im[NFFT - i]; }
  fr[Ns - 1] = re[Ns - 1]; fi[Ns - 1] = im[Ns - 1];
  fft(fr, fi);
  const scale = 20 / Math.log(10), ph = new Float64Array(Ns);
  for (let i = 0; i < Ns; i++) ph[i] = fi[i] / scale;
  return ph;
}

export interface Indexes700 { vq1: number; vq2: number; energy: number; wo: number }
export function unpack700c(b: ArrayLike<number>): Indexes700 {
  let p = 0; const u = (n: number) => { let v = 0; for (let i = 0; i < n; i++) { v = 2 * v + ((b[p >> 3] >> (7 - (p & 7))) & 1); p++; } return v; };
  return { vq1: u(9), vq2: u(9), energy: u(4), wo: u(6) };
}
export function pack700c(x: Indexes700): Uint8Array {
  const out = new Uint8Array(4); let p = 0; const put = (v: number, n: number) => { for (let i = n - 1; i >= 0; i--) { if ((v >> i) & 1) out[p >> 3] |= 0x80 >> (p & 7); p++; } };
  put(x.vq1, 9); put(x.vq2, 9); put(x.energy, 4); put(x.wo, 6); return out;
}

export class Codec2Decoder700C {
  private readonly syn = new Codec2Decoder(3200);
  private prev = new Float64Array(K); private woLeft = 0; private vLeft = false;
  postFilter = true;
  reset(): void { this.syn.reset(); this.prev.fill(0); this.woLeft = 0; this.vLeft = false; }
  /** 28 bits (4 bytes, MSB first) → 320 samples at 8 kHz. */
  decode(bits: ArrayLike<number>): Int16Array {
    const ix = unpack700c(bits), out = new Int16Array(4 * 80);
    // the rate K vector: two VQ stages, the post filter, the mean
    const vec = new Float64Array(K);
    for (let k = 0; k < K; k++) vec[k] = NEWAMP1_CB1[K * ix.vq1 + k] + NEWAMP1_CB2[K * ix.vq2 + k];
    if (this.postFilter) {
      const pre = new Float64Array(K); let eb = 0, ea = 0;
      for (let k = 0; k < K; k++) { pre[k] = 20 * Math.log10(RATE_K_KHZ[k] / 0.3); vec[k] += pre[k]; eb += Math.pow(10, vec[k] / 10); vec[k] *= 1.5; ea += Math.pow(10, vec[k] / 10); }
      const g = 10 * Math.log10(ea / eb); for (let k = 0; k < K; k++) vec[k] -= g + pre[k];
    }
    const mean = NEWAMP1_ENERGY[ix.energy]; for (let k = 0; k < K; k++) vec[k] += mean;
    const woR = ix.wo ? decodeLogWo(ix.wo) : 2 * Math.PI / 100, vR = ix.wo !== 0;
    // 25 Hz → 100 Hz: Wo and voicing (interp_Wo_v)
    const wo = new Float64Array(M), v = [false, false, false, false], unv = 2 * Math.PI / 100;
    if (!this.vLeft && !vR) wo.fill(unv);
    if (this.vLeft && !vR) { wo[0] = wo[1] = this.woLeft; wo[2] = wo[3] = unv; v[0] = v[1] = true; }
    if (!this.vLeft && vR) { wo[0] = wo[1] = unv; wo[2] = wo[3] = woR; v[2] = v[3] = true; }
    if (this.vLeft && vR) for (let i = 0, c = 1; i < M; i++, c -= 1 / M) { wo[i] = this.woLeft * c + woR * (1 - c); v[i] = true; }
    const kx = new Float64Array(K + 2), ky = new Float64Array(K + 2); kx[K + 1] = 4;
    for (let k = 0; k < K; k++) kx[k + 1] = RATE_K_KHZ[k];
    for (let i = 0, c = 1; i < M; i++, c -= 1 / M) {
      const L = Math.floor(Math.PI / wo[i]), m: C2Model = { wo: wo[i], L, A: new Float64Array(161), phi: new Float64Array(161), voiced: v[i] };
      // the spectrum interpolated, then rate K → rate L (resample_rate_L)
      for (let k = 0; k < K; k++) ky[k + 1] = this.prev[k] * c + vec[k] * (1 - c);
      ky[0] = ky[K + 1] = 0;
      const fL = new Float64Array(L + 1), adb = new Float64Array(L + 1);
      for (let h = 1; h <= L; h++) fL[h] = h * wo[i] * (FS / 2000) / Math.PI;
      interpPara(adb, 1, kx, ky, K + 2, fL, 1, L);
      for (let h = 1; h <= L; h++) m.A[h] = Math.pow(10, adb[h] / 20);
      // determine_phase: the dB magnitudes on the FFT grid → a minimum phase, sampled at the harmonics
      const Ns = NFFT / 2 + 1, sf = new Float64Array(Ns), gdb = new Float64Array(Ns);
      for (let q = 0; q < Ns; q++) sf[q] = (FS / 1000) * q / NFFT;
      for (let h = 1; h <= L; h++) adb[h] = 20 * Math.log10(m.A[h]);
      interpPara(gdb, 0, fL.subarray(1), adb.subarray(1), L, sf, 0, Ns);
      const ph = magToPhase(gdb), hRe = new Float64Array(L + 1), hIm = new Float64Array(L + 1);
      for (let h = 1; h <= L; h++) { const b = Math.floor(0.5 + h * wo[i] * NFFT / (2 * Math.PI)); hRe[h] = Math.cos(ph[b]); hIm[h] = Math.sin(ph[b]); }
      this.syn.synthH(m, hRe, hIm, 1.5, out, i * 80);
    }
    this.prev = vec; this.woLeft = woR; this.vLeft = vR;
    return out;
  }
}
