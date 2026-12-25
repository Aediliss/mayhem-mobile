/**
 * FORK: Meteor-M (N2-3, N2-4) HRPT on 1700 MHz, receive only: 665.4 kbit/s phase modulation on a residual carrier
 * (SatDump's Meteor-M pipeline, GPL-3.0: pm_demod at 665400, RRC 0.5), 1024-byte CADUs behind 0x1ACFFC1D with no
 * coding (its CADUDeframer: either polarity), and MSU-MR lines deframed out of four slices of every CADU (bytes 22–259,
 * 278–515, 534–771, 790–1023) on the 64-bit sync 0x0218A7A392DD9ABF (fewer than 10 bit errors) into 11850-byte frames:
 * six channels of 1572 10-bit pixels, the 4 pixels of group l of channel c in the 5 bytes at 50 + 30 l + 5 c (its
 * msumr_reader). The demodulator is ours: the carrier line found by an FFT and held by a PLL (split-phase data has no
 * DC), the phase's quadrature as the baseband, a chip-rate integrate-and-dump, Gardner timing, then bits both as
 * Manchester pairs and as NRZ, each at both pair phases: whichever finds frames is used. No DOM.
 */
import { fft } from '../../fft.js';

export const HRPT_BITRATE = 665_400, HRPT_RATE = 3_000_000, HRPT_HZ = 1_700_000_000;
export const CADU = 1024, MSU_FRAME = 11850, MSU_W = 1572;
const ASM = 0x1acffc1d, MSU_SYNC_HI = 0x0218a7a3, MSU_SYNC_LO = 0x92dd9abf;
const pop = (x: number) => { x -= (x >>> 1) & 0x55555555; x = (x & 0x33333333) + ((x >>> 2) & 0x33333333); return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24; };

/**
 * Bits → 1024-byte CADUs: the marker found bit by bit (at most 3 errors, either polarity), then 8160 more bits. Noise
 * looks like a marker with 3 errors about 7 times a second over the four streams tried, so a frame found that way is
 * kept back until the next marker stands right behind it.
 */
export class CaduDeframer {
  onCadu: (c: Uint8Array) => void = () => undefined;
  frames = 0; /** Bit errors of the last marker found. */ err = 0;
  private sh = 0; private take = -1; private inv = 0; private buf = new Uint8Array(CADU); private n = 0;
  private sure = false; private held: Uint8Array | null = null;
  bit(b: number): void {
    this.sh = ((this.sh << 1) | b) >>> 0;
    if (this.take >= 0) {
      const v = b ^ this.inv; if (v) this.buf[this.take >> 3] |= 0x80 >> (this.take & 7);
      if (++this.take === CADU * 8) { this.take = -1; this.n = 0; if (this.sure) this.give(this.buf); else this.held = this.buf; }
      return;
    }
    this.n++;
    const d = pop(this.sh ^ ASM), di = pop(this.sh ^ ~ASM);
    // right after a frame the marker may have more errors: 8 behind a sure one, 4 behind one still kept back
    const next = this.n === 32 && (this.sure || !!this.held), lim = next ? (this.sure ? 8 : 4) : 3;
    if ((d <= lim || di <= lim) && this.n >= 32) {
      this.inv = d <= di ? 0 : 1; this.err = Math.min(d, di); this.sure = next;
      if (next && this.held) this.give(this.held);
      this.held = null; this.buf = new Uint8Array(CADU); this.buf.set([0x1a, 0xcf, 0xfc, 0x1d]); this.take = 32;
    } else if (this.n === 32) { this.sure = false; this.held = null; }
  }
  private give(c: Uint8Array): void { this.frames++; this.onCadu(c); }
}

