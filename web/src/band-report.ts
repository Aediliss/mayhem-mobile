/**
 * FORK: the band report: how each HF band is doing over you right now, as good, fair or poor. No DOM (ui/band-shade.ts
 * puts it on the band buttons).
 *
 * Three things decide it:
 *  - what the ionosphere reflects: NOAA SWPC's GloTEC map, measured from satellite signals every ten minutes on a
 *    2.5° x 5° grid. The F2 layer's peak density gives its critical frequency (8.98 √N), and its height the factor
 *    to the highest frequency that comes back down on a 3000 km hop (Shimazaki, hmF2 = 1490 / M - 176);
 *  - what the sunlit D layer soaks up on the low bands: a rule of thumb from the sun's height;
 *  - solar flares and polar cap events: NOAA's D-RAP map of absorption.
 *
 * It says nothing above 30 MHz: 6 m opens by sporadic E and 2 m by the weather, which none of these measure.
 */

export type Cond = 'good' | 'fair' | 'poor';
export const COND_WORD: Record<Cond, string> = { good: 'Good', fair: 'Fair', poor: 'Poor' };

/** The sky over one place: the highest usable frequency overhead and the best around it, and D-RAP's 1 dB frequency (MHz). */
export interface BandSky { ms: number; mufHere: number; mufBest: number; drap: number }
export interface CondWhy { cond: Cond; why: string }

const HF_LO = 1.5e6, HF_HI = 30e6;
/** The report counts for this long after NOAA's map was measured. */
export const SKY_MAX_AGE_MS = 2 * 3600_000;

const RAD = Math.PI / 180;
/** Sine of the sun's height above the horizon (a day-of-year formula, good to about a degree). */
export function sunSin(lat: number, lon: number, ms: number): number {
  const d = new Date(ms), day = (ms - Date.UTC(d.getUTCFullYear(), 0, 1)) / 86_400_000;
  const g = 2 * Math.PI * day / 365.25, dec = -23.44 * RAD * Math.cos(g + 2 * Math.PI * 10 / 365.25);
  const eqMin = 9.87 * Math.sin(2 * (g - 1.39)) - 7.53 * Math.cos(g - 1.39) - 1.5 * Math.sin(g - 1.39);
  const hour = ((ms % 86_400_000) / 3_600_000 + eqMin / 60 + lon / 15 - 12) * 15 * RAD;
  return Math.sin(lat * RAD) * Math.sin(dec) + Math.cos(lat * RAD) * Math.cos(dec) * Math.cos(hour);
}

/** The highest frequency (MHz) a 3000 km hop brings back, from the F2 peak's density (electrons a cubic meter) and height (km). */
export const mufMhz = (nmF2: number, hmF2: number): number => 8.98e-6 * Math.sqrt(nmF2) * 1490 / (hmF2 + 176);

const RANK: Cond[] = ['good', 'fair', 'poor'];
/** How a frequency is doing, and the reason in a few words; null outside HF or when the report is too old. */
export function condition(hz: number, sky: BandSky | null, lat: number, lon: number, now: number): CondWhy | null {
  if (!sky || hz < HF_LO || hz >= HF_HI || now - sky.ms > SKY_MAX_AGE_MS) return null;
  const f = hz / 1e6, sun = Math.max(0, sunSin(lat, lon, now));
  const muf = sky.mufHere.toFixed(0), best = sky.mufBest.toFixed(0);
  const reflect: CondWhy = f <= 0.85 * sky.mufHere ? { cond: 'good', why: `the ionosphere over you carries up to about ${muf} MHz` }
    : f <= sky.mufBest ? { cond: 'fair', why: `only in some directions, the ionosphere around you carries at most about ${best} MHz` }
    : { cond: 'poor', why: `too high for now, the ionosphere around you carries up to about ${best} MHz` };
  const lo = 7.5 * Math.sqrt(sun);   // about where daytime absorption starts to bite
  const absorb: CondWhy = f < 0.75 * lo ? { cond: 'poor', why: 'daylight absorbs it, better after dark' }
    : f < 1.3 * lo ? { cond: 'fair', why: 'daylight absorbs some of it, better after dark' } : { cond: 'good', why: '' };
  const flare: CondWhy = f < 0.6 * sky.drap ? { cond: 'poor', why: 'a solar flare or storm is absorbing it' }
    : f < sky.drap ? { cond: 'fair', why: 'a solar flare or storm absorbs some of it' } : { cond: 'good', why: '' };
  return [reflect, absorb, flare].reduce((a, b) => (RANK.indexOf(b.cond) > RANK.indexOf(a.cond) ? b : a));
}

// ---- NOAA's files ---------------------------------------------------------------------------------------------------

const SWPC = 'https://services.swpc.noaa.gov';
const COLS = 72, ROWS = 72, CELL_BYTES = 483.5, PAD_CELLS = 30;
export interface Cell { lat: number; lon: number; nm: number; hm: number }

