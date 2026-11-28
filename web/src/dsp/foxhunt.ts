/**
 * FORK: fox hunting (radio direction finding by signal level), receive only. Our own design, in the spirit of PortaPack
 * Mayhem's level-meter hunting. The worker side measures one channel: 1024-point spectra, the channel's power (the bins
 * within its bandwidth around its offset) against the span's floor (the median bin); each 100 ms tick keeps the
 * strongest frame, so a fox that keys on and off reads at its on level. The page side (src/foxhunt.ts) puts the levels
 * against the compass bearing.
 */
import { fft } from '../fft.js';
import type { Emit, IqProcessor } from './core.js';

const N = 1024, TICK_S = 0.1;

export class FoxMeter {
  /** The channel: its offset from the tuned centre and its width (Hz). */
  offsetHz = -250_000; bwHz = 25_000;
  private rate = 0;
  private readonly win = Float32Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * (i + 0.5) / N));
  private readonly re = new Float32Array(N); private readonly im = new Float32Array(N);
  private pos = 0; private every = N; private samples = 0; private nextTick = 0;
  private peak = -200; private peakSnr = -99; private floor = 0;
  /** Each tick: the channel's level (dB full scale, its bandwidth) and its SNR over the floor (dB, same bandwidth). */
  onTick: (levelDb: number, snrDb: number, floorDb: number) => void = () => {};
  reset(rate: number): void {
    this.rate = rate; this.pos = 0; this.samples = 0; this.nextTick = Math.round(rate * TICK_S);
    // about 40 spectra a tick, whatever the rate
    this.every = Math.max(N, Math.floor(rate * TICK_S / 40)); this.peak = -200; this.peakSnr = -99;
  }
  /** Interleaved I, Q in int8 units (full scale 128). */
  push(iq: ArrayLike<number>, n = iq.length >> 1): void {
    for (let i = 0; i < n; i++) {
      if (this.pos < N) { this.re[this.pos] = iq[2 * i] / 128 * this.win[this.pos]; this.im[this.pos] = iq[2 * i + 1] / 128 * this.win[this.pos]; }
      if (++this.pos === N) this.frame();
      if (this.pos >= this.every) this.pos = 0;
      if (++this.samples >= this.nextTick) { this.nextTick += Math.round(this.rate * TICK_S); this.onTick(this.peak, this.peakSnr, this.floor); this.peak = -200; this.peakSnr = -99; }
    }
  }
  private frame(): void {
    fft(this.re, this.im);
    const binHz = this.rate / N, p = new Float32Array(N);
    for (let k = 0; k < N; k++) { const j = (k + N / 2) % N; p[k] = this.re[j] * this.re[j] + this.im[j] * this.im[j]; }
    const c = N / 2 + this.offsetHz / binHz, half = Math.max(0.5, this.bwHz / binHz / 2);
    let sum = 0, nb = 0; for (let k = Math.ceil(c - half); k <= Math.floor(c + half); k++) if (k >= 0 && k < N) { sum += p[k]; nb++; }
    const sorted = Float32Array.from(p).sort(), med = sorted[N >> 1] || 1e-20;
    // a tone's bins sum to N × Σw² × A² (Hann: Σw² = 3N/8), so a full-scale tone reads 0 dBFS
    const norm = 1 / (N * N * 3 / 8);
    const level = 10 * Math.log10(sum * norm + 1e-20), snr = 10 * Math.log10(sum / (Math.max(1, nb) * med) + 1e-20);
    this.floor = 10 * Math.log10(med * Math.max(1, nb) * norm + 1e-20);
    if (level > this.peak) { this.peak = level; this.peakSnr = snr; }
  }
}

export class FoxProcessor implements IqProcessor {
  readonly meter = new FoxMeter();
  constructor(private readonly emit: Emit) {
    this.meter.onTick = (levelDb, snrDb, floorDb) => this.emit({ type: 'fox', levelDb: Math.round(levelDb * 10) / 10, snrDb: Math.round(snrDb * 10) / 10, floorDb: Math.round(floorDb * 10) / 10 });
  }
  private rate = 0;
  reset(rate: number): void { this.rate = rate; this.meter.reset(rate); }
  onIq(iq: Int8Array, rate: number): void { if (rate !== this.rate) this.reset(rate); this.meter.push(iq, iq.length >> 1); }
}
