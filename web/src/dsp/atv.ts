/**
 * FORK: analog broadcast TV (the picture, black and white), receive only. Broadcast analog TV amplitude-modulates the
 * composite video onto the vision carrier, vestigial sideband, negative modulation (the sync tip is peak carrier, white
 * the least): NTSC-M in 6 MHz channels, PAL-B/G in 7 / 8 MHz ones, the vision carrier 1.25 MHz above the channel's lower
 * edge. Here the vision carrier is mixed to 0 Hz, the envelope taken (a moving average over 0.25 µs keeps the video
 * under about 4 MHz and puts its first null on the sound carrier's beat) and handed to the FPV app's video code
 * (fpv.ts: lookForVideo finds the standard and the sync's polarity, buildField draws a field). Channel plans are facts
 * (FCC 47 CFR 73.603; ITU-R / CEPT band plans). Most countries have switched analog TV off; low-power stations, some
 * countries, CCTV modulators and old games consoles still send it.
 */
import { buildField, lookForVideo, type FpvLook } from './fpv.js';
import type { Emit, IqProcessor } from './core.js';

/** Vision carriers (Hz) by channel: US NTSC 2-36, Europe PAL E2-E12 and 21-69. */
export function atvChannels(region: 'US' | 'EU'): { name: string; hz: number }[] {
  const out: { name: string; hz: number }[] = [];
  if (region === 'US') {
    [55.25, 61.25, 67.25, 77.25, 83.25].forEach((f, i) => out.push({ name: `${i + 2}`, hz: f * 1e6 }));
    for (let c = 7; c <= 13; c++) out.push({ name: `${c}`, hz: (175.25 + 6 * (c - 7)) * 1e6 });
    for (let c = 14; c <= 36; c++) out.push({ name: `${c}`, hz: (471.25 + 6 * (c - 14)) * 1e6 });
  } else {
    [48.25, 55.25, 62.25].forEach((f, i) => out.push({ name: `E${i + 2}`, hz: f * 1e6 }));
    for (let c = 5; c <= 12; c++) out.push({ name: `E${c}`, hz: (175.25 + 7 * (c - 5)) * 1e6 });
    for (let c = 21; c <= 69; c++) out.push({ name: `${c}`, hz: (471.25 + 8 * (c - 21)) * 1e6 });
  }
  return out;
}

/** Complex baseband (interleaved) → the envelope of the carrier at [offsetHz], low-passed to the video's bandwidth. */
export function envelope(x: Float32Array, fs: number, offsetHz: number): Float32Array {
  const n = x.length >> 1, w = Math.max(1, Math.round(0.25e-6 * fs)), out = new Float32Array(n);
  const dw = -2 * Math.PI * offsetHz / fs; let cr = 1, ci = 0; const dr = Math.cos(dw), di = Math.sin(dw);
  let ar = 0, ai = 0; const br = new Float32Array(w), bi = new Float32Array(w);
  for (let k = 0; k < n; k++) {
    const r = x[2 * k] * cr - x[2 * k + 1] * ci, q = x[2 * k] * ci + x[2 * k + 1] * cr;
    const nr = cr * dr - ci * di; ci = cr * di + ci * dr; cr = nr;
    if ((k & 4095) === 0) { const g = 1.5 - (cr * cr + ci * ci) / 2; cr *= g; ci *= g; }
    ar += r - br[k % w]; ai += q - bi[k % w]; br[k % w] = r; bi[k % w] = q;
    out[k] = Math.hypot(ar, ai) / w;
  }
  return out;
}

/**
 * The Analog TV app's processor: about every 250 ms, 40 ms (two fields) of the channel; the vision carrier [offsetHz]
 * from the tuned centre. Each look: power, video or not and its standard; with video, a field to draw.
 */
export class AtvProcessor implements IqProcessor {
  offsetHz = -2e6;
  private ch = ''; private skip = 0; private gap = 0; private buf = new Float32Array(0); private len = 0; private rate = 20e6;
  constructor(private readonly emit: Emit) {}
  tune(ch: string, offsetHz: number): void { this.ch = ch; this.offsetHz = offsetHz; this.skip = Math.round(0.05 * this.rate); this.len = 0; this.gap = 0; }
  reset(rate: number): void { this.rate = rate; this.len = 0; this.gap = 0; this.skip = Math.round(0.05 * rate); }
  onIq(iq: Int8Array, rate: number): void {
    if (rate !== this.rate) this.reset(rate);
    const need = Math.round(0.04 * rate);
    if (this.buf.length !== 2 * need) this.buf = new Float32Array(2 * need);
    let i = 0; const n = iq.length >> 1;
    if (this.skip > 0) { const d = Math.min(this.skip, n); this.skip -= d; i = d; }
    for (; i < n; i++) {
      if (this.gap > 0) { this.gap--; continue; }
      this.buf[2 * this.len] = iq[2 * i] / 128; this.buf[2 * this.len + 1] = iq[2 * i + 1] / 128; this.len++;
      if (this.len === need) { this.look(rate); this.len = 0; this.gap = Math.round(0.21 * rate); }
    }
  }
  /** One look at [x] (complex at fs): exported for tests. */
  look(fs: number, x = this.buf): FpvLook {
    let p = 0; for (let i = 0; i < x.length; i++) p += x[i] * x[i];
    const powerDb = Math.round(10 * Math.log10(p / (x.length / 2) + 1e-12) * 10) / 10;
    const v = envelope(x, fs, this.offsetHz), look = lookForVideo(v, fs);
    this.emit({ type: 'atvLook', ch: this.ch, powerDb, ...look });
    if (look.standard) {
      const f = buildField(v, fs, look, 360);
      if (f) this.emit({ type: 'atvField', ch: this.ch, width: f.width, lines: f.lines, pixels: f.pixels, standard: look.standard }, [f.pixels.buffer]);
    }
    return look;
  }
}

/** Test signal: composite video (sync −0.4, blanking 0, bars to white 0.7, as fpv.ts's compositeFm) amplitude-modulated
 *  negatively onto a carrier at [offsetHz]: carrier 1 at the sync tip, 0.75 at blanking, 0.125 at white. */
export function compositeAm(std: 'NTSC' | 'PAL', fs: number, seconds: number, offsetHz: number, bars = 8): Float32Array {
  const line = std === 'NTSC' ? 63.556e-6 : 64e-6, fieldLines = std === 'NTSC' ? 262.5 : 312.5, P = line * fs, n = Math.round(seconds * fs), out = new Float32Array(2 * n);
  for (let i = 0; i < n; i++) {
    const ln = Math.floor(i / P), t = (i - ln * P) / fs, inField = ln % Math.round(fieldLines);
    let level: number;
    if (inField < 3) level = t < 27e-6 ? -0.4 : 0;
    else if (t < 4.7e-6) level = -0.4;
    else if (t < 10.9e-6 || t > 10.9e-6 + 52.6e-6) level = 0;
    else level = Math.floor((t - 10.9e-6) / 52.6e-6 * bars) / (bars - 1) * 0.7;
    const amp = level < 0 ? 1 : 0.75 - (level / 0.7) * 0.625, ph = 2 * Math.PI * offsetHz * i / fs;   // sync → 1, white → 0.125
    out[2 * i] = amp * Math.cos(ph); out[2 * i + 1] = amp * Math.sin(ph);
  }
  return out;
}
