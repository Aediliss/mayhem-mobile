/**
 * FORK: the weather balloon flights heard here, without the page (no DOM, no storage; flight-store.ts keeps them, flights-ui.ts
 * shows them): one record per flight made from what the radio decoded, carried on when the page was closed in between, and the
 * GPX file other map apps open. A flight holds the balloon's own positions, never yours. Our own design.
 */
import type { SondePhase, SondeRow } from './dsp/sonde/track.js';

export type FlightPoint = [lat: number, lon: number, alt: number, ms: number];
export interface Flight {
  id: string;
  /** Type and serial: the same balloon, whenever it was heard. */
  key: string;
  serial: string; type: string; model?: string; hz: number;
  firstMs: number; lastMs: number; phase: SondePhase; maxAlt?: number;
  pts: FlightPoint[];
  /** Where it was last known to be, and when; a balloon that lies there has the mean of its fixes. */
  last?: { lat: number; lon: number; alt: number; ms: number };
  burst?: { lat: number; lon: number; alt: number; ms: number };
  /** Where the last forecast put it down, give or take [doubt] m, unless it was heard lying there. */
  land?: { lat: number; lon: number; doubt: number; ms: number };
  /** Out of a recording: its times are those of the playback. */
  rec?: boolean;
}

/** Heard again within this long, it is the same flight; later, somebody switched it on again (a found one, a new battery). */
export const SAME_FLIGHT_MS = 12 * 3_600_000;
export const KEEP_FLIGHTS = 100;
const MAX_POINTS = 4000;
/** A silence this long breaks the track in the file: no line is drawn over what nobody heard. */
const GAP_MS = 5 * 60_000;

/** What the radio has of a balloon now, as a flight. */
export function flightOf(s: SondeRow, rec = false): Flight {
  const key = `${s.type}:${s.serial}`, times = s.times ?? [];
  const pts = s.track.flatMap((p, i): FlightPoint[] => times[i] === undefined ? [] : [[p[0], p[1], p[2], Math.round(times[i])]]);
  const f: Flight = { id: `${key}:${Math.round(s.firstMs)}`, key, serial: s.serial, type: s.type, hz: s.hz, firstMs: Math.round(s.firstMs), lastMs: Math.round(s.lastMs), phase: s.phase, pts };
  if (s.model) f.model = s.model;
  if (s.maxAlt !== undefined) f.maxAlt = s.maxAlt;
  if (s.lat !== undefined && s.lon !== undefined && s.alt !== undefined) {
    const at = s.phase === 'landed' && s.rest ? s.rest : { lat: s.lat, lon: s.lon, alt: s.alt };
    f.last = { lat: at.lat, lon: at.lon, alt: at.alt, ms: Math.round(s.fixMs ?? s.lastMs) };
  }
  if (s.burst) f.burst = { lat: s.burst.lat, lon: s.burst.lon, alt: s.burst.alt, ms: Math.round(s.burst.ms) };
  if (s.predict) f.land = { lat: s.predict.lat, lon: s.predict.lon, doubt: s.predict.doubt, ms: Math.round((s.fixMs ?? s.lastMs) + s.predict.inS * 1000) };
  if (rec) f.rec = true;
  return f;
}

/** The kept flight that [now] goes on with, if there is one. */
export function sameFlight(kept: Flight[], now: Flight): Flight | undefined {
  return kept.filter(k => k.key === now.key && !!k.rec === !!now.rec && (k.id === now.id || (now.firstMs - k.lastMs < SAME_FLIGHT_MS && k.firstMs - now.lastMs < SAME_FLIGHT_MS)))
    .sort((a, b) => b.lastMs - a.lastMs)[0];
}

/** Points this close in time are the same moment, heard by two radios or saved twice. */
const SAME_MOMENT_MS = 1900;
/** Both tracks in the order of time: of the kept one, every point where the other has none. */
function mergePoints(kept: FlightPoint[], now: FlightPoint[]): FlightPoint[] {
  let i = 0;
  const more = kept.filter(p => {
    while (i < now.length && now[i][3] <= p[3] - SAME_MOMENT_MS) i++;
    return i >= now.length || now[i][3] >= p[3] + SAME_MOMENT_MS;
  });
  return [...more, ...now].sort((a, b) => a[3] - b[3]);
}

