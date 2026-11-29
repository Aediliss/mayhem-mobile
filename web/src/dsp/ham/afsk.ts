/**
 * FORK: AFSK RX (as PortaPack Mayhem's AFSK RX app does: any tone pair, any rate), receive only, on the HAM receiver's
 * audio. Written from the modem standards' tone pairs (facts): Bell 202 (1200 baud, mark 1200 / space 2200 Hz), Bell
 * 103 originate (300 baud, 1270 / 1070) and answer (2225 / 2025), ITU-T V.23 (1200 baud 1300 / 2100, its 75 baud back
 * channel 390 / 450), and a custom pair. Asynchronous serial on top: idle at mark, a start bit (space), 8 data bits least
 * significant first (or 7 with parity), a stop bit (mark); printable characters are shown, others as ·.
 * Receiver: 8 kHz; a one-bit sliding DFT at mark and space, their difference (mark positive) low-passed; the start bit's
 * falling edge starts a character, each bit sampled at its middle, the stop bit must be mark (a framing error drops the
 * character). Quality: the share of characters with a good stop bit; text shows once five letters or digits in a row
 * frame well.
 */
import { ftxShared } from './ft8.js';
import type { DigitalDecoder } from './digital.js';

const FS = 8000;
export interface AfskPreset { id: string; label: string; baud: number; mark: number; space: number }
export const AFSK_PRESETS: AfskPreset[] = [
  { id: 'bell202', label: 'BELL 202', baud: 1200, mark: 1200, space: 2200 },
  { id: 'bell103o', label: 'BELL 103 ORIG', baud: 300, mark: 1270, space: 1070 },
  { id: 'bell103a', label: 'BELL 103 ANS', baud: 300, mark: 2225, space: 2025 },
  { id: 'v23', label: 'V.23', baud: 1200, mark: 1300, space: 2100 },
  { id: 'v23b', label: 'V.23 75', baud: 75, mark: 390, space: 450 },
];

class Tone {
  private readonly re: Float64Array; private readonly im: Float64Array; private i = 0; private sr = 0; private si = 0; private ph = 0;
  constructor(private readonly w: number, private readonly len: number) { this.re = new Float64Array(len); this.im = new Float64Array(len); }
  push(x: number): number {
    const r = x * Math.cos(this.ph), q = -x * Math.sin(this.ph); this.ph = (this.ph + this.w) % (2 * Math.PI);
    this.sr += r - this.re[this.i]; this.si += q - this.im[this.i]; this.re[this.i] = r; this.im[this.i] = q; this.i = (this.i + 1) % this.len;
    return Math.hypot(this.sr, this.si);
  }
}

export class AfskDecoder implements DigitalDecoder {
  readonly name = 'AFSK';
  confidence = 0;
  onText: (t: string, meta?: string) => void = () => {};
  /** 8 data bits (else 7, the 8th read as parity and dropped). */
  eightBits = true;
  private p: AfskPreset = AFSK_PRESETS[0];
  private readonly rs = new ftxShared.SincResampler(48_000, FS, 32);
  private mark!: Tone; private space!: Tone; private spb = 0;
  private lp = 0; private last = 1; private t = -1; private bits: number[] = []; private held: number[] = []; private run = 0; private open = false; private good = 0; private all = 0;
  constructor(preset: AfskPreset = AFSK_PRESETS[0]) { this.setPreset(preset); }
  get preset(): AfskPreset { return this.p; }
  setPreset(p: AfskPreset): void { this.p = p; this.setup(); }
  reset(): void { this.rs.reset(); this.setup(); }
  private setup(): void {
    this.spb = FS / this.p.baud; const len = Math.max(2, Math.round(this.spb));
    this.mark = new Tone(2 * Math.PI * this.p.mark / FS, len); this.space = new Tone(2 * Math.PI * this.p.space / FS, len);
    // a start bit only after mark has been seen
    this.lp = 0; this.last = 0; this.t = -1; this.held = []; this.bits = []; this.good = 0; this.all = 0; this.run = 0; this.open = false; this.confidence = 0;
  }
  push(a: Float32Array, n: number): void { this.rs.process(a, n, v => this.sample(v)); }

  private sample(v: number): void {
    const d = this.mark.push(v) - this.space.push(v);
    this.lp += (d - this.lp) * Math.min(1, 4 / this.spb);
    const b = this.lp > 0 ? 1 : 0;
    if (this.t < 0) {   // waiting for a start bit: mark → space
      if (this.last === 1 && b === 0) { this.t = 0; this.bits = []; }
    } else {
      this.t++;
      // the edge is seen half a bit late (the sliding DFT), and the DFT's view of bit k is centred half a bit late too:
      // bit k's middle, as seen here, is (k + 0.5) bits after the edge as seen
      const k = this.bits.length, at = (k + 0.5) * this.spb;
      if (this.t >= at) {
        this.bits.push(b);
        if (this.bits.length === 10) this.char();
      }
    }
    this.last = b;
  }

  private char(): void {
    const [start, ...rest] = this.bits, stop = rest[8]; this.t = -1;
    this.all++;
    if (start !== 0 || stop !== 1) { this.run = 0; this.update(); if (!this.open) this.held = []; return; }
    this.good++;
    let c = 0; for (let i = 0; i < 8; i++) c |= rest[i] << i;
    if (!this.eightBits) c &= 0x7F;
    const text = /[A-Za-z0-9 .,:\-\r\n]/.test(String.fromCharCode(c));
    this.run = text ? this.run + 1 : 0;
    this.update();
    // squelch: opens on 5 letters, digits, spaces in a row with good framing (noise frames 1 in 2 and reads as one 1 in
    // 4, so 1 in 30 000), closes when framing errors dominate; the run that opened it is shown
    if (!this.open && this.run >= 5) { this.open = true; this.held = this.held.slice(this.held.length - (this.run - 1)); }
    if (!this.open) { this.held.push(c); if (this.held.length > 24) this.held.shift(); return; }
    for (const h of this.held) this.out(h);
    this.held = [];
    this.out(c);
  }
  private out(c: number): void {
    if (c === 13 || c === 10) this.onText('\n');
    else this.onText(c >= 32 && c < 127 ? String.fromCharCode(c) : '·', `AFSK ${this.p.label} ${this.p.baud} Bd ${this.p.mark}/${this.p.space} Hz`);
  }
  private update(): void {
    const r = this.good / this.all; this.confidence = Math.max(0, Math.min(1, (r - 0.6) / 0.3));
    if (this.all > 20) { this.good *= 0.5; this.all *= 0.5; }
    if (this.open && this.all >= 6 && r < 0.6) { this.open = false; this.held = []; }
  }
}

/** Text → async serial (8N1, idle mark before and after) → AFSK audio at [rate]. */
export function afskSerialAudio(text: string, p: AfskPreset, rate: number, amp = 1, idleBits = 30): Float32Array {
  const bits: number[] = new Array(idleBits).fill(1);
  for (const ch of text) { const c = ch.charCodeAt(0); bits.push(0); for (let i = 0; i < 8; i++) bits.push((c >> i) & 1); bits.push(1); }
  bits.push(...new Array(idleBits).fill(1));
  const spb = rate / p.baud, out = new Float32Array(Math.round(bits.length * spb)); let ph = 0;
  for (let k = 0; k < out.length; k++) { out[k] = amp * Math.cos(ph); ph += 2 * Math.PI * (bits[Math.min(bits.length - 1, Math.floor(k / spb))] ? p.mark : p.space) / rate; }
  return out;
}
