/**
 * FORK: whole weather balloon flights for tests, a point a second, with the true landing known, so a forecast can be scored
 * in kilometers. The wind has eddies, turns a little by the time of the fall, the climb wanders, the payload swings, the GPS
 * jitters, and the air is the US Standard Atmosphere 1976. Three wind profiles are made up; they have a jet stream about where
 * land.ts expects one, so the real winds of fixtures/sonde-winds.json (over the launch pad, and over the landing place two
 * hours later) are the fairer test. The flights start at an invented place in an ocean.
 */
import { Prng } from '../../src/dsp/sonde/synth.js';

/** [height m, speed m/s, direction it blows from]: a winter jet, a light summer day, a low jet at night. */
const WINDS = {
  jet: [[0, 3, 185], [300, 3, 190], [800, 8, 210], [1500, 12, 235], [3000, 18, 255], [5500, 28, 262], [9000, 42, 268], [11500, 50, 270], [14000, 36, 272], [18000, 20, 275], [22000, 14, 280], [27000, 18, 285], [36000, 28, 285]],
  summer: [[0, 2, 145], [300, 2, 150], [800, 4, 180], [1500, 6, 210], [3000, 8, 240], [5500, 12, 255], [9000, 18, 265], [12000, 22, 270], [15000, 12, 275], [18000, 4, 300], [20000, 3, 40], [25000, 10, 90], [36000, 18, 90]],
  lowjet: [[0, 4, 155], [300, 5, 160], [800, 16, 175], [1500, 20, 190], [3000, 20, 215], [5500, 25, 235], [9000, 35, 245], [11500, 40, 250], [14000, 28, 255], [18000, 12, 260], [22000, 6, 270], [27000, 8, 290], [36000, 15, 290]],
} as const;
export type WindName = keyof typeof WINDS;
/** Winds over the pad and over the landing place: [height m, toward north m/s, toward east m/s]. */
export interface RealWind { pad: number; ground: number; up: number[][]; down: number[][] }
type V = [number, number];
function real(w: RealWind, h: number, t: number): V {
  const at = (p: number[][]): V => { let i = 0; while (i < p.length - 2 && p[i + 1][0] < h) i++; const u = Math.max(0, Math.min(1, (h - p[i][0]) / (p[i + 1][0] - p[i][0]))); return [p[i][1] + (p[i + 1][1] - p[i][1]) * u, p[i][2] + (p[i + 1][2] - p[i][2]) * u]; };
  const a = at(w.up), b = at(w.down), q = Math.min(1, t / 7500); return [a[0] + (b[0] - a[0]) * q, a[1] + (b[1] - a[1]) * q];
}
function base(name: WindName, h: number): V {
  const t = WINDS[name]; let i = 0; while (i < t.length - 2 && t[i + 1][0] < h) i++;
  const u = Math.max(0, Math.min(1, (h - t[i][0]) / (t[i + 1][0] - t[i][0])));
  const v = (x: readonly [number, number, number]): V => { const d = (x[2] + 180) * Math.PI / 180; return [x[1] * Math.cos(d), x[1] * Math.sin(d)]; }, a = v(t[i]), b = v(t[i + 1]);
  return [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u];
}
function density(h: number): number {
  let T: number, p: number;
  if (h < 11_000) { T = 288.15 - 0.0065 * h; p = 101_325 * Math.pow(T / 288.15, 5.2559); } else if (h < 20_000) { T = 216.65; p = 22_632 * Math.exp(-(h - 11_000) / 6341.6); }
  else if (h < 32_000) { T = 216.65 + 0.001 * (h - 20_000); p = 5474.9 * Math.pow(T / 216.65, -34.163); } else { T = 228.65 + 0.0028 * (h - 32_000); p = 868.02 * Math.pow(T / 228.65, -12.201); }
  return p / (287.053 * T);
}
export interface FlightSpec { wind?: WindName; /** Real winds in place of `wind`, with the heights of the pad and of the landing place. */ real?: RealWind | null; burst?: number; climb?: number; /** At sea level, m/s. */ fall?: number; ground?: number; seed?: number; /** Calm textbook air: no eddies, no change of wind, no jitter. */ still?: boolean }
export interface Point { t: number; lat: number; lon: number; alt: number; vN: number; vE: number; vU: number }
export interface Flight { pts: Point[]; burst: number; land: number; fallWind: (h: number) => V; spec: Required<FlightSpec> }

