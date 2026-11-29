/**
 * FORK: WWV / WWVH time code (NIST, 2.5-25 MHz AM), receive only, from the HAM receiver's AM audio. Written from NIST
 * Special Publication 432 (1990), Appendix B (a US Government work): a modified IRIG-H code on a 100 Hz subcarrier, one
 * pulse a second, the leading edge 30 ms after the second (the tone suppression around the ticks), 170 ms for a 0,
 * 470 ms for a 1, 770 ms for the position identifiers at 9, 19, 29, 39, 49 and 59 s, and no pulse at all in second 0.
 * Fields, 1-2-4-8 least significant first: DST 2 and 55, leap-second warning 3, year units 4-7, minutes 10-13 and
 * 15-17, hours 20-23 and 25-26, day of year 30-33, 35-38, 40-41, the UT1 sign 50 (1 = +), year tens 51-54, UT1
 * tenths 56-58. The time is that of the frame's start.
 * Receiver: the 100 Hz subcarrier synchronously detected (two one-pole low-passes, 1 kHz), its level against the
 * running high and low levels, each pulse's width measured; pulses are put on a 1 s grid, and a frame is read when the
 * 60 s before a position identifier hold a hole at 0, identifiers in every tenth second and fields in range.
 */
import type { DigitalDecoder } from './digital.js';

const FS = 48_000, DEC = 48, R = FS / DEC;   // the detector's output: 1 kHz
export interface WwvTime {
  year: number; doy: number; hour: number; minute: number; month: number; day: number;
  dst: 'standard' | 'DST' | 'DST begins today' | 'standard time begins today'; leapWarning: boolean; ut1: number;
}

