/**
 * FORK: the two-tone sondes of the 400 MHz band on one channel, heard by IqReceiver (iqrx.ts). A new type is one row here.
 * Deviations and pulse shapes: the RS41 data sheet (4.8 kHz from peak to peak) and the modulation indices that rs1729's
 * decoders state. Frames go to upstream's own frame decoders.
 */
import { fft, hann } from '../../fft.js';
import { IqReceiver, type IqFit, type IqType } from './iqrx.js';
import type { SondeFrame, SondeSink } from './types.js';
import { Rs41Decoder, RS41_BAUD, RS41_HEADER, RS41_SYMS } from './rs41.js';
import { DfmDecoder, dfmHamming, DFM_BAUD, DFM_HEADER, DFM_SYMS } from './dfm.js';
import { M10Decoder, M10_HEADER, M10_SYMS } from './m10.js';
import { Rs92Decoder, RS92_BAUD, RS92_HEADER, RS92_SYMS } from './rs92.js';
import { Lms6Decoder, LmsxDecoder, LMS6_BAUD, LMS6_BLOCK, LMS6_HEADER, LMS6_SYMS, LMSX_SYMS, LMSX_UNIT } from './lms6.js';
import { Imet54Decoder, IMET54_BAUD, IMET54_SYMS } from './imet54.js';

/** The names, as upstream's discriminator decoders of the same types have them. */
export const IQ_TYPES = new Set(['RS41', 'DFM', 'M10', 'RS92', 'LMS6', 'LMSX', 'iMet-54']);

/** The DFM's Hamming code words as signs, the first bit sent first. */
const WORDS = Array.from({ length: 16 }, (_, n) => { const c = dfmHamming(n); return Int8Array.from({ length: 8 }, (_v, k) => ((c >> (7 - k)) & 1 ? 1 : -1)); });
/** The three blocks of a DFM frame after its header: where each starts and how many code words are interleaved in it. */
const DFM_BLOCKS = [[0, 7], [56, 13], [160, 13]] as const;
/**
 * A DFM frame has no checksum, only this code. Each word is decided on all of its eight bits at once, sure ones counting
 * for more, which reads 1 dB further down than bit by bit. The result goes on as clean bits. A block with a word that is
 * nearly a tie is spoiled (two wrong bits: the frame decoder drops it), one with a word that was close keeps a wrong bit, so
 * that the frame decoder does not take it for a perfect one.
 */
export function dfmWords(soft: Float32Array): Float32Array {
  const out = new Float32Array(DFM_SYMS); let mean = 0;
  for (let k = 1; k < DFM_SYMS; k += 2) mean += Math.abs(soft[k]);
  mean = mean / (DFM_SYMS / 2) || 1;
  const put = (bit: number, one: boolean) => { out[2 * bit] = one ? -1 : 1; out[2 * bit + 1] = one ? 1 : -1; };
  for (const [start, L] of DFM_BLOCKS) {
    let least = Infinity;
    for (let i = 0; i < L; i++) {
      let best = -Infinity, next = -Infinity, word = WORDS[0];
      for (const w of WORDS) { let x = 0; for (let j = 0; j < 8; j++) x += soft[2 * (start + L * j + i) + 1] * w[j]; if (x > best) { next = best; best = x; word = w; } else if (x > next) next = x; }
      least = Math.min(least, (best - next) / mean);
      for (let j = 0; j < 8; j++) put(start + L * j + i, word[j] > 0);
    }
    for (let j = 0; j < (least < 1 ? 2 : least < 2 ? 1 : 0); j++) { const b = start + L * j; put(b, out[2 * b + 1] < 0); }
  }
  return out;
}

/** The types, each with its frame decoder. `give` = a frame that checked out (true when it carried a serial). */
function types(rate: number, give: (f: SondeFrame | SondeFrame[] | null) => boolean): IqType[] {
  const rs41 = new Rs41Decoder(), dfm = new DfmDecoder(), m10 = new M10Decoder(), rs92 = new Rs92Decoder(), lms6 = new Lms6Decoder(), lmsx = new LmsxDecoder(), imet = new Imet54Decoder();
  const block = LMS6_BLOCK * 16, unit = LMSX_UNIT * 16, bytes = new Float32Array(IMET54_SYMS); let last = -1e12;
  // an LMS6 frame runs on from one block into the next, so its decoder must know whether this block follows the last one
  const follows = (f: IqFit) => { const period = block / LMS6_BAUD * rate, d = Math.abs(f.t0 - last - period) < 0.05 * period; last = f.t0; return d; };
  return [
    { name: 'RS41', baud: [RS41_BAUD], dev: 2400, bt: 0.5, wide: [1, 0.8, 0.62, 1.2], header: RS41_HEADER, syms: RS41_SYMS, rule: '.', maxErr: 14, minCorr: 0.4, minFit: 0.15, frame: s => give(rs41.decode(s)) },
    { name: 'DFM', baud: [DFM_BAUD], dev: 3000, bt: 0.5, wide: [1, 0.8, 0.64, 1.2], header: DFM_HEADER, syms: DFM_SYMS, period: 560, rule: '.!', maxErr: 8, minCorr: 0.55, minFit: 0.1, frame: (s, f) => give(dfm.decodeSoft(dfmWords(s), f.inv)) },
    // the M10 sends 9615 symbols a second, the M20 (and the 2025 M10) 9600
    { name: 'M10', baud: [9615, 9600], dev: 5000, bt: 1.8, header: M10_HEADER, syms: M10_SYMS, rule: '!.', maxErr: 7, minCorr: 0.6, minFit: 0.4, frame: s => give(m10.decode(s)) },
    // bytes with a start and a stop bit, every bit Manchester
    { name: 'RS92', baud: [RS92_BAUD], dev: 2400, bt: 0.5, header: RS92_HEADER, syms: RS92_SYMS, period: 4800, rule: '10' + '.!'.repeat(8) + '01', maxErr: 13, minCorr: 0.4, minFit: 0.15, frame: s => give(rs92.decode(s)) },
    { name: 'LMS6', baud: [LMS6_BAUD], dev: 2280, bt: 1.2, header: LMS6_HEADER, syms: LMS6_SYMS, period: block, rule: '.', maxErr: 14, minCorr: 0.4, minFit: 0.15, frame: (s, f) => give(lms6.decode(s, follows(f))) },
    { name: 'LMSX', baud: [LMS6_BAUD - 2.2], dev: 2280, bt: 1.2, header: LMS6_HEADER, syms: LMSX_SYMS, period: unit, rule: '.', maxErr: 14, minCorr: 0.4, minFit: 0.15, frame: s => give(lmsx.decode(s)) },
    // its header here is the end of the preamble and all of the sync; upstream's frame starts three sync bytes earlier
    { name: 'iMet-54', baud: [IMET54_BAUD], dev: 1920, bt: 1, header: '0101010101' + '0001001001'.repeat(4) + '0010000101', syms: 2160, rule: '0........1', maxErr: 13, minCorr: 0.4, minFit: 0.15, frame: s => { bytes.set(s, 30); return give(imet.decode(bytes)); } },
  ];
}

