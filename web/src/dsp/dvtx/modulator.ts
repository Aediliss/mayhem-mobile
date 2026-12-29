/**
 * FORK: a digital voice transmission as a signal: each mode's symbols shaped by the filter its standard gives the
 * transmitter, as frequency against the carrier at 48 kHz, with how much carrier there is (none between a simplex DMR
 * radio's bursts). The modes a DM-32 sends with this firmware, for a radio that only makes plain FM of what it is given.
 */
import { AmbeEncoder, Codec2Encoder, DstarEncoder, ImbeEncoder, MicLevel, type VoiceEncoder } from './vocoder.js';
import { DmrFramer, DstarFramer, M17Framer, NxdnFramer, P25Framer, YsfFramer, type CallSetup, type Framer, type Levels, type Vocoder } from './frames.js';

export const DV_RATE = 48_000;
/** What a mode's numbers are called and how far they go. */
export interface DvCode { name: string; max: number; hex?: boolean; def: number }
export interface DvMode {
  id: string; name: string; note: string; vocoder: Vocoder;
  /** Symbols a second, and the outer symbols' distance from the carrier in Hz. */
  baud: number; dev: number; shape: 'c4fm' | 'rrc2' | 'rrc2s' | 'rrc5' | 'gauss';
  code: DvCode | null;
  /** Largest radio ID and talkgroup, or null where callsigns do the calling. */
  ids: { src: number; dst: number } | null;
  /** Encryption: the keyring's system, for the modes that have one here. */
  keys: 'P25' | 'DMR' | 'NXDN' | null;
  make: (c: CallSetup) => Framer;
}
export const DV_MODES: DvMode[] = [
  { id: 'p25', name: 'P25', note: 'Phase 1, 12.5 kHz', vocoder: 'imbe', baud: 4800, dev: 1800, shape: 'c4fm', code: { name: 'NAC', max: 0xfff, hex: true, def: 0x293 }, ids: { src: 0xffffff, dst: 0xffff }, keys: 'P25', make: c => new P25Framer(c) },
  { id: 'dmr', name: 'DMR', note: 'simplex, 12.5 kHz', vocoder: 'ambe2', baud: 4800, dev: 1944, shape: 'rrc2', code: { name: 'Color code', max: 15, def: 1 }, ids: { src: 0xffffff, dst: 0xffffff }, keys: 'DMR', make: c => new DmrFramer(c) },
  { id: 'nxdn48', name: 'NXDN48', note: '6.25 kHz', vocoder: 'ambe2', baud: 2400, dev: 1050, shape: 'rrc2s', code: { name: 'RAN', max: 63, def: 1 }, ids: { src: 0xffff, dst: 0xffff }, keys: 'NXDN', make: c => new NxdnFramer(c, false) },
  { id: 'nxdn96', name: 'NXDN96', note: '12.5 kHz', vocoder: 'ambe2', baud: 4800, dev: 2400, shape: 'rrc2s', code: { name: 'RAN', max: 63, def: 1 }, ids: { src: 0xffff, dst: 0xffff }, keys: 'NXDN', make: c => new NxdnFramer(c, true) },
  { id: 'ysf-dn', name: 'Fusion DN', note: 'voice and data, V/D mode 2', vocoder: 'ambe2', baud: 4800, dev: 2700, shape: 'rrc2', code: { name: 'DG-ID', max: 99, def: 0 }, ids: null, keys: null, make: c => new YsfFramer(c, 'dn') },
  { id: 'ysf-vd1', name: 'Fusion V/D 1', note: 'voice and data, V/D mode 1', vocoder: 'ambe2', baud: 4800, dev: 2700, shape: 'rrc2', code: { name: 'DG-ID', max: 99, def: 0 }, ids: null, keys: null, make: c => new YsfFramer(c, 'vd1') },
  { id: 'ysf-vw', name: 'Fusion VW', note: 'full rate voice', vocoder: 'imbe', baud: 4800, dev: 2700, shape: 'rrc2', code: { name: 'DG-ID', max: 99, def: 0 }, ids: null, keys: null, make: c => new YsfFramer(c, 'vw') },
  { id: 'm17', name: 'M17', note: 'Codec 2 3200', vocoder: 'codec2', baud: 4800, dev: 2400, shape: 'rrc5', code: { name: 'CAN', max: 15, def: 0 }, ids: null, keys: null, make: c => new M17Framer(c) },
  { id: 'dstar', name: 'D-STAR', note: 'DV', vocoder: 'dstar', baud: 4800, dev: 1200, shape: 'gauss', code: null, ids: null, keys: null, make: c => new DstarFramer(c) },
];
export const dvMode = (id: string) => DV_MODES.find(m => m.id === id);

