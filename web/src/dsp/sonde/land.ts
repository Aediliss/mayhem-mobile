/**
 * FORK: where a weather balloon comes down, worked out from what it has sent so far. The balloon keeps climbing to its burst
 * height, then falls under a parachute that is faster in thin air, and drifts with the wind it measured itself: the layers
 * it has been through are known, the ones it has not been heard in are filled in (from a wind forecast when one was fetched,
 * else by letting the lowest wind heard ease off toward the ground, as wind does). `doubt` is how far off the answer may be.
 */

/** A forecast wind: height (m) and speed toward the north and the east (m/s). */
export type WindLevel = [alt: number, n: number, e: number];
export type WindFrom = 'heard' | 'forecast' | 'guess';

/** Air density over that at sea level (US Standard Atmosphere 1976, to 47 km). */
export function thinness(h: number): number {
  let t: number, p: number;
  if (h < 11_000) { t = 288.15 - 0.0065 * h; p = Math.pow(t / 288.15, 5.2559); }
  else if (h < 20_000) { t = 216.65; p = 0.22336 * Math.exp(-(h - 11_000) / 6341.6); }
  else if (h < 32_000) { t = 216.65 + 0.001 * (h - 20_000); p = 0.054033 * Math.pow(t / 216.65, -34.163); }
  else { t = 228.65 + 0.0028 * (h - 32_000); p = 0.0085666 * Math.pow(t / 228.65, -12.201); }
  return p * 288.15 / t;
}
/** How much faster than at sea level a parachute falls at a height. */
export const fallFactor = (h: number): number => 1 / Math.sqrt(thinness(Math.max(0, h)));

const LAYER = 500;
/** How the wind usually goes with height, the strongest (at 11 to 12 km) being 1: used above the highest layer heard. */
const USUAL: [number, number][] = [[0, 0.2], [1500, 0.35], [5500, 0.6], [9000, 0.88], [11_500, 1], [14_000, 0.72], [18_000, 0.36], [22_000, 0.28], [36_000, 0.45]];
const usual = (h: number): number => { let i = 0; while (i < USUAL.length - 2 && USUAL[i + 1][0] < h) i++; const [a, x] = USUAL[i], [b, y] = USUAL[i + 1]; return x + (y - x) * Math.max(0, Math.min(1, (h - a) / (b - a))); };
/** Meters of height over which a difference between the wind heard and the forecast fades out. */
const FADE = 1500;
interface Layer { n: number; e: number; k: number; ms: number }

/** The wind by height: what the sonde drifted with, layer by layer, and what fills the rest. */
export class Winds {
  private readonly layers = new Map<number, Layer>();
  private sorted: number[] | null = null;
  private fc: WindLevel[] = [];
  add(alt: number, speed: number, toDeg: number, ms: number): void {
    const L = Math.floor(alt / LAYER), n = speed * Math.cos(toDeg * Math.PI / 180), e = speed * Math.sin(toDeg * Math.PI / 180);
    const w = this.layers.get(L);
    // on the way down the wind of two hours ago makes room for today's
    if (!w || ms - w.ms > 600_000) { this.layers.set(L, { n, e, k: 1, ms }); if (!w) this.sorted = null; return; }
    w.k++; w.n += (n - w.n) / w.k; w.e += (e - w.e) / w.k; w.ms = ms;
  }
  setForecast(levels: WindLevel[]): void { this.fc = levels.filter(l => l.length === 3 && l.every(Number.isFinite)).sort((a, b) => a[0] - b[0]); }
  get hasForecast(): boolean { return this.fc.length > 1; }
  private keys(): number[] { return this.sorted ??= [...this.layers.keys()].sort((a, b) => a - b); }
  /** The bottom of the lowest layer heard, m (Infinity = none heard). */
  get lowest(): number { const k = this.keys(); return k.length ? k[0] * LAYER : Infinity; }

