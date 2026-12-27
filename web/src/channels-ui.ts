/**
 * FORK: Settings, CHANNELS AND NAMES: import and keep your own frequency lists (channels.ts), and the switches for the
 * names on the waterfall. Also the names for the span in view, as the waterfall wants them. Built from the classes
 * Settings already uses. Every word from a file is escaped, or set as a value.
 */
import { HAND_LIST, addChannel, addLists, changeList, namePrefs, onChannels, plain, removeList, scanLists, setNamePrefs, okHz, type ChanMode, type Channel, type ChannelList } from './channels.js';
import { MAX_FILE, channelsCsv, readChannels, readHz } from './channels-read.js';
import { keepStorage } from './keep-storage.js';
import type { ScopeName } from './scope.js';
import { allNames, namesBetween, nearHome, type SignalName } from './signal-names.js';
import { escapeHtml as esc } from './util/html.js';

export interface Fav { hz: number; name: string; mode: string }

/** The names for whatever the waterfall shows: worked out again only when the lists, the favorites or the span change. */
export class NamesInView {
  private all: SignalName[] | null = null; private near = true;
  private out: ScopeName[] = []; private center = NaN; private rate = NaN;
  constructor(private readonly d: { favorites(): readonly Fav[]; at(): { lat: number; lon: number } | null; changed(): void }) { onChannels(() => this.stale()); }
  /** Favorites or MY REPEATERS changed (the lists say so themselves). */
  stale(): void { this.all = null; this.d.changed(); }
  get(center: number, rate: number): readonly ScopeName[] {
    const at = this.d.at(), near = nearHome(at);
    if (this.all && near === this.near && center === this.center && rate === this.rate) return this.out;
    if (!this.all || near !== this.near) { this.all = allNames(this.d.favorites(), at); this.near = near; }
    this.center = center; this.rate = rate;
    return this.out = rate > 0 ? namesBetween(this.all, center - rate / 2, center + rate / 2).map(s => ({ frac: 0.5 + (s.hz - center) / rate, width: s.width / rate, text: s.name, rank: s.rank, hz: s.hz, mode: s.mode })) : [];
  }
}

const MODES: [ChanMode, string][] = [['', 'mode?'], ['WFM', 'WFM'], ['NFM', 'NFM'], ['AM', 'AM'], ['USB', 'USB'], ['LSB', 'LSB']];
const SHOWN = 200;
const mhz = (hz: number) => { const s = (hz / 1e6).toFixed(6).replace(/0{1,3}$/, ''); return s; };
const sw = (id: string, on: boolean, label: string) => `<button data-ch="${id}" title="${esc(label)}" aria-label="${esc(label)}" class="sw ${on ? 'on' : ''}" role="switch" aria-checked="${on}"><i></i></button>`;

const CSS = `
.ch-row { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; }
.ch-row > .txin { flex: 1 1 70px; min-width: 0; width: auto; }
.ch-row > select.txin { flex: 0 1 86px; min-width: 0; }
.ch-say { margin: 6px 4px 0; font-size: 11px; line-height: 1.4; color: var(--muted); overflow-wrap: anywhere; }
.ch-say.bad { color: var(--danger); }
.ch-list { margin-top: 6px; padding: 8px 10px; background: var(--surface); border: 1px solid var(--line); border-radius: var(--r); }
.ch-top { display: flex; align-items: center; gap: 8px; }
.ch-top > div { flex: 1; min-width: 0; overflow-wrap: anywhere; font-size: 12px; }
.ch-top small { display: block; color: var(--muted); font-size: 10px; }
.ch-chans { margin-top: 6px; max-height: 320px; overflow: auto; border-top: 1px solid var(--line); }
.ch-c { display: flex; align-items: center; gap: 6px; padding: 4px 0; font-size: 11px; }
.ch-c > b { min-width: 84px; font-variant-numeric: tabular-nums; }
.ch-c > .txin { flex: 1; min-width: 0; width: auto; }
.ch-c > span { min-width: 30px; color: var(--muted); }
`;

let open = '', say = '', bad = false;

