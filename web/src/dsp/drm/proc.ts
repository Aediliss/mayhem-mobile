/**
 * FORK: the DRM app's processor: IQ at 2.4 MS/s with the station [offsetHz] from the centre → mixed to 0 Hz, a boxcar
 * of 10 (240 kHz), a 96-tap windowed-sinc low-pass (12 kHz) decimating by 5 → 48 kHz complex → DrmRx (drm.ts).
 */
import type { Emit, IqProcessor } from '../core.js';
import { DrmRx, type DrmFac } from './drm.js';

const TAPS = 96;
export class DrmProcessor implements IqProcessor {
  offsetHz = -100_000;
  readonly rx = new DrmRx();
  private rate = 0; private ph = 0; private w = 0; private d1 = 10; private n1 = 0; private ar = 0; private ai = 0;
  private readonly hr = new Float32Array(TAPS); private readonly hi = new Float32Array(TAPS); private pos = 0; private n2 = 0; private h = new Float32Array(TAPS);
  private out = new Float32Array(2 * 4096); private on = 0; private last = 0;
  constructor(private readonly emit: Emit) {
    this.rx.onFac = (f: DrmFac) => this.emit({ type: 'drmFac', f });
    this.rx.onStatus = s => { const now = Date.now(); if (now - this.last < 300) return; this.last = now; this.emit({ type: 'drmStatus', mode: s.mode, cfoHz: s.cfoHz, frames: s.frames, facOk: s.facOk, facBad: s.facBad, services: [...s.services.values()] }); };
  }
  tune(offsetHz: number): void { this.offsetHz = offsetHz; this.rx.reset(); this.reset(this.rate); }
  reset(rate: number): void {
    this.rate = rate; this.d1 = Math.max(1, Math.round(rate / 240_000)); this.w = -2 * Math.PI * this.offsetHz / (rate || 1); this.ph = 0; this.n1 = 0; this.ar = this.ai = 0;
    const r1 = rate / this.d1, fc = 12_000 / r1, m = (TAPS - 1) / 2; let s = 0;
    for (let i = 0; i < TAPS; i++) { const x = i - m, win = 0.54 - 0.46 * Math.cos(2 * Math.PI * i / (TAPS - 1)); this.h[i] = (x === 0 ? 2 * fc : Math.sin(2 * Math.PI * fc * x) / (Math.PI * x)) * win; s += this.h[i]; }
    for (let i = 0; i < TAPS; i++) this.h[i] /= s;
    this.hr.fill(0); this.hi.fill(0); this.pos = 0; this.n2 = 0; this.on = 0;
  }
  onIq(iq: Int8Array, rate: number): void {
    if (rate !== this.rate) this.reset(rate);
    const d2 = Math.max(1, Math.round(rate / this.d1 / 48_000));
    for (let i = 0; i < iq.length; i += 2) {
      const x = iq[i] / 128, y = iq[i + 1] / 128, c = Math.cos(this.ph), s = Math.sin(this.ph);
      this.ph += this.w; if (this.ph > Math.PI) this.ph -= 2 * Math.PI; else if (this.ph < -Math.PI) this.ph += 2 * Math.PI;
      this.ar += x * c - y * s; this.ai += x * s + y * c;
      if (++this.n1 < this.d1) continue;
      this.hr[this.pos] = this.ar / this.d1; this.hi[this.pos] = this.ai / this.d1; this.ar = this.ai = 0; this.n1 = 0;
      const p = this.pos; this.pos = (this.pos + 1) % TAPS;
      if (++this.n2 < d2) continue;
      this.n2 = 0;
      let r = 0, q = 0; for (let k = 0, j = p; k < TAPS; k++, j = j === 0 ? TAPS - 1 : j - 1) { r += this.h[k] * this.hr[j]; q += this.h[k] * this.hi[j]; }
      this.out[this.on++] = r; this.out[this.on++] = q;
      if (this.on === this.out.length) { this.rx.push(this.out); this.on = 0; }
    }
  }
}