/** The byte range of a GloTEC file (2.4 MB) that holds the cells around a point: rows of longitude, south to north. */
export function cellRange(lat: number, lon: number): [number, number] {
  const row = Math.max(0, Math.min(ROWS - 1, Math.floor((lat + 90) / 2.5))), col = Math.max(0, Math.min(COLS - 1, Math.floor((lon + 180) / 5)));
  const i = row * COLS + col;
  return [Math.max(0, Math.round((i - PAD_CELLS) * CELL_BYTES)), Math.round((i + PAD_CELLS) * CELL_BYTES)];
}
/** The whole cells in a piece of a GloTEC file; damaged or missing values are left out. */
export function parseCells(text: string): Cell[] {
  const out: Cell[] = [], re = /"coordinates":\s*\[\s*([-\d.]+),\s*([-\d.]+)\s*\]\s*\},\s*"properties":\s*\{([^}]*)\}/g;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const num = (k: string) => Number(new RegExp(`"${k}":\\s*([-+\\d.eE]+)`).exec(m![3])?.[1] ?? NaN);
    const nm = num('NmF2'), hm = num('hmF2');
    if (nm > 1e9 && nm < 1e14 && hm >= 150 && hm <= 700) out.push({ lat: Number(m[2]), lon: Number(m[1]), nm, hm });
  }
  return out;
}
/** Degrees of longitude between two places, the short way round. */
const dLon = (a: number, b: number): number => Math.abs(((a - b + 540) % 360 + 360) % 360 - 180);
/** D-RAP's table: the frequency (MHz) that loses 1 dB at a place; 0 when the table cannot be read there. */
export function parseDrap(text: string, lat: number, lon: number): number {
  const lines = text.split('\n'), head = lines.find(l => /^\s+-?\d+(\s+-?\d+){20,}\s*$/.test(l));
  if (!head) return 0;
  const lons = head.trim().split(/\s+/).map(Number), col = lons.reduce((b, v, i) => (dLon(v, lon) < dLon(lons[b], lon) ? i : b), 0);
  let best = 0, off = Infinity;
  for (const l of lines) {
    const m = /^\s*(-?\d+)\s*\|(.*)$/.exec(l); if (!m) continue;
    const d = Math.abs(Number(m[1]) - lat), v = Number(m[2].trim().split(/\s+/)[col]);
    if (d < off && Number.isFinite(v)) { off = d; best = v; }
  }
  return off <= 5 ? best : 0;
}
/** The sky at a place from the cells around it: overhead, and the best within about one hop's middle (20° of longitude, 12° of latitude). */
export function skyFrom(cells: Cell[], drap: number, lat: number, lon: number, ms: number): BandSky | null {
  let here: Cell | null = null, near = Infinity, best = 0;
  for (const c of cells) {
    const x = dLon(c.lon, lon), y = Math.abs(c.lat - lat);
    if (x > 20 || y > 12) continue;
    if (Math.hypot(x / 5, y / 2.5) < near) { near = Math.hypot(x / 5, y / 2.5); here = c; }
    best = Math.max(best, mufMhz(c.nm, c.hm));
  }
  return here && near <= 1.5 ? { ms, mufHere: mufMhz(here.nm, here.hm), mufBest: best, drap } : null;
}

async function text(url: string, range?: [number, number]): Promise<string> {
  const r = await fetch(url, range ? { headers: { Range: `bytes=${range[0]}-${range[1]}` } } : undefined);
  if (!r.ok) throw new Error(`NOAA: HTTP ${r.status}`);
  return r.text();
}
/** Asks NOAA for the sky over a place: the newest map's name, the pieces of it that hold that region, and D-RAP. */
export async function fetchSky(lat: number, lon: number): Promise<BandSky | null> {
  const list = JSON.parse(await text(`${SWPC}/products/glotec/geojson_2d_urt.json`)) as { url: string; time_tag: string }[];
  const drap = await text(`${SWPC}/text/drap_global_frequencies.txt`).then(t => parseDrap(t, lat, lon), () => 0);
  const south = lat - Math.sign(lat || 1) * 10;   // 10° toward the equator, where the ionosphere carries more
  // the list can name a map a little before it can be fetched: then the one before it, ten minutes older, does
  for (const m of list.slice(-3).reverse()) {
    const ms = Date.parse(m.time_tag);
    if (!/^\/products\/glotec\/[\w/.-]+$/.test(m.url) || !Number.isFinite(ms)) continue;
    try {
      const [a, b] = await Promise.all([text(SWPC + m.url, cellRange(lat, lon)), text(SWPC + m.url, cellRange(south, lon))]);
      const sky = skyFrom([...parseCells(a), ...parseCells(b)], drap, lat, lon, ms);
      if (sky) return sky;
    } catch { /* not there yet */ }
  }
  return null;
}
