/**
 * FORK: the demodulator for what Meteor-M N2-3 and N2-4 send as LRPT (72k mode): OQPSK at 72 000 symbols a second,
 * root-raised-cosine roll-off 0.5, the K=7 code over NRZ-M data. The parameters are SatDump's (pipeline meteor_m2-x_lrpt)
 * and Mayhem v3.0.0's (lrpt_demod.cpp); the loops are written here.
 *
 * Q runs half a symbol behind I, so a plain QPSK receiver sees one rail right and the other in mid-change. Here the
 * matched filter's output is read twice a symbol: I counts at the first instant, Q at the second.
 *  - Coarse frequency: OQPSK squared has two lines, at twice the offset plus and minus the symbol rate.
 *  - Timing: Gardner on each rail at its own instants. Carrier: a decision-directed loop at both.
 *  - A 180° slip only turns every coded bit over, which NRZ-M does not notice. A 90° one makes the other rail lead, so
 *    G1 and G2 are paired one step apart: OQPSK_WAYS below. (The two signs of G2 also cover a mirrored spectrum.)
 */
import { fftInPlace } from './filters.js';
import { convEncode32, SYNCWORD } from './lrpt-fec.js';

const IN_RATE = 240_000;
export const SYM_RATE = 72_000;
const SPS = IN_RATE / SYM_RATE, TAPS = 33, MID = (TAPS - 1) / 2;
const ACQ_N = 4096, ACQ_BLOCKS = 12, ACQ_MAX_HZ = 15_000;

/** Root-raised-cosine taps, unity DC gain. */
function rrc(alpha: number, sps: number, n: number): Float32Array {
  const h = new Float32Array(n), m = (n - 1) / 2; let sum = 0;
  for (let i = 0; i < n; i++) {
    const t = (i - m) / sps, a = 4 * alpha * t;
    const v = t === 0 ? 1 - alpha + 4 * alpha / Math.PI
      : Math.abs(Math.abs(a) - 1) < 1e-6 ? alpha / Math.SQRT2 * ((1 + 2 / Math.PI) * Math.sin(Math.PI / (4 * alpha)) + (1 - 2 / Math.PI) * Math.cos(Math.PI / (4 * alpha)))
        : (Math.sin(Math.PI * t * (1 - alpha)) + a * Math.cos(Math.PI * t * (1 + alpha))) / (Math.PI * t * (1 - a * a));
    h[i] = v; sum += v;
  }
  for (let i = 0; i < n; i++) h[i] /= sum;
  return h;
}

export class OqpskDemod {
  /** One symbol: I at its instant and Q half a symbol later, about ±1 each. */
  onSymbol: (i: number, q: number) => void = () => {};
  /** Set by the framer: the symbol clock goes narrow and the coarse search stops. */
  locked = false;
  period = SPS;
  level = 0.5;
  private readonly h = rrc(0.5, SPS, TAPS);
  private readonly dI = new Float32Array(TAPS * 2); private readonly dQ = new Float32Array(TAPS * 2); private pos = 0;
  private readonly fI = new Float32Array(8); private readonly fQ = new Float32Array(8);   // the last filtered samples
  private agc = 1; private theta = 0; private omega = 0;
  private n = 0; private next = SPS / 2 + MID; private half = 0;
  private i0 = 0; private q0 = 0; private i1 = 0; private pI = 0; private pQ = 0;
  private readonly aRe = new Float32Array(ACQ_N); private readonly aIm = new Float32Array(ACQ_N); private aN = 0;
  private readonly aPow = new Float64Array(ACQ_N); private aBlocks = 0;

  reset(): void {
    this.dI.fill(0); this.dQ.fill(0); this.fI.fill(0); this.fQ.fill(0); this.pos = 0;
    this.agc = 1; this.theta = 0; this.omega = 0; this.n = 0; this.next = SPS / 2 + MID; this.half = 0; this.period = SPS; this.level = 0.5;
    this.i0 = this.q0 = this.i1 = this.pI = this.pQ = 0; this.locked = false; this.aN = 0; this.aBlocks = 0; this.aPow.fill(0);
  }
  get freqHz(): number { return this.omega * IN_RATE / (2 * Math.PI); }