/** The MSU-MR stream (the four CADU slices, joined) → 11850-byte frames, the sync first. */
export class MsuDeframer {
  onFrame: (f: Uint8Array) => void = () => undefined;
  frames = 0;
  private hi = 0; private lo = 0; private take = -1; private buf = new Uint8Array(MSU_FRAME);
  byte(v: number): void { for (let k = 7; k >= 0; k--) this.bit((v >> k) & 1); }
  private bit(b: number): void {
    this.hi = ((this.hi << 1) | (this.lo >>> 31)) >>> 0; this.lo = ((this.lo << 1) | b) >>> 0;
    if (this.take >= 0) {
      if (b) this.buf[this.take >> 3] |= 0x80 >> (this.take & 7);
      if (++this.take === MSU_FRAME * 8) { this.take = -1; this.frames++; this.onFrame(this.buf.slice()); }
      else if (this.take > 64 && pop(this.hi ^ MSU_SYNC_HI) + pop(this.lo ^ MSU_SYNC_LO) < 4) this.start();   // a new sync early: start over
      return;
    }
    if (pop(this.hi ^ MSU_SYNC_HI) + pop(this.lo ^ MSU_SYNC_LO) < 10) this.start();
  }
  private start(): void {
    this.buf = new Uint8Array(MSU_FRAME);
    for (let i = 0; i < 4; i++) { this.buf[i] = (MSU_SYNC_HI >>> (24 - 8 * i)) & 255; this.buf[4 + i] = (MSU_SYNC_LO >>> (24 - 8 * i)) & 255; }
    this.take = 64;
  }
}
/** The four MSU-MR slices of a CADU, in order. */
export const MSU_SLICES: [number, number][] = [[22, 238], [278, 238], [534, 238], [790, 234]];
/** One MSU-MR frame → six channels of 1572 10-bit pixels. */
export function msuLine(f: Uint8Array): Uint16Array[] {
  const ch = Array.from({ length: 6 }, () => new Uint16Array(MSU_W));
  for (let l = 0; l < 393; l++) for (let c = 0; c < 6; c++) {
    const p = 50 + l * 30 + c * 5, b = (i: number) => f[p + i] ?? 0;
    ch[c][4 * l] = (b(0) << 2) | (b(1) >> 6); ch[c][4 * l + 1] = ((b(1) & 63) << 4) | (b(2) >> 4);
    ch[c][4 * l + 2] = ((b(2) & 15) << 6) | (b(3) >> 2); ch[c][4 * l + 3] = ((b(3) & 3) << 8) | b(4);
  }
  return ch;
}

