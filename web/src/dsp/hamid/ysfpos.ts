/**
 * The station record a Fusion voice call carries in its data units: where the radio is, and how it moves. In voice/data
 * mode 2 it comes in two halves (frames 6 and 7, ten octets each), in mode 1 whole. The layout is from RadioFoundry's
 * Fusion notes and reader (MIT, see the credits); the longitude, speed and course are coded as APRS Mic-E codes them. No DOM.
 */
import type { Position } from './gps.js';

export interface YsfStation { pos: Position | null; /** km/h, -1 when it does not say. */ speedKmh: number; /** Degrees, -1 when it does not say. */ heading: number }

/** Octets 0 to [end] add up to the one after, with an end-of-text mark at [end]. */
function summed(b: ArrayLike<number>, end: number): boolean {
  let s = 0; for (let i = 0; i <= end; i++) s += b[i];
  return b[end] === 3 && (s & 255) === b[end + 1];
}
/** Mic-E's longitude degrees; -1 for an octet that codes none. */
function lonDegrees(b: number, plus100: boolean): number {
  if (!plus100) return b >= 38 && b <= 127 ? b - 28 : -1;
  return b >= 118 && b <= 127 ? b - 118 : b >= 108 && b <= 117 ? b - 8 : b >= 38 && b <= 107 ? b + 72 : -1;
}
/** The record at the start of the data units; null when there is none or a check fails. A radio without a fix gives pos null. */
export function ysfStation(b: ArrayLike<number>): YsfStation | null {
  if (b.length < 7 || b[1] !== 0x22 || b[3] !== 0x5f) return null;
  if (b[2] === 0x61) return summed(b, 5) ? { pos: null, speedKmh: -1, heading: -1 } : null;
  if (b[2] !== 0x62 || b.length < 20 || !summed(b, 18)) return null;
  const d: number[] = [];
  for (let i = 5; i < 11; i++) { const hi = b[i] >> 4; if ((hi !== 3 && hi !== 5) || (b[i] & 15) > 9) return null; d.push(b[i] & 15); }
  const flag = (i: number) => b[i] >> 4 === 5;
  const latDeg = d[0] * 10 + d[1], latMin = d[2] * 10 + d[3] + (d[4] * 10 + d[5]) / 100, m = b[12], h = b[13] - 28;
  const lonDeg = lonDegrees(b[11], flag(9)), lonMin = m >= 88 && m <= 97 ? m - 88 : m >= 38 && m <= 87 ? m - 28 : 60;
  if (latDeg > 89 || latMin >= 60 || lonDeg < 0 || lonDeg > 179 || lonMin > 59 || h < 0 || h > 99) return null;
  const lat = latDeg + latMin / 60, lon = lonDeg + (lonMin + h / 100) / 60;
  const out: YsfStation = { pos: { lat: flag(8) ? lat : -lat, lon: flag(10) ? -lon : lon, source: 'ysf' }, speedKmh: -1, heading: -1 };
  if ([14, 15, 16].every(i => b[i] >= 28 && b[i] <= 127)) {
    const dc = b[15] - 28, knots = ((b[14] - 28) * 10 + Math.floor(dc / 10)) % 800, deg = ((dc % 10) * 100 + b[16] - 28) % 400;
    if (deg >= 1 && deg <= 360) out.heading = deg % 360;                    // 0 is not known, 360 is north
    if (knots || out.heading >= 0) out.speedKmh = Math.round(knots * 1.852);  // 0 with no course is how a radio says neither
  }
  return out;
}