function listHtml(l: ChannelList): string {
  const fav = l.id === 'fav', own = !fav && l.id !== 'mine', n = l.channels.length, isOpen = open === l.id;
  const rows = isOpen ? `<div class="ch-chans">${l.channels.slice(0, SHOWN).map((c, i) => `<div class="ch-c"><b>${mhz(c.hz)}</b><span>${c.mode || '?'}</span>${l.id === 'mine' ? `<div>${esc(c.name)}</div>` : `<input class="txin" data-chname="${i}" value="${esc(c.name)}" aria-label="name of ${mhz(c.hz)} MHz" maxlength="60" spellcheck="false">`}${own ? `<button class="link" data-chdel="${i}" aria-label="remove ${mhz(c.hz)} MHz">✕</button>` : ''}</div>`).join('')}${n > SHOWN ? `<div class="ch-say">The first ${SHOWN} of ${n}. All of them are named on the waterfall.</div>` : ''}</div>` : '';
  return `<div class="ch-list" data-chlist="${esc(l.id)}"><div class="ch-top"><div>${esc(l.name)}<small>${n} ${n === 1 ? 'channel' : 'channels'}${l.source ? ` · ${esc(l.source)}` : ''}</small></div>${own ? sw('show', l.show, 'names on the waterfall') : ''}</div>
    <div class="ch-row"><button class="tog" data-ch="open" aria-expanded="${isOpen}">${isOpen ? 'CLOSE' : 'OPEN'}</button><button class="tog" data-ch="export">EXPORT</button>${own ? '<button class="tog" data-ch="remove">REMOVE</button>' : ''}</div>${rows}</div>`;
}
function bodyHtml(favorites: readonly Fav[]): string {
  const p = namePrefs(), lists = scanLists(favorites);
  const row = (id: string, on: boolean, t: string, d: string) => `<div class="srow" data-keys="${esc((t + ' ' + d).toLowerCase())} names labels waterfall"><div class="srl"><b>${t}</b><small>${d}</small></div><div class="src">${sw(id, on, t)}</div></div>`;
  return `${row('on', p.on, 'Names on the waterfall', 'What each frequency in view is known for. Bright when a signal is on it. Tap a name to tune to it.')}
    ${row('builtin', p.builtin, 'Built-in names', 'Wichita-area stations, airports and repeaters, and common US channels')}
    <div class="srow" data-keys="import frequency list channels chirp sdr++ sdrsharp gqrx portapack freqman radioreference csv"><div class="srl"><b>Your own frequency lists</b><small>CHIRP, PortaPack FREQMAN, SDR++, SDR#, Gqrx, or any CSV with Frequency and Name columns. They stay in this browser.</small></div><div class="src"><button class="tog" data-ch="import">IMPORT</button></div></div>
    <form class="ch-row" data-chadd><input class="txin" name="f" placeholder="MHz" inputmode="decimal" aria-label="frequency in MHz" autocomplete="off"><input class="txin" name="n" placeholder="name" maxlength="60" aria-label="name" autocomplete="off"><select class="txin" name="m" aria-label="mode">${MODES.map(([v, t]) => `<option value="${v}">${t}</option>`).join('')}</select><button class="tog">ADD</button></form>
    <div class="ch-say ${bad ? 'bad' : ''}" role="status">${esc(say)}</div>
    ${lists.map(listHtml).join('')}`;
}
export const channelSettingsHtml = (favorites: readonly Fav[]) => `<section class="sset" id="sec-channels" data-keys="channels names frequency lists import waterfall labels"><div class="sset-h">CHANNELS AND NAMES</div><div id="ch-body">${bodyHtml(favorites)}</div></section>`;

/** Read picked files into lists. What happened, for the person; exported for the test. */
export function takeText(text: string, fileName: string): { say: string; bad: boolean } {
  const name = plain(fileName, 60);
  try {
    const got = readChannels(text, fileName), n = got.lists.reduce((s, l) => s + l.channels.length, 0);
    const kept = addLists(got.lists.map(l => ({ ...l, source: got.format })));
    return { bad: !kept, say: [`${name}: ${n} ${n === 1 ? 'channel' : 'channels'}${got.lists.length > 1 ? ` in ${got.lists.length} lists` : ''} (${got.format}).`,
      got.skipped ? `${got.skipped} left out: no usable frequency.` : '', got.ranges ? `${got.ranges} ${got.ranges === 1 ? 'range' : 'ranges'} left out: a name needs one frequency.` : '', got.twice ? `${got.twice} listed twice.` : '',
      kept ? '' : 'This browser would not store it, so it is gone when you close the page.'].filter(Boolean).join(' ') };
  } catch (e) { return { bad: true, say: `${name} was not imported. ${(e as Error).message}` }; }
}

