/**
 * FORK: stereo for broadcast FM, on the discriminator's composite signal: L+R up to 15 kHz, a 19 kHz pilot, L-R on a
 * suppressed carrier at 38 kHz (ITU-R BS.450, the pilot-tone system). A phase-locked loop follows the pilot and twice its
 * phase brings L-R down; both then go through the same low-pass, which also keeps the pilot out of the sound.
 *
 * L-R rides where FM's noise is strongest, so a weak station hisses far sooner in stereo than in mono. The pilot's own
 * strength over the noise beside it says how much of L-R to let through: all, some, or none.
 */
const PILOT = 19_000, FLAT = 15_000;

export class FmStereo {
  /** 0 mono .. 1 full stereo, as the pilot allows. */
  blend = 0;
  /** The pilot over the noise in 100 Hz beside it, dB. */
  pilotDb = 0;
  private fs = 0;
  private taps = new Float32Array(1); private m = new Float32Array(2); private d = new Float32Array(2); private at = 0;
  private th = 0; private w = 0; private w0 = 0; private wMax = 0; private kp = 0; private ki = 0; private a = 0; private slow = 0;
  private i1 = 0; private i2 = 0; private q1 = 0; private q2 = 0; private qq = 0; private ii = 0; private side = 1; private n = 0; private age = 0;

  reset(): void { this.fs = 0; this.blend = 0; this.pilotDb = 0; }
  private setup(fs: number): void {
    this.fs = fs; this.blend = 0; this.pilotDb = 0; this.at = 0; this.th = 0; this.n = 0;
    this.i1 = this.i2 = this.q1 = this.q2 = this.ii = this.qq = 0; this.age = 0;
    this.w = this.w0 = 2 * Math.PI * PILOT / fs; this.wMax = 2 * Math.PI * 10 / fs;
    this.kp = 50 / fs; this.ki = this.kp * this.kp / 4;
    this.a = 2 * Math.PI * 100 / fs; this.slow = 1 / (0.2 * fs);
    // the average that brought the signal down to this rate takes a little off the top of the composite: put back at 38 kHz
    const x = Math.PI * 2 * PILOT / fs; this.side = 2 * x / Math.sin(x);
    // 15 kHz flat, the pilot 40 dB down and more
    const n = Math.round(fs / 240_000 * 170) | 1, mid = (n - 1) / 2, fc = (FLAT + 2_000) / fs; let sum = 0;
    this.taps = Float32Array.from({ length: n }, (_, k) => { const t = k - mid, v = (t === 0 ? 2 * fc : Math.sin(2 * Math.PI * fc * t) / (Math.PI * t)) * (0.54 - 0.46 * Math.cos(2 * Math.PI * k / (n - 1))); sum += v; return v; });
    for (let k = 0; k < n; k++) this.taps[k] /= sum;
    this.m = new Float32Array(2 * n); this.d = new Float32Array(2 * n);
  }

  /** One composite sample at `fs`. */
  push(s: number, fs: number): void {
    if (fs !== this.fs) this.setup(fs);
    const c = Math.cos(this.th), z = Math.sin(this.th), n = this.taps.length, p = this.at, d = s * 2 * z * c * this.side;
    this.m[p] = this.m[p + n] = s; this.d[p] = this.d[p + n] = d; this.at = p + 1 === n ? 0 : p + 1;
    const a = this.a;
    this.i1 += a * (s * z - this.i1); this.i2 += a * (this.i1 - this.i2);
    this.q1 += a * (s * c - this.q1); this.q2 += a * (this.q1 - this.q2);
    const e = Math.max(-1, Math.min(1, this.q2 / (Math.abs(this.i2) + Math.abs(this.q2) + 1e-9)));
    this.w += this.ki * e; if (this.w > this.w0 + this.wMax) this.w = this.w0 + this.wMax; else if (this.w < this.w0 - this.wMax) this.w = this.w0 - this.wMax;
    this.th += this.w + this.kp * e; if (this.th > Math.PI) this.th -= 2 * Math.PI;
    this.ii += this.slow * (this.i2 - this.ii); this.qq += this.slow * (this.q2 * this.q2 - this.qq);
    if (++this.n >= 2400) { this.n = 0; if (++this.age > 40) this.judge(); }   // 0.4 s for the loop to settle
  }
  private judge(): void {
    // a pilot is 7.5 kHz of deviation; under a third of that it is not one
    const real = this.ii > 0 && 2 * this.ii > 2 * Math.PI * 2_500 / this.fs;
    this.pilotDb = 10 * Math.log10(this.ii * this.ii / (this.qq + 1e-15) + 1e-9);
    const want = real ? Math.max(0, Math.min(1, (this.pilotDb - 32) / 14)) : 0;
    this.blend += 0.05 * (want - this.blend); if (this.blend < 0.01 && want === 0) this.blend = 0;
  }

  /** L+R and L-R at this moment, low-passed; the caller takes one of these for each sample of sound. */
  mono = 0; diff = 0;
  read(): void {
    const h = this.taps, n = h.length, m = this.m, d = this.d; let x = 0, y = 0;
    if (this.blend > 0) for (let k = 0, o = this.at; k < n; k++, o++) { x += h[k] * m[o]; y += h[k] * d[o]; }
    else for (let k = 0, o = this.at; k < n; k++, o++) x += h[k] * m[o];
    this.mono = x; this.diff = y * this.blend;
  }
}
