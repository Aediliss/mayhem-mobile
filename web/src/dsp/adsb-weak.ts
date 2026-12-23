/**
 * FORK: Flights, weaker aircraft. Upstream's detector (dump1090's first one) wants every sample of the preamble in its order and
 * reads each bit from two samples, as if a pulse always began on a sample. At 2 MS/s a pulse is one sample long, so one that
 * begins between two is split over both and runs into its neighbor. Here the preamble is weighed as a whole at [PHASES] places within
 * a sample, and at the best one the bits are read together, each with what the bit before left in its first sample. Own code; no
 * code taken.
 *
 * It tries far more places, so chance matters: see ModeS.weak() for what it takes.
 */
const PHASES = [0, 0.25, 0.5, 0.75];
/** How far the pulses stand over the quiet slots, against the quiet slots' level. */
const OVER = 0.55;

/** The level in slot [s] of a frame that begins at sample j + t. */
const slot = (m: Int32Array, j: number, s: number, t: number): number => (1 - t) * m[j + s] + t * m[j + s + 1];
/** What a pulse split in two loses to the noise, for each place. */
const KEEP = PHASES.map(p => 1 / Math.sqrt((1 - p) * (1 - p) + p * p));
let place = 0;
/** How far the preamble (four pulses, six quiet slots) at sample [j] stands over the noise at the best place in it, which is left in [place]; 0: none. */
function preamble(m: Int32Array, j: number): number {
  // the levels are straight lines between a frame begun at this sample and one begun at the next, so four sums do
  const a0 = m[j] + m[j + 2] + m[j + 7] + m[j + 9], a1 = m[j + 1] + m[j + 3] + m[j + 8] + m[j + 10];
  const mid = m[j + 5] + m[j + 12] + m[j + 13] + m[j + 14], q0 = mid + m[j + 4] + m[j + 11], q1 = mid + m[j + 6] + m[j + 15];
  // straight lines too: over at neither end is over nowhere between, which settles most places
  if (3 * a0 <= 2 * (1 + OVER) * q0 && 3 * a1 <= 2 * (1 + OVER) * q1) return 0;
  let by = 0;
  for (let i = 0; i < 4; i++) {
    const p = PHASES[i], a = 3 * (a0 + p * (a1 - a0)), q = 2 * (q0 + p * (q1 - q0)), v = (a - q) * KEEP[i];
    if (v > by && a - q > OVER * q) { by = v; place = p; }
  }
  return by;
}
export interface WeakFrame { bytes: number[]; /** How sure each bit is: its two halves' difference. */ sure: Float32Array; /** Where in the sample it begins. */ t: number }
/** The bytes of a frame that begins at sample [j] (its length from its own first five bits), or null when none seems to. */
export function weakFrame(m: Int32Array, j: number): WeakFrame | null {
  const by = preamble(m, j); if (by === 0) return null;
  const t = place;
  if (preamble(m, j + 1) >= by) return null;   // the next sample has it better
  // every one of the four pulses over the quiet slots around them
  const q = (m[j + 5] + m[j + 6] + m[j + 12] + m[j + 13] + m[j + 14]) / 5;
  if (slot(m, j, 0, t) <= q || slot(m, j, 2, t) <= q || slot(m, j, 7, t) <= q || slot(m, j, 9, t) <= q) return null;
  // the level of a pulse and of none, from the preamble; the first bits say the format, and most noise stops there
  const zero = q, one = q + ((slot(m, j, 0, t) + slot(m, j, 2, t) + slot(m, j, 7, t) + slot(m, j, 9, t)) / 4 - q) / ((1 - t) * (1 - t) + t * t);
  read(m, j + 16, 8, t, zero, one);
  let df = 0; for (let k = 0; k < 5; k++) df = (df << 1) | (llr[k] > 0 ? 1 : 0);
  if (df !== 11 && df !== 17 && df !== 18) return null;
  const n = df === 11 ? 56 : 112, bytes: number[] = [], sure = new Float32Array(n);
  read(m, j + 16, n, t, zero, one);
  for (let k = 0; k < n; k++) { if (!(k & 7)) bytes.push(0); bytes[k >> 3] = (bytes[k >> 3] << 1) | (llr[k] > 0 ? 1 : 0); sure[k] = Math.abs(llr[k]); }
  return { bytes, sure, t };
}

/** Each bit of the last read(): over 0 a one, and how much better it fits than the other. */
const llr = new Float32Array(112);
const fwd = new Float32Array(2 * 113), fit = new Float32Array(4 * 112);
/**
 * [n] bits from sample [i], a pulse beginning [t] into its sample. A bit is a pulse in its first half (1) or its second (0); of a
 * pulse, 1 - t falls in its own sample and t in the next, so a bit's first sample also holds the end of a 0 before it. Both
 * values of each bit are followed forward and back through the frame (the usual two-state trellis).
 */
function read(m: Int32Array, i: number, n: number, t: number, zero: number, one: number): void {
  const a = Math.max(1, one - zero), u = 1 - t;
  fwd[0] = 1e9; fwd[1] = 0;   // the preamble ends without a pulse, as a 1 does
  for (let k = 0; k < n; k++) {
    const x = (m[i + 2 * k] - zero) / a, y = (m[i + 2 * k + 1] - zero) / a;
    const y0 = (y - u) * (y - u), y1 = (y - t) * (y - t);
    fit[4 * k] = (x - t) * (x - t) + y0; fit[4 * k + 1] = (x - 1) * (x - 1) + y1;   // after a 0: a 0, a 1
    fit[4 * k + 2] = x * x + y0; fit[4 * k + 3] = (x - u) * (x - u) + y1;           // after a 1
    fwd[2 * k + 2] = Math.min(fwd[2 * k] + fit[4 * k], fwd[2 * k + 1] + fit[4 * k + 2]);
    fwd[2 * k + 3] = Math.min(fwd[2 * k] + fit[4 * k + 1], fwd[2 * k + 1] + fit[4 * k + 3]);
  }
  let b0 = 0, b1 = 0;
  for (let k = n - 1; k >= 0; k--) {
    llr[k] = fwd[2 * k + 2] + b0 - fwd[2 * k + 3] - b1;
    const p0 = Math.min(fit[4 * k] + b0, fit[4 * k + 1] + b1), p1 = Math.min(fit[4 * k + 2] + b0, fit[4 * k + 3] + b1);
    b0 = p0; b1 = p1;
  }
}
