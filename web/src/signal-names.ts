/**
 * FORK: what is known to be on a frequency, for the names on the waterfall: your own lists (channels.ts), favorites and
 * repeaters first, then the stations, airports and repeaters of the area this build is for, then channels that are the
 * same across the US. Where several say something about one frequency, the first of those wins. No DOM.
 */
import { BANDS, NON_HAM } from './bands.js';
import { channelLists, namePrefs, scanLists, type ChanMode } from './channels.js';
import { GMRS_CHANNELS } from './dsp/gmrs/plan.js';
import { HOME_AREA } from './home-area.js';
import { AIRPORTS } from './local/airports.js';
import { FM } from './local/broadcast.js';
import { REPEATERS, localRepeaterName } from './local/repeaters.js';
import { NWR_CHANNELS_HZ, NWR_STATIONS } from './local/weather-radio.js';

/** `rank`: 0 yours, 1 this area's, 2 the same everywhere. `width`: how much of the spectrum is this signal's, Hz. */
export interface SignalName { hz: number; name: string; mode: ChanMode; rank: 0 | 1 | 2; width: number }

const WIDTH: Record<ChanMode, number> = { WFM: 180_000, NFM: 12_500, AM: 8_000, USB: 3_000, LSB: 3_000, '': 12_500 };
const item = (hz: number, name: string, mode: ChanMode, rank: 0 | 1 | 2, width = 0): SignalName => ({ hz, name, mode, rank, width: width || WIDTH[mode] });

/** The same across the US (some of them everywhere). */
function common(): SignalName[] {
  const c = (hz: number, name: string, mode: ChanMode, width = 0) => item(hz, name, mode, 2, width);
  return [
    ...[2.5, 5, 10, 15, 20].map(m => c(Math.round(m * 1e6), 'WWV TIME', 'AM')), ...[3.33, 7.85, 14.67].map(m => c(Math.round(m * 1e6), 'CHU TIME', 'USB')),
    ...BANDS.flatMap(b => b.segments.filter(s => s[2] === 'FT8').map(s => c(s[0], 'FT8', 'USB'))), c(10_136_000, 'FT8', 'USB'),
    c(27_065_000, 'CB 9', 'AM'), c(27_185_000, 'CB 19', 'AM'),
    c(121_500_000, 'AIR GUARD', 'AM'), c(131_550_000, 'ACARS', 'AM'), c(136_975_000, 'VDL2', '', 25_000), c(243_000_000, 'MILITARY GUARD', 'AM'),
    c(144_390_000, 'APRS', 'NFM'), c(145_800_000, 'ISS', 'NFM'), c(146_520_000, '2 M CALLING', 'NFM'), c(446_000_000, '70 CM CALLING', 'NFM'),
    c(156_800_000, 'MARINE 16', 'NFM'), c(161_975_000, 'AIS 1', '', 25_000), c(162_025_000, 'AIS 2', '', 25_000),
    ...NWR_CHANNELS_HZ.map(hz => c(hz, 'NOAA WEATHER', 'NFM')),
    ...NON_HAM.flatMap(b => b.segments.filter(s => s[0] === s[1]).map(s => c(s[0], s[2].toUpperCase(), 'NFM'))),   // MURS and the itinerant dots
    ...GMRS_CHANNELS.map(g => c(g.hz, `${g.kind === 'frs' ? 'FRS' : 'GMRS'} ${g.id}`, 'NFM')),
    c(155_752_500, 'VCALL10', 'NFM'), c(453_212_500, 'UCALL40', 'NFM'), c(851_012_500, '8CALL90', 'NFM'),
    c(315_000_000, 'KEYS · SENSORS', '', 200_000), c(433_920_000, 'KEYS · SENSORS', '', 200_000), c(978_000_000, 'UAT', '', 1_000_000), c(1_090_000_000, 'ADS-B', '', 2_000_000),
  ];
}
/** Around Wichita (local/). */
function local(): SignalName[] {
  const town = (s: string) => s.replace(/\s*\(.*\)$/, '').toUpperCase();
  return [
    ...FM.map(s => item(Math.round(s.mhz * 1e6), s.call.replace(/-FM$/, ''), 'WFM', 1)),
    ...NWR_STATIONS.map(s => item(s.hz, `${s.call} ${town(s.site)}`, 'NFM', 1)),
    ...AIRPORTS.flatMap(a => a.freqs.map(f => item(f.hz, `${a.id} ${f.what}`, 'AM', 1))),
    ...REPEATERS.map(r => item(r.hz, localRepeaterName(r.hz), r.mode === 'FM' || r.mode === 'FM/DMR' ? 'NFM' : '', 1)),
  ];
}

