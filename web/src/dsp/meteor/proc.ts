/**
 * FORK: the Meteor-M HRPT processor: the radio on 1700 MHz at 3 MS/s (a HackRF behind a dish and an LNA, tracking the
 * pass), HrptRx's MSU-MR lines kept as 8-bit (10-bit >> 2) for all six channels, posted in batches with the link's
 * state. No DOM.
 */
import type { Emit, IqProcessor } from '../core.js';
import { HrptRx, HRPT_RATE, MSU_W } from './hrpt.js';

export class MeteorProcessor implements IqProcessor {
  rx = new HrptRx(HRPT_RATE);
  private pend: Uint8Array[] = []; private postAt = 0; private sent = 0;
  constructor(private readonly emit: Emit) { this.wire(); }
  private wire(): void {
    this.rx.onLog = line => this.emit({ type: 'packet', line });
    this.rx.onLine = ch => { const row = new Uint8Array(6 * MSU_W); ch.forEach((c, k) => { for (let x = 0; x < MSU_W; x++) row[k * MSU_W + x] = c[x] >> 2; }); this.pend.push(row); };
  }
  reset(rate: number): void { this.rx = new HrptRx(rate || HRPT_RATE); this.wire(); this.pend = []; }
  clear(): void { this.pend = []; }
  onIq(iq: Int8Array): void {
    this.rx.push(iq);
    const now = Date.now(); if (now - this.postAt < 700) return; this.postAt = now;
    this.flush();
  }
  /** Posts the lines decoded since the last post (and the state). */
  flush(): void {
    const rows = this.pend; this.pend = [];
    if (rows.length) { const buf = new Uint8Array(rows.length * 6 * MSU_W); rows.forEach((r, i) => buf.set(r, i * 6 * MSU_W)); this.emit({ type: 'meteorLines', from: this.sent, n: rows.length, rows: buf }); this.sent += rows.length; }
    this.emit({ type: 'meteor', stats: this.rx.stats() });
  }
}
