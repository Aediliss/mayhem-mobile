/**
 * FORK: FM SCA (Subsidiary Communications Authorization) subcarriers, receive only: the background-music, reading-
 * service and foreign-language audio some broadcast FM stations carry above the stereo and RDS signals, on 67 kHz or
 * 92 kHz of the composite, each itself frequency modulated (about ±6 kHz, 150 µs de-emphasis is usual). Facts from
 * the FCC rules (47 CFR 73.319: subcarriers between 53 and 99 kHz) and the common practice. Our own code.
 * Each composite sample (the main FM discriminator at the wide intermediate rate) is mixed down from the subcarrier,
 * box-averaged to about 125 kHz, low-passed by a 95-tap windowed sinc (6.5 kHz) evaluated every second sample (about
 * 62 kHz: the boxcar alone would fold the main audio into the band), FM-discriminated and de-emphasised.
 * Presence: the subcarrier band's power against a band 13 kHz above it.
 */
const TAPS = 95, CUT = 6500, TARGET = 125_000;

function lowpass(rate: number): Float32Array {
  const h = new Float32Array(TAPS), fc = CUT / rate, m = (TAPS - 1) / 2; let s = 0;
  for (let i = 0; i < TAPS; i++) { const x = i - m, w = 0.42 - 0.5 * Math.cos(2 * Math.PI * i / (TAPS - 1)) + 0.08 * Math.cos(4 * Math.PI * i / (TAPS - 1)); h[i] = (x === 0 ? 2 * fc : Math.sin(2 * Math.PI * fc * x) / (Math.PI * x)) * w; s += h[i]; }
  for (let i = 0; i < TAPS; i++) h[i] /= s;
  return h;
}

/** One subcarrier band: mixer, boxcar, FIR; the newest filtered sample in [re], [im] after each [push] that makes one. */
class Band {
  re = 0; im = 0; pow = 0;
  private ph = 0; private w = 0; private n = 0; private ar = 0; private ai = 0; private odd = false;
  private readonly hr = new Float32Array(TAPS); private readonly hi = new Float32Array(TAPS); private pos = 0;
  constructor(private readonly h: Float32Array, private readonly d: number) {}
  tune(hz: number, rate: number): void { this.w = 2 * Math.PI * hz / rate; this.ph = 0; this.n = 0; this.ar = this.ai = 0; this.hr.fill(0); this.hi.fill(0); this.pow = 0; }
  /** True when a filtered sample is ready. */
  push(s: number): boolean {
    this.ar += s * Math.cos(this.ph); this.ai -= s * Math.sin(this.ph);
    this.ph += this.w; if (this.ph > 2 * Math.PI) this.ph -= 2 * Math.PI;
    if (++this.n < this.d) return false;
    this.hr[this.pos] = this.ar / this.d; this.hi[this.pos] = this.ai / this.d; this.ar = this.ai = 0; this.n = 0;
    if (!this.odd) { this.pos = (this.pos + 1) % TAPS; this.odd = true; return false; }
    this.odd = false;
    let r = 0, i = 0;
    for (let k = 0, j = this.pos; k < TAPS; k++, j = j === 0 ? TAPS - 1 : j - 1) { r += this.h[k] * this.hr[j]; i += this.h[k] * this.hi[j]; }
    this.pos = (this.pos + 1) % TAPS;
    this.re = r; this.im = i; this.pow += 0.001 * (r * r + i * i - this.pow);
    return true;
  }
}

export class ScaDemod {
  /** The newest audio sample (about ±1 at ±6 kHz deviation). */
  audio = 0;
  /** The subcarrier band against the band above it (dB). */
  get snrDb(): number { return 10 * Math.log10((this.main?.pow ?? 0) / ((this.ref?.pow ?? 0) || 1e-30) + 1e-12); }
  hz = 67_000;
  private main: Band | null = null; private ref: Band | null = null;
  private rate = 0; private pr = 0; private pi = 0; private de = 0; private dc = 0; private a = 0; private k = 0;
  setup(rate: number, hz: number): void {
    this.rate = rate; this.hz = hz;
    const d = Math.max(1, Math.round(rate / TARGET)), r = rate / d, h = lowpass(r);
    this.main = new Band(h, d); this.ref = new Band(h, d); this.main.tune(hz, rate); this.ref.tune(hz + 13_000, rate);
    this.a = 1 - Math.exp(-1 / (r / 2 * 150e-6)); this.k = r / 2 / (2 * Math.PI * 6000);
    this.pr = this.pi = this.de = this.dc = 0; this.audio = 0;
  }
  get ready(): boolean { return this.rate > 0; }
  /** One composite sample (rad / sample at the rate given to setup). */
  push(s: number): void {
    const m = this.main!; this.ref!.push(s);
    if (!m.push(s)) return;
    const d = Math.atan2(m.im * this.pr - m.re * this.pi, m.re * this.pr + m.im * this.pi); this.pr = m.re; this.pi = m.im;
    this.de += this.a * (d * this.k - this.de);
    this.dc += 0.0005 * (this.de - this.dc);
    this.audio = this.de - this.dc;
  }
}
