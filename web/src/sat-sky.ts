/**
 * FORK: which satellites are worth listening for right now. Every satellite in the list with an orbit is propagated
 * over the next few hours from where you are, and the ones above the horizon now (highest first) come before the next
 * passes to rise (soonest first). A pass that never gets above `minEl` is left out: low passes are mostly trees and
 * rooftops. Retired satellites are left out too, as they send nothing. No DOM; the Satellites screen draws the rows.
 */
import { Sgp4, look, passes, type SatDef, type Tle } from './sat.js';

export interface SkyRow {
  norad: number;
  name: string;
  /** Above the horizon right now. */
  up: boolean;
  /** Elevation now, degrees (negative: below the horizon). */
  el: number;
  /** Rise and set of the pass (rise is now or earlier when `up`), ms. */
  aos: number;
  los: number;
  /** The highest the pass gets, degrees. */
  maxEl: number;
  /** Compass bearing where it rises, degrees. */
  aosAz: number;
}

export function skyList(sats: Pick<SatDef, 'norad' | 'name' | 'retired'>[], tles: Map<number, Tle>, lat: number, lon: number, now: number, hours = 3, minEl = 15): SkyRow[] {
  const rows: SkyRow[] = [];
  for (const d of sats) {
    const tle = tles.get(d.norad);
    if (d.retired || !tle) continue;
    let sgp: Sgp4;
    try { sgp = new Sgp4(tle); } catch { continue; }
    const el = look(sgp, now, lat, lon).el;
    const p = passes(sgp, lat, lon, now, hours, 0).find(x => x.maxEl >= minEl && x.los > now);
    if (!p) continue;
    const up = el > 0 && p.aos <= now;
    rows.push({ norad: d.norad, name: d.name, up, el, aos: p.aos, los: p.los, maxEl: p.maxEl, aosAz: p.aosAz });
  }
  return rows.sort((a, b) => a.up !== b.up ? (a.up ? -1 : 1) : a.up ? b.el - a.el : a.aos - b.aos);
}

/** N, NE, E, … for a bearing. */
export const compass = (az: number) => ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round((((az % 360) + 360) % 360) / 45) % 8];

/** "now", "3 min", "1 h 05 min". */
export function inMinutes(ms: number): string {
  const m = Math.max(0, Math.round(ms / 60_000));
  return m < 1 ? 'now' : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`;
}

/** One line for a row: "up now · 34° · sets in 6 min" or "in 42 min · peaks 61° · rises NW". */
export function skyText(r: SkyRow, now: number): string {
  return r.up
    ? `up now · ${Math.max(0, r.el).toFixed(0)}° high · peaks ${r.maxEl.toFixed(0)}° · sets in ${inMinutes(r.los - now)}`
    : `in ${inMinutes(r.aos - now)} · peaks ${r.maxEl.toFixed(0)}° · rises ${compass(r.aosAz)} · ${Math.round((r.los - r.aos) / 60_000)} min long`;
}