/** [now] put onto what was kept: nothing kept is lost, also when [now] comes from a tab that is behind. Doing it twice changes nothing. */
export function mergeFlight(kept: Flight | undefined, now: Flight): Flight {
  if (!kept) return now;
  if (now.rec) return { ...now, id: kept.id };   // a recording played again is the same flight once more, not a longer one
  let pts = mergePoints(kept.pts, now.pts);
  while (pts.length > MAX_POINTS) pts = pts.filter((_, i) => i % 2 === 0 || i === pts.length - 1);
  const newer = now.lastMs >= kept.lastMs, [top, under] = newer ? [now, kept] : [kept, now];
  const out: Flight = { ...under, ...top, id: kept.id, firstMs: Math.min(kept.firstMs, now.firstMs), lastMs: Math.max(kept.lastMs, now.lastMs), pts, phase: top.phase || under.phase };
  const max = Math.max(kept.maxAlt ?? -Infinity, now.maxAlt ?? -Infinity); if (Number.isFinite(max)) out.maxAlt = max;
  if (out.phase === 'landed') delete out.land;
  return out;
}

/** Newest first. */
export const byNewest = (v: Flight[]): Flight[] => [...v].sort((a, b) => b.lastMs - a.lastMs);

/** Where to go for it: where it lies, else where it should have come down, else where it was last heard. */
export const goTo = (f: Flight): { lat: number; lon: number } | null => (f.phase !== 'landed' && f.land) || f.last || null;

// ---- the file
const xml = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]!);
const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d+Z$/, 'Z');

/** GPX 1.1: the track with heights and times, and marks where it burst, was last heard and should have landed. */
export function toGpx(flights: Flight[], creator: string): string {
  const marks: string[] = [], tracks: string[] = [];
  for (const f of flights) {
    const time = (ms: number) => f.rec ? '' : `<time>${iso(ms)}</time>`;   // a playback's times would say the wrong day
    const mark = (p: { lat: number; lon: number; alt?: number; ms: number }, name: string, desc: string, sure = true) =>
      marks.push(`  <wpt lat="${p.lat.toFixed(6)}" lon="${p.lon.toFixed(6)}">${p.alt !== undefined ? `<ele>${p.alt.toFixed(0)}</ele>` : ''}${sure ? time(p.ms) : ''}<name>${xml(`${f.serial} ${name}`)}</name><desc>${xml(desc)}</desc></wpt>`);
    const what = `${f.model ?? f.type} weather balloon on ${(f.hz / 1e6).toFixed(3)} MHz`;
    if (f.burst) mark(f.burst, 'burst', `Burst at ${Math.round(f.burst.alt)} m`);
    if (f.last) mark(f.last, f.phase === 'landed' ? 'landed' : 'last heard', f.phase === 'landed' ? 'Heard lying here' : `Last heard ${Math.round(f.last.alt)} m up`);
    if (f.land && f.phase !== 'landed') mark(f.land, 'landing forecast', `A forecast, give or take ${Math.round(f.land.doubt)} m`, false);
    const segs: FlightPoint[][] = [];
    f.pts.forEach((p, i) => { if (!i || p[3] - f.pts[i - 1][3] > GAP_MS) segs.push([]); segs[segs.length - 1].push(p); });
    if (segs.length) tracks.push(`  <trk><name>${xml(f.serial)}</name><desc>${xml(what)}</desc>\n${segs.map(g => `    <trkseg>\n${g.map(p => `      <trkpt lat="${p[0].toFixed(6)}" lon="${p[1].toFixed(6)}"><ele>${p[2]}</ele>${time(p[3])}</trkpt>`).join('\n')}\n    </trkseg>`).join('\n')}\n  </trk>`);
  }
  return `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="${xml(creator)}" xmlns="http://www.topografix.com/GPX/1/1">\n${[...marks, ...tracks].join('\n')}\n</gpx>\n`;
}
export const gpxName = (f: Flight): string => `balloon-${f.serial.replace(/[^A-Za-z0-9-]+/g, '-') || 'flight'}-${iso(f.firstMs).slice(0, 10)}.gpx`;