export interface HrptStats { carrier: boolean; freqHz: number; chipsps: number; mode: string; cadus: number; lines: number; snr: number }
/** Complex samples → chips → (four candidate) bit streams → CADUs → MSU-MR lines. */
export class HrptRx {
  onLine: (ch: Uint16Array[]) => void = () => undefined;
  onLog: (s: string) => void = () => undefined;
  readonly chipRate = 2 * HRPT_BITRATE; readonly sps: number;
  private th = 0; private w = 0; private agc = 1; private acq = new Float32Array(2 * 16384); private acqN = 0; private acquired = false; private sinceAcq = 0;
  private box: Float32Array; private bp = 0; private bs = 0;
  private y = new Float32Array(8); private yn = 0; private n = 0; private next: number; private period: number; private prev = 0; private rms = 0.3; private lockQ = 0;
  private chips: number[] = []; private chipN = 0;
  private readonly cadus = [0, 1, 2, 3].map(() => new CaduDeframer());
  private best = -1; private q = [8, 8, 8, 8]; private msu = new MsuDeframer(); lines = 0;
  constructor(readonly fs = HRPT_RATE) {
    this.sps = fs / this.chipRate; this.next = this.sps; this.period = this.sps;
    this.box = new Float32Array(Math.max(1, Math.round(this.sps)));
    this.cadus.forEach((d, i) => { d.onCadu = c => this.cadu(i, c); });
    this.msu.onFrame = f => { this.lines++; this.onLine(msuLine(f)); };
  }
  stats(): HrptStats {
    return { carrier: this.lockQ > 0.5, freqHz: this.w * this.fs / (2 * Math.PI), chipsps: this.fs / this.period, mode: this.best < 0 ? '' : this.best < 2 ? 'Manchester' : 'NRZ', cadus: this.cadus.reduce((a, d) => a + d.frames, 0), lines: this.lines, snr: this.lockQ };
  }
  push(iq: ArrayLike<number>, m = iq.length >> 1): void {
    if (!this.n) { const h = Math.min(m, 16384); for (let k = 0; k < h; k++) { this.dc0 += iq[2 * k] / h; this.dc1 += iq[2 * k + 1] / h; } }
    for (let k = 0; k < m; k++) {
      // the radio's own DC goes first, or the loop takes it for the carrier (averaged over 3 ms: a real carrier only crosses 0 Hz)
      this.dc0 += 0.0001 * (iq[2 * k] - this.dc0); this.dc1 += 0.0001 * (iq[2 * k + 1] - this.dc1);
      let a = (iq[2 * k] - this.dc0) * this.agc, b = (iq[2 * k + 1] - this.dc1) * this.agc;
      const mag = Math.hypot(a, b); this.agc += 0.0003 * this.agc * (1 - mag); if (this.agc > 1e7) this.agc = 1e7;
      if (!this.acquired && this.acqN < 16384) { this.acq[2 * this.acqN] = a; this.acq[2 * this.acqN + 1] = b; this.acqN++; if (this.acqN === 16384) this.acquire(); }
      const c = Math.cos(this.th), s = Math.sin(this.th), i = a * c + b * s, q = b * c - a * s;
      // the residual carrier's PLL: its phase from the slow means of i and q (split-phase data has no DC)
      this.lp = 0.999 * this.lp + 0.001 * q; this.ip = 0.999 * this.ip + 0.001 * i;
      const err = Math.atan2(this.lp, this.ip);
      this.th += this.w + 0.005 * err; this.w += 1.25e-06 * err;
      if (this.th > Math.PI) this.th -= 2 * Math.PI; else if (this.th < -Math.PI) this.th += 2 * Math.PI;
      this.lockQ += 0.0005 * ((this.ip > 0.1 && Math.abs(err) < 0.3 ? 1 : 0) - this.lockQ);
      // chip-matched integrate (a box a chip long) on the quadrature baseband
      this.bs += q - this.box[this.bp]; this.box[this.bp] = q; if (++this.bp >= this.box.length) this.bp = 0;
      const j = this.yn & 7; this.y[j] = this.bs / this.box.length; this.yn++;
      while (this.next <= this.n) {
        const back = this.n - this.next, cur = this.interp(back), mid = this.interp(back + this.period / 2);
        const te = (cur - this.prev) * mid / Math.max(0.01, this.rms * this.rms);
        this.period -= 0.0001 * te; this.period = Math.min(this.sps * 1.002, Math.max(this.sps * 0.998, this.period));
        this.next -= 0.02 * te; this.prev = cur;
        this.rms += 0.002 * (Math.abs(cur) - this.rms);
        this.chip(cur);
        this.next += this.period;
      }
      this.n++;
      // no lock for a second (nothing there yet, a line that was no satellite, or the pass is over): look again
      if (this.lockQ > 0.5) { this.sinceAcq = 0; if (!this.said) { this.said = true; this.onLog(`HRPT carrier at ${(this.w * this.fs / (2 * Math.PI) / 1000).toFixed(1)} kHz`); } } else if (++this.sinceAcq > this.fs) { this.sinceAcq = 0; this.acqN = 0; this.acquired = false; this.said = false; }
    }
  }
  private lp = 0; private ip = 0; private said = false; private dc0 = 0; private dc1 = 0;
  private interp(back: number): number { const i = Math.floor(back), f = back - i, a = this.y[(this.yn - 1 - i) & 7], b = this.y[(this.yn - 2 - i) & 7]; return a * (1 - f) + b * f; }
  /** The carrier's line: the FFT peak of the raw samples (the data, split-phase, leaves the carrier alone). */
  private acquire(): void {
    const N = 16384, re = new Float32Array(N), im = new Float32Array(N);
    for (let k = 0; k < N; k++) { re[k] = this.acq[2 * k]; im[k] = this.acq[2 * k + 1]; }
    fft(re, im);
    // within 200 kHz (Doppler and a poor crystal make 100), and not the bins around 0 Hz: there stands the radio's own DC
    const far = Math.round(200_000 / this.fs * N);
    let best = 0, bp = -1, sum = 0; for (let k = 30; k < N - 29; k++) { const p = re[k] * re[k] + im[k] * im[k]; if (k > far && k < N - far) continue; sum += p; if (p > bp) { bp = p; best = k; } }
    const bin = best > N / 2 ? best - N : best; this.w = 2 * Math.PI * bin / N;
    // noise's strongest bin stands about 8 times over the mean: that is no carrier, so it looks again a second later
    this.acquired = bp > 25 * sum / (2 * far - 58); this.sinceAcq = 0;
  }
  /** Chips into the four candidate bit streams: Manchester (c0 − c1) and NRZ (c0 + c1), each pairing chips 2k,2k+1 or 2k+1,2k+2. */
  private chip(v: number): void {
    this.chips.push(v); this.chipN++;
    if (this.chips.length < 3) return;
    const [, c1, c2] = this.chips.slice(-3), odd = this.chipN & 1;
    if (odd) { this.cadus[0].bit(c1 - c2 > 0 ? 1 : 0); this.cadus[2].bit(c1 + c2 > 0 ? 1 : 0); }
    else { this.cadus[1].bit(c1 - c2 > 0 ? 1 : 0); this.cadus[3].bit(c1 + c2 > 0 ? 1 : 0); }
    if (this.chips.length > 16) this.chips.splice(0, 8);
  }
  private cadu(i: number, c: Uint8Array): void {
    // the stream whose markers come in cleanest (a misaligned pairing finds markers too, with more errors)
    this.q[i] += 0.3 * (this.cadus[i].err - this.q[i]);
    let b = 0; for (let k = 1; k < 4; k++) if (this.q[k] < this.q[b]) b = k;
    if (b !== this.best && (this.best < 0 || this.q[b] < this.q[this.best] - 0.5)) { this.best = b; this.onLog(`HRPT frames (${b < 2 ? 'Manchester' : 'NRZ'})`); }
    if (i !== this.best) return;
    for (const [at, len] of MSU_SLICES) for (let k = 0; k < len; k++) this.msu.byte(c[at + k]);
  }
}