/** 60 symbols (0, 1, 2 = identifier, -1 = no pulse) → the time, or null when the frame is not a valid one. */
export function wwvFrame(s: number[]): WwvTime | null {
  if (s.length !== 60 || s[0] !== -1) return null;
  for (let k = 9; k < 60; k += 10) if (s[k] !== 2) return null;
  for (let k = 1; k < 60; k++) if (k % 10 !== 9 && s[k] !== 0 && s[k] !== 1) return null;
  const blank = [1, 8, 14, 18, 24, 27, 28, 34, 42, 43, 44, 45, 46, 47, 48];
  for (const k of blank) if (s[k] !== 0) return null;
  const bcd = (at: number, n: number, w: number) => { let v = 0; for (let i = 0; i < n; i++) v += s[at + i] * (1 << i); return v * w; };
  const digit = (at: number, n: number) => { const v = bcd(at, n, 1); return v > 9 ? NaN : v; };
  const minute = digit(10, 4) + 10 * digit(15, 3), hour = digit(20, 4) + 10 * digit(25, 2);
  const doy = digit(30, 4) + 10 * digit(35, 4) + 100 * digit(40, 2), yy = digit(4, 4) + 10 * digit(51, 4);
  if (!(minute <= 59 && hour <= 23 && doy >= 1 && doy <= 366 && yy <= 99)) return null;
  const year = 2000 + yy, leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  if (doy === 366 && !leap) return null;
  const d = new Date(Date.UTC(year, 0, doy));
  const ut1 = (s[50] ? 1 : -1) * bcd(56, 3, 1) / 10;
  const dst = s[55] && s[2] ? 'DST' : !s[55] && !s[2] ? 'standard' : s[55] ? 'DST begins today' : 'standard time begins today';
  return { year, doy, hour, minute, month: d.getUTCMonth() + 1, day: d.getUTCDate(), dst, leapWarning: s[3] === 1, ut1 };
}
export function wwvLine(t: WwvTime, station = 'WWV/WWVH'): string {
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${station} ${t.year}-${p(t.month)}-${p(t.day)} (day ${p(t.doy, 3)}) ${p(t.hour)}:${p(t.minute)} UTC · ${t.dst} · UT1 ${t.ut1 >= 0 ? '+' : '−'}${Math.abs(t.ut1).toFixed(1)} s${t.leapWarning ? ' · LEAP SECOND at the end of the month' : ''}`;
}

export class WwvDecoder implements DigitalDecoder {
  readonly name = 'WWV';
  confidence = 0;
  onText: (t: string, meta?: string) => void = () => {};
  onTime: (t: WwvTime) => void = () => {};
  private ph = 0; private i1 = 0; private q1 = 0; private i2 = 0; private q2 = 0; private k = 0;
  private hi = 0; private lo = 0; private on = false; private t = 0; private rise = 0;
  /** Pulses heard: start (s) and width (ms). */
  private pulses: { at: number; w: number }[] = [];
  private lastFrameAt = -1e9; private good = 0;
  reset(): void { this.ph = 0; this.i1 = this.q1 = this.i2 = this.q2 = 0; this.k = 0; this.hi = this.lo = 0; this.on = false; this.t = 0; this.pulses = []; this.lastFrameAt = -1e9; this.good = 0; this.confidence = 0; }
  push(a: Float32Array, n: number): void {
    const w = 2 * Math.PI * 100 / FS, c = 1 - Math.exp(-2 * Math.PI * 30 / FS);
    for (let i = 0; i < n; i++) {
      const x = a[i];
      this.i1 += c * (x * Math.cos(this.ph) - this.i1); this.q1 += c * (-x * Math.sin(this.ph) - this.q1);
      this.i2 += c * (this.i1 - this.i2); this.q2 += c * (this.q1 - this.q2);
      this.ph += w; if (this.ph > 2 * Math.PI) this.ph -= 2 * Math.PI;
      if (++this.k === DEC) { this.k = 0; this.level(Math.hypot(this.i2, this.q2)); }
    }
  }
  private level(v: number): void {
    this.t++;
    // the high and low levels: quick toward a new extreme, slow back (a few seconds)
    if (v > this.hi) this.hi += 0.05 * (v - this.hi); else this.hi += 0.0005 * (v - this.hi);
    if (v < this.lo || this.lo === 0) this.lo += 0.05 * (v - this.lo); else this.lo += 0.0005 * (v - this.lo);
    if (this.hi < 1e-6 || this.hi < 1.5 * this.lo) { this.on = false; return; }
    const th = this.lo + 0.5 * (this.hi - this.lo), up = this.on ? v > th * 0.9 : v > th * 1.1;
    if (up && !this.on) this.rise = this.t;
    if (!up && this.on) this.pulse(this.rise / R, (this.t - this.rise) * 1000 / R);
    this.on = up;
  }
  private pulse(at: number, wMs: number): void {
    if (wMs < 120 || wMs > 900) return;   // a 0 is 170 ms: shorter is noise
    this.pulses.push({ at, w: wMs });
    while (this.pulses.length && this.pulses[0].at < at - 70) this.pulses.shift();
    if (wMs >= 620) this.tryFrame();
  }
  /** The last pulse was an identifier: is it second 59 of a frame? */
  private tryFrame(): void {
    const ps = this.pulses, end = ps[ps.length - 1];
    if (end.at - this.lastFrameAt < 50) return;
    // the grid: every pulse within 0.15 s of a whole number of seconds before the identifier
    const s = new Array<number>(60).fill(-1);
    for (const p of ps) {
      const d = end.at - p.at, k = Math.round(d); if (Math.abs(d - k) > 0.15 || k > 59) continue;
      const idx = 59 - k, sym = p.w < 320 ? 0 : p.w < 620 ? 1 : 2;
      if (s[idx] !== -1 && s[idx] !== sym) return;
      s[idx] = sym;
    }
    const t = wwvFrame(s); if (!t) return;
    this.lastFrameAt = end.at;
    this.good++; this.confidence = Math.min(1, 0.6 + 0.2 * this.good);
    this.onTime(t);
    this.onText(wwvLine(t) + '\n', 'WWV / WWVH time code · 100 Hz subcarrier');
  }
}

/** Test signal: AM audio (the envelope minus its carrier) for frames starting at [first] (UTC ms, a whole minute):
 *  the 100 Hz code at [sub] when on, [sub]/10 when off, 1000 Hz ticks, a 500 Hz tone; seconds of lead in. */
export function wwvAudio(first: number, minutes: number, rate: number, sub = 0.2, leadS = 7, fields: Partial<{ dst: [0 | 1, 0 | 1]; leap: 0 | 1; ut1: number }> = {}): Float32Array {
  const syms: number[] = [];
  for (let m = 0; m < minutes; m++) {
    const d = new Date(first + m * 60_000), s = new Array<number>(60).fill(0);
    for (let k = 9; k < 60; k += 10) s[k] = 2; s[0] = -1;
    const put = (at: number, n: number, v: number) => { for (let i = 0; i < n; i++) s[at + i] = (v >> i) & 1; };
    const doy = Math.floor((Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - Date.UTC(d.getUTCFullYear(), 0, 1)) / 86_400_000) + 1;
    const yy = d.getUTCFullYear() % 100;
    put(10, 4, d.getUTCMinutes() % 10); put(15, 3, Math.floor(d.getUTCMinutes() / 10));
    put(20, 4, d.getUTCHours() % 10); put(25, 2, Math.floor(d.getUTCHours() / 10));
    put(30, 4, doy % 10); put(35, 4, Math.floor(doy / 10) % 10); put(40, 2, Math.floor(doy / 100));
    put(4, 4, yy % 10); put(51, 4, Math.floor(yy / 10));
    const [d1, d2] = fields.dst ?? [0, 0]; s[2] = d2; s[55] = d1; s[3] = fields.leap ?? 0;
    const u = fields.ut1 ?? 0; s[50] = u >= 0 ? 1 : 0; put(56, 3, Math.round(Math.abs(u) * 10));
    syms.push(...s);
  }
  const lead = Math.round(leadS * rate), n = lead + Math.round(syms.length * rate), out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = (i - lead) / rate, sec = Math.floor(t), f = t - sec;
    let v = 0.05 * Math.sin(2 * Math.PI * 500 * i / rate);
    if (t >= 0 && sec < syms.length) {
      const sym = syms[sec], w = sym === -1 ? 0 : sym === 0 ? 0.2 : sym === 1 ? 0.5 : 0.8;
      if (f >= 0.03) v += (f < w ? sub : sub / 10) * Math.sin(2 * Math.PI * 100 * (f - 0.03));
      else { v = 0; if (f >= 0.01 && f < 0.015 && sec % 60 !== 29 && sec % 60 !== 59) v = 0.5 * Math.sin(2 * Math.PI * 1000 * f); }
    }
    out[i] = v;
  }
  return out;
}
