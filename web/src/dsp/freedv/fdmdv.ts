/*
 * FORK: the FDMDV modem (FreeDV 1600: 16 DQPSK carriers 75 Hz apart at 50 baud plus a BPSK pilot, centred on
 * 1500 Hz, 8 kHz), modulator and demodulator. Ported from Codec 2 (github.com/drowe67/codec2, commit 310777b,
 * LGPL-2.1): fdmdv.c (fdmdv_create, fdmdv_set_fsep, bits_to_dqpsk_symbols, tx_filter_and_upconvert, fdmdv_mod,
 * generate_pilot_fdm, generate_pilot_lut, lpf_peak_pick, rx_est_freq_offset, fdmdv_freq_shift, rxdec_filter,
 * fir_filter2, down_convert_and_rx_filter, rx_est_timing, qpsk_to_bits, snr_update, freq_state, fdmdv_demod,
 * calc_snr). Codec 2: Copyright (C) 2012 David Rowe.
 *
 * This file is free software; you can redistribute it and/or modify it under the terms of the GNU Lesser General
 * Public License version 2.1, as published by the Free Software Foundation. It is distributed in the hope that it
 * will be useful, but WITHOUT ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS FOR A
 * PARTICULAR PURPOSE. See the GNU Lesser General Public License for more details.
 */
import { fft } from '../../fft.js';
import { GT_ALPHA5_ROOT as GT, HANNING, PILOT_COEFF, RXDEC_COEFF, TEST_BITS } from './tables.js';

const PI = 3.141592654, FS = 8000, RS = 50, NB = 2, M = FS / RS, NSYM = 6, NFILTER = NSYM * M, FSEP = 75;
const NT = 5, P = 4, Q = M / 4, NRXDEC = 31, NPILOTCOEFF = 30, NPILOTBASEBAND = NPILOTCOEFF + M + M / P, NPILOTLPF = 4 * M, MPILOTFFT = 256;
const NSYNC_MEM = 6, NRX_FDM_MEM = NFILTER + M + M / P, NRXDECMEM = NRXDEC + M + M / P, TRACK_COEFF = 0.5, SNR_COEFF = 0.9;
export const FDMDV_FCENTRE = 1500, FDMDV_SCALE = 825, FDMDV_NOM = M;
const SYNC_UW = [1, -1, 1, -1, 1, -1];

type C = [number, number];
const mul = (a: C, b: C): C => [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]];
const conj = (a: C): C => [a[0], -a[1]];
const abs = (a: C) => Math.hypot(a[0], a[1]);
const PI4: C = [0.70710678118654752439, 0.70710678118654752439];
const norm1 = (a: C): C => { const m = abs(a) || 1; return [a[0] / m, a[1] / m]; };