  push(buf: Float32Array, count: number): void {
    const h = this.h, dI = this.dI, dQ = this.dQ;
    for (let k = 0; k < count; k++) {
      const x = buf[2 * k] * this.agc, y = buf[2 * k + 1] * this.agc;
      this.agc += 0.002 * this.agc * Math.max(-50, 1 - Math.sqrt(x * x + y * y));
      if (!(this.agc < 1e6)) this.agc = 1e6;
      if (!this.locked) this.acquire(x, y);
      // to DC, then the matched filter (each sample is kept twice, so the filter reads one straight run)
      const c = Math.cos(this.theta), s = Math.sin(this.theta);
      this.theta += this.omega; if (this.theta > Math.PI) this.theta -= 2 * Math.PI; else if (this.theta < -Math.PI) this.theta += 2 * Math.PI;
      const p = this.pos;
      dI[p] = dI[p + TAPS] = x * c + y * s; dQ[p] = dQ[p + TAPS] = y * c - x * s;
      this.pos = p + 1 === TAPS ? 0 : p + 1;
      let a = 0, b = 0;
      for (let t = 0, o = this.pos; t < TAPS; t++, o++) { a += h[t] * dI[o]; b += h[t] * dQ[o]; }
      this.fI[this.n & 7] = a; this.fQ[this.n & 7] = b;
      while (this.next <= this.n - 2) this.strobe();
      this.n++;
    }
  }

  /** The filtered signal at `next` (cubic through the four samples around it), and the loops that hang on it. */
  private strobe(): void {
    const at = Math.floor(this.next), u = this.next - at, I = this.fI, Q = this.fQ;
    const w0 = -u * (u - 1) * (u - 2) / 6, w1 = (u + 1) * (u - 1) * (u - 2) / 2, w2 = -(u + 1) * u * (u - 2) / 2, w3 = (u + 1) * u * (u - 1) / 6;
    const g = 1 / Math.max(1e-3, this.level);
    const i = g * (w0 * I[(at - 1) & 7] + w1 * I[at & 7] + w2 * I[(at + 1) & 7] + w3 * I[(at + 2) & 7]);
    const q = g * (w0 * Q[(at - 1) & 7] + w1 * Q[at & 7] + w2 * Q[(at + 1) & 7] + w3 * Q[(at + 2) & 7]);
    const lead = this.half === 0;
    let te: number;
    if (lead) { te = (i - this.pI) * this.i1; this.pI = i; this.i0 = i; this.q0 = q; }
    else { te = (q - this.pQ) * this.q0; this.pQ = q; this.i1 = i; }
    const pe = Math.max(-1, Math.min(1, lead ? (i >= 0 ? q : -q) : (q >= 0 ? -i : i)));
    te = Math.max(-1, Math.min(1, te));
    const narrow = this.locked;
    this.theta += 0.02 * pe; this.omega += 2.5e-5 * pe;   // wide enough to follow the app's Doppler steps, up to 50 Hz a second
    if (this.omega > 0.5) this.omega = 0.5; else if (this.omega < -0.5) this.omega = -0.5;
    this.period -= (narrow ? 1e-5 : 4e-5) * te;
    if (this.period < SPS * 0.998) this.period = SPS * 0.998; else if (this.period > SPS * 1.002) this.period = SPS * 1.002;
    this.next += this.period / 2 - (narrow ? 0.01 : 0.025) * te;
    const v = lead ? i : q;
    this.level += 0.0005 * this.level * (v * v - 1);
    if (!(this.level > 1e-3)) this.level = 1e-3; else if (this.level > 10) this.level = 10;
    if (!lead) this.onSymbol(this.i0, q);
    this.half ^= 1;
  }

