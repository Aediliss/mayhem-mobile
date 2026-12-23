/**
 * FORK: the chase screen of Weather Balloons: a map with you, the balloon and its landing place, a countdown, the way there
 * (an arrow that turns with the phone) and a signal meter for the last stretch on foot. It covers the page while it is open.
 * What it says is worked out in chase.ts. Your position stays in this page: the only thing that leaves it is the
 * balloon's place, when you tap DIRECTIONS. Receive only.
 */
import { GeoMap, GEO_ROUGH_M, mapStart, type GeoItem } from './geomap.js';
import { headingOf } from './foxhunt.js';
import * as U from './units.js';
import type { SondeRow } from './dsp/sonde/track.js';
import { ChaseMeter, arrowDeg, countdown, facingOf, freshest, loadChase, mapsUrl, onFoot, ring, saveChase, targetOf, wayTo, type Fix, type MeterMsg, type Target } from './chase.js';

export interface ChaseHost {
  /** The balloon as the radio has it now, if it has it. */
  row(serial: string): SondeRow | undefined;
  /** The radio: whether it runs, and its gain in dB (null: not known, the tuner sets it by itself). */
  radio(): { running: boolean; gainDb: number | null; amp: boolean };
  post(m: unknown): void;
  connect(): void;
  ampOff(): void;
  /** A position came in. */
  onFix(f: Fix): void;
  onClose(): void;
  log(line: string): void;
}
type Where = 'none' | 'asking' | 'ok' | 'rough' | 'denied' | 'unavailable';
const KEY = 'mm.sondeChase';
const DIRS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const ago = (s: number) => s < 90 ? `${Math.round(s)} s` : s < 5400 ? `${Math.round(s / 60)} min` : `${(s / 3600).toFixed(1)} h`;
/** The full bar, dB over the quietest noise: a balloon at arm's length. */
const FULL_DB = 90;

/** The balloon chased when the page went away, if that was not long ago. */
export function keptChase(): SondeRow | null { try { return loadChase(localStorage.getItem(KEY), Date.now()); } catch { return null; } }
function keep(s: SondeRow | null): void { try { if (s) localStorage.setItem(KEY, saveChase(s)); else localStorage.removeItem(KEY); } catch { /* storage blocked */ } }

export const forgetChase = (): void => keep(null);

export class ChaseUi {
  private s: SondeRow | null = null; private el: HTMLElement | null = null; private map: GeoMap | null = null;
  private meter = new ChaseMeter(); private fix: Fix | null = null; private where: Where = 'asking'; private watch: number | null = null;
  private compass: number | null = null; private compassMs = 0; private timer = 0; private foot = false; private keptAt = 0; private fitAt = 0; private mapKey = ''; private mapSet = ''; private pts: [number, number][] = []; private overSince = 0;
  private lock: { release(): Promise<void> } | null = null; private perm: PermissionStatus | null = null;
  constructor(private readonly h: ChaseHost) {}
  get on(): boolean { return !!this.s; }

  /** Begins a chase; from a tap, since an iPhone gives its compass only then. */
  open(s: SondeRow, host: HTMLElement): void {
    this.s = s; this.meter = new ChaseMeter(); this.foot = false; this.keptAt = 0; this.compass = null; this.overSince = 0;
    this.h.post({ type: 'sondeChase', serial: s.serial, hz: s.hz });
    const D = (window as unknown as { DeviceOrientationEvent?: { requestPermission?: () => Promise<string> } }).DeviceOrientationEvent;
    if (D?.requestPermission) void D.requestPermission().catch(() => undefined);
    for (const ev of ['deviceorientationabsolute', 'deviceorientation']) window.addEventListener(ev, this.turned);
    document.addEventListener('visibilitychange', this.shown);
    this.locate(); this.shown();
    clearInterval(this.timer); this.timer = window.setInterval(() => this.tick(), 500);
    this.mount(host);
  }
  close(): void { if (!this.s) return; this.stop(); keep(null); this.h.onClose(); const r = document.getElementById('sd-resume'); if (r) r.hidden = true; }
  /** Everything it switched on goes off. What was chased stays kept until it is closed by hand. */
  private stop(): void {
    this.s = null; clearInterval(this.timer); this.h.post({ type: 'sondeChase', serial: '', hz: 0 });
    for (const ev of ['deviceorientationabsolute', 'deviceorientation']) window.removeEventListener(ev, this.turned);
    document.removeEventListener('visibilitychange', this.shown);
    if (this.watch !== null) navigator.geolocation.clearWatch(this.watch); this.watch = null;
    if (this.perm) this.perm.onchange = null; this.perm = null;
    void this.lock?.release().catch(() => undefined); this.lock = null;
    this.el?.remove(); this.el = null; this.map = null;
  }

