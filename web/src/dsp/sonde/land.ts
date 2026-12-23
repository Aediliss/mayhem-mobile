/**
 * FORK: where a weather balloon comes down, worked out from what it has sent so far. The balloon keeps climbing to its burst
 * height, then falls under a parachute that is faster in thin air, and drifts with the wind. The wind heard on the climb is
 * two hours old and many miles away by the time it falls (3 m/s off near the ground, on real winds), so it is an expectation,
 * like a forecast, that the wind heard this moment corrects; where nothing is known the nearest wind heard is shaped the way
 * wind usually goes with height. `doubt` is how far off the answer may be.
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

const LAYER = 500, mid = (k: number): number => (k + 0.5) * LAYER;
/** How the wind usually goes with height, the strongest (at 11 to 12 km) being 1: used above the highest layer heard. */
const USUAL: [number, number][] = [[0, 0.2], [1500, 0.35], [5500, 0.6], [9000, 0.88], [11_500, 1], [14_000, 0.72], [18_000, 0.36], [22_000, 0.28], [36_000, 0.45]];
const usual = (h: number): number => { let i = 0; while (i < USUAL.length - 2 && USUAL[i + 1][0] < h) i++; const [a, x] = USUAL[i], [b, y] = USUAL[i + 1]; return x + (y - x) * Math.max(0, Math.min(1, (h - a) / (b - a))); };
/** Meters of height over which the difference between the wind heard now and the one expected there fades out. */
const FADE = 1500;
/** Winds heard longer ago than this are another pass (the climb, seen from the fall): an expectation, not the wind now. */
const PASS_MS = 600_000;
interface Layer { n: number; e: number; k: number; ms: number }
interface Wind { n: number; e: number; from: WindFrom; off: number }

/** A pass through the air: the wind the sonde drifted with, layer by layer. */
class Pass {
  private readonly layers = new Map<number, Layer>(); private keys: number[] = [];
  get(k: number): Layer | undefined { return this.layers.get(k); }
  put(k: number, w: Layer): void { if (!this.layers.has(k)) { this.keys.push(k); this.keys.sort((a, b) => a - b); } this.layers.set(k, w); }
  /** The wind at a height between two layers heard, the end layers holding half a layer further, and how far the nearest is. */
  at(alt: number): { n: number; e: number; gap: number; lo: number; hi: number } | null {
    const K = this.keys; if (!K.length) return null;
    let i = 0; while (i < K.length && mid(K[i]) < alt) i++;
    const lo = K[Math.max(0, i - 1)], hi = K[Math.min(K.length - 1, i)], A = this.layers.get(lo)!, B = this.layers.get(hi)!;
    const t = lo === hi ? 0 : Math.max(0, Math.min(1, (alt - mid(lo)) / (mid(hi) - mid(lo))));
    return { n: A.n + (B.n - A.n) * t, e: A.e + (B.e - A.e) * t, gap: Math.min(Math.abs(alt - mid(lo)), Math.abs(alt - mid(hi))), lo, hi };
  }
}

