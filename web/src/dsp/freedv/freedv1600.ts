/*
 * FreeDV 1600: the FDMDV modem's two 32-bit frames make one 40 ms Codec 2 1300 frame (52 bits), its first 12
 * excitation bits (voicing, the top of Wo, the top of the energy) under a (23,12) Golay code whose 11 parity bits
 * follow the codec bits, and one spare bit. The third voicing bit carries the text channel in PSK31 varicode and is
 * rebuilt from its neighbours before the codec sees the frame.
 *
 * Ported from Codec 2 by David Rowe (github.com/drowe67/codec2, commit 310777b): freedv_1600.c
 * (freedv_comptx_fdmdv_1600, freedv_comprx_fdmdv_1600), codec2.c (codec2_get_spare_bit_index,
 * codec2_rebuild_spare_bit), varicode.c (decode_one_bit, code 1). Copyright (C) 2012-2014 David Rowe.
 *
 * This file is free software; you can redistribute it and/or modify it under the terms of the GNU Lesser General
 * Public License version 2.1, as published by the Free Software Foundation. It is distributed WITHOUT ANY WARRANTY;
 * see the GNU Lesser General Public License for more details (http://www.gnu.org/licenses/). No DOM.
 */
import { Fdmdv, FDMDV_NOM } from './fdmdv.js';
import { Codec2Decoder } from '../hamid/codec2.js';
import { golayDecode23, golaySyndrome } from '../ham/horus.js';
import { VARICODE } from '../ham/varicode.js';
import { SincResampler } from '../audiorate.js';
import type { DigitalDecoder } from '../ham/digital.js';

export const C2_1300_BITS = 52;
const SPARE = 2;
const golayEncode = (d: number) => (d << 11) | golaySyndrome(d << 11);

/** The 12 protected bits of a codec frame (0..7 and 11..14), MSB first. */
function protectedData(bits: ArrayLike<number>): number {
  let d = 0;
  for (let i = 0; i < 8; i++) d = (d << 1) | (bits[i] & 1);
  for (let i = 11; i < 15; i++) d = (d << 1) | (bits[i] & 1);
  return d;
}

/** One codec frame (52 bits, one per entry) → the 64 bits of the two modem frames. */
export function frame1600(codec: ArrayLike<number>): number[] {
  const out = Array.from({ length: 64 }, (_, i) => i < C2_1300_BITS ? codec[i] & 1 : 0);
  const cw = golayEncode(protectedData(codec));
  for (let j = 0; j < 11; j++) out[C2_1300_BITS + j] = (cw >> (10 - j)) & 1;
  return out;
}

/** The 64 received bits → the corrected 52 codec bits (spare bit as received) and the Golay errors corrected. */
export function deframe1600(rx: ArrayLike<number>): { bits: number[]; errors: number } {
  let rc = protectedData(rx);
  for (let i = C2_1300_BITS; i < C2_1300_BITS + 11; i++) rc = (rc << 1) | (rx[i] & 1);
  const data = golayDecode23(rc), cw = golayEncode(data);
  let errors = 0; for (let x = (rc ^ cw) >>> 0; x; x &= x - 1) errors++;
  const bits = Array.from({ length: C2_1300_BITS }, (_, i) => rx[i] & 1);
  for (let i = 0; i < 8; i++) bits[i] = (data >> (11 - i)) & 1;
  for (let i = 8, j = 11; i < 12; i++, j++) bits[j] = (data >> (11 - i)) & 1;
  return { bits, errors };
}

/** varicode.c decode_one_bit (PSK31 table): a character ends at two zeros. */
export class VaricodeRx {
  private s = ''; private started = false;
  push(bit: number): string | null {
    if (!this.started) { if (!bit) return null; this.started = true; }
    this.s += bit ? '1' : '0';
    if (this.s.endsWith('00')) {
      const code = this.s.slice(0, -2); this.s = ''; this.started = false;
      const c = VARICODE.indexOf(code);
      return c >= 0 ? String.fromCharCode(c) : null;
    }
    if (this.s.length > 16) { this.s = ''; this.started = false; }
    return null;
  }
  reset(): void { this.s = ''; this.started = false; }
}
/** The varicode bits for [text] (each code then its two zeros). */
export function varicodeBits(text: string): number[] {
  const out: number[] = [];
  for (const ch of text) { const c = ch.charCodeAt(0); if (c < 128) for (const b of VARICODE[c] + '00') out.push(b === '1' ? 1 : 0); }
  return out;
}

/** Pack 52 bits (one per entry) MSB first into the 7 bytes Codec2Decoder reads. */
export function packBits(bits: ArrayLike<number>): Uint8Array {
  const out = new Uint8Array(Math.ceil(bits.length / 8));
  for (let i = 0; i < bits.length; i++) if (bits[i]) out[i >> 3] |= 0x80 >> (i & 7);
  return out;
}