  private forecast(alt: number): [number, number] {
    const f = this.fc; let i = 0; while (i < f.length - 2 && f[i + 1][0] < alt) i++;
    const a = f[i], b = f[i + 1], u = Math.max(0, Math.min(1, (alt - a[0]) / Math.max(1, b[0] - a[0])));
    return [a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u];
  }
  /** The wind at a height over ground that lies at `ground`, where it comes from, and for a guess how far off it may be (m/s). */
  at(alt: number, ground: number): { n: number; e: number; from: WindFrom; off?: number } {
    const keys = this.keys(), mid = (k: number) => (k + 0.5) * LAYER;
    const anyWind = 6 + Math.min(28, alt / 380);
    if (!keys.length) { if (!this.hasForecast) return { n: 0, e: 0, from: 'guess', off: anyWind }; const [n, e] = this.forecast(alt); return { n, e, from: 'forecast' }; }
    let i = keys.length; for (let j = 0; j < keys.length; j++) if (mid(keys[j]) >= alt) { i = j; break; }
    const lo = i > 0 ? keys[i - 1] : null, hi = i < keys.length ? keys[i] : null;
    const dl = lo === null ? Infinity : alt - mid(lo), dh = hi === null ? Infinity : mid(hi) - alt, near = Math.min(dl, dh) <= LAYER;
    const A = lo === null ? null : this.layers.get(lo)!, B = hi === null ? null : this.layers.get(hi)!;
    const t = A && B ? dl / (dl + dh) : A ? 0 : 1, mix = (a: number, b: number) => a * (1 - t) + b * t;
    if (this.hasForecast) {
      const [fn, fe] = this.forecast(alt);
      // what was heard, minus what the forecast said there, still holds a little above and below
      const rest = (w: Layer | null, k: number | null, d: number): [number, number] => { if (!w || k === null) return [0, 0]; const [n, e] = this.forecast(mid(k)), g = Math.exp(-Math.max(0, d - LAYER) / FADE); return [(w.n - n) * g, (w.e - e) * g]; };
      const a = rest(A, lo, dl), b = rest(B, hi, dh);
      return { n: fn + mix(a[0], b[0]), e: fe + mix(a[1], b[1]), from: near ? 'heard' : 'forecast' };
    }
    const guess = (n: number, e: number, off = 2.4 + 0.48 * Math.hypot(n, e)) => near ? { n, e, from: 'heard' as const } : { n, e, from: 'guess' as const, off };
    if (A && B) { const n = mix(A.n, B.n), e = mix(A.e, B.e); return dl + dh < 4 * LAYER ? { n, e, from: 'heard' } : guess(n, e); }
    if (A) { const f = near ? 1 : Math.max(0.3, Math.min(1.8, usual(alt) / usual(mid(lo!)))); return guess(A.n * f, A.e * f); }
    // below everything heard: the ground slows the wind
    const top = mid(hi!), high = Math.max(1, top - ground), least = high < 750 ? 0.4 : 0.25;
    const f = least + (1 - least) * Math.max(0, Math.min(1, (alt - ground) / high));
    // heard only in the stratosphere: that says nothing about the jet stream under it
    return guess(B!.n * f, B!.e * f, top > 14_000 ? anyWind : undefined);
  }
}

export interface FallFrom {
  lat: number; lon: number; alt: number;
  /** Climbing at this many m/s (0 = falling). */
  climb: number;
  /** Where it bursts, m, and whether that is known (it has burst) or assumed. */
  burst: number; burst_known: boolean;
  /** The parachute's fall speed at sea level, m/s, and whether it was measured. */
  v0: number; v0_known: boolean;
  /** Height of the ground at the landing, m. */
  ground: number;
}
/** A point on the way down: place, height, seconds from now. */
export type Leg = [lat: number, lon: number, alt: number, s: number];
export interface Landing { lat: number; lon: number; inS: number; doubt: number; from: WindFrom; legs: Leg[] }

const M_LAT = 111_320;
export function landing(f: FallFrom, winds: Winds): Landing {
  const legs: Leg[] = [[f.lat, f.lon, f.alt, 0]];
  let la = f.lat, lo = f.lon, h = f.alt, t = 0, last = 0;
  let heardS = 0, heardM = 0, castS = 0, castM = 0, guessS = 0, off = 0, downM = 0;
  const step = (dh: number, rate: number, down: boolean) => {
    const dt = Math.abs(dh) / Math.max(rate, 0.5), w = winds.at(h + dh / 2, f.ground), d = Math.hypot(w.n, w.e) * dt;
    la += w.n * dt / M_LAT; lo += w.e * dt / (M_LAT * Math.max(0.05, Math.cos(la * Math.PI / 180)));
    h += dh; t += dt;
    if (down) downM += d;
    if (w.from === 'heard') { heardS += dt; heardM += d; } else if (w.from === 'forecast') { castS += dt; castM += d; } else { guessS += dt; off += w.off! * dt; }
    if (t - last >= 20) { last = t; legs.push([la, lo, h, Math.round(t)]); }
  };
  if (f.climb > 0) while (h < f.burst) step(Math.min(100, f.burst - h), f.climb, false);
  let guard = 0;
  while (h > f.ground && guard++ < 3000) step(-Math.min(h - f.ground > 1500 ? 100 : 25, h - f.ground), f.v0 * fallFactor(h), true);
  legs.push([la, lo, h, Math.round(t)]);
  // the circle that about four landings in five fall inside: checked on made-up flights (test/sonde-land.test.ts). A wind that
  // is off by so much carries it that much further a second; over many minutes such errors partly cancel.
  const strays = (secs: number, ms: number) => ms * Math.sqrt(secs * Math.min(secs, 450));
  let doubt = 120 + strays(heardS, 0.9) + 0.1 * heardM + strays(castS, 2.6) + 0.03 * castM + off;
  if (!f.v0_known) doubt += 0.2 * downM;                             // it may fall half as fast again, or slower
  if (!f.burst_known) doubt += 1000 + 0.1 * downM;
  const from: WindFrom = guessS > 0.25 * t ? 'guess' : castS > heardS ? 'forecast' : 'heard';
  return { lat: la, lon: lo, inS: Math.round(t), doubt: Math.round(doubt), from, legs };
}

/** Where it is `s` seconds after the forecast was made: on the way down, or down. */
export function alongLegs(legs: Leg[], s: number): { lat: number; lon: number; alt: number; down: boolean } | null {
  if (!legs.length) return null;
  const end = legs[legs.length - 1];
  if (s >= end[3]) return { lat: end[0], lon: end[1], alt: end[2], down: true };
  let i = 0; while (i < legs.length - 2 && legs[i + 1][3] <= s) i++;
  const a = legs[i], b = legs[i + 1], u = Math.max(0, Math.min(1, (s - a[3]) / Math.max(1, b[3] - a[3])));
  return { lat: a[0] + (b[0] - a[0]) * u, lon: a[1] + (b[1] - a[1]) * u, alt: a[2] + (b[2] - a[2]) * u, down: false };
}
