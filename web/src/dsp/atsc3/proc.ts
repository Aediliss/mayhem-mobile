/**
 * FORK: the ATSC 3.0 app's processor: IQ at 6.144 MS/s centred on a 6 MHz channel (the bootstrap is 4.5 MHz wide in its
 * middle) → BootstrapRx; each bootstrap posted with the channel it came on.
 */
import type { Emit, IqProcessor } from '../core.js';
import { BootstrapRx, FS } from './bootstrap.js';

export const ATSC3_RATE = FS;
export class Atsc3Processor implements IqProcessor {
  ch = 0;
  readonly rx = new BootstrapRx(); private buf = new Float32Array(0); private count = 0; private last = 0;
  constructor(private readonly emit: Emit) { this.rx.onBootstrap = b => { this.count++; this.emit({ type: 'atsc3', ch: this.ch, count: this.count, b }); }; }
  tune(ch: number): void { this.ch = ch; this.count = 0; }
  reset(): void { /* the receiver resynchronises by itself */ }
  onIq(iq: Int8Array, rate: number): void {
    if (Math.abs(rate - FS) > 1000) return;
    if (this.buf.length < iq.length) this.buf = new Float32Array(iq.length);
    for (let i = 0; i < iq.length; i++) this.buf[i] = iq[i] / 128;
    this.rx.push(this.buf, iq.length >> 1);
    const now = Date.now(); if (now - this.last > 1000) { this.last = now; this.emit({ type: 'atsc3Tick', ch: this.ch, count: this.count }); }
  }
}