  // ---- what the phone tells
  private locate(): void {
    if (!('geolocation' in navigator)) { this.where = 'none'; return; }
    if (this.watch !== null) navigator.geolocation.clearWatch(this.watch);
    this.where = 'asking';
    this.watch = navigator.geolocation.watchPosition(p => {
      const c = p.coords;
      // the app's rule everywhere: a fix this rough is a guess from the network, often another city
      if (!(c.accuracy <= GEO_ROUGH_M)) { if (!this.fix) this.where = 'rough'; return; }
      const num = (v: number | null) => (v !== null && Number.isFinite(v) ? v : null);
      this.where = 'ok'; this.fix = { lat: c.latitude, lon: c.longitude, acc: c.accuracy, ms: Date.now(), course: num(c.heading), speed: num(c.speed) };
      this.h.onFix(this.fix); this.tick();
    }, e => { if (e.code === 1) { this.where = 'denied'; this.fix = null; } else if (!this.fix) this.where = 'unavailable'; this.tick(); }, { enableHighAccuracy: true, maximumAge: 2000, timeout: 20_000 });
    // allowed later in the browser's settings: carry on by itself
    if (!this.perm) navigator.permissions?.query({ name: 'geolocation' as PermissionName }).then(p => { if (!this.s) return; this.perm = p; p.onchange = () => { if (p.state === 'granted' && this.where !== 'ok') this.locate(); }; }).catch(() => undefined);
  }
  private readonly turned = (e: Event): void => {
    const h = headingOf(e as DeviceOrientationEvent & { webkitCompassHeading?: number }); if (h === null) return;
    this.compass = (h + (screen.orientation?.angle ?? 0)) % 360;   // held sideways, the top of the screen is another side of the phone
    if (Date.now() - this.compassMs > 100) { this.compassMs = Date.now(); this.drawWay(); }
  };
  /** The screen stays lit: a phone that sleeps stops the radio. The browser drops the lock whenever the page is hidden. */
  private readonly shown = (): void => {
    if (document.hidden || !this.s) return;
    const w = (navigator as unknown as { wakeLock?: { request(t: 'screen'): Promise<{ release(): Promise<void> }> } }).wakeLock;
    void w?.request('screen').then(l => { if (this.s) { void this.lock?.release().catch(() => undefined); this.lock = l; } else void l.release(); }).catch(() => undefined);
  };
  /** A measurement from the worker. */
  onMeter(m: MeterMsg): void {
    if (!this.s || m.serial !== this.s.serial) return;
    this.meter.add(m, this.h.radio().gainDb ?? 0, Date.now()); this.drawSignal();
  }