/** Everything of one rank on one frequency becomes one name: "ICT TOWER", "AAO CTAF +2". */
function merge(all: SignalName[]): SignalName[] {
  const at = new Map<number, { s: SignalName; names: Set<string> }>();
  for (const s of all) {
    const h = at.get(s.hz);
    if (!h || s.rank < h.s.rank) at.set(s.hz, { s: { ...s }, names: new Set([s.name]) });
    else if (s.rank === h.s.rank) { h.names.add(s.name); if (!h.s.mode) { h.s.mode = s.mode; h.s.width = s.width; } }
  }
  const out = [...at.values()].map(({ s, names }) => ({ ...s, name: names.size > 1 ? `${s.name} +${names.size - 1}` : s.name })).sort((a, b) => a.hz - b.hz);
  // the same signal written a little differently ("162.5501"): yours stands in for the built-in one beside it
  return out.filter((s, i) => ![out[i - 1], out[i + 1]].some(o => o && o.rank < s.rank && Math.abs(o.hz - s.hz) <= Math.min(2_500, s.width / 2)));
}

/** A favorite nobody named: the app wrote "146.5200 NFM". */
const autoNamed = (n: string) => /^\d+\.\d+ [A-Z0-9-]+$/i.test(n.trim());

let commonNames: SignalName[] | null = null, localNames: SignalName[] | null = null;
/** Every name there is, by frequency. `at`: where the device is, null when it has not said (this area is then assumed). */
export function allNames(favorites: readonly { hz: number; name: string; mode: string }[], at: { lat: number; lon: number } | null): SignalName[] {
  const p = namePrefs(); if (!p.on) return [];
  const built = p.builtin ? [...(commonNames ??= common()), ...(nearHome(at) ? localNames ??= local() : [])] : [];
  const known = new Map(merge(built).map(s => [s.hz, s.name]));
  const hidden = new Set(channelLists().filter(l => !l.show).map(l => l.id));
  const own = scanLists(favorites).filter(l => !hidden.has(l.id)).flatMap(l => l.channels.map(c => {
    const star = l.id === 'fav' && autoNamed(c.name);
    return item(c.hz, star ? `★ ${known.get(c.hz) ?? (c.hz / 1e6).toFixed(3)}` : c.name, c.mode, 0, c.width);
  })).filter(s => s.name);
  return merge([...own, ...built]);
}
/** Within about 100 miles of the area the built-in local names are for. */
export function nearHome(at: { lat: number; lon: number } | null): boolean {
  if (!at) return true;
  const k = Math.PI / 180, x = (at.lon - HOME_AREA.lon) * Math.cos(HOME_AREA.lat * k), y = at.lat - HOME_AREA.lat;
  return Math.hypot(x, y) * 111.2 <= 160;
}
/** The part of a sorted list between two frequencies. */
export function namesBetween(all: readonly SignalName[], lo: number, hi: number): SignalName[] {
  let a = 0, b = all.length;
  while (a < b) { const m = (a + b) >> 1; if (all[m].hz < lo) a = m + 1; else b = m; }
  let e = a; while (e < all.length && all[e].hz <= hi) e++;
  return all.slice(a, e);
}

export interface TagIn { x: number; w: number; score: number }
/**
 * Where the name tags go: [row, left edge] for each, or null where there is no room. The best (lowest score) choose
 * first; each sits over its own frequency, in the lowest free row, and is only pushed sideways by the picture's edges.
 */
export function placeTags(tags: readonly TagIn[], width: number, rows: number, gap: number): ([number, number] | null)[] {
  const out: ([number, number] | null)[] = tags.map(() => null), used: [number, number][][] = Array.from({ length: rows }, () => []);
  for (const i of tags.map((_, k) => k).sort((a, b) => tags[a].score - tags[b].score || tags[a].x - tags[b].x)) {
    const t = tags[i]; if (t.w > width) continue;
    const left = Math.max(0, Math.min(width - t.w, t.x - t.w / 2));
    const row = used.findIndex(r => r.every(([a, b]) => left >= b + gap || left + t.w + gap <= a));
    if (row >= 0) { used[row].push([left, left + t.w]); out[i] = [row, left]; }
  }
  return out;
}
