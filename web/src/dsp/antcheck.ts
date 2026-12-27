/**
 * FORK: the Antenna Check's DSP side: one tuning measured for a moment. The signal is cut into 10 ms blocks (8 frames
 * each, bins of about 2.4 kHz whatever the rate). The noise floor is the level a tenth of the bins sit under, because a
 * band full of TV or cellular has no quiet median. A block whose floor jumps well over the usual one is a strong
 * transmitter overloading the radio: it is counted, and left out of the levels, so what is measured is what the antenna
 * hears in between. Our own design; the bands and the verdicts are in src/antcheck.ts.
 */
import { fft, hann } from '../fft.js';
import type { Emit, IqProcessor } from './core.js';

const BIN_HZ = 2441, FRAMES = 8, BLOCK_S = 0.01, JUMP_DB = 6, LEVEL_DB = 1.5;
/** The part of a span that is used: past it the filter rolls off. */
export const KEEP = 0.8;

export interface AntStop {
  id: number; centreHz: number; rate: number;
  /** Blocks measured, and how many of them were overloaded; by how many dB the floor jumped in those. */
  blocks: number; jumps: number; jumpDb: number;
  /** The floor, dB full scale in one bin. */
  floorDb: number;
  /** Share of samples at the converter's limit, overloaded blocks left out. */
  clip: number;
  /** Per bin, dB over the floor: the average, and the highest block. NaN where the bin is not usable. */
  avg: Float32Array; max: Float32Array;
  /** What was sending in the overloaded blocks and not in the others: its strongest bin, dB full scale; 0 Hz when nothing was. */
  burstHz: number; burstDb: number;
}

export const binsFor = (rate: number): number => 2 ** Math.max(8, Math.min(13, Math.round(Math.log2(rate / BIN_HZ))));

/** The quiet part's noise in converter counts: under about one, the samples are mostly zeros and weak signals are lost. */
export const noiseCounts = (s: AntStop): number => Math.sqrt(10 ** (s.floorDb / 10) * 128 ** 2 * s.avg.length / 3);

const lowTenth = (p: Float32Array, use: Uint8Array): number => {
  const v: number[] = []; for (let k = 0; k < p.length; k++) if (use[k]) v.push(p[k]);
  v.sort((a, b) => a - b); return 10 * Math.log10(v[Math.floor(v.length * 0.1)] + 1e-12);
};

