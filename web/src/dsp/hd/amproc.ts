/**
 * FORK: the AM HD app's processor: IQ at 2 976 750 S/s (64 × the AM HD sample rate) with the station [offsetHz] from
 * the centre → mixed to 0 Hz, a boxcar of 8, a 192-tap Blackman-windowed sinc (17 kHz: the signal is ±14.7 kHz, and what
 * lies past 23 kHz would fold back) decimating by 8 → AmHdRx;
 * SIS through upstream's SisVoter.
 */
import type { Emit, IqProcessor } from '../core.js';
import { AmHdRx, FS_AM } from './am.js';
import { SisVoter } from './sis.js';

export const AMHD_RATE = 64 * FS_AM;
const TAPS = 192;
export class AmHdProcessor implements IqProcessor {
  offsetHz = 100_000;
  readonly rx = new AmHdRx(); voter = new SisVoter();
  private rate = 0; private ph = 0; private w = 0; private n1 = 0; private ar = 0; private ai = 0; private n2 = 0;
  private readonly hr = new Float32Array(TAPS); private readonly hi = new Float32Array(TAPS); private pos = 0; private readonly h = new Float32Array(TAPS);
  private out = new Float32Array(2 * 2048); private on = 0; private last = 0;
  constructor(private readonly emit: Emit) { this.rx.onSis = p => { this.voter.add(p); this.post(true); }; }
  tune(offsetHz: number): void { this.offsetHz = offsetHz; this.rx.reset(); this.voter = new SisVoter(); this.reset(this.rate); }
  reset(rate: number): void {
    this.rate = rate; this.w = -2 * Math.PI * this.offsetHz / (rate || 1); this.ph = 0; this.n1 = this.n2 = 0; this.ar = this.ai = 0; this.on = 0;
    const r1 = rate / 8, fc = 17_000 / (r1 || 1), m = (TAPS - 1) / 2; let s = 0;
    for (let i = 0; i < TAPS; i++) { const x = i - m, win = 0.42 - 0.5 * Math.cos(2 * Math.PI * i / (TAPS - 1)) + 0.08 * Math.cos(4 * Math.PI * i / (TAPS - 1)); this.h[i] = (x === 0 ? 2 * fc : Math.sin(2 * Math.PI * fc * x) / (Math.PI * x)) * win; s += this.h[i]; }
    for (let i = 0; i < TAPS; i++) this.h[i] /= s;
    this.hr.fill(0); this.hi.fill(0); this.pos = 0;
  }
  private post(force = false): void {
    const now = Date.now(); if (!force && now - this.last < 500) return; this.last = now;
    const s = this.voter.summary(), st = this.rx.status;
    this.emit({ type: 'amhd', locked: st.locked, mode: st.mode, blocks: st.blocks, pidsOk: st.pidsOk, pidsBad: st.pidsBad, cfoHz: st.cfoHz, aab: st.aab, power: st.power,
      callsign: s.callsign, longName: s.longName, slogan: s.slogan, message: s.message, country: s.country, facility: s.facility, lat: s.lat, lon: s.lon });
  }
  onIq(iq: Int8Array, rate: number): void {
    if (rate !== this.rate) this.reset(rate);
    if (Math.abs(rate - AMHD_RATE) > 50) return;
    for (let i = 0; i < iq.length; i += 2) {
      const x = iq[i] / 128, y = iq[i + 1] / 128, c = Math.cos(this.ph), s = Math.sin(this.ph);
      this.ph += this.w; if (this.ph > Math.PI) this.ph -= 2 * Math.PI; else if (this.ph < -Math.PI) this.ph += 2 * Math.PI;
      this.ar += x * c - y * s; this.ai += x * s + y * c;
      if (++this.n1 < 8) continue;
      this.hr[this.pos] = this.ar / 8; this.hi[this.pos] = this.ai / 8; this.ar = this.ai = 0; this.n1 = 0;
      const p = this.pos; this.pos = (this.pos + 1) % TAPS;
      if (++this.n2 < 8) continue;
      this.n2 = 0;
      let r = 0, q = 0; for (let k = 0, j = p; k < TAPS; k++, j = j === 0 ? TAPS - 1 : j - 1) { r += this.h[k] * this.hr[j]; q += this.h[k] * this.hi[j]; }
      this.out[this.on++] = r; this.out[this.on++] = q;
      if (this.on === this.out.length) { this.rx.push(this.out); this.on = 0; this.post(); }
    }
  }
}