  // ---- the screen
  /** Draws it into a fresh page (the app's screen is built anew when a radio is plugged in). */
  mount(host: HTMLElement): void {
    if (!this.s) return;
    this.el?.remove(); this.mapKey = this.mapSet = ''; this.fitAt = 0;
    const el = this.el = document.createElement('div'); el.className = 'cz'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', 'balloon chase');
    el.innerHTML = `<div class="cz-top"><b data-z="id"></b><span data-z="phase" class="sd-ph"></span><span data-z="live" class="mt-live"><i></i><em></em></span><button class="ib" data-do="close" title="end the chase" aria-label="end the chase">✕</button></div>
      <div class="cz-map panel map"></div>
      <div class="cz-side">
        <div data-z="notes" class="cz-notes" role="status"></div>
        <div class="cz-box cz-land"><small data-z="landT"></small><b data-z="land"></b><span data-z="landS"></span></div>
        <div class="cz-box cz-way"><div class="cz-dial"><svg viewBox="-50 -50 100 100" aria-hidden="true"><circle r="46"/><path data-z="arrow" d="M0 -36 L22 26 L0 13 L-22 26 Z"/></svg><i data-z="up"></i></div><div><small data-z="wayT"></small><b data-z="way"></b><span data-z="wayS"></span></div></div>
        <div class="cz-box cz-sig"><small>SIGNAL</small><button class="chip" data-do="reset" title="forget the strongest and start again from here">RESET</button><b data-z="db"></b><em data-z="trend"></em>
          <div class="cz-bar" role="meter" aria-label="signal" aria-valuemin="0" aria-valuemax="${FULL_DB}"><i></i><u hidden></u></div><svg class="cz-min" viewBox="0 0 60 30" preserveAspectRatio="none" aria-hidden="true"><path/></svg><span data-z="best"></span></div>
        <a class="cz-go" target="_blank" rel="noopener noreferrer">DIRECTIONS</a>
      </div>`;
    el.onclick = e => {
      const what = (e.target as HTMLElement).closest<HTMLElement>('[data-do]')?.dataset.do;
      if (what === 'close') this.close(); else if (what === 'reset') { this.meter.reset(); this.drawSignal(); }
      else if (what === 'locate') { this.locate(); this.tick(); } else if (what === 'connect') this.h.connect(); else if (what === 'amp') this.h.ampOff();
    };
    host.appendChild(el);
    this.map = new GeoMap(el.querySelector<HTMLElement>('.cz-map')!, { home: null, start: mapStart(this.fix), onPick: () => undefined, fitPins: true, steady: true, log: this.h.log });
    this.tick();
  }
  private z(name: string): HTMLElement { return this.el!.querySelector<HTMLElement>(`[data-z="${name}"]`)!; }
  private text(name: string, t: string): void { const e = this.z(name); if (e.textContent !== t) e.textContent = t; }
  private target(): Target { return targetOf(this.s!, Date.now()); }

  private tick(): void {
    if (!this.s) return;
    if (!this.el?.isConnected) { this.stop(); return; }   // another app was opened
    const now = Date.now(), s = this.s = freshest(this.h.row(this.s.serial), this.s), t = this.target(), radio = this.h.radio();
    if (now - this.keptAt > 5000) { this.keptAt = now; keep(s); }
    const way = this.fix && t.at ? wayTo(this.fix, t.at) : null;
    const foot = onFoot(t, way ? way.km : null, this.foot); if (foot !== this.foot) { this.foot = foot; this.fitAt = 0; } this.el.classList.toggle('near', foot);
    this.text('id', s.serial);
    const phase = t.aim === 'due' ? 'LANDED?' : t.aim === 'down' ? 'DOWN' : t.rising ? 'CLIMBING' : t.aim === 'landing' ? 'FALLING' : t.aim === 'seen' ? 'HEARD' : 'NO POSITION YET';
    this.text('phase', phase); this.z('phase').className = `sd-ph ${t.aim === 'down' || t.aim === 'due' ? 'down' : t.rising ? 'up' : t.aim === 'landing' ? 'fall' : 'float'}`;
    const live = this.z('live'); live.classList.toggle('on', !t.lost); const lt = t.quietS < 5 ? 'LIVE' : `${ago(t.quietS)} ago`, le = live.querySelector('em')!; if (le.textContent !== lt) le.textContent = lt;

    // the countdown
    const height = s.alt !== undefined ? U.fmtAlt(s.alt) : '', climb = s.climb !== undefined ? U.fmtClimb(Math.abs(s.climb), false) : '';
    this.text('landT', t.aim === 'landing' ? (t.lost ? 'LANDS IN · BY THE LAST FORECAST' : 'LANDS IN') : t.aim === 'due' ? 'LANDING' : t.aim === 'down' ? 'LANDED' : 'LANDS IN');
    this.text('land', t.aim === 'landing' ? (t.inS! < 1 ? 'now' : countdown(t.inS!, t.rising)) : t.aim === 'due' ? `${ago(t.quietS - s.predict!.inS)} ago` : t.aim === 'down' ? 'on the ground' : '—');
    this.text('landS', t.aim === 'landing' ? (t.lost ? `last heard ${height} up` : [height && `${height} up`, climb && `${t.rising ? 'climbing' : 'falling'} ${climb}`].filter(Boolean).join(' · ')) + (t.rising ? ' · rough until it bursts' : '')
      : t.aim === 'due' ? `by the forecast · last heard ${height} up` : t.aim === 'down' ? `${t.lost ? `last heard ${ago(t.quietS)} ago` : 'and still sending its position'}` : t.aim === 'seen' ? 'no forecast yet: it needs a few frames' : 'its frames carry no position so far');
    this.drawWay(); this.drawSignal(); this.drawNotes(t, radio, now); this.drawMap(t, now);
    const go = this.el.querySelector<HTMLAnchorElement>('.cz-go')!; go.hidden = !t.at;
    if (t.at) { const u = mapsUrl(t.at, foot); if (go.getAttribute('href') !== u) go.href = u; }
  }

