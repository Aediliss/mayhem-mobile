/** FORK: the DIGITAL mode ARDOP: the HAM receiver's USB audio (48 kHz) at 12 kHz into the ARDOP monitor, a line per frame. */
import { ArdopRx, ARDOP_FS, ArdopFrame } from './ardop.js';
import { SincResampler } from '../audiorate.js';
import type { DigitalDecoder } from '../ham/digital.js';

export function ardopLine(f: ArdopFrame): string {
  const off = f.offsetHz ? ` (${f.offsetHz > 0 ? '+' : ''}${f.offsetHz} Hz)` : '';
  return `${f.name}${f.text ? `  ${f.text}` : ''}${off}\n`;
}

export class ArdopDecoder implements DigitalDecoder {
  readonly name = 'ARDOP';
  confidence = 0;
  onText: (text: string, meta?: string) => void = () => undefined;
  private readonly rx = new ArdopRx();
  private readonly down = new SincResampler(48_000, ARDOP_FS);
  private d = new Float32Array(0);
  private t = 0; private lastOk = -1e9;
  constructor() {
    this.rx.onFrame = f => { if (f.ok) this.lastOk = this.t; this.onText(ardopLine(f), f.ok ? 'ARDOP' : 'ARDOP?'); };
  }
  get frames(): number { return this.rx.frames; }
  reset(): void { this.rx.reset(); this.down.reset(); this.confidence = 0; this.lastOk = -1e9; }
  push(audio: Float32Array, n: number): void {
    if (this.d.length < n) this.d = new Float32Array(n);
    const m = this.down.process(audio, n, this.d);
    this.rx.push(this.d, m); this.t += m;
    this.confidence = Math.max(0, 1 - (this.t - this.lastOk) / (ARDOP_FS * 30));
  }
}
