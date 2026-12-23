/**
 * FORK: FLIGHTS in Weather Balloons (the balloons heard here, also after the page was closed) and the panel of balloons SondeHub
 * reported nearby. It writes the HTML and keeps the flights; main.ts places it. What is said is worked out in flights.ts and
 * sonde-near.ts.
 */
import { flightOf, goTo, type Flight } from './flights.js';
import { FlightStore } from './flight-store.js';
import type { Near } from './sonde-near.js';
import type { SondeRow } from './dsp/sonde/track.js';
import * as U from './units.js';

const DIRS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const ago = (s: number) => s < 90 ? `${Math.max(0, Math.round(s))} s` : s < 5400 ? `${Math.round(s / 60)} min` : s < 172_800 ? `${(s / 3600).toFixed(s < 36_000 ? 1 : 0)} h` : `${Math.round(s / 86_400)} days`;
const when = (ms: number) => new Date(ms).toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
const SAVE_MS = 5000;
/** Writes it only when it changed: text being copied stays selected. */
const drawn = new WeakMap<HTMLElement, string>();
export function setHtml(el: HTMLElement, html: string): void { if (drawn.get(el) !== html) { drawn.set(el, html); el.innerHTML = html; } }

/** Writes down what the radio hears. */
export class FlightLog {
  readonly store = new FlightStore();
  private readonly seen = new Map<string, { rec: boolean; savedMs: number; at: number }>();
  private readonly dropped = new Set<string>();
  private pending = new Map<string, Flight>();
  constructor(private readonly changed: () => void) {}
  load(): void { void this.store.load().then(this.changed); }
  /** A look at the radio's list; [rec]: a recording is playing. */
  heard(rows: SondeRow[], rec: boolean, now = Date.now()): void {
    for (const s of rows) {
      const id = `${s.type}:${s.serial}:${s.firstMs}`; let k = this.seen.get(id);
      if (!k) { k = { rec, savedMs: -1, at: 0 }; this.seen.set(id, k); }   // decided once: its row stays in the list when a radio follows a recording
      if (s.lastMs === k.savedMs || this.dropped.has(id)) continue;
      const f = flightOf(s, k.rec); this.pending.set(id, f);
      if (now - k.at < SAVE_MS) continue;
      k.at = now; k.savedMs = s.lastMs; this.pending.delete(id); void this.store.save(f).then(this.changed);
    }
  }
  /** The page may go away: what was not written yet, now. */
  flush(): void { for (const [id, f] of this.pending) { const k = this.seen.get(id); if (k) k.savedMs = f.lastMs; void this.store.save(f); } this.pending.clear(); }
  remove(id: string, rows: SondeRow[]): void {
    const f = this.store.get(id);
    // still on the radio's list: it would be back in a moment
    if (f) for (const s of rows) if (`${s.type}:${s.serial}` === f.key) { const r = `${s.type}:${s.serial}:${s.firstMs}`; this.dropped.add(r); this.pending.delete(r); }
    void this.store.remove(id).then(this.changed); this.changed();
  }
}

export type FromHere = (lat: number, lon: number) => string;
const ended = (f: Flight): string => f.phase === 'landed' ? 'LANDED' : f.phase === 'ground' ? 'ON THE GROUND' : f.phase === 'descent' ? 'LAST HEARD FALLING' : f.phase === 'ascent' ? 'LAST HEARD CLIMBING' : f.last ? 'HEARD' : 'NO POSITION';

export function flightsHtml(list: Flight[], sel: string, now: number, from: FromHere, kept: boolean): string {
  const note = kept ? '' : '<div class="sd-fnote">This browser does not keep the flights: they are gone when the page closes. Save the ones you want.</div>';
  if (!list.length) return `${note}<div class="sd-fnote">No flights yet. Every balloon your radio decodes is written down here, with its track, and stays when the page is closed.</div>`;
  return `<div class="sd-fhead"><span>${list.length === 1 ? '1 flight' : `${list.length} flights`}, kept in this browser</span><button class="chip" data-fall="gpx" title="one GPX file with every flight">SAVE ALL (GPX)</button></div>${note}` + list.map(f => {
    const to = goTo(f), far = to ? from(to.lat, to.lon) : '';
    return `<div class="mt-card ${sel === `past:${f.id}` ? 'sel' : ''}" data-flight="${esc(f.id)}"><div class="mt-h"><span class="mt-id" style="font-size:16px">${esc(f.serial)}</span><span class="mt-k"><b>${esc(f.model ?? f.type)}</b><small>${esc(ended(f))}${f.rec ? ' · FROM A RECORDING' : ''}</small></span><span class="mt-live">${ago((now - f.lastMs) / 1000)} ago</span></div>`
      + `<div class="lr-name">${esc(when(f.firstMs))} · ${(f.hz / 1e6).toFixed(3)} MHz</div>`
      + (f.last ? `<div class="lr-last">last at ${f.last.lat.toFixed(5)}, ${f.last.lon.toFixed(5)}${f.phase === 'landed' ? '' : ` · ${U.fmtAlt(f.last.alt)} up`}</div>` : '')
      + (f.maxAlt !== undefined ? `<div class="lr-last">highest ${U.fmtAlt(f.maxAlt)}</div>` : '')
      + (far ? `<div class="lr-last">${f.phase !== 'landed' && f.land ? 'landing forecast' : 'there'} ${esc(far)} from you</div>` : '') + '</div>';
  }).join('');
}