export interface ChannelDeps { favorites(): readonly Fav[]; renameFavorite(hz: number, mode: string, name: string): void; download(name: string, text: string, type: string): void }
/** Wire the section. Its own changes redraw only its own body, so Settings keeps its place. */
export function bindChannelSettings(view: HTMLElement, d: ChannelDeps): void {
  const body = view.querySelector<HTMLElement>('#ch-body'); if (!body) return;
  if (!document.querySelector('style[data-fork=channels]')) { const s = document.createElement('style'); s.dataset.fork = 'channels'; s.textContent = CSS; document.head.appendChild(s); }
  const draw = () => { const at = body.querySelector('.ch-chans')?.scrollTop ?? 0; body.innerHTML = bodyHtml(d.favorites()); const c = body.querySelector('.ch-chans'); if (c) c.scrollTop = at; };
  const tell = (text: string, isBad = false) => { say = text; bad = isBad; draw(); };
  const lost = (ok: boolean) => ok ? tell('') : tell('This browser would not store the change, so it is gone when you close the page.', true);
  const file = document.createElement('input'); file.type = 'file'; file.multiple = true; file.hidden = true; file.accept = '.csv,.txt,.tsv,.json,.xml,text/*,application/json,application/xml'; body.after(file);
  file.onchange = async () => {
    const said: { say: string; bad: boolean }[] = [];
    for (const f of [...file.files ?? []]) said.push(f.size > MAX_FILE ? { bad: true, say: `${plain(f.name, 60)} was not imported. The file is too big for a frequency list (over 4 MB).` } : takeText(await f.text(), f.name));
    file.value = ''; if (!said.length) return;
    keepStorage(); tell(said.map(s => s.say).join(' '), said.some(s => s.bad));
  };
  const listOf = (el: Element) => { const id = el.closest<HTMLElement>('[data-chlist]')?.dataset.chlist; return scanLists(d.favorites()).find(l => l.id === id); };
  body.addEventListener('submit', e => {
    e.preventDefault();
    const f = new FormData(e.target as HTMLFormElement), hz = readHz(String(f.get('f')).replace(',', '.')), name = plain(f.get('n'), 60);
    if (!okHz(hz)) { tell('Type a frequency in MHz, such as 146.520.', true); return; }
    if (!name) { tell('Give the channel a name.', true); return; }
    try { lost(addChannel({ hz, name, mode: String(f.get('m')) as ChanMode })); keepStorage(); open = HAND_LIST; if (!bad) tell(`${mhz(hz)} is now ${name}.`); } catch (err) { tell((err as Error).message, true); }
  });
  body.addEventListener('change', e => {
    const i = e.target as HTMLInputElement, l = i.dataset.chname !== undefined ? listOf(i) : undefined; if (!l) return;
    const c = l.channels[Number(i.dataset.chname)], name = plain(i.value, 60); if (!c || !name) { draw(); return; }
    if (l.id === 'fav') { d.renameFavorite(c.hz, c.mode, name); return; }
    lost(changeList(l.id, { channels: l.channels.map(x => x === c ? { ...x, name } : x) }));
  });
  body.addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('button'); if (!b) return;
    if (b.dataset.chdel !== undefined) { const l = listOf(b); if (l) lost(changeList(l.id, { channels: l.channels.filter((_, k) => k !== Number(b.dataset.chdel)) })); return; }
    const l = listOf(b);
    switch (b.dataset.ch) {
      case 'on': setNamePrefs({ on: !namePrefs().on }); draw(); break;
      case 'builtin': setNamePrefs({ builtin: !namePrefs().builtin }); draw(); break;
      case 'import': file.click(); break;
      case 'open': if (l) { open = open === l.id ? '' : l.id; draw(); } break;
      case 'show': if (l) lost(changeList(l.id, { show: !l.show })); break;
      case 'export': if (l) d.download(`${l.name.replace(/[^\p{L}\p{N} _-]+/gu, ' ').trim() || 'channels'}.csv`, channelsCsv(l.channels as Channel[]), 'text/csv'); break;
      case 'remove': if (l && confirm(`Remove "${l.name}" (${l.channels.length} channels) from this browser? A file it came from is not touched.`)) lost(removeList(l.id)); break;
    }
  });
}
