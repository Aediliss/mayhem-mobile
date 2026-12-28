/**
 * FORK: the Antenna Check's screen and its run: every band visited in turn, a list that fills in as it goes, saved runs,
 * and any two of them side by side. The bands, verdicts and comparison are in antcheck.ts, the measuring in
 * dsp/antcheck.ts; main.ts supplies the radio through [AntHost]. Receive only.
 */
import { ANT_BANDS, ANT_KEY, SAME_DB, addRun, bandMhz, bandRun, bareFor, changeDb, creditBursts, loadRuns, overloadOf, sameGain, stopsFor, viewRun, type AntBand, type AntGain, type AntRun, type BandRun, type BandView, type Verdict } from './antcheck.js';
import { noiseCounts, type AntStop } from './dsp/antcheck.js';
import type { RadioLimits } from './radio.js';

export interface AntHost {
  /** The radio to measure with, or why there is none. */
  radio(): { label: string; limits: RadioLimits; gains: 'hackrf' | 'pluto' | 'one'; rate: number } | string;
  showing(): boolean;
  /** The app's gain control off for the run (true), and back as it was after (false). */
  hold(on: boolean): void;
  /** The radio to this frequency and gain. */
  tune(hz: number, g: AntGain): void;
  /** The gain the radio really has now. */
  gain(): AntGain;
  /** The worker told to measure a stop, or (null) to rest. */
  measure(ask: { id: number; hz: number; blocks: number; settleS: number } | null): void;
  americas(): boolean;
  antennas(): string[];
  log(s: string): void;
}

export const ANT_ABOUT = 'Antenna Check visits about 26 bands in a minute or two and shows what this antenna brings in, receive only. Each bar is the strongest signal over the radio\'s noise, in dB. It mixes the antenna with how strong and how near the transmitters are, so it shows what you receive here, not the antenna\'s gain. To judge an antenna, compare: run it, change one thing (the antenna, or where it stands), run again in the same place soon after, and pick the first run under COMPARE WITH. HEARS POORLY is only said where something is on the air day and night: FM, TV, cellular, weather radio, AM and shortwave broadcast. That is nearly everywhere but not quite, so far from any station it can be wrong. On other bands silence proves nothing. RUN WITH NO ANTENNA (unplug it first) records the noise and spikes the radio makes itself. Later runs with the same radio leave those out, and can tell when outside noise reaches the radio on a silent band. Overload: when a strong transmitter nearby makes the noise jump in several bands at once, those moments are counted and left out of the levels. Overload that never lets up cannot be told from noise. The gain steps down in a band that is too strong for it, and up when the radio\'s own noise is too faint to measure. A wide band is sampled at up to six places. Runs stay on this device.';

/** Gains to try, highest first, and where to begin: a band that clips is measured again on the next one down. Only a
 *  HackRF begins below the top. The same settings gave a HackRF Pro good reception on one firmware and left its
 *  converter under one count on another, so the noise decides: too faint to measure, and the run climbs. */
const START = { hackrf: 3, pluto: 0, one: 0 };
const LADDER: Record<'hackrf' | 'pluto' | 'one', AntGain[]> = {
  hackrf: [{ lna: 40, vga: 56, amp: true }, { lna: 40, vga: 46, amp: true }, { lna: 40, vga: 36, amp: true }, { lna: 32, vga: 28, amp: true }, { lna: 24, vga: 24, amp: true }, { lna: 16, vga: 20, amp: true }, { lna: 16, vga: 16, amp: false }, { lna: 0, vga: 16, amp: false }],
  pluto: [50, 36, 20, 6].map(vga => ({ lna: 0, vga, amp: false })),
  one: [40, 28, 14, 0].map(vga => ({ lna: 0, vga, amp: false })),
};
/** A band that sits on the edge between two gains would take either, and its levels differ by several dB between them. So
 *  a run begins each band at the gain the last one with this radio used, and climbs from there only when the radio's noise
 *  has dropped by REFAINT dB since: the same antenna then measures the same, and a stronger one still steps down. */
const BLOCKS = 60, SETTLE_S = 0.25, CLIP = 0.001, FAINT = 1.2, REFAINT = 6;
const WORD: Record<Verdict, string> = { well: 'HEARS WELL', some: 'HEARS SOME', poor: 'HEARS POORLY', quiet: 'QUIET', none: 'NOTHING HEARD' };
const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const mhz = (hz: number) => (hz / 1e6).toFixed(hz < 1e9 ? 3 : 1);
const when = (ms: number) => new Date(ms).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const list = (a: string[]) => a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`;
const signed = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n)}`;

