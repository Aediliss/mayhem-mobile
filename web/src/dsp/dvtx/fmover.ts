/**
 * FORK: what an FM over carries besides the microphone: at the start a 1750 Hz burst (it opens some repeaters), an
 * MDC-1200 radio ID and touch tones, at the end a roger beep (1200 then 900 Hz, 100 ms each). The over still ends when the
 * button comes up: only the beep, when it is on, comes after. Lengths as RadioFoundry has them (MIT, see the credits). No DOM.
 */
import { mdcPacket } from '../../tx-apps.js';
import { dtmf } from '../../tx-encoders.js';
import type { MicSource } from './ptt.js';

export interface FmTones { burst: boolean; roger: boolean; dtmf: string; /** Four hex digits, or ''. */ mdc: string }
export const FM_PLAIN: FmTones = { burst: false, roger: false, dtmf: '', mdc: '' };
export const cleanDtmf = (s: string) => s.toUpperCase().replace(/[^0-9A-D*#]/g, '').slice(0, 24);
export function loadFmTones(v: unknown): FmTones {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  return { burst: o.burst === true, roger: o.roger === true, dtmf: typeof o.dtmf === 'string' ? cleanDtmf(o.dtmf) : '', mdc: typeof o.mdc === 'string' && /^[0-9A-F]{1,4}$/i.test(o.mdc) ? o.mdc.toUpperCase() : '' };
}

const FS = 48_000, LEVEL = 0.3;
interface Part { n: number; at(i: number): number }
const tones = (s: number, ...hz: number[]): Part => ({ n: Math.round(s * FS), at: i => hz.reduce((a, f) => a + Math.sin(2 * Math.PI * f * i / FS), 0) * LEVEL / hz.length });
const quiet = (s: number): Part => ({ n: Math.round(s * FS), at: () => 0 });
/** MDC-1200 at 1200 bit/s: 1200 Hz where the bit stays as it was, 1800 Hz where it changes, the phase never breaking. */
function mdcPart(unit: number): Part {
  const bits = mdcPacket(0x01, 0x80, unit).flatMap(b => Array.from({ length: 8 }, (_, i) => (b >> (7 - i)) & 1)), w = new Float32Array(40 * bits.length); let ph = 0, was = 0;
  bits.forEach((b, k) => { const f = b === was ? 1200 : 1800; was = b; for (let i = 0; i < 40; i++) { w[40 * k + i] = LEVEL * Math.sin(ph); ph += 2 * Math.PI * f / FS; } });
  return { n: w.length, at: i => w[i] };
}

export class FmOver implements MicSource {
  private parts: Part[] = []; private i = 0; private over = false;
  constructor(private readonly mic: MicSource, private readonly t: FmTones) {
    if (t.burst) this.parts.push(tones(0.5, 1750), quiet(0.1));
    if (t.mdc) this.parts.push(quiet(0.05), mdcPart(parseInt(t.mdc, 16)), quiet(0.05));
    for (const d of t.dtmf) { const f = dtmf(d); if (f) this.parts.push(tones(0.1, ...f), quiet(0.1)); }
  }
  available(): number { return this.mic.available(); }
  /** The button is up: whatever was opening stops, and the beep follows if it is on. */
  release(): void { if (this.over) return; this.over = true; this.i = 0; this.parts = this.t.roger ? [tones(0.1, 1200), tones(0.1, 900)] : []; }
  /** Whether the over is finished. */
  done(): boolean { return this.over && !this.parts.length; }
  read(): number {
    const m = this.mic.read(), p = this.parts[0]; if (!p) return this.over ? 0 : m;
    const v = p.at(this.i); if (++this.i >= p.n) { this.parts.shift(); this.i = 0; }
    return v;
  }
}