const NF = 512;
/** Whether what stands in the channel is a bare carrier: the channel's averaged spectrum, and how much of it is one spike. */
export class Carrier {
  private readonly win = hann(NF); private readonly bi = new Float32Array(NF); private readonly bq = new Float32Array(NF); private fill = 0;
  private readonly re = new Float32Array(NF); private readonly im = new Float32Array(NF); private readonly p = new Float32Array(NF); private readonly edge: number;
  /** Spectra averaged so far (it takes a few before the picture means anything). */
  looks = 0;
  /** `half`: what the channel filter lets through on either side, Hz. */
  constructor(private readonly rate: number, half: number) { this.edge = Math.floor(half * NF / rate); }
  push(oi: Float32Array, oq: Float32Array, n: number): void {
    for (let k = 0; k < n; k++) {
      this.bi[this.fill] = oi[k]; this.bq[this.fill] = oq[k];
      if (++this.fill < NF) continue;
      this.fill = 0; this.looks++;
      const { re, im, p } = this, a = Math.max(1 / 32, 1 / this.looks);
      for (let j = 0; j < NF; j++) { re[j] = this.bi[j] * this.win[j]; im[j] = this.bq[j] * this.win[j]; }
      fft(re, im);
      for (let j = 0; j < NF; j++) { const s = (j + NF / 2) & (NF - 1); p[s] += (re[j] * re[j] + im[j] * im[j] - p[s]) * a; }
    }
  }
  /** The channel moved up by `hz`: keep the picture, shifted. */
  shift(hz: number): void {
    const by = Math.round(hz * NF / this.rate), old = this.p.slice();
    for (let k = 0; k < NF; k++) { const j = k + by; this.p[k] = j >= 0 && j < NF ? old[j] : 0; }
  }
  /** Nearly all that stands over the floor is one spike. Every sonde spreads itself over kilohertz. */
  plain(): boolean {
    const C = NF / 2, v = this.p.slice(C - this.edge, C + this.edge + 1), floor = Float32Array.from(v).sort()[v.length >> 2] || 1e-20;
    let pk = 0; for (let k = 1; k < v.length; k++) if (v[k] > v[pk]) pk = k;
    if (v[pk] < 8 * floor) return false;
    // twice the floor and more counts as signal, so that the noise's own ups and downs do not
    let all = 0, spike = 0;
    for (let k = 0; k < v.length; k++) { const x = v[k] - floor; if (x < floor) continue; all += x; if (Math.abs(k - pk) <= 3) spike += x; }
    return spike > 0.93 * all;
  }
}
/** Milliseconds a carrier may go without any modulation before it is taken for what it is: interference, not a sonde. */
export const PLAIN_MS = 6000;

/** One channel: complex samples at `rate`, its filter passing ±`half` Hz. */
export class IqBank {
  /** Only kept up until something decodes. */
  readonly carrier: Carrier;
  private readonly rx: IqReceiver;
  /** The type this channel's sonde is, and samples since its last frame. */
  private name = ''; private age = Infinity;
  constructor(private readonly rate: number, half: number, sink: SondeSink) {
    this.carrier = new Carrier(rate, half);
    this.rx = new IqReceiver(rate, types(rate, r => {
      let any = false;
      for (const f of Array.isArray(r) ? r : [r]) if (f?.serial) { any = true; sink(f); }
      return any;
    }));
  }
  push(oi: Float32Array, oq: Float32Array, n: number): void {
    this.age += n;
    if (!this.has) this.carrier.push(oi, oq, n);
    const was = this.rx.frames; this.rx.push(oi, oq, n);
    // one frequency, one sonde: once its type is known only that one is listened for, until it has been silent for a minute
    if (this.rx.frames !== was) this.age = 0;
    const name = this.age < 60 * this.rate ? this.rx.lastType : '';
    if (name !== this.name) { this.name = name; this.rx.only(name); }
  }
  /** Whether a type here has the channel to itself: it gave a frame within the last minute. */
  get has(): boolean { return this.name !== ''; }
  /** Where the last frame's middle was, Hz from the channel's (null when there has been none for ten seconds). */
  offset(): number | null { return this.age < 10 * this.rate ? this.rx.lastHz : null; }
  /** The channel moved up by `hz`. */
  moved(hz: number): void { this.carrier.shift(hz); this.rx.moved(hz); }
}
