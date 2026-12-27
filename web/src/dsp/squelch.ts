/**
 * FORK: the plain receiver's squelch (Audio, Hunt, and any app that plays through it). How far the channel stands over the
 * noise is read from the spectrum: the mean power of the channel's bins against the median of the whole span, as the dial's
 * meter shows it, so it opens where the meter passes the mark. Upstream's floor follows the channel's own past: it climbed
 * into any station that kept talking and shut it off after seconds. SCAN reads every channel it can see by the same rule
 * (channelOver), and has its own limit for a carrier that never stops (scanner/scan.ts).
 * Only the channel's own bins count, so a strong neighbor does not open it, and what stands still at the span's center (the
 * radio's own spike, when the channel is tuned right on it) is taken out.
 * The noise is the span's, or the noise right beside the channel where that is higher: power supplies lay humps of it across
 * a band (heard on a real antenna: 5 to 10 dB over a megahertz, one every 2.4 MHz), and an empty channel on one is still empty.
 */
/** The channel each mode listens to, Hz from its frequency. */
const EDGES: Record<string, readonly [number, number] | undefined> = { WFM: [-100e3, 100e3], NFM: [-6250, 6250], AM: [-5000, 5000], USB: [0, 3000], LSB: [-3000, 0] };

/**
 * The noise a channel stands in, dB, from a row of the spectrum in dB (the span's low end first) and the row's median: the
 * middle bin beside the channel, on the quieter side, when that is over the median. A channel's width next to it is left out
 * (a wider signal reaches there), and 50 kHz looked at, so stations on some of the next channels do not count as noise.
 * WFM keeps the median: its neighbors fill what is beside it.
 */
export function noiseBeside(row: Float32Array, median: number, rate: number, mode: string, offsetHz: number): number {
  const n = row.length, e = EDGES[mode];
  if (!e || mode === 'WFM') return median;
  const gap = Math.max(12_500, e[1] - e[0]), at = (hz: number) => Math.round(n * (0.5 + (offsetHz + hz) / rate));
  const side = (lo: number, hi: number) => {
    const a = at(lo), b = at(hi);
    return a < 0 || b >= n || b - a < 5 ? Infinity : row.slice(a, b + 1).sort()[(b - a + 1) >> 1];
  };
  const by = Math.min(side(e[0] - gap - 50_000, e[0] - gap), side(e[1] + gap, e[1] + gap + 50_000));
  return by === Infinity ? median : Math.max(median, by);
}

/**
 * dB a channel stands over the noise: the mean of its bins in `acc` (accumulatePower()'s sum of `frames` transforms) against
 * `noise`, noiseBeside() of powerDbFrom()'s row made from it. `spike`: what to take out of bin k from the center (-1, 0, 1).
 * NaN when the span is too narrow to show noise beside the channel.
 */
export function channelOver(acc: Float32Array, frames: number, noise: number, rate: number, mode: string, offsetHz: number, spike?: (k: number) => number): number {
  const n = acc.length, e = EDGES[mode];
  if (!e || 3 * (e[1] - e[0]) > rate) return NaN;
  const at = (hz: number) => Math.max(0, Math.min(n - 1, Math.round(n * (0.5 + (offsetHz + hz) / rate))));
  const lo = at(e[0]), hi = at(e[1]); let sum = 0;
  for (let i = lo; i <= hi; i++) { const k = i - n / 2 + 1; sum += acc[i] - (spike && k >= 0 && k < 3 ? spike(k) : 0); }
  // 0.7 dB: what taking the stronger of two bins adds to the row's noise (ham/noise.ts)
  return 10 * Math.log10(Math.max(sum, 0) / (hi - lo + 1) / frames + 1e-9) - (noise - 0.7);
}

export class ChannelSquelch {
  /** dB over the noise at the last reading; NaN when the span is too narrow to show any noise beside the channel. */
  over = NaN;
  private isOpen = false;
  /** Bins -1, 0 and 1 from the center, summed as they are: only what does not turn adds up. */
  private readonly re = new Float64Array(3); private readonly im = new Float64Array(3);

  /** One transform of the running reading (as fft() leaves it: DC first). */
  frame(re: Float32Array, im: Float32Array): void {
    for (let k = 0; k < 3; k++) { const i = (k - 1 + re.length) % re.length; this.re[k] += re[i]; this.im[k] += im[i]; }
  }

  /** The tuned channel, from the running reading (channelOver). */
  read(acc: Float32Array, frames: number, noise: number, rate: number, mode: string, offsetHz: number): void {
    this.over = channelOver(acc, frames, noise, rate, mode, offsetHz, k => (this.re[k] ** 2 + this.im[k] ** 2) / frames);
    this.restart();
  }
  /** Drop the reading under way (the transform's length changed). */
  restart(): void { this.re.fill(0); this.im.fill(0); }

  /** Open at `db` over the noise; once open, 2 dB less keeps it open. */
  open(db: number): boolean { return this.isOpen = this.over > db - (this.isOpen ? 2 : 0); }
}
