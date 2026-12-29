/**
 * FORK: Ham Radio's FIND STATIONS card and DIGITAL's AUTO BAND button: what they show, what is remembered, and the wiring
 * between the rules (find.ts, hop.ts), the worker's looks (look.ts) and the radio. main.ts hands in how to move the radio.
 */
import type { Cond } from '../band-report.js';
import { escapeHtml as esc } from '../util/html.js';
import { bandsFor, BandMemory, lookPlan, wants, type FindBand, type Want } from './bands.js';
import { HamFinder, SAME_HZ, type Heard, type Move } from './find.js';
import { BandHop, HOP, type HopBand, type HopMode } from './hop.js';
import type { Look, Station } from './look.js';

export interface FindHost {
  /** '' when the radio can search, else why not. */
  cannot(): string;
  reaches(hz: number): boolean;
  cond(hz: number): Cond | null;
  /** Put the radio at the band's center and play `st`, or nothing while it looks. */
  move(band: FindBand, st: Station | null): void;
  post(m: Record<string, unknown>): void;
  /** Searching starts (the page remembers where it was) or ends; `looking`: it had stopped nowhere; `back`: go back to where it was. */
  began(): void; ended(looking: boolean, back: boolean): void;
  refuse(why: string): void;
  decode(ft8Hz: number): void;
  phone(): boolean;
}
interface Prefs { want: Want; stayMs: number; locked: { kind: Station['kind']; hz: number }[] }

const KEY = 'mm.hamfind.v1', STAYS = [60_000, 180_000, 0], WANTS: Want[] = ['voice', 'cw', 'both'];
/** The radio is taken to be there this long after it says so, or after it was asked when it says nothing. */
const ACK_MS = 100, ASK_MS = 450, STUCK_MS = 12_000, ROWS = 12;
const store = (): Storage | null => { try { return localStorage; } catch { return null; } };
/** One memory for both: FIND's voices and Morse, AUTO BAND's messages. */
let shared: BandMemory | null = null;
const memory = (): BandMemory => shared ??= new BandMemory(store());

function loadPrefs(): Prefs {
  const d: Prefs = { want: 'voice', stayMs: 60_000, locked: [] };
  try {
    const v = JSON.parse(store()?.getItem(KEY) ?? 'null') as Partial<Prefs> | null;
    if (WANTS.includes(v?.want as Want)) d.want = v!.want!;
    if (STAYS.includes(v?.stayMs as number)) d.stayMs = v!.stayMs!;
    if (Array.isArray(v?.locked)) d.locked = v.locked.filter(x => (x?.kind === 'voice' || x?.kind === 'cw') && Number.isFinite(x.hz)).slice(0, 200);
  } catch { /* the defaults */ }
  return d;
}
export const strength = (snr: number): string => (snr >= 18 ? 'strong' : snr >= 9 ? 'good' : 'weak');
const mhz = (s: Station): string => (s.hz / 1e6).toFixed(s.kind === 'cw' ? 4 : 3).replace(/(\.\d{3})0$/, '$1');
const what = (s: Station): string => (s.kind === 'cw' ? 'Morse' : 'voice');
const ago = (ms: number): string => (ms < 5_000 ? 'now' : ms < 60_000 ? `${Math.floor(ms / 1000)} s ago` : `${Math.floor(ms / 60_000)} min ago`);
const seg = (name: string, all: (string | number)[], cur: string | number, say: (v: never) => string): string =>
  `<div class="seg">${all.map(v => `<button data-${name}="${v}" class="${v === cur ? 'on' : ''}">${say(v as never)}</button>`).join('')}</div>`;

export class FindPanel {
  private f: HamFinder | null = null; private readonly prefs = loadPrefs();
  private id = 0; private askedAt = 0; private asked = false; private lookedAt = 0; private timer = 0; private listKey = '';
  private box: HTMLElement | null = null;
  constructor(private readonly host: FindHost) {}
  get on(): boolean { return !!this.f; }
  /** Still looking: nothing is to be heard. */
  get silent(): boolean { return !!this.f && !this.f.st; }

