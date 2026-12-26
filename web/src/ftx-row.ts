/**
 * FORK: a row of the FT8-family list on a page with room for it: beside the message, where the station you hear is, how
 * far and which way, and whether the logbook has it. The country comes from the callsign's prefix, the distance from the
 * grid square it sent, now or earlier; a line without a callsign gets neither.
 */
import { bandOfHz, distanceBearing, gridToLatLon, offlineInfo, parseCall, type Qso } from './callsign.js';
import { cleanCall } from './ham-spots.js';
import { ftxContact } from './ftx-line.js';
import { qsoBand } from './logbook.js';
import type { Ft8Row } from './ham-rows.js';
import { escapeHtml as esc } from './util/html.js';

/** What the logbook holds, made once for a whole list: callsign and band, and the countries. */
export interface Worked { empty: boolean; calls: Set<string>; countries: Set<string> }
export function workedIn(log: Qso[]): Worked {
  const calls = new Set<string>(), countries = new Set<string>();
  // countries by prefix on both sides: a file's own names ("UNITED STATES OF AMERICA") would never match
  for (const q of log) { calls.add(`${parseCall(q.call).base}|${qsoBand(q)}`); const c = offlineInfo(q.call).country; if (c) countries.add(c); }
  return { empty: !log.length, calls, countries };
}
export interface Who { call: string; country: string; km: number | null; deg: number; note: '' | 'worked' | 'new country' }
export function whoIs(r: Ft8Row, o: { beacon: boolean; dial: number; me: { lat: number; lon: number } | null; worked: Worked; gridOf: (call: string) => string }): Who | null {
  if (/<\.\.\.>/.test(r.text)) return null;   // a callsign sent as a hash nobody has spelled out yet: which one is missing is not told apart
  const x = ftxContact(r.text, r.snr, o.beacon), call = cleanCall(x.call), p = parseCall(call);
  if (!call || !/^[A-Z0-9]{1,3}\d[A-Z]{1,4}$/.test(p.base)) return null;
  const country = offlineInfo(call).country ?? '', there = gridToLatLon(x.grid || o.gridOf(call));
  const d = o.me && there ? distanceBearing(o.me.lat, o.me.lon, there.lat, there.lon) : null;
  const note = o.worked.empty ? '' : o.worked.calls.has(`${p.base}|${bandOfHz(o.dial)}`) ? 'worked' : country && !o.worked.countries.has(country) ? 'new country' : '';
  return { call, country, km: d ? d.km : null, deg: d ? d.deg : 0, note };
}
const DIRS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
export const compass = (deg: number): string => DIRS[Math.round(((deg % 360) + 360) % 360 / 45) % 8];

export function ftxRowHtml(r: Ft8Row, i: number, w: Who | null, dist: (km: number) => string): string {
  const far = w?.km != null ? `${dist(w.km)} ${compass(w.deg)}` : '';
  return `<div class="li tap fx ${i % 2 ? 'alt' : ''} ${/^CQ /.test(r.text) ? 'gold' : ''}" data-ft8i="${i}"><span>${esc(r.utc)}</span><span class="n">${esc(String(r.snr))}</span><span class="n fx-dt">${r.dt.toFixed(1)}</span><span class="n fx-hz">${esc(String(r.hz))}</span><b>${esc(r.text)}</b><span class="fx-who">${w?.note ? `<i class="${w.note === 'worked' ? 'old' : 'new'}">${w.note}</i>` : ''}${esc([w?.country, far].filter(Boolean).join(' · '))}</span></div>`;
}
export const FTX_HEAD = '<div class="li fx fx-head"><span>UTC</span><span class="n">SNR</span><span class="n fx-dt">DT</span><span class="n fx-hz">Hz</span><b>MESSAGE</b><span class="fx-who">FROM</span></div>';