/** The wind by height: what the sonde drifts with now, what it met on the climb, a forecast, and what fills the rest. */
export class Winds {
  private readonly now = new Pass(); private readonly before = new Pass(); private last = 0; private lastL = 0;
  private fc: WindLevel[] = [];
  add(alt: number, speed: number, toDeg: number, ms: number): void {
    const L = Math.floor(alt / LAYER), n = speed * Math.cos(toDeg * Math.PI / 180), e = speed * Math.sin(toDeg * Math.PI / 180);
    const w = this.now.get(L); this.last = ms; this.lastL = L;
    if (w && ms - w.ms <= PASS_MS) { w.k++; w.n += (n - w.n) / w.k; w.e += (e - w.e) / w.k; w.ms = ms; return; }
    if (w) this.before.put(L, w);
    this.now.put(L, { n, e, k: 1, ms });
  }
  setForecast(levels: WindLevel[]): void { this.fc = levels.filter(l => l.length === 3 && l.every(Number.isFinite)).sort((a, b) => a[0] - b[0]); }
  get hasForecast(): boolean { return this.fc.length > 1; }
  private forecast(alt: number): [number, number] {
    const f = this.fc; let i = 0; while (i < f.length - 2 && f[i + 1][0] < alt) i++;
    const a = f[i], b = f[i + 1], u = Math.max(0, Math.min(1, (alt - a[0]) / Math.max(1, b[0] - a[0])));
    return [a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u];
  }
  /** What to expect at a height, the wind heard this very moment left out: the climb's own (hours and many miles ago), a forecast, or both. */
  private expected(alt: number): Wind | null {
    // the climb's wind here: a layer of the pass before, or one of this pass that is old by now
    let c: { n: number; e: number; gap: number } | null = this.before.at(alt);
    const L = Math.floor(alt / LAYER), own = this.now.get(L);
    if (own && this.last - own.ms > PASS_MS) c = { n: own.n, e: own.e, gap: 0 };
    else if (!c || c.gap > LAYER) { const o = this.now.at(alt), k = o && (Math.abs(alt - mid(o.lo)) < Math.abs(alt - mid(o.hi)) ? o.lo : o.hi), w = k !== null ? this.now.get(k) : undefined; if (o && w && this.last - w.ms > PASS_MS && (!c || o.gap < c.gap)) c = o; }
    const heard = c && c.gap <= LAYER * 1.5 ? c : null;
    if (this.hasForecast) {
      const [n, e] = this.forecast(alt);
      return heard ? { n: (n + heard.n) / 2, e: (e + heard.e) / 2, from: 'heard', off: 2.6 } : { n, e, from: 'forecast', off: 3.6 };
    }
    return heard ? { n: heard.n, e: heard.e, from: 'heard', off: alt > 14_000 ? 1.5 : alt > 6000 ? 3 : 4.6 } : null;
  }
  /** The wind at a height over ground that lies at `ground`, where it comes from, and about how far off it may be (m/s). */
  at(alt: number, ground: number): Wind {
    const L = Math.floor(alt / LAYER), w = this.now.get(L);
    if (w && this.last - w.ms <= PASS_MS) return { n: w.n, e: w.e, from: 'heard', off: 1.2 };
    const x = this.expected(alt), here = this.now.get(this.lastL), any = 6 + Math.min(28, alt / 380);
    if (!here) return x ?? { n: 0, e: 0, from: 'guess', off: any };
    const h0 = mid(this.lastL), d = Math.max(0, Math.abs(alt - h0) - LAYER / 2);
    if (x) { // the wind of this moment, less what was expected here, still holds a little further on
      const y = this.expected(h0), g = y ? Math.exp(-d / FADE) : 0;
      return y ? { n: x.n + (here.n - y.n) * g, e: x.e + (here.e - y.e) * g, from: x.from, off: x.off * Math.sqrt(1 - 0.5 * g) } : x;
    }
    // nothing known there: the nearest wind heard in this pass, shaped the way wind usually goes with height
    const o = this.now.at(alt) ?? { n: here.n, e: here.e, gap: Infinity, lo: this.lastL, hi: this.lastL }, S = Math.hypot(o.n, o.e);
    if (o.gap <= LAYER) return { n: o.n, e: o.e, from: 'heard', off: 2 };
    if (alt > mid(o.lo)) { const f = o.lo === o.hi ? Math.max(0.3, Math.min(1.8, usual(alt) / usual(mid(o.lo)))) : 1; return { n: o.n * f, e: o.e * f, from: 'guess', off: 3 + 0.6 * S * f }; }
    // below everything heard the ground slows the wind; heard only in the stratosphere says nothing about the jet stream under it
    const top = mid(o.lo), high = Math.max(1, top - ground), least = high < 750 ? 0.4 : 0.25, f = least + (1 - least) * Math.max(0, Math.min(1, (alt - ground) / high));
    return { n: o.n * f, e: o.e * f, from: 'guess', off: top > 14_000 ? any : 3 + 0.6 * S * f };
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
  /** Height of the ground at the landing, m, and whether it was looked up there. */
  ground: number; ground_known: boolean;
}
/** A point on the way down: place, height, seconds from now. */
export type Leg = [lat: number, lon: number, alt: number, s: number];
export interface Landing { lat: number; lon: number; inS: number; doubt: number; from: WindFrom; legs: Leg[] }

const M_LAT = 111_320;
export function landing(f: FallFrom, winds: Winds): Landing {
  const legs: Leg[] = [[f.lat, f.lon, f.alt, 0]];
  let la = f.lat, lo = f.lon, h = f.alt, t = 0, last = 0;
  let heardS = 0, castS = 0, guessS = 0, off = 0, var2 = 0, downM = 0;
  const step = (dh: number, rate: number, down: boolean) => {
    const dt = Math.abs(dh) / Math.max(rate, 0.5), w = winds.at(h + dh / 2, f.ground);
    la += w.n * dt / M_LAT; lo += w.e * dt / (M_LAT * Math.max(0.05, Math.cos(la * Math.PI / 180)));
    h += dh; t += dt;
    if (down) downM += Math.hypot(w.n, w.e) * dt;
    if (w.from === 'guess') { guessS += dt; off += w.off * dt; } else { var2 += w.off * w.off * dt; if (w.from === 'heard') heardS += dt; else castS += dt; }
    if (t - last >= 20) { last = t; legs.push([la, lo, h, Math.round(t)]); }
  };
  if (f.climb > 0) while (h < f.burst) step(Math.min(100, f.burst - h), f.climb, false);
  let guard = 0;
  while (h > f.ground && guard++ < 3000) step(-Math.min(h - f.ground > 1500 ? 100 : 25, h - f.ground), f.v0 * fallFactor(h), true);
  legs.push([la, lo, h, Math.round(t)]);
  // How far off it may be: about four landings in five fall inside, scored on real winter winds of nine US launch sites
  // (test/sonde-land.test.ts has a sample). A wind that is off by so much carries it that much further a second; a wind heard or forecast is off
  // now one way, now another (every few minutes of flight), one that is guessed all the way in one.
  const known = heardS + castS;
  let doubt = 80 + Math.sqrt(var2 * Math.min(known, 900)) + off;
  if (!f.v0_known) doubt += 0.2 * downM;                             // it may fall half as fast again, or slower
  if (!f.burst_known) doubt += 1000 + 0.1 * downM;
  if (!f.ground_known) { const w = winds.at(f.ground + 250, f.ground); doubt += 200 / f.v0 * Math.hypot(w.n, w.e); }   // a hill or a valley of 200 m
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