export class AntStopMeter {
  private readonly n: number; private readonly win: Float32Array; private readonly re: Float32Array; private readonly im: Float32Array;
  private readonly use: Uint8Array; private readonly every: number; private readonly norm: number;
  private cur: Float32Array; private frames = 0; private pos = 0; private skip: number; private clipped = 0;
  private blocks: { p: Float32Array; floor: number; clip: number }[] = [];
  constructor(readonly id: number, readonly centreHz: number, readonly rate: number, private readonly want: number, settleS: number) {
    const n = this.n = binsFor(rate); this.win = hann(n);
    this.re = new Float32Array(n); this.im = new Float32Array(n); this.cur = new Float32Array(n); this.use = new Uint8Array(n);
    this.every = Math.max(n, Math.floor(rate * BLOCK_S / FRAMES)); this.skip = Math.round(settleS * rate);
    const dc = Math.max(3, Math.ceil(12_000 * n / rate));
    for (let k = 0; k < n; k++) this.use[k] = Math.abs(k - n / 2) <= n * KEEP / 2 && Math.abs(k - n / 2) > dc ? 1 : 0;
    let s = 0; for (const w of this.win) s += w; this.norm = 1 / (s * 128) ** 2 / FRAMES;
  }
  get done(): boolean { return this.blocks.length >= this.want; }
  push(iq: Int8Array): void {
    const total = iq.length >> 1; let i = 0;
    while (i < total && !this.done) {
      if (this.skip > 0) { const s = Math.min(this.skip, total - i); this.skip -= s; i += s; continue; }
      if (this.pos >= this.n) { const s = Math.min(this.every - this.pos, total - i); this.pos += s; i += s; if (this.pos >= this.every) this.pos = 0; continue; }
      const a = iq[2 * i], b = iq[2 * i + 1], w = this.win[this.pos];
      if (a >= 127 || a <= -128 || b >= 127 || b <= -128) this.clipped++;
      this.re[this.pos] = a * w; this.im[this.pos] = b * w; i++;
      if (++this.pos === this.n) { this.frame(); if (this.every === this.n) this.pos = 0; }
    }
  }
  private frame(): void {
    fft(this.re, this.im); const h = this.n / 2;
    for (let k = 0; k < this.n; k++) { const j = (k + h) % this.n; this.cur[k] += (this.re[j] * this.re[j] + this.im[j] * this.im[j]) * this.norm; }
    if (++this.frames < FRAMES) return;
    this.blocks.push({ p: this.cur, floor: lowTenth(this.cur, this.use), clip: this.clipped / (FRAMES * this.n) });
    this.cur = new Float32Array(this.n); this.frames = 0; this.clipped = 0;
  }
  result(): AntStop {
    const n = this.n, fl = this.blocks.map(b => b.floor).sort((a, b) => a - b), usual = fl[Math.floor(fl.length * 0.3)] ?? -120;
    const steady = this.blocks.filter(b => b.floor < usual + JUMP_DB), wild = this.blocks.filter(b => b.floor >= usual + JUMP_DB);
    // a burst that touches only a corner of a block hardly moves its floor, yet leaves tall spikes: only level blocks are measured
    const calm = this.blocks.filter(b => b.floor < usual + LEVEL_DB);
    const sum = new Float32Array(n), top = new Float32Array(n); const hot = new Float32Array(n); let burstHz = 0, burst = 0;
    for (const b of calm) for (let k = 0; k < n; k++) { sum[k] += b.p[k] / calm.length; if (b.p[k] > top[k]) top[k] = b.p[k]; }
    for (const b of wild) for (let k = 0; k < n; k++) hot[k] += b.p[k] / wild.length;
    const floorDb = lowTenth(sum, this.use), avg = new Float32Array(n).fill(NaN), max = new Float32Array(n).fill(NaN);
    for (let k = 0; k < n; k++) if (this.use[k]) { avg[k] = 10 * Math.log10(sum[k] + 1e-12) - floorDb; max[k] = 10 * Math.log10(top[k] + 1e-12) - floorDb; }
    // a strong signal leaves a faint copy of itself mirrored about the middle: the radio's, not the antenna's
    for (const x of [avg, max]) { const y = x.slice(); for (let k = 1; k < n; k++) if (y[n - k] - y[k] >= 25) x[k] = Math.min(x[k], 0); }
    const jumped = wild.map(b => b.floor - usual).sort((a, b) => a - b);
    // the transmitter itself, if it is in this span: far stronger in those moments than the noise it raises everywhere
    const more = 10 ** (((jumped[jumped.length >> 1] ?? 0) + 15) / 10);
    for (let k = 0; k < n; k++) if (this.use[k] && hot[k] > burst && hot[k] > (sum[k] + 1e-12) * more) { burst = hot[k]; burstHz = this.centreHz + (k - n / 2) * this.rate / n; }
    return { id: this.id, centreHz: this.centreHz, rate: this.rate, blocks: this.blocks.length, jumps: wild.length, jumpDb: jumped[jumped.length >> 1] ?? 0, floorDb,
      clip: steady.reduce((s, b) => s + b.clip, 0) / Math.max(1, steady.length), avg, max, burstHz, burstDb: 10 * Math.log10(burst + 1e-12) };
  }
}

/** The worker's processor: measures the tuning it is told to, hands it over once and then rests. */
export class AntCheckProcessor implements IqProcessor {
  private ask: { id: number; centreHz: number; blocks: number; settleS: number } | null = null; private meter: AntStopMeter | null = null;
  constructor(private readonly emit: Emit) {}
  begin(id: number, centreHz: number, blocks: number, settleS: number): void { this.ask = { id, centreHz, blocks, settleS }; this.meter = null; }
  stop(): void { this.ask = null; this.meter = null; }
  reset(): void { this.meter = null; }
  onIq(iq: Int8Array, rate: number): void {
    const a = this.ask; if (!a) return;
    if (!this.meter || this.meter.rate !== rate) this.meter = new AntStopMeter(a.id, a.centreHz, rate, a.blocks, a.settleS);
    this.meter.push(iq);
    if (!this.meter.done) return;
    const stop = this.meter.result(); this.stop();
    this.emit({ type: 'antStop', stop }, [stop.avg.buffer, stop.max.buffer]);
  }
}
