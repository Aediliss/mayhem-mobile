/**
 * FORK: push to talk in a digital voice mode: what has to be right before anything is sent, and the stream the radio
 * takes: the microphone at 48 kHz in, 8-bit IQ at 1.92 Msps out. The app's safety
 * prompt and the hold-to-talk rule stand in front of this as they do for FM; nothing here goes around them.
 */
import { lowpassTaps } from '../ham/filters.js';
import { DV_RATE, DvTransmission, type DvMode } from './modulator.js';
import type { CallSetup } from './frames.js';

export const DV_IQ_RATE = 1_920_000;
/** Why this can't be sent as it stands, in words for the person about to talk, or ''. */
export function dvProblem(m: DvMode, c: CallSetup): string {
  const k = c.cipher;
  if (k && !m.keys) return `${m.name} is never sent encrypted from here.`;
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

/** A signal at 48 kHz (frequency and carrier) turned into the radio's IQ. */
export abstract class IqOut {
  private ph = 0; private sub = 0; private f0 = 0; private f1 = 0; private a0 = 0; private a1 = 0;
  /** The next 48 kHz sample's frequency (Hz) and carrier (0 to 1), given to [set]; false when the transmission is over. */
  protected abstract next(): boolean;
  protected set(hz: number, on: number): void { this.f0 = this.f1; this.a0 = this.a1; this.f1 = hz; this.a1 = on; }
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

export class DvPtt extends IqOut {
  private readonly t: DvTransmission; private hz: Float32Array; private on: Float32Array; private at = 0;
  private readonly hist = new Float32Array(TAPS.length); private hp = 0;
  private ended = false; private sent = 0; private wait = 3;
  /** [maxS]: the longest one press may talk. */
  constructor(mode: DvMode, c: CallSetup, private readonly mic: MicSource, private readonly maxS = 180) { super(); this.t = new DvTransmission(mode, c); const s = this.t.start(); this.hz = s.hz; this.on = s.on; }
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
  protected next(): boolean {
    while (this.at >= this.hz.length) {
      if (this.ended) return false;
      if (this.sent > this.maxS * DV_RATE) { this.release(false); continue; }
      // a 20 ms frame of the microphone, or silence while it has fallen behind (and until it is a little ahead again)
      const have = this.mic.available(), ready = have >= this.wait * FRAME; this.wait = ready ? 1 : 3;
      this.add(this.t.speak(ready ? this.take(FRAME) : new Float32Array(160)));
    }
    this.set(this.hz[this.at], this.on[this.at++]); this.sent++; return true;
  }
}
