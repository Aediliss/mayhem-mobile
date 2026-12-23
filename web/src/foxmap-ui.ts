/**
 * FORK: the map under Fox Hunt: the bearings taken so far as lines from where they were taken, and the area they cross in.
 * What it says is worked out in foxmap.ts. Bearings stay in this browser; the only thing that leaves the page is the
 * crossing, when you tap DIRECTIONS (and the map's own tiles). Where you are is asked for on a tap, never before.
 */
import { GeoMap, GEO_ROUGH_M, mapStart, type GeoItem } from './geomap.js';
import { mapsUrl, wayTo, type Place } from './chase.js';
import { declination } from './magnetic.js';
import { crossBearings, loadBearings, reachKm, rayTo, saveBearings, type Bearing, type Crossing } from './foxmap.js';
import type { FoxBearing } from './foxhunt.js';
import * as U from './units.js';

export interface FoxMapHost {
  /** The bearing there is now, by the compass, and the frequency hunted. */
  now(): { bearing: FoxBearing | null; hz: number };
  /** It was put on the map: the next one begins afresh. */
  taken(): void;
  log(line: string): void;
}
const KEY = 'mm.foxBearings';
const DIRS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
/** Another frequency is another fox. */
const SAME_HZ = 5000;
/** A finger on the map, m. */
const TAP_M = 25;

export class FoxMapUi {
  private all: Bearing[] | null = null; private el: HTMLElement | null = null; private map: GeoMap | null = null; private drawn = ''; private fitted = '';
  /** Taken, and waiting for the place it was taken at: from the phone, or ([hand]) from a tap on the map. */
  private wait: { b: FoxBearing; hz: number; ms: number; hand: boolean; why: string } | null = null;
  constructor(private readonly h: FoxMapHost) {}

  private get list(): Bearing[] { if (!this.all) { try { this.all = loadBearings(localStorage.getItem(KEY), Date.now()); } catch { this.all = []; } } return this.all; }
  private keep(v: Bearing[]): void { this.all = v; try { localStorage.setItem(KEY, saveBearings(v)); } catch { /* storage blocked: kept until the page goes */ } this.refresh(); }
  private mine(): Bearing[] { const hz = this.h.now().hz; return this.list.filter(b => Math.abs(b.hz - hz) <= SAME_HZ); }

  /** Into a fresh screen (it is built anew on every change of a setting); the map itself is carried over. */
  mount(host: HTMLElement): void {
    if (!this.el) {
      const el = this.el = document.createElement('div'); el.className = 'panel fx';
      el.innerHTML = `<button class="chip fx-add" data-do="add"></button><div class="fx-say" role="status"></div><button class="chip" data-do="hand" hidden>SHOW IT ON THE MAP MYSELF</button><button class="chip" data-do="drop" hidden>CANCEL</button>
        <div class="fx-map panel map" hidden></div><div class="fx-list"></div><div class="fx-end"><a class="cz-go" target="_blank" rel="noopener noreferrer">DIRECTIONS</a><button class="chip" data-do="clear">CLEAR MAP</button></div>`;
      el.onclick = e => {
        const t = (e.target as HTMLElement).closest<HTMLElement>('[data-do]'), what = t?.dataset.do;
        if (what === 'add') this.add(); else if (what === 'hand') { if (this.wait) { this.wait.hand = true; this.wait.why = ''; this.refresh(); } } else if (what === 'drop') { this.wait = null; this.refresh(); }
        else if (what === 'clear') { const m = new Set(this.mine()); this.keep(this.list.filter(b => !m.has(b))); } else if (what === 'del') this.keep(this.list.filter(b => b.id !== t!.dataset.id));
      };
    }
    host.appendChild(this.el);
    if (this.map && !this.map.ready) this.map = null;   // left before it had loaded
    this.drawn = ''; this.refresh(); this.map?.invalidate();
  }

  private add(): void {
    const { bearing, hz } = this.h.now(); if (!bearing) return;
    const w: NonNullable<typeof this.wait> = this.wait = { b: bearing, hz, ms: Date.now(), hand: false, why: '' };
    this.h.taken(); this.refresh();
    const hand = (why: string) => { if (this.wait === w && !w.hand) { w.hand = true; w.why = why; this.refresh(); } };
    if (!('geolocation' in navigator)) { hand('This browser gives no location.'); return; }
    navigator.geolocation.getCurrentPosition(p => {
      if (this.wait !== w || w.hand) return;
      const c = p.coords; if (!(c.accuracy <= GEO_ROUGH_M)) { hand('Your location is only approximate.'); return; }   // a guess from the network: another city, often
      this.place({ lat: c.latitude, lon: c.longitude }, c.accuracy);
    }, e => hand(e.code === 1 ? 'Your location is blocked for this site.' : 'Your location was not found.'), { enableHighAccuracy: true, maximumAge: 0, timeout: 20_000 });
  }
  private place(p: Place, acc: number): void {
    const w = this.wait; if (!w) return; this.wait = null;
    const deg = (w.b.deg + declination(p.lat, p.lon, w.ms) + 360) % 360;
    this.keep([...this.list, { id: `${w.ms}`, lat: p.lat, lon: p.lon, acc, deg, spread: w.b.spreadDeg, both: w.b.both, hz: w.hz, ms: w.ms }]);
  }