export class Fdmdv {
  readonly freq: C[] = []; readonly freqPol: number[] = [];
  // modulator
  private txPilotBit = 0; private prevTx: C[] = []; private txMem: C[][] = []; private phaseTx: C[] = []; private fbbPhaseTx: C = [1, 0];
  private readonly fbbRect: C = [Math.cos(2 * PI * FDMDV_FCENTRE / FS), Math.sin(2 * PI * FDMDV_FCENTRE / FS)];
  // demodulator
  private readonly pilotLut: C[] = []; private pilotIdx = 0; private prevPilotIdx = 3 * M;
  private pb1: C[] = []; private pb2: C[] = []; private plpf1: C[] = []; private plpf2: C[] = [];
  private rxdecMem: C[] = []; private rxFdmMem: C[] = []; private phaseRx: C[] = []; private fbbPhaseRx: C = [1, 0];
  private foffPhase: C = [1, 0]; foff = 0; private memTiming: C[][] = []; private prevRx: C[] = [];
  private phaseDiff: C[] = []; private sigEst: number[] = []; private noiseEst: number[] = [];
  private festState = 0; private timer = 0; private syncMem = new Array<number>(NSYNC_MEM).fill(0);
  sync = 0; rxTiming = 0; private currentTestBit = 0;
  constructor(readonly Nc = 16) {
    for (let c = 0; c < Nc + 1; c++) {
      this.prevTx.push([1, 0]); this.prevRx.push([1, 0]); this.txMem.push(Array.from({ length: NSYM }, (): C => [0, 0]));
      this.phaseTx.push([Math.cos(2 * PI * c / (Nc + 1)), Math.sin(2 * PI * c / (Nc + 1))]); this.phaseRx.push([1, 0]);
      this.memTiming.push(Array.from({ length: NT * P }, (): C => [0, 0])); this.sigEst.push(0); this.noiseEst.push(0); this.phaseDiff.push([0, 0]);
    }
    this.prevTx[Nc] = [2, 0];
    for (let c = 0; c < Nc / 2; c++) { const f = (-Nc / 2 + c) * FSEP; this.freq[c] = [Math.cos(2 * PI * f / FS), Math.sin(2 * PI * f / FS)]; this.freqPol[c] = 2 * PI * f / FS; }
    for (let c = Nc / 2; c < Nc; c++) { const f = (-Nc / 2 + c + 1) * FSEP; this.freq[c] = [Math.cos(2 * PI * f / FS), Math.sin(2 * PI * f / FS)]; this.freqPol[c] = 2 * PI * f / FS; }
    this.freq[Nc] = [1, 0]; this.freqPol[Nc] = 0;
    // generate_pilot_lut: the pilot's last 4 of 8 symbols, conjugated
    const st = { bit: 0, symbol: Math.SQRT2, mem: new Float64Array(NFILTER), phase: [1, 0] as C };
    for (let f = 0; f < 8; f++) { const p = this.pilotFdm(st, this.freq[Nc]); if (f >= 4) for (const x of p) this.pilotLut.push(conj(x)); }
    const z = (n: number) => Array.from({ length: n }, (): C => [0, 0]);
    this.pb1 = z(NPILOTBASEBAND); this.pb2 = z(NPILOTBASEBAND); this.plpf1 = z(NPILOTLPF); this.plpf2 = z(NPILOTLPF);
    this.rxdecMem = z(NRXDECMEM); this.rxFdmMem = z(NRX_FDM_MEM);
  }
  /** freq_state past its 25-frame check (states 2 and 3): sync that noise does not give. */
  get locked(): boolean { return this.festState >= 2; }
  get bitsPerFrame(): number { return this.Nc * NB; }

  /** generate_pilot_fdm: M samples of the DBPSK pilot. */
  private pilotFdm(st: { bit: number; symbol: number; mem: Float64Array; phase: C }, freq: C): C[] {
    if (st.bit) st.symbol = -st.symbol;
    st.bit = st.bit ? 0 : 1;
    st.mem[NFILTER - 1] = (Math.SQRT2 / 2) * st.symbol;
    const bb = new Float64Array(M);
    for (let i = 0; i < M; i++) for (let j = M - 1, k = M - i - 1; j < NFILTER; j += M, k += M) bb[i] += M * st.mem[j] * GT[k];
    st.mem.copyWithin(0, M); st.mem.fill(0, NFILTER - M);
    const out: C[] = [];
    for (let i = 0; i < M; i++) { st.phase = mul(st.phase, freq); out.push([Math.SQRT2 * 2 * bb[i] * st.phase[0], Math.SQRT2 * 2 * bb[i] * st.phase[1]]); }
    return out;
  }