const PAD = 60;
export function fly(o: FlightSpec = {}, rest = 120): Flight {
  const s: Required<FlightSpec> = { wind: 'jet', burst: 31_000, climb: 5, fall: 6, ground: o.real?.ground ?? 300, seed: 1, still: false, real: null, ...o }, r = new Prng(s.seed), k = s.still ? 0 : 1;
  const waves = (n: number) => Array.from({ length: n }, () => ({ L: 800 + 4200 * r.next(), p: 2 * Math.PI * r.next(), n: 1.1 * r.gauss(), e: 1.1 * r.gauss() }));
  const pts: Point[] = []; let lat = 10, lon = -150, alt = s.real?.pad ?? s.ground, t = 0;
  const both = waves(4), up = waves(3), dn = waves(3), turn = s.real ? 0 : k * 5 * r.gauss() * Math.PI / 180, more = s.real ? 1 : 1 + k * 0.07 * r.gauss(), ph = 2 * Math.PI * r.next();
  const eddy = (w: ReturnType<typeof waves>, h: number): V => { const g = k * Math.min(1, 0.25 + (h - s.ground) / 1500); let a = 0, b = 0; for (const x of w) { const y = Math.sin(2 * Math.PI * h / x.L + x.p); a += x.n * y; b += x.e * y; } return [a * g, b * g]; };
  const at = (h: number, own: ReturnType<typeof waves>, a: number, f: number): V => { const b = s.real ? real(s.real, h, t) : base(s.wind, h), x = eddy(both, h), y = eddy(own, h), c = Math.cos(a), d = Math.sin(a); return [f * (b[0] * c - b[1] * d) + x[0] + 0.6 * y[0], f * (b[0] * d + b[1] * c) + x[1] + 0.6 * y[1]]; };
  
  const put = (v: V, vU: number) => { pts.push({ t, lat, lon, alt, vN: v[0], vE: v[1], vU }); lat += v[0] / 111_320; lon += v[1] / (111_320 * Math.cos(lat * Math.PI / 180)); alt += vU; t++; };
  for (let i = 0; i < PAD; i++) put([0, 0], 0);
  while (alt < s.burst) put(at(alt, up, 0, 1), s.climb * (1 + k * (0.1 * Math.sin(t / 240 + ph) + 0.04 * Math.sin(t / 31))));
  const burst = pts.length, fallWind = (h: number) => at(h, dn, turn, more);
  while (alt > s.ground) put(fallWind(alt), -s.fall * Math.sqrt(density(0) / density(alt)) * (1 + k * 0.05 * Math.sin(t / 47 + ph)));
  alt = s.ground; const land = pts.length;
  for (let i = 0; i < rest; i++) put([0, 0], 0);
  return { pts, burst, land, fallWind, spec: s };
}
/** What the sonde would send at point `i`: the swing of the payload and the GPS's own errors included. */
export function sent(f: Flight, i: number, r: Prng): { lat: number; lon: number; alt: number; vH: number; heading: number; climb: number } {
  const p = f.pts[i], k = f.spec.still ? 0 : 1, sw = i > PAD && i < f.land ? 2 * k : 0, a = i / 12 * 2 * Math.PI, d = i / 97;
  const vN = p.vN + sw * Math.sin(a) * Math.cos(d) + 0.1 * k * r.gauss(), vE = p.vE + sw * Math.sin(a) * Math.sin(d) + 0.1 * k * r.gauss();
  return { lat: p.lat + k * 2.5 * r.gauss() / 111_320, lon: p.lon + k * 2.5 * r.gauss() / 109_600, alt: p.alt + k * 5 * r.gauss(), vH: Math.hypot(vN, vE), heading: (Math.atan2(vE, vN) * 180 / Math.PI + 360) % 360, climb: p.vU + 0.2 * k * r.gauss() };
}
/** The first point at or past a height, on the way up or down. */
export const reaches = (f: Flight, h: number, way: 'up' | 'down'): number => way === 'up' ? f.pts.findIndex(p => p.alt >= h) : f.pts.findIndex((p, i) => i > f.burst && p.alt <= h);
/** The true wind of the fall with a smooth error of about 2.5 m/s, as a forecast has it. */
export function forecastOf(f: Flight, seed = 5): [number, number, number][] {
  const r = new Prng(seed), w = Array.from({ length: 5 }, () => ({ L: 2500 + 4500 * Math.abs(r.gauss()), p: 6.28 * r.gauss(), a: 1.12 * r.gauss(), b: 1.12 * r.gauss() }));
  return [110, 750, 1500, 3000, 4200, 5600, 7200, 9200, 10_400, 11_800, 13_600, 16_200, 18_500, 20_600, 23_800, 26_500, 31_000].map(h => { const v = f.fallWind(h); let a = 0, b = 0; for (const x of w) { const y = Math.sin(6.2832 * h / x.L + x.p); a += x.a * y; b += x.b * y; } return [h, v[0] + a, v[1] + b]; });
}
/** Kilometers between two places. */
export function apart(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const r = Math.PI / 180, h = Math.sin((b.lat - a.lat) * r / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin((b.lon - a.lon) * r / 2) ** 2;
  return 12_742 * Math.asin(Math.min(1, Math.sqrt(h)));
}