  /** Called a few times a second: only what changed is written, so a tap on a button is never lost. */
  refresh(): void {
    const el = this.el; if (!el?.isConnected) return;
    const w = this.wait, { bearing, hz } = this.h.now(), bs = this.mine(), $ = <T extends HTMLElement>(s: string) => el.querySelector<T>(s)!;
    const add = $<HTMLButtonElement>('.fx-add'), label = w ? `BEARING ${w.b.deg}° TAKEN` : bearing ? `ADD THIS BEARING (${bearing.deg}°)` : 'ADD THIS BEARING';
    if (add.textContent !== label) add.textContent = label; add.disabled = !!w || !bearing;
    const key = `${hz} ${w?.ms ?? ''} ${w?.hand ?? ''} ${this.list.map(b => b.id).join()} ${this.map?.ready ?? ''}`; if (key === this.drawn) return; this.drawn = key;
    const c = crossBearings(bs), nr = (id: string | null) => bs.findIndex(b => b.id === id) + 1;
    const say = $('.fx-say'); say.textContent = w ? (w.hand ? `${w.why ? `${w.why} ` : ''}Tap the map where you stood.` : 'Finding where you are…') : this.say(c, bs, nr(c.odd));
    if (c.state === 'ok' && !w) { const b = document.createElement('b'); b.textContent = 'THE FOX: '; say.prepend(b); }
    $('[data-do="hand"]').hidden = !w || w.hand; $('[data-do="drop"]').hidden = !w;
    const box = $('.fx-map'); box.hidden = !bs.length && !w?.hand;
    $('.fx-list').innerHTML = bs.map((b, i) => `<div class="fx-row ${b.id === c.odd ? 'odd' : ''}"><b>${i + 1}</b><span>${Math.round(b.deg) % 360}°${b.both ? ` or ${Math.round(b.deg + 180) % 360}°` : ''} true ±${b.spread}° <small>${new Date(b.ms).toTimeString().slice(0, 5)} · place ±${U.fmtDist(b.acc / 1000)}</small></span><button class="ib" data-do="del" data-id="${b.id}" title="take bearing ${i + 1} off the map" aria-label="take bearing ${i + 1} off the map">✕</button></div>`).join('');
    $('.fx-end').hidden = !bs.length;
    const go = $<HTMLAnchorElement>('.cz-go'); go.hidden = !c.at; if (c.at) go.href = mapsUrl(c.at, wayTo(bs[bs.length - 1], c.at).km < 1.5);
    if (!box.hidden) this.draw(box, bs, c, !!w);
  }
  private say(c: Crossing, bs: Bearing[], odd: number): string {
    const others = this.list.length - bs.length, more = others ? ` (${others} for other frequencies kept.)` : '';
    if (c.state === 'ok') { const last = bs[bs.length - 1], way = wayTo(last, c.at!); return `${U.fmtDist(way.km)} ${DIRS[Math.round(way.deg / 45) % 8]} of bearing ${bs.length}, give or take ${U.fmtDist(c.doubtM! / 1000)}.${bs.length === 2 ? ' A third bearing checks it.' : ''}`; }
    return { none: `Bearings from two places cross where the fox is.${more}`, one: 'Now go some way to the side of that line, not along it, and take another.', close: 'These were taken almost at the same place. Go farther to the side and take another.',
      narrow: 'The lines run nearly side by side, so how far it is stays open. Go farther to the side and take another.', apart: 'These bearings point away from each other: at least one is wrong (a reflection?). Take another.',
      odd: bs.length === 3 ? 'The three bearings do not meet: one is wrong (a reflection?). Take another, or take one off.' : `Bearing ${odd} does not fit the others (a reflection?). Take it off, or take another.` }[c.state];
  }
  private draw(box: HTMLElement, bs: Bearing[], c: Crossing, waiting: boolean): void {
    this.map ??= new GeoMap(box, { home: null, start: mapStart(bs[0] ?? null), onPick: () => undefined, onMapTap: (lat, lon) => { if (this.wait?.hand) this.place({ lat, lon }, TAP_M); }, fitPins: true, steady: true, twoFinger: true, log: this.h.log });
    const m = this.map, km = reachKm(bs, c.at), items: GeoItem[] = bs.map((b, i) => ({ id: b.id, lat: b.lat, lon: b.lon, label: `${i + 1}`, kind: 'station', color: 'var(--ok)' }));
    if (c.at) items.push({ id: 'fox', ...c.at, label: 'FOX', kind: 'landing' });
    const from = (b: Bearing): [number, number] => [b.lat, b.lon];
    m.setPaths(bs.flatMap(b => (b.both ? [b.deg, b.deg + 180] : [b.deg]).flatMap(d => [{ pts: [from(b), rayTo(b, d, km)], dashed: b.id === c.odd }, ...[-b.spread, b.spread].map(s => ({ pts: [from(b), rayTo(b, d + s, km)], dashed: true, faint: true }))])));
    m.setShapes(c.area && !waiting ? [{ id: 'area', pts: c.area, line: false, color: 'var(--accent2)', dashed: true }] : []);   // off while a tap is awaited: it would take the tap
    m.update(items, 'fox');
    const pts: [number, number][] = [...items.map(i => [i.lat, i.lon] as [number, number]), ...(c.area ?? bs.map(b => rayTo(b, b.deg, km)))], fit = pts.length ? JSON.stringify(pts) : '';
    if (fit !== this.fitted) { this.fitted = fit; if (m.follow || !pts.length) m.fitTo(pts); }
    m.invalidate();
  }
}