  private drawWay(): void {
    if (!this.el || !this.s) return;
    const now = Date.now(), t = this.target(), f = this.fix, way = f && t.at ? wayTo(f, t.at) : null, face = facingOf(this.compass, f, now);
    const what = t.aim === 'down' ? 'TO THE BALLOON' : t.aim === 'seen' ? 'TO WHERE IT WAS HEARD' : 'TO THE LANDING SPOT';
    this.text('wayT', what);
    this.el.querySelector('.cz-dial')!.classList.toggle('off', !way);
    this.text('way', way ? `${U.fmtDist(way.km)} ${DIRS[Math.round(way.deg / 45) % 8]}` : '—');
    const doubt = t.doubt > 0 && t.aim !== 'down' ? `give or take ${U.fmtDist(t.doubt / 1000)}` : '';
    const there = way && f && way.km * 1000 < Math.max(25, f.acc) && t.aim === 'down';
    const mine = !f ? ({ asking: 'waiting for your location', rough: 'your location is only approximate', denied: 'your location is blocked', unavailable: 'your location was not found yet', none: 'this browser gives no location', ok: '' } as const)[this.where]
      : now - f.ms > 60_000 ? `your position is ${ago((now - f.ms) / 1000)} old` : f.acc > 100 ? `your position is ±${U.fmtDist(f.acc / 1000)}` : '';
    this.text('wayS', there ? 'you are there: look around, and up in the trees' : [doubt, t.at ? mine : ''].filter(Boolean).join(' · '));
    if (way) this.z('arrow').setAttribute('transform', `rotate(${arrowDeg(way.deg, face?.deg ?? null).toFixed(0)})`);
    this.text('up', !way ? '' : face ? 'ahead is up' : 'north is up');
  }
  private drawSignal(): void {
    if (!this.el) return;
    const now = Date.now(), r = this.meter.read(now), blind = this.h.radio().gainDb === null, on = r.live && r.db !== null;
    this.text('db', on ? `${Math.round(r.db!)} dB` : '—');
    const word = !r.live ? 'not measuring' : !r.covered ? 'out of the radio\'s reach' : !on ? 'nothing heard' : blind || !r.trend ? '' : { up: '▲ getting stronger', down: '▼ getting weaker', same: 'steady' }[r.trend];
    this.text('trend', word); this.z('trend').className = on && !blind ? r.trend ?? '' : '';
    const bar = this.el.querySelector<HTMLElement>('.cz-bar')!, pct = (v: number) => `${Math.max(0, Math.min(100, v / FULL_DB * 100)).toFixed(0)}%`, best = bar.querySelector('u')!;
    bar.querySelector('i')!.style.width = on ? pct(r.db!) : '0'; bar.setAttribute('aria-valuenow', String(on ? Math.round(r.db!) : 0)); bar.setAttribute('aria-valuetext', on ? `${Math.round(r.db!)} dB ${word}` : 'nothing heard');
    best.hidden = r.best === null; if (r.best !== null) best.style.left = pct(r.best);
    this.text('best', r.best === null ? (this.foot ? 'Nothing yet: hold the antenna upright and try higher ground.' : '') : `strongest ${Math.round(r.best)} dB, ${ago(r.bestAgoS)} ago${this.foot ? '. Turn slowly: your body shades it from behind' : ''}`);
    const v = this.meter.minute(now), top = Math.max(20, ...v.map(x => x ?? 0)); let d = '', pen = false;
    v.forEach((y, i) => { if (y === null) { pen = false; return; } d += `${pen ? 'L' : 'M'}${i} ${(29 - y / top * 27).toFixed(1)}${pen ? '' : ' h.01'}`; pen = true; });
    this.el.querySelector('.cz-min path')!.setAttribute('d', d);
  }
  private drawNotes(t: Target, radio: ReturnType<ChaseHost['radio']>, now: number): void {
    const r = this.meter.read(now), out: string[] = [], add = (text: string, act = '', label = '') => out.push(`<div class="cz-note"><span>${esc(text)}</span>${act ? `<button class="chip" data-do="${act}">${label}</button>` : ''}</div>`);
    if (!r.overload || !r.live) this.overSince = 0; else this.overSince ||= now;
    if (!radio.running) add(t.aim === 'landing' ? 'No radio is running. The countdown goes on from the last frame heard.' : 'No radio is running, so nothing new is heard.', 'connect', 'CONNECT');
    else if (t.lost) add(t.aim === 'down' ? 'Signal lost. Its place is known: go there, and listen again close by.' : 'Signal lost. Low down, hills and houses hide it: drive to the landing spot and listen again, best from high ground.');
    if (radio.running && r.live && !r.covered) add('The radio is tuned away from this balloon, so the meter hears nothing of it.');
    if (radio.running && radio.gainDb === null) add('The tuner sets its own gain, which hides how strong the signal is. Switch Tuner AGC off in the radio panel for the meter.');
    if (this.overSince && now - this.overSince > 3000) add('Too strong for the radio: you are close. The meter reads low until it has less to swallow.', radio.amp ? 'amp' : '', 'AMP OFF');
    if (this.where === 'denied') add('Your location is blocked for this site, so there is no distance and no arrow. Allow it in the browser\'s site settings. The map, DIRECTIONS and the meter work without it.', 'locate', 'TRY AGAIN');
    else if (this.where === 'rough') add('Only an approximate location is allowed, which can be a city away, so it is not used. Allow the precise location.', 'locate', 'TRY AGAIN');
    else if (this.where === 'unavailable') add('Your location was not found yet. Indoors or in a car it can take a while.', 'locate', 'TRY AGAIN');
    const html = out.join(''), el = this.z('notes'); if (el.dataset.now !== html) { el.dataset.now = html; el.innerHTML = html; }   // only on a change: a tap on a button in it is never lost
  }
  private drawMap(t: Target, now: number): void {
    const s = this.s!, m = this.map; if (!m) return;
    const key = `${s.lastMs} ${t.aim} ${this.fix?.ms ?? 0} ${this.foot} ${m.ready}`;
    if (key !== this.mapKey) {
      this.mapKey = key;
      const items: GeoItem[] = [], fore = t.aim === 'landing' || t.aim === 'due';
      if (this.fix) items.push({ id: 'me', lat: this.fix.lat, lon: this.fix.lon, label: 'YOU', kind: 'station', color: 'var(--ok)' });
      if (fore && t.at) items.push({ id: 'land', ...t.at, label: 'LANDING', kind: 'landing' });
      if (s.lat !== undefined && s.lon !== undefined && !(this.foot && fore)) items.push({ id: 'sonde', ...(t.aim === 'down' ? t.at! : { lat: s.lat, lon: s.lon }), label: t.aim === 'down' ? 'BALLOON' : s.alt !== undefined ? U.fmtAltShort(s.alt) : s.serial, kind: 'sonde' });
      m.setPaths([{ pts: s.track.map(p => [p[0], p[1]] as [number, number]) }, ...(fore && s.predict ? [{ pts: s.predict.path, dashed: true }] : [])]);
      m.setShapes(fore && t.at ? [{ id: 'ring', pts: ring(t.at, t.doubt), line: false, color: 'var(--accent2)', dashed: true }] : []);
      m.update(items, 'land');
      this.pts = items.map(i => [i.lat, i.lon]); const set = items.map(i => i.id).join(); if (set !== this.mapSet) { this.mapSet = set; this.fitAt = 0; }
    }
    // it keeps everything in view while you drive, until you move the map by hand (the ⌖ takes that back)
    if (m.ready && now - this.fitAt > 10_000) { this.fitAt = now; m.invalidate(); if (m.follow && this.pts.length) m.fitTo(this.pts); }
  }
}
