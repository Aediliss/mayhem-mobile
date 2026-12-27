/**
 * FORK: SCAN in Audio, on the page: the card under the dial while it runs (what it is on, HOLD / SKIP / LOCK OUT, how long
 * to wait and stay, the lists it goes through, their channels), what is remembered, and the wiring between scan.ts, the
 * worker's channel levels and the radio. main.ts hands in how to move the radio; nothing here knows the rest of the app.
 */
import { escapeHtml as esc } from '../util/html.js';
import type { Channel } from '../channels.js';
import { guessMode, planViews, Scanner, type ScanChannel, type ScanMove } from './scan.js';

/** What SCAN needs of the stored lists (channels.ts). */
export type SavedChannel = Pick<Channel, 'hz' | 'name' | 'mode' | 'note'>;
export interface SavedList { id: string; name: string; channels: SavedChannel[] }
export interface ScanHost {
  lists(): SavedList[];
  /** How far from the radio's center a channel may sit, and how far the radio tunes. */
  reach(): number; minHz(): number; maxHz(): number;
  squelch(): number;
  /** Put the radio at `center` and play `ch`, or nothing while it looks (`near`: a channel of the view, for the dial). */
  move(center: number, ch: ScanChannel | null, near: number): void;
  post(m: Record<string, unknown>): void;
  /** SCAN started, stopped, or began or ended a stop. */
  changed(): void;
  importLists(): void;
}
interface Prefs { lists: string[] | null; waitMs: number; stayMs: number; locked: string[] }

const KEY = 'mm.scan.v1', WAITS = [0, 2000, 5000], STAYS = [10_000, 30_000, 120_000, 0];
/** Rows drawn; a longer list is scanned all the same. */
const MAX_ROWS = 150;
/** Channels a radio in Audio cannot turn into speech: digital voice, data and Morse, by the word an imported
 *  list uses for the mode, which channels.ts keeps first in the note. */
const NOT_VOICE = /\b(DMR|MOTOTRBO|P25|P-25|APCO|NXDN|D-?STAR|DV|DN|YSF|C4FM|FUSION|TETRA|DPMR|EDACS|LTR|CW|RTTY|PSK|FT8|FT4|DIGITAL|DATA|PACKET)\b/i;
export const playable = (c: SavedChannel): boolean => c.mode !== '' || !NOT_VOICE.test((c.note ?? '').split(' · ')[0]);

/** The channels of some lists, each once (the first list that has it names it), and how many were left out as digital. */
export function scanChannels(lists: SavedList[], ids: string[]): { chans: ScanChannel[]; digital: number } {
  const seen = new Map<string, ScanChannel>(); let digital = 0;
  for (const l of lists) if (ids.includes(l.id)) for (const c of l.channels) {
    if (!(c.hz > 0)) continue;
    if (!playable(c)) { digital++; continue; }
    const mode = c.mode || guessMode(c.hz), key = `${c.hz}|${mode}`;
    if (!seen.has(key)) seen.set(key, { key, hz: c.hz, mode, name: c.name });
  }
  return { chans: [...seen.values()], digital };
}

function loadPrefs(): Prefs {
  const d: Prefs = { lists: null, waitMs: 2000, stayMs: 30_000, locked: [] };
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<Prefs> | null;
    if (Array.isArray(v?.lists)) d.lists = v.lists.filter(x => typeof x === 'string');
    if (WAITS.includes(v?.waitMs as number)) d.waitMs = v!.waitMs!;
    if (STAYS.includes(v?.stayMs as number)) d.stayMs = v!.stayMs!;
    if (Array.isArray(v?.locked)) d.locked = v.locked.filter(x => typeof x === 'string');
  } catch { /* the defaults */ }
  return d;
}
const mhz = (hz: number) => (hz / 1e6).toFixed(4);
const ago = (ms: number) => ms < 60_000 ? 'just now' : ms < 3_600_000 ? `${Math.floor(ms / 60_000)} min ago` : `${Math.floor(ms / 3_600_000)} h ago`;
/** The name, unless it only repeats the frequency (a favorite nobody named). */
const label = (c: ScanChannel) => c.name.replace(/^\d+(\.\d+)?( ?MHz)?( (WFM|NFM|AM|USB|LSB))?$/i, '').trim();