  start(): void {
    const why = this.host.cannot(); if (why) { this.host.refuse(why); return; }
    const bands = bandsFor(this.prefs.want, hz => this.host.reaches(hz));
    if (!bands.length) { this.host.refuse('this radio does not reach the ham bands FIND STATIONS searches'); return; }
    if (!this.f) this.host.began();
    const mem = memory(), w = this.prefs.want, old = this.f;
    this.f = new HamFinder(bands, w, (b, now) => Math.max(...(w === 'both' ? ['voice', 'cw'] : [w]).map(k => mem.merit(b.id, k, this.host.cond(b.ft8), now))),
      s => this.prefs.locked.some(l => l.kind === s.kind && Math.abs(l.hz - s.hz) <= (s.kind === 'cw' ? 250 : SAME_HZ)));
    if (old) this.f.list = old.list;
    this.lookedAt = Date.now(); this.at = null;
    clearInterval(this.timer); this.timer = window.setInterval(() => this.tick(), 100);
    this.act(this.f.start(Date.now())); this.draw();
    if (!old) this.box?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });   // a phone shows it under the waterfall
  }
  /** Ends it where it is; `back`: when it was still looking, the page goes back to where it was. */
  stop(back = true): void {
    const f = this.f; if (!f) return;
    this.f = null; clearInterval(this.timer); this.host.post({ type: 'hamLook', id: ++this.id, plan: null });
    this.host.ended(!f.st, back); this.draw();
  }
  /** The mode was changed by hand on a station: it is being listened to. */
  keep(): void { if (this.f?.st && this.f.phase !== 'hold') { this.f.hold(true, Date.now()); this.live(); } }
  /** The radio says it is on its frequency. */
  tuned(): void { if (this.f && !this.asked) this.askedAt = Math.min(this.askedAt, Date.now() - ASK_MS + ACK_MS); }
  look(id: number, l: Look): void {
    const f = this.f; if (!f || id !== this.id) return;
    const now = this.lookedAt = Date.now(), b = f.band!;
    // one line of experience a visit, not one a second while it stays
    if (f.phase === 'look') for (const k of ['voice', 'cw'] as const) if (b[k].length) memory().note(b.id, k, l.stations.some(s => s.kind === k), now);
    this.act(f.look(l, now, this.prefs.stayMs)); this.live();
  }
  private act(m: Move | null): void {
    if (!m || !this.f) return;
    const here = m.band === this.at; this.at = m.band;
    this.host.move(m.band, m.to === 'station' ? m.st : null);
    if (here) return;   // the same band: the look that is running carries on
    this.askedAt = Date.now(); this.asked = false; this.host.post({ type: 'hamLook', id: ++this.id, plan: null });
  }
  private at: FindBand | null = null;
  private tick(): void {
    const f = this.f; if (!f) return;
    const now = Date.now(), why = this.host.cannot();
    if (why) { this.stop(); return; }
    if (!this.asked && now - this.askedAt >= ASK_MS) { this.asked = true; this.host.post({ type: 'hamLook', id: this.id, plan: lookPlan(f.band!), every: this.host.phone() ? 2 : 1 }); }
    if (now - this.drawn > 400) this.live();
  }

  private save(): void { try { store()?.setItem(KEY, JSON.stringify(this.prefs)); } catch { /* not remembered */ } }
  private lock(): void {
    const s = this.f?.st; if (!s) return;
    this.prefs.locked.push({ kind: s.kind, hz: s.hz }); this.save(); this.act(this.f!.next(Date.now())); this.draw();
  }
  attach(box: HTMLElement): void { this.box = box; this.draw(); }

  private draw(): void {
    const box = this.box, p = this.prefs; if (!box) return;
    this.listKey = '';
    const want = `<div class="ctlrow"><span class="rl">LISTEN FOR</span>${seg('hfwant', WANTS, p.want, (v: Want) => ({ voice: 'VOICE', cw: 'MORSE', both: 'BOTH' })[v])}</div>`;
    box.classList.toggle('on', this.on);
    box.innerHTML = !this.on ? `<button class="hf-go" data-hf="go"><b>FIND STATIONS</b><small></small></button>${want}` : `
      <div class="scan-now" role="status"><b></b><small></small></div>
      <div class="scan-btns"><button class="tog" data-hf="next" title="leave this one and find another">NEXT</button><button class="tog" data-hf="hold">HOLD</button><button class="tog" data-hf="lock" title="not a station: never stop here again">LOCK OUT</button><button class="tog" data-hf="stop">STOP</button></div>
      ${want}
      <div class="ctlrow" title="the longest to stay with one station that keeps talking"><span class="rl">MOVE ON</span>${seg('hfstay', STAYS, p.stayMs, (n: number) => (n ? `${n / 60_000} min` : 'NEVER'))}</div>
      <div class="hint hf-note"></div><div class="hf-list"></div>
      ${p.locked.length ? `<div class="hint">${p.locked.length} locked out <button class="chip" data-hf="unlock">UNLOCK ALL</button></div>` : ''}`;
    box.onclick = e => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('button'); if (!b) return;
      const d = b.dataset, f = this.f, now = Date.now();
      if (d.hf === 'go') this.start(); else if (d.hf === 'stop') this.stop();
      else if (d.hf === 'next' && f) this.act(f.next(now)); else if (d.hf === 'hold' && f) f.hold(f.phase !== 'hold', now); else if (d.hf === 'lock') this.lock();
      else if (d.hf === 'unlock') { p.locked = []; this.save(); this.draw(); }
      else if (d.hfwant) { if (d.hfwant === p.want) return; p.want = d.hfwant as Want; this.save(); if (f) this.start(); else this.draw(); }
      else if (d.hfstay !== undefined) { p.stayMs = Number(d.hfstay); this.save(); this.draw(); }
      else if (d.hfto !== undefined && f) { const h = f.list.find(x => `${x.kind}${x.hz}` === d.hfto); if (h) this.act(f.goTo(h, now)); }
      else if (d.hfft8) this.host.decode(Number(d.hfft8));
      this.live();
    };
    this.live();
  }
  private drawn = 0;
  private live(): void {
    const box = this.box, f = this.f; if (!box) return;
    const now = this.drawn = Date.now(), put = (el: Element | null, t: string) => { if (el && el.textContent !== t) el.textContent = t; };
    if (!f) {
      const w = this.prefs.want;
      put(box.querySelector('.hf-go small'), `Searches the ham bands and stops where someone is ${w === 'voice' ? 'talking' : w === 'cw' ? 'sending Morse' : 'talking or sending Morse'}`);
      return;
    }
    const s = f.st, b = f.band!, head = box.querySelector('.scan-now'); if (!head) return;
    head.className = `scan-now ${f.phase}`;
    const cond = this.host.cond(b.ft8);
    put(head.querySelector('b'), s ? `${mhz(s)} MHz` : `Listening on ${b.name}`);
    put(head.querySelector('small'), s ? `${b.name} ${what(s)}, ${strength(s.snr)} · ${s.mode} · ${f.phase === 'hold' ? 'held here' : f.phase === 'wait' ? `quiet, waiting ${Math.max(0, Math.ceil((f.waitEnds - now) / 1000))} s for a reply` : 'on the air'}`
      : now - this.lookedAt > STUCK_MS ? 'nothing is coming from the radio' : `${cond ? `${cond} conditions · ` : ''}${f.state.size} of ${f.bands.length} bands checked`);
    box.querySelectorAll<HTMLButtonElement>('.scan-btns button').forEach(x => {
      if (x.dataset.hf === 'hold') { x.disabled = !s; x.classList.toggle('on', f.phase === 'hold'); put(x, f.phase === 'hold' ? 'RESUME' : 'HOLD'); } else if (x.dataset.hf === 'lock') x.disabled = !s;
    });
    const low = f.bands.every(x => x.ft8 > 24e6);
    put(box.querySelector('.hf-note'), s || !f.dry ? '' : `Nobody heard on any band yet, still looking. ${low ? 'This radio does not reach the bands below 24 MHz, where most of the talking is.' : 'These bands need a long antenna: a few meters of wire, outdoors if you can.'}`);
    const rows = f.list.filter(h => h === s || wants(f.want, h.kind)).sort((x, y) => Number(y === s) - Number(x === s) || Math.floor(y.at / 30_000) - Math.floor(x.at / 30_000) || y.snr - x.snr).slice(0, ROWS);
    const ft8 = f.bands.filter(x => (f.state.get(x.id)?.ft8 ?? 0) >= 3).sort((x, y) => f.state.get(y.id)!.ft8! - f.state.get(x.id)!.ft8!).slice(0, 3);
    const html = rows.map(h => this.row(h, h === s, now)).join('')
      + ft8.map(x => `<div class="scan-ch"><button class="scan-go" data-hfft8="${x.ft8}"><b>${(x.ft8 / 1e6).toFixed(3)}</b><span>${x.name} FT8 messages, tap to read them</span><small>${f.state.get(x.id)!.ft8! >= 8 ? 'busy' : 'some'}</small></button></div>`).join('');
    const list = box.querySelector<HTMLElement>('.hf-list');
    if (list && html !== this.listKey) { this.listKey = html; list.innerHTML = html; }
  }
  private row(h: Heard, here: boolean, now: number): string {
    return `<div class="scan-ch${here ? ' here' : ''}"><button class="scan-go" data-hfto="${h.kind}${h.hz}" title="listen here and hold"><b>${mhz(h)}</b><span>${esc(this.f!.bands.find(b => b.id === h.band)?.name ?? '')} ${what(h)}, ${strength(h.snr)}</span><small>${ago(now - h.at)}</small></button></div>`;
  }
}