  private acquire(x: number, y: number): void {
    const N = ACQ_N, re = this.aRe, im = this.aIm, P = this.aPow;
    re[this.aN] = x * x - y * y; im[this.aN] = 2 * x * y;
    if (++this.aN < N) return;
    this.aN = 0;
    fftInPlace(re, im, false);
    // every block counts the same: the first one holds the level's jump at the start
    let all = 1e-9; for (let k = 0; k < N; k++) all += re[k] * re[k] + im[k] * im[k];
    for (let k = 0; k < N; k++) P[k] += (re[k] * re[k] + im[k] * im[k]) / all;
    if (++this.aBlocks < ACQ_BLOCKS) return;
    this.aBlocks = 0;
    const d = SYM_RATE * N / IN_RATE, d0 = Math.floor(d), max = Math.round(2 * ACQ_MAX_HZ * N / IN_RATE);
    const at = (k: number) => P[(k + 2 * N) % N];
    let best = 0, bestP = 0, sum = 0;
    for (let k = -max; k <= max; k++) {
      // the lines fall between bins: the stronger neighbor of each
      const v = Math.max(at(k + d0), at(k + d0 + 1)) + Math.max(at(k - d0), at(k - d0 - 1));
      sum += v; if (v > bestP) { bestP = v; best = k; }
    }
    P.fill(0);
    const hz = best * IN_RATE / N / 2;
    // near enough already: the carrier loop does the rest and a fresh guess would only knock it off
    if (bestP > 3 * sum / (2 * max + 1) && Math.abs(hz - this.freqHz) > 120) this.omega = 2 * Math.PI * hz / IN_RATE;
  }
}

/** How (I, Q) symbols become (G1, G2) pairs: does the other rail lead, and is G2 upside down. */
export const OQPSK_WAYS = 4;
export function pairOf(soft: Int8Array, sym: number, way: number, out: Int8Array, at: number): void {
  const n = soft.length, k = (sym * 2) % n;
  if (way & 1) { out[at] = soft[(k + n - 1) % n]; out[at + 1] = soft[k]; } else { out[at] = soft[k]; out[at + 1] = soft[k + 1]; }
  if (way & 2) out[at + 1] = -out[at + 1];
}

/** The sync word after NRZ-M and the code. Its first six symbols hang on the frame before, so they are not used. */
const SKIP = 6;
const SYNC = (() => {
  let w = 0, last = 0; for (let i = 31; i >= 0; i--) { last ^= (SYNCWORD >>> i) & 1; w = ((w << 1) | last) >>> 0; }
  return Int8Array.from([...convEncode32(w)].flatMap(p => [p & 2 ? 1 : -1, p & 1 ? 1 : -1]));
})();
/** How well the sync word fits at symbol `sym`: [way, 0..1]. Either polarity counts. */
export function syncFit(soft: Int8Array, sym: number): [number, number] {
  const n = soft.length;
  let way = 0, best = 0;
  for (let lead = 0; lead < 2; lead++) {
    let c1 = 0, c2 = 0, mag = 0;
    for (let k = SKIP; k < 32; k++) {
      const at = ((sym + k) * 2) % n, a = lead ? soft[(at + n - 1) % n] : soft[at], b = lead ? soft[at] : soft[at + 1];
      c1 += a * SYNC[2 * k]; c2 += b * SYNC[2 * k + 1]; mag += Math.abs(a) + Math.abs(b);
    }
    if (!mag) continue;
    const plus = Math.abs(c1 + c2) / mag, minus = Math.abs(c1 - c2) / mag;
    if (plus > best) { best = plus; way = lead; }
    if (minus > best) { best = minus; way = lead | 2; }
  }
  return [way, best];
}
/** NRZ-M undone in place: a 1 is a change. */
export function nrzm(b: Uint8Array): void { let last = 0; for (let i = 0; i < b.length; i++) { const v = b[i]; b[i] = v ^ (v >> 1) ^ (last << 7); last = v & 1; } }