export class ScanPanel {
  private scan: Scanner | null = null;
  private readonly prefs = loadPrefs();
  private readonly locked = new Set(this.prefs.locked);
  private watch = 0; private reach = 0; private digital = 0; private drawn = 0; private key = '';
  private box: HTMLElement | null = null; private more = false;
  constructor(private readonly host: ScanHost) {}

  get on(): boolean { return !!this.scan; }
  /** On a channel (heard), as against looking for one (kept silent). */
  get listening(): boolean { return this.scan?.ch != null; }
  /** The channel being heard. */
  get channel(): ScanChannel | null { const s = this.scan; return s && s.ch !== null ? s.chans[s.ch] : null; }

  /** The lists SCAN goes through: those chosen, else the favorites, else the first that holds anything. */
  private chosen(lists: SavedList[]): string[] {
    const has = (this.prefs.lists ?? []).filter(id => lists.some(l => l.id === id && l.channels.length));
    const some = lists.filter(l => l.channels.some(playable)), first = some.find(l => l.id === 'fav') ?? some[0];
    return has.length ? has : first ? [first.id] : [];
  }
  /** Whether anything to be scanned is narrower than broadcast FM. */
  narrow(): boolean { const l = this.host.lists(); return scanChannels(l, this.chosen(l)).chans.some(c => c.mode !== 'WFM'); }
  /** Start; false when no saved channel can be scanned. */
  start(): boolean {
    const lists = this.host.lists(), { chans, digital } = scanChannels(lists, this.chosen(lists));
    this.reach = this.host.reach();
    const now = performance.now(), views = planViews(chans, this.reach, this.host.minHz(), this.host.maxHz());
    if (!views.length) return false;
    const old = this.scan;
    this.digital = digital; this.key = chans.map(c => c.key).join();
    const s = this.scan = new Scanner(chans, views, k => this.locked.has(k), now);
    if (old) chans.forEach((c, i) => { const j = old.chans.findIndex(o => o.key === c.key); if (j >= 0) { s.stops[i] = old.stops[j]; s.heard[i] = old.heard[j]; } });
    this.host.post({ type: 'scanWatch', id: ++this.watch, chans: chans.map(c => ({ hz: c.hz, mode: c.mode })) });
    this.act({ center: s.center, ch: null }); this.draw();
    return true;
  }
  stop(): void {
    if (!this.scan) return;
    this.scan = null; this.host.post({ type: 'scanWatch', id: ++this.watch, chans: [] });
    this.draw(); this.host.changed();
  }
  /** The saved lists changed: carry on with what they hold now. */
  refresh(): void {
    if (!this.scan) return;
    const lists = this.host.lists();
    if (scanChannels(lists, this.chosen(lists)).chans.map(c => c.key).join() === this.key) { this.draw(); return; }
    if (!this.start()) this.stop();
  }
  /** A worker that was restarted has to be told again. */
  resend(): void { const s = this.scan; if (s) this.host.post({ type: 'scanWatch', id: this.watch, chans: s.chans.map(c => ({ hz: c.hz, mode: c.mode })) }); }
  tuned(): void { this.scan?.tuned(performance.now()); }

  /** The worker's reading: every channel's dB over the noise. */
  levels(id: number, over: Float32Array): void {
    const s = this.scan; if (!s || id !== this.watch) return;
    const now = performance.now(), r = this.host.reach(), before = `${s.phase}${s.ch}`;
    if (r !== this.reach) {
      this.reach = r; const views = planViews(s.chans, r, this.host.minHz(), this.host.maxHz());
      if (!views.length) { this.stop(); return; }
      this.act(s.replan(views, now)); return;
    }
    this.act(s.step(over, now, { waitMs: this.prefs.waitMs, stayMs: this.prefs.stayMs, squelch: this.host.squelch() }));
    if (`${s.phase}${s.ch}` !== before) { this.host.changed(); this.live(); } else if (now - this.drawn > 250) this.live();
  }
  private act(m: ScanMove | null): void {
    const s = this.scan; if (!m || !s) return;
    this.host.move(m.center, m.ch === null ? null : s.chans[m.ch], s.chans[s.views[s.view].chans[0]].hz); this.host.changed();
  }