/** The receive chain at 8 kHz: modem → framing → text bits and codec frames. */
export class FreeDv1600Rx {
  readonly modem = new Fdmdv(16);
  private nin = FDMDV_NOM;
  private buf: number[] = [];
  private evenFrame = 0;
  private readonly half: number[] = new Array(32).fill(0);
  readonly vari = new VaricodeRx();
  /** Codec frames passed, Golay bits corrected. */
  frames = 0; golayErrors = 0;
  onCodec: (bits: number[]) => void = () => undefined;
  onChar: (c: string) => void = () => undefined;
  get sync(): boolean { return this.modem.sync === 1; }
  reset(): void { Object.assign(this, { buf: [], nin: FDMDV_NOM, evenFrame: 0, frames: 0, golayErrors: 0 }); this.vari.reset(); (this as { modem: Fdmdv }).modem = new Fdmdv(16); }
  /** Real samples at 8 kHz in modem units (the transmitter's real part before FDMDV_SCALE). */
  push(x: ArrayLike<number>, n: number): void {
    for (let i = 0; i < n; i++) this.buf.push(x[i]);
    while (this.buf.length >= this.nin) {
      const rx = this.buf.splice(0, this.nin).map((v): [number, number] => [v, 0]);
      const r = this.modem.demod(rx, this.nin);
      this.nin = r.nin;
      if (r.reliableSync) this.evenFrame = 1;
      if (!this.modem.sync) continue;
      if (!this.evenFrame) for (let i = 0; i < 32; i++) this.half[i] = r.bits[i];
      else {
        const { bits, errors } = deframe1600([...this.half, ...r.bits]);
        this.frames++; this.golayErrors += errors;
        const ch = this.modem.locked ? this.vari.push(bits[SPARE]) : null;
        if (ch !== null) this.onChar(ch);
        bits[SPARE] = bits[1] || bits[3] ? 1 : 0;   // codec2_rebuild_spare_bit
        this.onCodec(bits);
      }
      this.evenFrame = this.evenFrame ? 0 : 1;
    }
  }
}

/** The transmit side (tests only): 52-bit codec frames and text → real audio at 8 kHz in modem units. */
export class FreeDv1600Tx {
  readonly modem = new Fdmdv(16);
  private text: number[] = [];
  private ph = 0;
  /** [offsetHz]: the whole signal moved by this much (a mistuned receiver). */
  constructor(private readonly offsetHz = 0) {}
  say(s: string): void { this.text.push(...varicodeBits(s)); }
  frame(codec: ArrayLike<number>): Float32Array {
    const c = Array.from(codec);
    if (this.text.length) c[SPARE] = this.text.shift()!;
    const bits = frame1600(c), out = new Float32Array(2 * FDMDV_NOM);
    const a = this.modem.mod(bits.slice(0, 32)).out, b = this.modem.mod(bits.slice(32)).out;
    const w = 2 * Math.PI * this.offsetHz / 8000;
    [...a, ...b].forEach((v, i) => { out[i] = v[0] * Math.cos(this.ph) - v[1] * Math.sin(this.ph); this.ph += w; });
    this.ph %= 2 * Math.PI;
    return out;
  }
}

/**
 * The DIGITAL mode FREEDV: the HAM receiver's USB audio (48 kHz) down to 8 kHz, a slow AGC to the modem's level,
 * the receive chain, Codec 2 1300 speech back up to 48 kHz through [onAudio] while the modem holds sync. Text goes
 * out a line at a time (or after a pause); sync and SNR changes as status lines.
 */
export class FreeDvDecoder implements DigitalDecoder {
  readonly name = 'FREEDV';
  confidence = 0;
  onText: (text: string, meta?: string) => void = () => undefined;
  onAudio: (pcm48k: Float32Array) => void = () => undefined;
  /** 0..1 gain on the speech. */
  volume = 1;
  private readonly rx = new FreeDv1600Rx();
  private readonly c2 = new Codec2Decoder(1300);
  private readonly down = new SincResampler(48_000, 8_000);
  private readonly up = new SincResampler(8_000, 48_000);
  private d8 = new Float32Array(0); private u48 = new Float32Array(2048);
  private pow = 0;
  private line = ''; private lineAt = 0; private now = 0; private wasSync = false;
  /** The modem's natural RMS (real part, unscaled). */
  private static readonly LEVEL = 0.5;
  constructor() {
    this.rx.onChar = c => {
      if (c === '\r' || c === '\n') { this.flush(); return; }
      if (c >= ' ') { this.line += c; this.lineAt = this.now; if (this.line.length >= 64) this.flush(); }
    };
    this.rx.onCodec = bits => {
      if (!this.sync) return;   // the modem's first-look sync (freq_state 1) comes and goes on noise
      const pcm = this.c2.decode(packBits(bits)), f = new Float32Array(pcm.length);
      for (let i = 0; i < pcm.length; i++) f[i] = pcm[i] / 32768 * this.volume;
      const n = this.up.process(f, f.length, this.u48);
      if (n) this.onAudio(this.u48.slice(0, n));
    };
  }
  get sync(): boolean { return this.rx.modem.locked; }
  get snrDb(): number { return this.rx.modem.snrDb(); }
  get frames(): number { return this.rx.frames; }
  private flush(): void { if (this.line.trim()) this.onText(`${this.line}\n`, 'TEXT'); this.line = ''; }
  reset(): void { this.rx.reset(); this.c2.reset(); this.down.reset(); this.up.reset(); this.pow = 0; this.line = ''; this.confidence = 0; this.wasSync = false; }
  push(audio: Float32Array, n: number): void {
    if (this.d8.length < n) this.d8 = new Float32Array(n);
    const m = this.down.process(audio, n, this.d8);
    for (let i = 0; i < m; i++) {
      const x = this.d8[i];
      this.pow += 0.0005 * (x * x - this.pow);
      this.d8[i] = x * FreeDvDecoder.LEVEL / Math.sqrt(this.pow + 1e-12);
    }
    this.now += m;
    this.rx.push(this.d8, m);
    const s = this.sync, snr = this.snrDb;
    this.confidence = s ? Math.max(0.4, Math.min(1, (snr + 2) / 12)) : 0;
    if (s !== this.wasSync) { this.wasSync = s; this.onText(s ? `[FreeDV 1600 sync · SNR ${snr.toFixed(1)} dB]\n` : '[FreeDV sync lost]\n', 'STATUS'); }
    if (this.line && this.now - this.lineAt > 8000 * 3) this.flush();
  }
}