export class AntCheckUi {
  private runs: AntRun[]; private sel = ''; private cmp = ''; private open = ''; private name = ''; private note = ''; private del = '';
  /** The run under way: bumped on every start and stop, so a loop that was left sees it and ends. */
  private session = 0; private live: AntRun | null = null; private at = 0; private total = 0; private onBand = '';
  private wantHz = 0; private tuneOk: (() => void) | null = null; private stopOk: ((s: AntStop | null) => void) | null = null; private seq = 0;
  constructor(private readonly h: AntHost, private readonly store: Pick<Storage, 'getItem' | 'setItem'> | null) {
    let raw: string | null = null; try { raw = store?.getItem(ANT_KEY) ?? null; } catch { /* storage blocked */ }
    this.runs = loadRuns(raw); this.sel = this.runs.find(r => !r.bare)?.id ?? this.runs[0]?.id ?? '';
  }
  get running(): boolean { return !!this.live; }

  html(): string {
    return `<section class="visual nowf"><div class="panel ac-top"><div class="ac-ask"><label for="ac-name">ANTENNA</label><input id="ac-name" class="txin" list="ac-names" maxlength="60" placeholder="its name, and where it stands" value="${esc(this.name)}"><datalist id="ac-names">${[...new Set([...this.runs.filter(r => !r.bare).map(r => r.name), ...this.h.antennas()])].map(n => `<option value="${esc(n)}">`).join('')}</datalist></div>
        <div class="ac-go"><button class="act" id="ac-run"></button><button class="chip" id="ac-bare">RUN WITH NO ANTENNA</button></div><div id="ac-stat" class="ac-stat" role="status"></div><div class="ac-prog" id="ac-prog" hidden><i></i></div></div></section>
      <section class="controls ac-ctl"><div id="ac-out"></div><div id="ac-saved"></div><div class="note about">${esc(ANT_ABOUT)}</div></section>`;
  }
  mount(view: HTMLElement): void {
    const $ = <T extends HTMLElement>(id: string) => view.querySelector<T>('#' + id)!;
    const name = $<HTMLInputElement>('ac-name'); name.oninput = () => { this.name = name.value; };
    $('ac-run').onclick = () => { if (this.live) this.stop('Stopped. Nothing was saved.'); else void this.start(false); };
    $('ac-bare').onclick = () => void this.start(true);
    view.querySelector<HTMLElement>('.ac-ctl')!.addEventListener('click', e => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-ac]'); if (!b) return;
      const id = b.dataset.id ?? '';
      if (b.dataset.ac === 'band') this.open = this.open === id ? '' : id;
      else if (b.dataset.ac === 'show') { this.sel = id; if (this.cmp === id) this.cmp = ''; this.del = ''; }
      else if (b.dataset.ac === 'del') { if (this.del !== id) this.del = id; else this.remove(id); }
      this.draw();
    });
    view.querySelector<HTMLElement>('.ac-ctl')!.addEventListener('change', e => { const s = e.target as HTMLSelectElement; if (s.id === 'ac-cmp') { this.cmp = s.value; this.draw(); } });
    this.draw();
  }
  private remove(id: string): void {
    this.runs = this.runs.filter(r => r.id !== id); this.del = ''; if (this.cmp === id) this.cmp = '';
    if (this.sel === id) this.sel = this.runs.find(r => !r.bare)?.id ?? this.runs[0]?.id ?? '';
    this.save();
  }
  private save(): boolean { try { this.store?.setItem(ANT_KEY, JSON.stringify(this.runs)); return !!this.store; } catch { return false; } }

  /** A status from the radio named the frequency it is on. */
  tuned(hz: number): void { if (this.tuneOk && Math.abs(hz - this.wantHz) < 600) this.tuneOk(); }
  onStop(s: AntStop): void { if (s.id === this.seq) this.stopOk?.(s); }
  /** The app was left, or the radio went away: nothing half done is kept. */
  stop(note = ''): void {
    if (!this.live) return;
    this.session++; this.live = null; this.note = note; this.h.measure(null); this.h.hold(false);
    this.tuneOk?.(); this.stopOk?.(null); this.draw();
  }

  private had = '';
  /** Called now and then: the radio may have come or gone since the screen was drawn. */
  check(): void {
    const r = this.h.radio(), key = typeof r === 'string' ? '' : r.label; if (key === this.had) return; this.had = key;
    if (!key && this.live) this.stop('The radio was disconnected, so the run was not saved.'); else { if (key) this.note = ''; this.draw(); }
  }
  private wait<T>(ms: number, late: T, set: (f: ((v: T) => void) | null) => void): Promise<T> {
    return new Promise(res => { const t = setTimeout(() => end(late), ms), end = (v: T) => { clearTimeout(t); set(null); res(v); }; set(end); });
  }
  private async stopAt(hz: number, g: AntGain, ackMs: number): Promise<AntStop | null> {
    this.wantHz = hz; this.h.tune(hz, g);
    await this.wait<void>(ackMs, undefined, f => { this.tuneOk = f as (() => void) | null; });
    if (!this.live) return null;
    const id = ++this.seq; this.h.measure({ id, hz, blocks: BLOCKS, settleS: SETTLE_S });
    return this.wait<AntStop | null>(8000, null, f => { this.stopOk = f; });
  }
  async start(bare: boolean): Promise<void> {
    if (this.live) return;
    const r = this.h.radio(); if (typeof r === 'string') { this.note = r; this.draw(); return; }
    const me = ++this.session, plan = ANT_BANDS.map(b => ({ b, stops: stopsFor(b, r.limits, r.rate) })).filter(p => p.stops.length);
    const run: AntRun = { v: 1, id: `${Date.now()}`, ms: Date.now(), name: bare ? 'No antenna' : this.name.trim() || 'Unnamed antenna', bare, radio: r.label, rate: r.rate, bands: [], overload: null };
    const seen: { band: AntBand; stop: AntStop; gain: AntGain }[] = [], gains = LADDER[r.gains]; let top = START[r.gains];
    const last = this.runs.filter(x => x.radio === r.label && x.rate === r.rate).sort((a, z) => Number(a.bare) - Number(z.bare) || z.ms - a.ms)[0];
    this.live = run; this.at = 0; this.total = plan.reduce((s, p) => s + p.stops.length, 0); this.note = ''; this.open = ''; this.cmp = bare ? '' : this.cmp;
    this.h.hold(true); this.draw();
    for (const { b, stops } of plan) {
      this.onBand = b.name; this.draw();
      const from = this.at; const was = last?.bands.find(x => x.id === b.id), kept = was ? gains.findIndex(x => sameGain(x, was.gain)) : -1;
      let got: AntStop[] = [], g = kept >= 0 ? kept : top, used = gains[g], clip = false, fell = false;
      for (let i = 0; i < stops.length; i++) {
        const s = await this.stopAt(stops[i], gains[g], r.gains === 'one' ? 500 : 1500);
        if (me !== this.session) return;
        if (!s) { this.stop('The radio stopped sending. Check that it is connected, then run again.'); return; }
        used = this.h.gain(); clip = s.clip > CLIP;
        if (clip && g < gains.length - 1) { g++; fell = true; got = []; i = -1; this.at = from; continue; }   // the whole band again, all at one gain
        if (!fell && g > 0 && (kept >= 0 ? s.floorDb < was!.floorDb - REFAINT : noiseCounts(s) < FAINT)) { g--; if (kept < 0) top = g; got = []; i = -1; this.at = from; continue; }   // and from here on
        got.push(s); this.at++; this.progress();
      }
      for (const stop of got) seen.push({ band: b, stop, gain: used });
      run.bands.push(bandRun(b, got, used, clip));
    }
    run.overload = overloadOf(seen); creditBursts(run, seen);
    this.session++; this.live = null; this.h.measure(null); this.h.hold(false);
    this.runs = addRun(this.runs, run); this.sel = run.id; if (this.cmp === run.id) this.cmp = '';
    this.note = this.save() ? (bare ? 'Saved. Plug the antenna back in; later runs with this radio use this one.' : '') : 'Done, but this browser would not save the run. It is lost when you close the page.';
    this.h.log(`Antenna Check: ${run.bands.length} bands measured (${run.name})`);
    this.draw();
  }

  private progress(): void {
    const p = document.getElementById('ac-prog'), s = document.getElementById('ac-stat'); if (!p || !s || !this.live) return;
    p.hidden = false; (p.firstElementChild as HTMLElement).style.width = `${this.at / Math.max(1, this.total) * 100}%`;
    s.textContent = `${this.live.bare ? 'Measuring with no antenna' : 'Measuring'}: ${this.onBand}, ${this.at + 1 > this.total ? this.total : this.at + 1} of ${this.total}`;
  }
  draw(): void {
    if (!this.h.showing()) return;
    const el = (id: string) => document.getElementById(id), run = el('ac-run') as HTMLButtonElement | null, out = el('ac-out'), saved = el('ac-saved'); if (!run || !out || !saved) return;
    const r = this.h.radio(), off = typeof r === 'string';
    run.textContent = this.live ? 'STOP' : 'RUN'; run.disabled = !this.live && off; run.classList.toggle('stop', !!this.live);
    (el('ac-bare') as HTMLButtonElement).disabled = !!this.live || off; (el('ac-name') as HTMLInputElement).disabled = !!this.live;
    if (this.live) this.progress(); else { el('ac-prog')!.hidden = true; el('ac-stat')!.textContent = this.note || (off ? r : 'Takes a minute or two. Leave the antenna still while it runs.'); }
    out.innerHTML = this.results(); saved.innerHTML = this.live ? '' : this.savedHtml();
  }

  private results(): string {
    const run = this.live ?? this.runs.find(r => r.id === this.sel); if (!run) return `<div class="ac-first">Name the antenna and press RUN. You get a list of what it hears well, what it hears poorly, and what a silent band means.</div>`;
    const am = this.h.americas(), views = viewRun(run, am, bareFor(run, this.runs)), old = this.live ? undefined : this.runs.find(r => r.id === this.cmp && r.id !== run.id), was = old ? viewRun(old, am, bareFor(old, this.runs)) : [];
    const rows = views.map(v => { const w = was.find(x => x.band.id === v.band.id); return { v, w, d: w ? changeDb(v, w, am) : null }; });
    const others = this.runs.filter(r => r.id !== run.id);
    return `<div class="ac-h"><b>${esc(run.name)}</b><small>${when(run.ms)} · ${esc(run.radio)}</small></div>`
      + (this.live || !others.length ? '' : `<div class="ctlrow"><label class="rl" for="ac-cmp">COMPARE WITH</label><select id="ac-cmp" class="txin"><option value="">nothing</option>${others.map(r => `<option value="${r.id}"${r.id === this.cmp ? ' selected' : ''}>${esc(r.name)} · ${when(r.ms)}</option>`).join('')}</select></div>`)
      + (this.live ? '' : this.summary(run, rows.map(x => x.v), old, rows))
      + `<div class="ac-list">${rows.map(({ v, w, d }) => this.row(v, w, d, !!old)).join('')}</div>`;
  }
  private summary(run: AntRun, views: BandView[], old: AntRun | undefined, rows: { v: BandView; d: number | null }[]): string {
    const of = (x: Verdict) => views.filter(v => v.verdict === x).map(v => v.band.name), out: string[] = [];
    if (old) {
      const up = rows.filter(x => x.d !== null && x.d >= SAME_DB), down = rows.filter(x => x.d !== null && x.d <= -SAME_DB), same = rows.filter(x => x.d !== null && Math.abs(x.d) < SAME_DB).length, line = (a: typeof up) => list(a.map(x => `${x.v.band.name} (${signed(x.d!)} dB)`));
      out.push(`<b>Against ${esc(old.name)}, ${when(old.ms)}</b>`);
      if (up.length) out.push(`<span class="ok">Better:</span> ${esc(line(up))}.`);
      if (down.length) out.push(`<span class="bad">Worse:</span> ${esc(line(down))}.`);
      out.push(`About the same on ${same} band${same === 1 ? '' : 's'}. ${rows.filter(x => x.d === null).length} can't be compared, because no signal was there to go by.`);
      if (old.radio !== run.radio || old.rate !== run.rate) out.push('A different radio made the earlier run, so part of the change may be the radio.');
      else {
        const moved = rows.filter(x => { const o = old.bands.find(b => b.id === x.v.band.id); return x.d !== null && Math.abs(x.d) >= SAME_DB && !!o && !sameGain(o.gain, x.v.run.gain); }).map(x => x.v.band.name);
        if (moved.length) out.push(`Measured at a different gain than before, so part of the change may be the radio: ${esc(list(moved))}.`);
      }
      if (old.radio === run.radio && old.rate === run.rate && Math.abs(run.ms - old.ms) > 2 * 3600_000) out.push('The runs are hours apart, and signals change over a day, shortwave most of all.');
    } else if (run.bare) {
      const n = views.filter(v => v.best.db >= 8).length;
      out.push(`<b>The radio by itself</b>`, n ? `${n} band${n === 1 ? ' has' : 's have'} something in ${n === 1 ? 'it' : 'them'} with no antenna: spikes from the radio, or stations strong enough to leak in.` : 'No band shows a signal with no antenna, as it should be.');
    } else {
      const well = of('well'), poor = of('poor');
      if (well.length) out.push(`<span class="ok">Hears well:</span> ${esc(list(well))}.`);
      if (poor.length) out.push(`<span class="bad">Hears poorly:</span> ${esc(list(poor))}.`);
      const none = of('none').length; if (none) out.push(`${none} band${none === 1 ? ' was' : 's were'} silent, which proves nothing about the antenna.${bareFor(run, this.runs) ? '' : ' A run with no antenna can narrow that down.'}`);
    }
    if (run.overload) out.push(`<span class="bad">Overload:</span> a strong transmitter nearby makes the noise jump by about ${run.overload.db} dB, ${Math.max(1, Math.round(run.overload.share * 100))}% of the time, in ${run.overload.bands.length} bands. Those moments are left out here, but other apps will feel them. ${run.overload.hz ? `It seems to be on ${mhz(run.overload.hz)} MHz.` : 'Its own frequency did not show in the bands checked.'}`);
    const clip = run.bands.filter(b => b.clipped).map(b => ANT_BANDS.find(x => x.id === b.id)?.name ?? b.id); if (clip.length) out.push(`<span class="bad">Too strong even at the lowest gain:</span> ${esc(list(clip))}.`);
    return `<div class="panel ac-sum">${out.map(x => `<p>${x}</p>`).join('')}</div>`;
  }
  private row(v: BandView, w: BandView | undefined, d: number | null, cmp: boolean): string {
    const pct = (db: number) => Math.max(0, Math.min(100, db / 60 * 100)).toFixed(1), id = v.band.id, open = this.open === id, heard = v.verdict === 'well' || v.verdict === 'some';
    const delta = !cmp ? '' : d === null ? '<em class="ac-d">?</em>' : `<em class="ac-d ${d >= SAME_DB ? 'up' : d <= -SAME_DB ? 'down' : ''}">${Math.abs(d) < SAME_DB ? 'same' : `${signed(d)} dB`}</em>`;
    return `<div class="ac-cell"><button class="ac-row ${v.verdict}" data-ac="band" data-id="${id}" aria-expanded="${open}"><span class="ac-n"><b>${esc(v.band.name)}</b><small>${bandMhz(v.band)} MHz</small></span><span class="ac-b"><i style="width:${pct(heard ? v.best.db : 0)}%"></i>${w ? `<u style="width:${pct(w.verdict === 'well' || w.verdict === 'some' ? w.best.db : 0)}%"></u>` : ''}</span><span class="ac-v"><b>${heard ? `${Math.round(v.best.db)} dB` : '–'}</b><small>${WORD[v.verdict]}</small></span>${delta}</button>${open ? `<div class="ac-more">${this.detail(v, v.run)}</div>` : ''}</div>`;
  }
  private detail(v: BandView, b: BandRun): string {
    const out: string[] = [];
    if (v.why) out.push(v.why);
    if (v.verdict === 'well' || v.verdict === 'some') out.push(v.brief ? `Only brief signals. The strongest was ${Math.round(v.best.db)} dB over the noise near ${mhz(v.best.hz)} MHz.` : `Strongest ${Math.round(v.best.db)} dB over the noise near ${mhz(v.best.hz)} MHz. Signals fill about ${Math.max(1, Math.round(v.used * 100))}% of the band.`);
    const miss = b.cells.filter(c => c === null).length / b.cells.length; if (miss > 0.1) out.push(`Listened to about ${Math.round((1 - miss) * 100)}% of this band.`);
    if (v.riseDb !== null) out.push(v.riseDb >= 3 ? `The antenna raises the noise by ${Math.round(v.riseDb)} dB.` : 'The antenna adds almost no noise.');
    out.push(`Gain: ${b.gain.amp ? 'amp on, ' : ''}${b.gain.lna ? `LNA ${b.gain.lna}, VGA ${b.gain.vga}` : `${b.gain.vga} dB`}.`);
    return out.map(esc).join(' ');
  }
  private savedHtml(): string {
    if (!this.runs.length) return '';
    return `<div class="caption">SAVED RUNS</div>${this.runs.map(r => `<div class="ac-run${r.id === this.sel ? ' on' : ''}"><button class="ac-pick" data-ac="show" data-id="${r.id}"><b>${esc(r.name)}</b><small>${when(r.ms)} · ${esc(r.radio)}</small></button><button class="chip" data-ac="del" data-id="${r.id}" aria-label="delete ${esc(r.name)}">${this.del === r.id ? 'SURE?' : 'DELETE'}</button></div>`).join('')}`;
  }
}
