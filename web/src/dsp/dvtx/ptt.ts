/**
 * FORK: push to talk in a digital voice mode: what has to be right before anything is sent, and the stream the radio
 * takes: the microphone at 48 kHz in, 8-bit IQ at 1.92 Msps out. The app's own transmit lock (learn/tx-lock.ts), its
 * safety prompt and the hold-to-talk rule stand in front of this as they do for FM; nothing here goes around them.
 */
import { lowpassTaps } from '../ham/filters.js';
import { DV_RATE, DvTransmission, type DvMode } from './modulator.js';
import type { CallSetup } from './frames.js';

export const DV_IQ_RATE = 1_920_000;
/** The US amateur bands from 1 MHz to 6 GHz, outer edges (47 CFR 97.301, 97.303). */
const US_AMATEUR: [number, number][] = [[1.8, 2], [3.5, 4], [5.3305, 5.4065], [7, 7.3], [10.1, 10.15], [14, 14.35], [18.068, 18.168], [21, 21.45], [24.89, 24.99], [28, 29.7], [50, 54], [144, 148], [219, 220], [222, 225], [420, 450], [902, 928], [1240, 1300], [2300, 2310], [2390, 2450], [3300, 3500], [5650, 5925]];
/** Whether any of a 12.5 kHz signal on [hz] would fall inside an amateur band. */
export const inUsAmateurBand = (hz: number) => US_AMATEUR.some(([lo, hi]) => hz + 6250 > lo * 1e6 && hz - 6250 < hi * 1e6);

/** Why this can't be sent as it stands, in words for the person about to talk, or ''. */
export function dvProblem(m: DvMode, c: CallSetup, hz: number): string {
  const k = c.cipher;
  if (k && !m.keys) return `${m.name} is never sent encrypted from here.`;
  if (k && inUsAmateurBand(hz)) return 'Encrypted voice isn\'t allowed on the amateur bands (FCC 97.113). Pick NO KEY to talk here.';
  if (k && k.kid < 0) return 'Give this key a key ID first: the other radio finds its key by it.';
  if (m.code && !(Number.isInteger(c.code) && c.code >= 0 && c.code <= m.code.max)) return `${m.code.name} goes from 0 to ${m.code.hex ? m.code.max.toString(16).toUpperCase() : m.code.max}.`;
  if (m.ids) {
    if (!(Number.isInteger(c.src) && c.src > 0 && c.src <= m.ids.src)) return `Enter your radio ID, 1 to ${m.ids.src}.`;
    const top = c.group ? m.ids.dst : m.ids.src;
    if (!(Number.isInteger(c.dst) && c.dst > 0 && c.dst <= top)) return `Enter the ${c.group ? 'talkgroup' : 'radio ID to call'}, 1 to ${top}.`;
  } else if (!/^[A-Z0-9/ -]{3,10}$/.test(c.call)) return 'This mode sends your callsign. Add it in Settings → Station.';
  return '';
}

/** The microphone's ring: samples waiting, and the next of them. */
export interface MicSource { available(): number; read(): number }
const TAPS = lowpassTaps(3500 / DV_RATE, 95), FRAME = 960;

export class DvPtt {
  private readonly t: DvTransmission; private hz: Float32Array; private on: Float32Array; private at = 0;
  private readonly hist = new Float32Array(TAPS.length); private hp = 0;
  private ended = false; private sent = 0; private wait = 3;
  private ph = 0; private sub = 0; private f0 = 0; private f1 = 0; private a0 = 0; private a1 = 0;
  /** [maxS]: the longest one press may talk. */
  constructor(mode: DvMode, c: CallSetup, private readonly mic: MicSource, private readonly maxS = 180) { this.t = new DvTransmission(mode, c); const s = this.t.start(); this.hz = s.hz; this.on = s.on; }
  /** The microphone's samples, down to 8 kHz. */
  private take(n: number): Float32Array {
    const o = new Float32Array(Math.floor(n / 6)), L = TAPS.length;
    for (let i = 0, k = 0; k < o.length; i++) {
      this.hist[this.hp] = this.mic.read(); this.hp = (this.hp + 1) % L;
      if (i % 6 === 5) { let s = 0; for (let j = 0; j < L; j++) s += TAPS[j] * this.hist[(this.hp + j) % L]; o[k++] = s; }
    }
    return o;
  }
  private add(s: { hz: Float32Array; on: Float32Array }): void { this.hz = s.hz; this.on = s.on; this.at = 0; }
  /** The button is up: what the microphone still holds is sent, then the call is closed. */
  release(drain = true): void {
    if (this.ended) return; this.ended = true;
    const left = drain ? Math.min(48_000, Math.max(0, this.mic.available())) : 0, a = this.t.speak(this.take(left - left % 6)), b = this.t.end(), rest = this.hz.length - this.at, n = rest + a.hz.length, hz = new Float32Array(n + b.hz.length), on = new Float32Array(n + b.hz.length);
    hz.set(this.hz.subarray(this.at)); hz.set(a.hz, rest); hz.set(b.hz, n); on.set(this.on.subarray(this.at)); on.set(a.on, rest); on.set(b.on, n); this.add({ hz, on });
  }
  /** The next 48 kHz sample's frequency and carrier; false when the transmission is over. */
  private next(): boolean {
    while (this.at >= this.hz.length) {
      if (this.ended) return false;
      if (this.sent > this.maxS * DV_RATE) { this.release(false); continue; }
      // a 20 ms frame of the microphone, or silence while it has fallen behind (and until it is a little ahead again)
      const have = this.mic.available(), ready = have >= this.wait * FRAME; this.wait = ready ? 1 : 3;
      this.add(this.t.speak(ready ? this.take(FRAME) : new Float32Array(160)));
    }
    this.f0 = this.f1; this.a0 = this.a1; this.f1 = this.hz[this.at]; this.a1 = this.on[this.at++]; this.sent++; return true;
  }
  /** Fills [buf] with IQ, the carrier [offsetHz] above the radio's own frequency; the bytes written, 0 at the end. */
  fill(buf: Int8Array, offsetHz: number, amp: number): number {
    const n = buf.length >> 1, UP = DV_IQ_RATE / DV_RATE, w = 2 * Math.PI / DV_IQ_RATE;
    for (let i = 0; i < n; i++) {
      if (this.sub === 0 && !this.next()) return 2 * i;
      const x = this.sub / UP; if (++this.sub === UP) this.sub = 0;
      this.ph += w * (offsetHz + this.f0 + (this.f1 - this.f0) * x); if (this.ph > Math.PI) this.ph -= 2 * Math.PI; else if (this.ph < -Math.PI) this.ph += 2 * Math.PI;
      const a = amp * (this.a0 + (this.a1 - this.a0) * x);
      buf[2 * i] = Math.round(a * Math.cos(this.ph)); buf[2 * i + 1] = Math.round(a * Math.sin(this.ph));
    }
    return 2 * n;
  }
}