export interface HopHost {
  cannot(): string; refuse(why: string): void;
  reaches(hz: number): boolean; cond(hz: number): Cond | null;
  dials(mode: HopMode): readonly (readonly [string, number])[];
  tune(hz: number): void;
  /** Not now: the person is sending or writing on this band. */
  busy?(): boolean;
}
const BEACONS: HopMode[] = ['wspr'];
export class HopPanel {
  private hop: BandHop | null = null; private mode: HopMode = 'ft8'; private timer = 0; private tried = 0; private shown = '';
  constructor(private readonly host: HopHost, private readonly rowId = 'ft-auto') {}
  get on(): boolean { return !!this.hop; }
  /** What the memory calls it: FT8 and FT4 are the same stations on the same bands. */
  private get what(): string { return this.mode === 'ft8' || this.mode === 'ft4' ? 'ft' : this.mode; }
  start(mode: HopMode): void {
    const why = this.host.cannot(); if (why) { this.host.refuse(why); return; }
    const mem = memory(), now = Date.now(), bands: HopBand[] = this.host.dials(mode).filter(([, hz]) => this.host.reaches(hz)).map(([id, hz]) => ({ id, hz }));
    if (!bands.length) { this.host.refuse(`this radio does not reach the ${mode.toUpperCase()} frequencies`); return; }
    this.mode = mode; this.tried = 1;
    this.hop = new BandHop(bands, HOP[mode], b => mem.merit(b.id, this.what, this.host.cond(b.hz), Date.now()), now);
    this.host.tune(this.hop.at.hz);
    clearInterval(this.timer); this.timer = window.setInterval(() => this.tick(), 250); this.live();
  }
  stop(): void { if (!this.hop) return; this.hop = null; clearInterval(this.timer); this.live(); }
  /** Messages just decoded, in this mode. */
  heard(mode: string, n: number, slotMs = Infinity): void { if (mode.toLowerCase() === this.mode && this.hop && slotMs >= this.hop.since) this.hop.heard(n); }
  /** The decoder now running: anything but the one it was started for ends it. */
  decoder(mode: string): void { if (this.hop && mode !== this.mode) this.stop(); this.live(mode); }
  private tick(): void {
    const h = this.hop; if (!h) return;
    if (this.host.cannot()) { this.stop(); return; }
    if (this.host.busy?.()) h.keep(Date.now());
    const to = h.tick(Date.now(), (b, per) => memory().note(b.id, this.what, per > 0 && (per >= 1 || this.mode === 'js8'), Date.now()));
    if (to) { if (h.phase === 'try') this.tried++; this.host.tune(to.hz); }
    this.live();
  }
  live(mode = ''): void {
    const row = document.getElementById(this.rowId); if (!row) return;
    if (mode) { row.hidden = !(mode in HOP); this.shown = mode; }
    const h = this.hop, b = row.querySelector('button')!, t = row.querySelector('span')!;
    b.classList.toggle('on', !!h);
    const rate = h && h.phase === 'stay' ? h.rate.get(h.at.id) ?? 0 : 0, one = BEACONS.includes(h ? this.mode : this.shown as HopMode) ? 'beacon' : 'message', per = Math.round(this.mode === 'js8' ? rate * 4 : rate);
    const say = !h ? `finds the band with the most ${one}s` : h.phase === 'try' ? `trying ${h.at.id.replace('m', ' m')}, ${h.left} more to try` : `staying on ${h.at.id.replace('m', ' m')}${per ? `, ${per} ${one}${per === 1 ? '' : 's'} a ${this.mode === 'js8' ? 'minute' : 'slot'}` : rate ? '' : ', nothing heard yet'}`;
    if (t.textContent !== say) t.textContent = say;
  }
}
export const hopRow = (id: string): string => `<div id="${id}" class="ctlrow hop-row"><button class="tog" type="button">AUTO BAND</button><span class="hint"></span></div>`;
export const HOP_ROW = hopRow('ft-auto');