  hold(): void { const s = this.scan; if (!s) return; s.hold(s.phase !== 'hold', performance.now()); this.live(); this.host.changed(); }
  skip(): void { this.act(this.scan?.skip(performance.now()) ?? null); this.live(); }
  private lock(key: string, on: boolean): void {
    if (on) this.locked.add(key); else this.locked.delete(key);
    this.save(); if (on && this.channel?.key === key) this.skip();
    this.live();
  }
  private save(): void { this.prefs.locked = [...this.locked]; try { localStorage.setItem(KEY, JSON.stringify(this.prefs)); } catch { /* not remembered */ } }

  /** Where the card goes; called with every new Audio screen. */
  attach(box: HTMLElement): void { this.box = box; this.draw(); }

  private draw(): void {
    const box = this.box, s = this.scan; if (!box) return;
    box.hidden = !s; if (!s) { box.innerHTML = ''; return; }
    const lists = this.host.lists().filter(l => l.channels.length), ids = this.chosen(lists), p = this.prefs;
    const seg = (name: string, all: number[], cur: number, say: (n: number) => string) => `<div class="seg">${all.map(n => `<button data-${name}="${n}" class="${n === cur ? 'on' : ''}">${say(n)}</button>`).join('')}</div>`;
    const inView = new Set(s.views.flatMap(v => v.chans)), out = s.chans.length - inView.size;
    const notes = [out ? `${out} beyond this radio's range` : '', this.digital ? `${this.digital} digital, which Audio cannot play` : '', s.chans.length > MAX_ROWS ? `the first ${MAX_ROWS} are shown` : ''].filter(Boolean).join(' · ');
    box.innerHTML = `
      <div class="scan-now" role="status"><b></b><small></small></div>
      <div class="scan-btns"><button class="tog" data-scan="hold">HOLD</button><button class="tog" data-scan="skip" title="leave it now, and pass it over until it goes quiet">SKIP</button><button class="tog" data-scan="lock" title="never stop on this channel again, until you unlock it in the list below">LOCK OUT</button><button class="tog" data-scan="more" aria-expanded="${this.more}">CHANNELS ${this.more ? '▴' : '▾'}</button></div>
      ${this.more ? `
      <div class="ctlrow" title="how long to stay after they stop talking, for the reply"><span class="rl">WAIT</span>${seg('scwait', WAITS, p.waitMs, n => n ? `${n / 1000} s` : 'OFF')}</div>
      <div class="ctlrow" title="the longest one channel that never goes quiet may keep the scan"><span class="rl">STAY</span>${seg('scstay', STAYS, p.stayMs, n => !n ? 'NO LIMIT' : n < 60_000 ? `${n / 1000} s` : `${n / 60_000} min`)}</div>
      <div class="scan-lists">${lists.map(l => `<button class="chip${ids.includes(l.id) ? ' on' : ''}" data-sclist="${esc(l.id)}">${esc(l.name)} · ${l.channels.length}</button>`).join('')}<button class="chip" data-scan="import">IMPORT…</button></div>
      <div class="scan-chans">${s.chans.slice(0, MAX_ROWS).map((c, i) => `<div class="scan-ch${inView.has(i) ? '' : ' off'}" data-scch="${i}"><button class="scan-go" ${inView.has(i) ? '' : 'disabled'} title="listen here and hold"><b>${mhz(c.hz)}</b><span>${esc(label(c) || c.mode)}</span><small></small><i><u></u></i></button><button class="scan-lk" aria-label="lock out ${esc(label(c) || mhz(c.hz))}"></button></div>`).join('')}</div>
      ` : ''}${notes ? `<div class="hint">${notes}</div>` : ''}`;
    box.onclick = e => {
      const t = e.target as HTMLElement, b = t.closest<HTMLElement>('button'); if (!b || !this.scan) return;
      const d = b.dataset, row = b.closest<HTMLElement>('[data-scch]');
      if (d.scan === 'hold') this.hold(); else if (d.scan === 'skip') this.skip();
      else if (d.scan === 'lock') { const c = this.channel; if (c) this.lock(c.key, true); }
      else if (d.scan === 'more') { this.more = !this.more; this.draw(); }
      else if (d.scan === 'import') this.host.importLists();
      else if (d.scwait !== undefined) { p.waitMs = Number(d.scwait); this.save(); this.draw(); }
      else if (d.scstay !== undefined) { p.stayMs = Number(d.scstay); this.save(); this.draw(); }
      else if (d.sclist !== undefined) {
        const now = this.chosen(this.host.lists()), next = now.includes(d.sclist) ? now.filter(x => x !== d.sclist) : [...now, d.sclist];
        if (!next.length) return;
        const was = p.lists; p.lists = next; if (this.start()) this.save(); else p.lists = was;
      } else if (row) {
        const i = Number(row.dataset.scch), c = this.scan.chans[i];
        if (b.classList.contains('scan-lk')) this.lock(c.key, !this.locked.has(c.key)); else { this.act(this.scan.goTo(i, performance.now())); this.live(); }
      }
    };
    this.live();
  }
  /** What changes while it runs, written into the card in place. */
  private live(): void {
    const box = this.box, s = this.scan; if (!box || !s) return;
    const now = this.drawn = performance.now(), c = this.channel, n = s.chans.filter(x => !this.locked.has(x.key)).length;
    const head = box.querySelector('.scan-now'); if (!head) return;
    const put = (el: Element | null, text: string) => { if (el && el.textContent !== text) el.textContent = text; };
    const left = Math.max(0, Math.ceil((s.waitEnds({ waitMs: this.prefs.waitMs, stayMs: 0, squelch: 0 }) - now) / 1000));
    head.className = `scan-now ${s.phase}`;
    put(head.querySelector('b'), c ? label(c) || `${mhz(c.hz)} MHz` : n ? 'Scanning' : 'Every channel is locked out');
    put(head.querySelector('small'), c ? `${label(c) ? `${mhz(c.hz)} MHz ` : ''}${c.mode} · ${s.phase === 'hold' ? 'held here' : s.phase === 'wait' ? `quiet, waiting ${left} s for a reply` : 'on the air'}`
      : `${n} channel${n === 1 ? '' : 's'}${s.views.length > 1 ? ` in ${s.views.length} views` : ', all at once'}`);
    box.querySelectorAll<HTMLButtonElement>('.scan-btns button').forEach(b => { if (b.dataset.scan === 'more') return; b.disabled = !c; if (b.dataset.scan === 'hold') { b.classList.toggle('on', s.phase === 'hold'); put(b, s.phase === 'hold' ? 'RESUME' : 'HOLD'); } });
    const sq = this.host.squelch();
    box.querySelectorAll<HTMLElement>('[data-scch]').forEach(r => {
      const i = Number(r.dataset.scch), lk = this.locked.has(s.chans[i].key), db = s.level[i];
      r.classList.toggle('locked', lk); r.classList.toggle('here', s.ch === i); r.classList.toggle('open', db > sq);
      put(r.querySelector('small'), lk ? 'locked out' : s.heard[i] ? `${s.stops[i] ? `${s.stops[i]}× · ` : ''}${ago(now - s.heard[i])}` : '');
      put(r.querySelector('.scan-lk'), lk ? 'UNLOCK' : 'LOCK');
      const u = r.querySelector<HTMLElement>('u'); if (u) u.style.width = `${Math.max(0, Math.min(100, (db || 0) * 2.5))}%`;
    });
  }
}
