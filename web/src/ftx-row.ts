/**
 * FORK: a row of the FT8-family list on a page with room for it: beside the message, where the station you hear is, how
 * far and which way, and whether the logbook has it. The country comes from the callsign's prefix, the distance from the
 * grid square it sent, now or earlier; a line without a callsign gets neither.
 */
import { bandOfHz, distanceBearing, gridToLatLon, offlineInfo, parseCall, stationKey, type Qso } from './callsign.js';
import { cleanCall } from './ham-spots.js';
import { ftxContact } from './ftx-line.js';
import { qsoBand } from './logbook.js';
import type { Ft8Row } from './ham-rows.js';
import { callFlag, flagHtml } from './flags.js';
import { escapeHtml as esc } from './util/html.js';

/** The start of a decode's slot in ms, from the UTC time in its row (HHMM or HHMMSS): the last time the clock said that. */
export function slotMs(utc: string, now: number): number {
  const m = /^(\d\d)(\d\d)(\d\d)?$/.exec(utc.replace(/:/g, '')); if (!m) return now;
  const d = new Date(now), t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), +m[1], +m[2], +(m[3] ?? 0));
  return t > now + 60_000 ? t - 86_400_000 : t;
}
/** Marks new decodes with the mode, dial and time they were heard at: the list outlives a change of band or mode. */
export const heardWith = (list: Ft8Row[], mode: string, dial: number, now: number): Ft8Row[] => list.map(r => ({ ...r, mode, dial, ts: slotMs(r.utc, now) }));
const BEACONS = /^(WSPR|FST4W)$/;
export const isBeacon = (r: Ft8Row): boolean => BEACONS.test(r.mode ?? '');
/** The mode and band of a row, for the line above rows that were heard with another one. */
const heardOn = (r: Ft8Row): string => [r.mode ?? '', bandOfHz(r.dial ?? 0)].filter(Boolean).join(' · ');

/** What the logbook holds, made once for a whole list: callsign and band, and the countries. */
export interface Worked { empty: boolean; calls: Set<string>; countries: Set<string> }
export function workedIn(log: Qso[]): Worked {
  const calls = new Set<string>(), countries = new Set<string>();
  // countries by prefix on both sides: a file's own names ("UNITED STATES OF AMERICA") would never match
  for (const q of log) { calls.add(`${stationKey(q.call)}|${qsoBand(q)}`); const c = offlineInfo(q.call).country; if (c) countries.add(c); }
  return { empty: !log.length, calls, countries };
}
export interface Who { call: string; country: string; km: number | null; deg: number; note: '' | 'worked' | 'new country' }
export function whoIs(r: Ft8Row, o: { beacon: boolean; dial: number; me: { lat: number; lon: number } | null; worked: Worked; gridOf: (call: string) => string }): Who | null {
  const x = ftxContact(r.text, r.snr, o.beacon), call = cleanCall(x.call), p = parseCall(call);   // <...>, a hash nobody has spelled out yet, is no call: the sender's place in the line decides
  if (!call || !/^[A-Z0-9]{1,3}\d[A-Z]{1,4}$/.test(p.base)) return null;
  const country = offlineInfo(call).country ?? '', there = gridToLatLon(x.grid || o.gridOf(call));
  const d = o.me && there ? distanceBearing(o.me.lat, o.me.lon, there.lat, there.lon) : null;
  const note = o.worked.empty ? '' : o.worked.calls.has(`${stationKey(call)}|${bandOfHz(o.dial)}`) ? 'worked' : country && !o.worked.countries.has(country) ? 'new country' : '';
  return { call, country, km: d ? d.km : null, deg: d ? d.deg : 0, note };
}
const DIRS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
export const compass = (deg: number): string => DIRS[Math.round(((deg % 360) + 360) % 360 / 45) % 8];

/** The rows, newest first, with a line naming the mode and band wherever they change from the ones on now. */
export function ftxListHtml(rows: Ft8Row[], now: { mode: string; dial: number }, o: { me: { lat: number; lon: number } | null; worked: Worked; gridOf: (call: string) => string }, dist: (km: number) => string): string {
  let on = heardOn({ mode: now.mode, dial: now.dial } as Ft8Row);
  return FTX_HEAD + rows.map((r, i) => {
    const h = heardOn(r), line = h !== on ? `<div class="li fx-on">${esc(h)}</div>` : ''; on = h;
    return line + ftxRowHtml(r, i, whoIs(r, { ...o, beacon: isBeacon(r), dial: r.dial ?? now.dial }), dist);
  }).join('');
}
export function ftxRowHtml(r: Ft8Row, i: number, w: Who | null, dist: (km: number) => string): string {
  const far = w?.km != null ? `${dist(w.km)} ${compass(w.deg)}` : '';
  return `<div class="li tap fx ${i % 2 ? 'alt' : ''} ${/^CQ /.test(r.text) ? 'gold' : ''}" data-ft8i="${i}"><span>${esc(r.utc)}</span><span class="n">${esc(String(r.snr))}</span><span class="n fx-dt">${r.dt.toFixed(1)}</span><span class="n fx-hz">${esc(String(r.hz))}</span><b>${esc(r.text)}</b><span class="fx-who">${w?.note ? `<i class="${w.note === 'worked' ? 'old' : 'new'}">${w.note}</i>` : ''}${flagHtml(callFlag(w?.call))}${esc([w?.country, far].filter(Boolean).join(' · '))}</span></div>`;
}
export const FTX_HEAD = '<div class="li fx fx-head"><span>UTC</span><span class="n">SNR</span><span class="n fx-dt">DT</span><span class="n fx-hz">Hz</span><b>MESSAGE</b><span class="fx-who">FROM</span></div>';