const SPAN = 8;
/** A symbol's pulse, [sps] samples a symbol, 8 symbols each side: a row of equal symbols comes out at their level. */
function pulse(shape: DvMode['shape'], sps: number): Float64Array {
  const half = SPAN * sps, h = new Float64Array(2 * half + 1), F = 400, si = (x: number) => x ? Math.sin(Math.PI * x) / (Math.PI * x) : 1;
  const H = (f: number): number => {     // f in cycles a symbol
    if (shape === 'gauss') return Math.exp(-(f * f) * Math.LN2 / (2 * 0.25)) * si(f);
    const a = shape === 'rrc5' ? 0.5 : 0.2, lo = (1 - a) / 2, hi = (1 + a) / 2, rc = f <= lo ? 1 : f >= hi ? 0 : 0.5 + 0.5 * Math.cos(Math.PI * (f - lo) / a);
    return shape === 'c4fm' ? rc / si(f) : Math.sqrt(rc) * (shape === 'rrc2s' ? si(f) : 1);
  };
  const top = shape === 'gauss' ? 3 : 1;
  for (let i = -half; i <= half; i++) {
    let s = 0.5 * H(0); for (let k = 1; k <= F * top; k++) s += H(k / F) * Math.cos(2 * Math.PI * k * i / (F * sps));
    h[i + half] = 2 * s / F * (0.54 + 0.46 * Math.cos(Math.PI * i / half));
  }
  const sum = h.reduce((a, b) => a + b, 0); return h.map(v => v * sps / sum);
}

/** Symbols in, frequency (Hz) and carrier (0 to 1) at 48 kHz out, [delay] symbols behind. */
export class DvModulator {
  private readonly h: Float64Array; private readonly sps: number; private q: number[]; readonly delay = SPAN;
  constructor(private readonly m: DvMode) { this.sps = DV_RATE / m.baud; this.h = pulse(m.shape, this.sps); this.q = new Array<number>(2 * SPAN).fill(NaN); }
  push(l: Levels): { hz: Float32Array; on: Float32Array } {
    const q = [...this.q, ...l], n = l.length, S = this.sps, hz = new Float32Array(n * S), on = new Float32Array(n * S), up = (i: number) => Number(!Number.isNaN(q[i] ?? NaN));
    for (let k = 0; k < n; k++) {
      // the carrier is up from three symbols before a burst to three after it, turned on and off over one symbol
      const c = SPAN + k, near = (at: number) => { for (let i = at - 3; i <= at + 3; i++) if (up(i)) return 1; return 0; }, a = near(c), b = near(c + 1);
      for (let i = 0; i < S; i++) {
        let s = 0; for (let j = 0; j < 2 * SPAN; j++) { const v = q[k + 1 + j]; if (v === v) s += v * this.h[SPAN * S + i + (SPAN - 1 - j) * S]; }
        hz[k * S + i] = s * this.m.dev / 3;
        on[k * S + i] = a === b ? a : a + (b - a) * (0.5 - 0.5 * Math.cos(Math.PI * i / S));
      }
    }
    this.q = q.slice(n); return { hz, on };
  }
}
const encoder = (v: Vocoder): VoiceEncoder => v === 'imbe' ? new ImbeEncoder() : v === 'ambe2' ? new AmbeEncoder() : v === 'dstar' ? new DstarEncoder() : new Codec2Encoder();

/** One transmission: 8 kHz speech in, the signal out. */
export class DvTransmission {
  private readonly f: Framer; private readonly mod: DvModulator; private readonly enc: VoiceEncoder; private readonly mic = new MicLevel();
  private pcm = new Float32Array(160); private n = 0; private held: Uint8Array[] = []; private done = false;
  constructor(readonly mode: DvMode, c: CallSetup) { this.f = mode.make(c); this.mod = new DvModulator(mode); this.enc = encoder(mode.vocoder); }
  start(): { hz: Float32Array; on: Float32Array } { return this.mod.push(this.f.start()); }
  /** Seconds of signal one block of voice makes. */
  get blockS(): number { return this.f.per * 0.02; }
  /** Speech at 8 kHz, as much as there is; whatever whole blocks it completes come back as signal. */
  speak(x: ArrayLike<number>): { hz: Float32Array; on: Float32Array } {
    const l: Levels = [];
    for (let i = 0; i < x.length && !this.done; i++) {
      this.pcm[this.n++] = x[i]; if (this.n < 160) continue;
      this.n = 0; this.held.push(this.enc.push(this.mic.push(this.pcm)));
      if (this.held.length === this.f.per) { l.push(...this.f.voice(this.held)); this.held = []; }
    }
    return this.mod.push(l);
  }
  /** Released: a block already begun is filled with silence, then the call's end, then the last of the signal. */
  end(): { hz: Float32Array; on: Float32Array } {
    if (this.done) return { hz: new Float32Array(0), on: new Float32Array(0) };
    const l: Levels = [], quiet = new Float32Array(160);
    if (this.held.length || this.n) { this.n = 0; while (this.held.length < this.f.per) this.held.push(this.enc.push(quiet)); l.push(...this.f.voice(this.held)); }
    this.done = true; this.held = [];
    return this.mod.push([...l, ...this.f.end(), ...new Array<number>(2 * SPAN).fill(NaN)]);
  }
}