/** [short]: over the map only the first three, so that the map can be seen. */
const fields = (all: [string, string | false | undefined][], short = false) => `<div class="mt-fields">${all.filter(x => x[1]).slice(0, short ? 3 : undefined).map(([n, v]) => `<div><b>${esc(n)}</b><span>${esc(v as string)}</span></div>`).join('')}</div>`;
const place = (p: { lat: number; lon: number }) => `${p.lat.toFixed(5)}, ${p.lon.toFixed(5)}`;

export function flightDetail(f: Flight, onMap: boolean, from: FromHere): string {
  const to = goTo(f);
  return `<div class="mt-dh wrap"><b>${esc(f.serial)}</b><span>${esc(ended(f))}</span>${f.last && !onMap ? '<button class="chip" data-sdo="map">MAP</button>' : ''}<button class="chip" data-sdo="gpx" title="the track as a file for other map apps">SAVE GPX</button>`
    + (to ? `<a class="chip" target="_blank" rel="noopener noreferrer" style="text-decoration:none;display:inline-flex;align-items:center" href="https://www.google.com/maps/dir/?api=1&amp;destination=${to.lat.toFixed(5)},${to.lon.toFixed(5)}&amp;travelmode=driving">DIRECTIONS</a>` : '')
    + `<button class="chip" data-sdo="forget">DELETE</button><button class="chip" data-sdo="close" aria-label="close">✕</button></div>`
    + fields([['LAST POSITION', f.last && place(f.last)], ['HEIGHT THERE', f.last && U.fmtAlt(f.last.alt)], [f.rec ? 'PLAYED' : 'HEARD THERE', f.last && when(f.last.ms)], ['FROM YOU', f.last && from(f.last.lat, f.last.lon)],
      ['LANDING FORECAST', f.phase !== 'landed' && f.land && `${place(f.land)}, give or take ${U.fmtDist(f.land.doubt / 1000)}`], ['FORECAST FROM YOU', f.phase !== 'landed' && f.land && from(f.land.lat, f.land.lon)],
      ['TYPE', f.model ?? f.type], ['FREQUENCY', `${(f.hz / 1e6).toFixed(4)} MHz`], ['FIRST HEARD', when(f.firstMs)], ['LAST HEARD', when(f.lastMs)],
      ['HIGHEST', f.maxAlt !== undefined && U.fmtAlt(f.maxAlt)], ['BURST', f.burst && `${U.fmtAlt(f.burst.alt)} at ${when(f.burst.ms)}`], ['TRACK', `${f.pts.length} points`]], onMap);
}

const SAY: Record<Near['state'], string> = { up: 'climbing', fall: 'falling', float: 'in the air', 'falling-by-now': 'should be falling by now', down: 'should be down by now' };
/** [listen]: what your radio does about them, one sentence. */
export function nearHtml(near: Near[], sel: string, askedMs: number, now: number, listen: string): string {
  if (!near.length) return '';
  const up = near.filter(n => n.state !== 'down').length;
  return `<div class="sd-sites sd-near"><div class="sd-sh">${up ? `${up} IN THE AIR NEAR YOU` : 'CAME DOWN NEAR YOU'}</div><div class="sd-nnote">Heard by others on SondeHub, asked ${ago((now - askedMs) / 1000)} ago. ${esc(listen)}</div>`
    + near.slice(0, 8).map(n => `<button class="sd-site ${sel === `hub:${n.s.serial}` ? 'sel' : ''} ${n.state === 'down' ? 'dim' : ''}" data-hub="${esc(n.s.serial)}"><div class="sd-sn"><b>${n.s.mhz !== null ? `${n.s.mhz.toFixed(3)} MHz` : 'frequency not reported'}</b><small>${esc(n.s.type)} ${esc(n.s.serial)}</small></div>`
      + `<div class="sd-sw"><b class="${n.state === 'down' ? '' : 'ok'}">${U.fmtDist(n.km)} ${DIRS[Math.round(n.deg / 45) % 8]} · ${U.fmtAlt(n.s.alt)}</b><br>${SAY[n.state]} · ${ago(n.ageS)} ago</div></button>`).join('') + '</div>';
}
export function nearDetail(n: Near, onMap: boolean): string {
  const s = n.s;
  return `<div class="mt-dh wrap"><b>${esc(s.serial)}</b><span>${esc(`${s.type} · NOT HEARD BY YOUR RADIO`)}</span>${onMap ? '' : '<button class="chip" data-sdo="map">MAP</button>'}<button class="chip" data-sdo="close" aria-label="close">✕</button></div>`
    + fields([['LISTEN ON', s.mhz !== null && `${s.mhz.toFixed(3)} MHz`], ['BY NOW', SAY[n.state]], ['REPORTED', `${ago(n.ageS)} ago`], ['POSITION THEN', place(s)], ['FROM YOU', `${U.fmtDist(n.km)} ${DIRS[Math.round(n.deg / 45) % 8]}`], ['HEIGHT THEN', U.fmtAlt(s.alt)],
      ['CLIMB', s.climb !== null && U.fmtClimb(s.climb)], ['GROUND SPEED', s.speedMs !== null && U.fmtSpeedMs(s.speedMs)], ...s.fields.filter(x => !x.name.startsWith('THEIR')).map(x => [x.name, U.fmtText(x.value)] as [string, string])], onMap);
}