  // ---- modulator ------------------------------------------------------------------------------------------------------
  getTestBits(): number[] { const out: number[] = []; for (let i = 0; i < this.bitsPerFrame; i++) { out.push(TEST_BITS[this.currentTestBit]); if (++this.currentTestBit > this.Nc * NB * 4 - 1) this.currentTestBit = 0; } return out; }
  /** fdmdv_mod: one frame of bits → M complex samples (scale as the reference: carrier power Nc); returns the next sync bit. */
  mod(bits: ArrayLike<number>): { out: C[]; syncBit: number } {
    const Nc = this.Nc, j: C = [0, 1], sym: C[] = [];
    for (let c = 0; c < Nc; c++) {
      const msb = bits[2 * c], lsb = bits[2 * c + 1], p = this.prevTx[c];
      sym.push(!msb && !lsb ? p : !msb && lsb ? mul(j, p) : msb && !lsb ? mul([0, -1], p) : [-p[0], -p[1]]);
    }
    sym.push(this.txPilotBit ? [-this.prevTx[Nc][0], -this.prevTx[Nc][1]] : this.prevTx[Nc]);
    this.txPilotBit = this.txPilotBit ? 0 : 1;
    this.prevTx = sym.map(s => [s[0], s[1]]);
    const out: C[] = Array.from({ length: M }, (): C => [0, 0]), g = Math.SQRT2 / 2;
    for (let c = 0; c < Nc + 1; c++) this.txMem[c][NSYM - 1] = [sym[c][0] * g, sym[c][1] * g];
    for (let c = 0; c < Nc + 1; c++) for (let i = 0; i < M; i++) {
      let ar = 0, ai = 0;
      for (let jj = 0, k = M - i - 1; jj < NSYM; jj++, k += M) { ar += M * this.txMem[c][jj][0] * GT[k]; ai += M * this.txMem[c][jj][1] * GT[k]; }
      this.phaseTx[c] = mul(this.phaseTx[c], this.freq[c]);
      const v = mul([ar, ai], this.phaseTx[c]); out[i][0] += v[0]; out[i][1] += v[1];
    }
    for (let i = 0; i < M; i++) { this.fbbPhaseTx = mul(this.fbbPhaseTx, this.fbbRect); const v = mul(out[i], this.fbbPhaseTx); out[i] = [2 * v[0], 2 * v[1]]; }
    for (let c = 0; c < Nc + 1; c++) this.phaseTx[c] = norm1(this.phaseTx[c]);
    this.fbbPhaseTx = norm1(this.fbbPhaseTx);
    for (let c = 0; c < Nc + 1; c++) { for (let i = 0; i < NSYM - 1; i++) this.txMem[c][i] = this.txMem[c][i + 1]; this.txMem[c][NSYM - 1] = [0, 0]; }
    return { out, syncBit: this.txPilotBit };
  }

  // ---- demodulator ----------------------------------------------------------------------------------------------------
  private lpfPeakPick(pb: C[], plpf: C[], nin: number, doFft: boolean): { foff: number; max: number } {
    for (let i = 0; i < NPILOTLPF - nin; i++) plpf[i] = plpf[nin + i];
    for (let i = NPILOTLPF - nin, j = NPILOTBASEBAND - nin; i < NPILOTLPF; i++, j++) {
      let r = 0, im = 0; for (let k = 0; k < NPILOTCOEFF; k++) { const x = pb[j - NPILOTCOEFF + 1 + k]; r += PILOT_COEFF[k] * x[0]; im += PILOT_COEFF[k] * x[1]; }
      plpf[i] = [r, im];
    }
    if (!doFft) return { foff: 0, max: 0 };
    const re = new Float32Array(MPILOTFFT), im = new Float32Array(MPILOTFFT), mp = FS / (2 * 200);
    for (let i = 0, j = 0; i < NPILOTLPF; i += mp, j++) { re[j] = HANNING[i] * plpf[i][0]; im[j] = HANNING[i] * plpf[i][1]; }
    fft(re, im);
    let imax = 0, ix = 0; for (let i = 0; i < MPILOTFFT; i++) { const m = re[i] * re[i] + im[i] * im[i]; if (m > imax) { imax = m; ix = i; } }
    const r = 2 * 200 / MPILOTFFT;
    return { foff: (ix >= MPILOTFFT / 2 ? ix - MPILOTFFT : ix) * r, max: imax };
  }
  private estFreqOffset(rx: C[], nin: number, doFft: boolean): number {
    const pilot: C[] = [], prev: C[] = [];
    for (let i = 0; i < nin; i++) {
      pilot.push(this.pilotLut[this.pilotIdx]); if (++this.pilotIdx >= 4 * M) this.pilotIdx = 0;
      prev.push(this.pilotLut[this.prevPilotIdx]); if (++this.prevPilotIdx >= 4 * M) this.prevPilotIdx = 0;
    }
    this.pb1.splice(0, nin); this.pb2.splice(0, nin);
    for (let i = 0; i < nin; i++) { this.pb1.push(mul(rx[i], pilot[i])); this.pb2.push(mul(rx[i], prev[i])); }
    const a = this.lpfPeakPick(this.pb1, this.plpf1, nin, doFft), b = this.lpfPeakPick(this.pb2, this.plpf2, nin, doFft);
    return a.max > b.max ? a.foff : b.foff;
  }
  private freqShift(rx: C[], foff: number, which: 'fbb' | 'foff'): C[] {
    const r: C = [Math.cos(2 * PI * foff / FS), Math.sin(2 * PI * foff / FS)], out: C[] = [];
    let ph = which === 'fbb' ? this.fbbPhaseRx : this.foffPhase;
    for (const x of rx) { ph = mul(ph, r); out.push(mul(x, ph)); }
    ph = norm1(ph); if (which === 'fbb') this.fbbPhaseRx = ph; else this.foffPhase = ph;
    return out;
  }
  private rxdec(rx: C[], nin: number): C[] {
    this.rxdecMem.splice(0, nin); this.rxdecMem.push(...rx.slice(0, nin));
    const st = NRXDECMEM - nin - NRXDEC + 1, out: C[] = [];
    for (let i = 0; i < nin; i++) { let r = 0, im = 0; for (let k = 0; k < NRXDEC; k++) { const x = this.rxdecMem[st + i + k]; r += x[0] * RXDEC_COEFF[k]; im += x[1] * RXDEC_COEFF[k]; } out.push([r, im]); }
    return out;
  }
  private downConvertAndFilter(rx: C[], nin: number, dec: number): C[][] {
    this.rxFdmMem.splice(0, nin); this.rxFdmMem.push(...rx.slice(0, nin));
    const filt: C[][] = [], bb: C[] = new Array(NRX_FDM_MEM);
    for (let c = 0; c < this.Nc + 1; c++) {
      const wb = -this.freqPol[c] * NFILTER; this.phaseRx[c] = mul(this.phaseRx[c], [Math.cos(wb), Math.sin(wb)]);
      const st = NRX_FDM_MEM - 1 - (nin - 1) - NFILTER;
      let fr = this.freq[c]; for (let i = 0; i < dec - 1; i++) fr = mul(fr, this.freq[c]);
      for (let i = st; i < NRX_FDM_MEM; i += dec) { this.phaseRx[c] = mul(this.phaseRx[c], fr); bb[i] = mul(this.rxFdmMem[i], conj(this.phaseRx[c])); }
      const out: C[] = [];
      for (let i = 0; i < nin; i += M / P) {
        let ar = 0, ai = 0;
        for (let m = 0; m < NFILTER; m += dec) { const x = bb[st + i + m]; ar += GT[m] * x[0]; ai += GT[m] * x[1]; }
        out.push([ar * dec, ai * dec]);
      }
      filt.push(out);
      this.phaseRx[c] = norm1(this.phaseRx[c]);
    }
    return filt;
  }
  private estTiming(filt: C[][], nin: number): C[] {
    const adjust = P - nin * P / M, Nc = this.Nc;
    for (let c = 0; c < Nc + 1; c++) {
      const mt = this.memTiming[c];
      for (let i = 0, j = P - adjust; i < (NT - 1) * P + adjust; i++, j++) mt[i] = mt[j];
      for (let i = (NT - 1) * P + adjust, j = 0; i < NT * P; i++, j++) mt[i] = filt[c][j];
    }
    let xr = 0, xi = 0;
    for (let i = 0; i < NT * P; i++) { let e = 0; for (let c = 0; c < Nc + 1; c++) e += abs(this.memTiming[c][i]); const w = 2 * PI * i / P; xr += e * Math.cos(w); xi += e * Math.sin(w); }
    const norm = Math.atan2(xi, xr) / (2 * PI);
    let t = norm * P + P / 4; if (t > P) t -= P; if (t < -P) t += P;
    t += Math.floor(NT / 2) * P;
    const lo = Math.floor(t), fr = t - lo, hi = Math.ceil(t), sym: C[] = [];
    for (let c = 0; c < Nc + 1; c++) { const a = this.memTiming[c][lo - 1], b = this.memTiming[c][hi - 1]; sym.push([(1 - fr) * a[0] + fr * b[0], (1 - fr) * a[1] + fr * b[1]]); }
    this.rxTiming = norm * M;
    return sym;
  }
  /** fdmdv_demod: [nin] real or complex samples (scaled as the reference: × 1/FDMDV_SCALE of 16-bit audio). */
  demod(rx: C[], nin: number): { bits: number[]; reliableSync: boolean; nin: number } {
    const Nc = this.Nc;
    const bb = this.freqShift(rx, -FDMDV_FCENTRE, 'fbb');
    const coarse = this.estFreqOffset(bb, nin, !this.sync);
    if (this.sync === 0) this.foff = coarse;
    const fc = this.freqShift(bb, -this.foff, 'foff');
    const filt = this.downConvertAndFilter(this.rxdec(fc, nin), nin, M / Q);
    const sym = this.estTiming(filt, nin);
    let next = M; if (this.rxTiming > M / P) next += M / P; if (this.rxTiming < -M / P) next -= M / P;
    // qpsk_to_bits
    const bits: number[] = [];
    for (let c = 0; c < Nc; c++) {
      const n = 1 / (abs(this.prevRx[c]) + 1e-6), d = mul(mul(sym[c], [n * this.prevRx[c][0], -n * this.prevRx[c][1]]), PI4);
      this.phaseDiff[c] = d;
      const [msb, lsb] = d[0] >= 0 && d[1] >= 0 ? [0, 0] : d[0] < 0 && d[1] >= 0 ? [0, 1] : d[0] < 0 && d[1] < 0 ? [1, 1] : [1, 0];
      bits.push(msb, lsb);
    }
    const n = 1 / (abs(this.prevRx[Nc]) + 1e-6), pd = mul(sym[Nc], [n * this.prevRx[Nc][0], -n * this.prevRx[Nc][1]]);
    const syncBit = pd[0] < 0 ? 1 : 0, ferr = pd[0] < 0 ? pd[1] * n : -pd[1] * n;
    this.phaseDiff[Nc] = mul(pd, PI4);
    this.prevRx = sym;
    // snr_update
    for (let c = 0; c < Nc + 1; c++) {
      const s = abs(this.phaseDiff[c]); this.sigEst[c] = SNR_COEFF * this.sigEst[c] + (1 - SNR_COEFF) * s;
      const rr: C = [Math.abs(this.phaseDiff[c][0]), Math.abs(this.phaseDiff[c][1])], e: C = [this.sigEst[c] * PI4[0] - rr[0], this.sigEst[c] * PI4[1] - rr[1]];
      this.noiseEst[c] = SNR_COEFF * this.noiseEst[c] + (1 - SNR_COEFF) * abs(e);
    }
    // freq_state
    this.syncMem.shift(); this.syncMem.push(1 - 2 * syncBit);
    let corr = 0; for (let i = 0; i < NSYNC_MEM; i++) corr += this.syncMem[i] * SYNC_UW[i];
    const uw = Math.abs(corr) === NSYNC_MEM, reliable = corr === NSYNC_MEM;
    let ns = this.festState;
    if (this.festState === 0) { if (uw) { ns = 1; this.timer = 0; } }
    else if (this.festState === 1) { if (uw) { if (++this.timer === 25) ns = 2; } else ns = 0; }
    else if (this.festState === 2) { if (!uw) { this.timer = 0; ns = 3; } }
    else { if (uw) ns = 2; else if (++this.timer === 50) ns = 0; }
    this.festState = ns; this.sync = ns ? 1 : 0;
    this.foff -= TRACK_COEFF * ferr;
    return { bits, reliableSync: reliable, nin: next };
  }
  /** calc_snr: dB in 3 kHz. */
  snrDb(): number {
    let S = 0; for (let c = 0; c < this.Nc + 1; c++) S += this.sigEst[c] * this.sigEst[c];
    let mean = 0; for (let c = 0; c < this.Nc + 1; c++) mean += this.noiseEst[c]; mean /= this.Nc + 1;
    return 10 * Math.log10(S + 1e-12) - (10 * Math.log10(mean * mean + 1e-12) + 10 * Math.log10(3000 / RS));
  }
}
