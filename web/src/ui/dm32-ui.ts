/**
 * FORK: the DM-32 page: read and write the codeplug, edit channels, zones, contacts, group lists and settings, trade
 * channels as CSV, back the radio up, and put firmware in it or back. The work is Dm32Desk's (dm32/desk.ts); this draws it
 * and hands it what is tapped and typed. Needs Web Serial, so Chrome or Edge on a computer, and the radio's programming cable.
 */
import { Dm32Desk } from '../dm32/desk.js';
import { hasSerial, SerialLine, type Line } from '../dm32/line.js';
import type { SerialLike } from '../multi/espsdr.js';
import { channelsCsv, freqText, modeOf, newChannel, newContact, newList, parseFreq, parseTone, problems, readChannelsCsv, removeChannel, removeContact, removeList, setMode, type Channel, type Field, type Plug, type Problem, type Val } from '../dm32/plug.js';

export type View = 'radio' | 'channels' | 'zones' | 'contacts' | 'lists' | 'settings' | 'firmware';
export interface Look { view: View; /** The id (a zone's place) that is open for editing. */ open: number; find: string; page: number; all: boolean; serial: boolean; ask: '' | 'install' | 'drop' }
const esc = (s: unknown): string => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const VIEWS: [View, string][] = [['radio', 'RADIO'], ['channels', 'CHANNELS'], ['zones', 'ZONES'], ['contacts', 'CONTACTS'], ['lists', 'GROUP LISTS'], ['settings', 'SETTINGS'], ['firmware', 'FIRMWARE']], PER = 60;
const sec = (h: string, body: string): string => `<div class="sset"><div class="sset-h">${h}</div>${body}</div>`, note = (t: string): string => `<div class="sset-note">${t}</div>`;
const act = (id: string, title: string, sub: string, off = false, cls = ''): string => `<button class="fw-act ${cls}" data-d="${id}"${off ? ' disabled' : ''}><b>${title}</b><small>${sub}</small></button>`;
const chip = (id: string, t: string, off = false, cls = ''): string => `<button class="chip ${cls}" data-d="${id}"${off ? ' disabled' : ''}>${t}</button>`;

// ---- fields
const line = (label: string, inner: string, help = ''): string => `<label class="ctlrow" style="gap:10px"><span class="info" style="flex:0 0 42%">${esc(label)}${help ? `<br><small>${esc(help)}</small>` : ''}</span>${inner}</label>`;
const typed = (k: string, v: unknown, max = 40): string => `<input class="txin" style="flex:1;min-width:0" data-f="${k}" value="${esc(v)}" maxlength="${max}" autocomplete="off" spellcheck="false">`;
const pick = (k: string, v: Val, opts: [Val, string][]): string => `<select class="txin" style="flex:1;min-width:0" data-f="${k}">${opts.some(([x]) => x === v) ? '' : `<option value="${esc(v)}" selected>${esc(v)}</option>`}${opts.map(([x, l]) => `<option value="${esc(x)}"${x === v ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
const YES: [Val, string][] = [[1, 'yes'], [0, 'no']];
const field = (k: string, f: Field, v: Val): string => line(f.label, f.kind === 'pick' ? pick(k, v, f.pick!) : f.kind === 'yes' ? pick(k, v ? 1 : 0, YES) : typed(k, f.kind === 'hex' ? Number(v).toString(16).toUpperCase() : v, f.kind === 'text' ? f.max : 12), f.help);

/** What was typed in the field [key], into the codeplug. What makes no sense is kept as it is, for problems() to name. */
export function applyEdit(p: Plug, key: string, v: string): void {
  const [what, at, k] = key.split('.', 2).concat(key.split('.').slice(2).join('.')), id = Number(at), n = (): number => v.trim() === '' ? NaN : Number(v);
  const value = (f: Field): Val => f.kind === 'text' ? v : f.kind === 'yes' ? v === '1' : f.kind === 'hex' ? (/^[0-9a-f]+$/i.test(v.trim()) ? parseInt(v, 16) : NaN) : n();
  if (what === 'set') { const f = p.caps.settings.find(x => x.key === key.slice(4)); if (f) p.settings[f.key] = value(f); return; }
  if (what === 'zn') { if (p.zones[id]) p.zones[id].name = v; return; }
  if (what === 'ls') { const l = p.lists.find(x => x.id === id); if (l) { if (k === 'name') l.name = v; else l.ids = v.split(/[\s,;]+/).filter(Boolean).map(Number); } return; }
  if (what === 'ct') { const c = p.contacts.find(x => x.id === id); if (!c) return; if (k === 'name') c.name = v; else if (k === 'type') c.type = v as typeof c.type; else { const was = c.dmr, now = n(); c.dmr = now; if (c.type === 'group' && now > 0 && !p.contacts.some(x => x !== c && x.type === 'group' && x.dmr === was)) for (const l of p.lists) l.ids = l.ids.map(g => g === was ? now : g); } return; }
  const c = p.channels.find(x => x.id === id); if (!c || what !== 'ch') return;
  if (k === 'name') c.name = v; else if (k === 'mode') setMode(p, c, v); else if (k === 'rx' || k === 'tx') { const hz = parseFreq(v), same = k === 'rx' && c.tx === c.rx; c[k] = hz ?? 0; if (same) c.tx = c.rx; }
  else if (k === 'rxTone' || k === 'txTone') c[k] = parseTone(v) ?? v.trim(); else if (k === 'wide' || k === 'rxOnly') c[k] = v === '1'; else if (k === 'slot') c.slot = v === '2' ? 2 : 1;
  else if (k === 'power' || k === 'squelch' || k === 'cc' || k === 'contact' || k === 'list') c[k] = n(); else { const f = modeOf(p, c.mode)?.fields.find(x => x.key === k); if (f) c.params[f.key] = value(f); }
}

// ---- pages
const shift = (c: Channel): string => { const d = (c.tx - c.rx) / 1e6; return !d ? '' : ` ${d > 0 ? '+' : '\u2212'}${String(Math.round(Math.abs(d) * 1e5) / 1e5)}`; };
function channelForm(p: Plug, c: Channel): string {
  const m = modeOf(p, c.mode), k = `ch.${c.id}.`;
  if (c.fixed || !m) return line('Name', typed(`${k}name`, c.name, p.caps.len.channel)) + note(esc(c.note || 'Kept as the radio has it.'));
  return [line('Name', typed(`${k}name`, c.name, p.caps.len.channel)), line('RX (MHz)', typed(`${k}rx`, c.rx ? freqText(c.rx) : '', 12)), line('TX (MHz)', typed(`${k}tx`, c.tx ? freqText(c.tx) : '', 12)), line('Mode', pick(`${k}mode`, c.mode, p.caps.modes.map(x => [x.id, x.label]))),
    m.listen ? '' : line('Power', pick(`${k}power`, c.power, p.caps.powers)), ...(m.fm ? [line('Bandwidth', pick(`${k}wide`, c.wide ? 1 : 0, [[1, '25 kHz'], [0, '12.5 kHz']])), line('RX tone', typed(`${k}rxTone`, c.rxTone, 6), '88.5, or D023N for DCS'), line('TX tone', typed(`${k}txTone`, c.txTone, 6)), line('Squelch', typed(`${k}squelch`, c.squelch, 2), `0 to ${p.caps.squelch}`)] : []),
    ...(m.dmr ? [line('Color code', typed(`${k}cc`, c.cc, 2)), line('Slot', pick(`${k}slot`, c.slot, [[1, '1'], [2, '2']]))] : []), ...m.fields.map(f => field(k + f.key, f, c.params[f.key])),
    m.contact ? line('Calls', pick(`${k}contact`, c.contact, [[0, 'nobody'], ...p.contacts.map(x => [x.id, x.name] as [Val, string])])) : '', m.list ? line('Hears the group list', pick(`${k}list`, c.list, [[0, 'none'], ...p.lists.map(x => [x.id, x.name] as [Val, string])])) : '',
    p.caps.rxOnly && !m.listen ? line('Receive only', pick(`${k}rxOnly`, c.rxOnly ? 1 : 0, YES)) : '', c.note ? note(esc(c.note)) : ''].join('');
}
const row = (id: number, open: boolean, title: string, sub: string, form: string, extra = ''): string => `<div class="panel" style="padding:8px 10px;margin:0 0 6px"><button style="display:flex;width:100%;gap:10px;align-items:baseline;background:none;border:0;color:inherit;text-align:left;padding:4px 0;cursor:pointer" data-open="${id}" aria-expanded="${open}"><b style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis">${title}</b><small class="info">${sub}</small></button>${open ? `${form}<div class="row wrap" style="margin-top:8px">${extra}${chip(`del.${id}`, 'REMOVE')}</div>` : ''}</div>`;
function listed<T>(l: Look, all: T[], text: (x: T) => string, draw: (x: T, i: number) => string, add: string, max: number): string {
  const q = l.find.trim().toLowerCase(), hit = all.map((x, i) => [x, i] as [T, number]).filter(([x]) => !q || text(x).toLowerCase().includes(q)), pages = Math.max(1, Math.ceil(hit.length / PER)), at = Math.min(l.page, pages - 1);
  return `<div class="row wrap"><input class="txin" id="dm-find" placeholder="search ${all.length}" value="${esc(l.find)}" autocomplete="off">${chip('add', add, all.length >= max)}</div>${hit.slice(at * PER, at * PER + PER).map(([x, i]) => draw(x, i)).join('') || note(all.length ? 'Nothing matches.' : 'None yet.')}${pages > 1 ? `<div class="row">${chip('prev', 'BACK', !at)}<span class="info" style="align-self:center;text-align:center;flex:1">${at + 1} of ${pages}</span>${chip('next', 'NEXT', at >= pages - 1)}</div>` : ''}`;
}
function body(d: Dm32Desk, l: Look): string {
  const p = d.plug, off = !!d.busy; if (l.view === 'firmware') return firmware(d, l); if (l.view === 'radio') return radio(d, l);
  if (!p) return note('Read the radio or open a codeplug file first, on the RADIO page.');
  if (l.view === 'channels') return listed(l, p.channels, c => `${c.name} ${freqText(c.rx)} ${c.mode}`, (c, i) => row(c.id, l.open === c.id, `${i + 1} \u00b7 ${esc(c.name || 'no name')}`, `${c.rx ? freqText(c.rx) : '?'}${shift(c)} \u00b7 ${esc(modeOf(p, c.mode)?.label ?? 'kept')}`, channelForm(p, c), chip(`copy.${c.id}`, 'COPY', p.channels.length >= p.caps.max.channels) + chip(`up.${c.id}`, '\u25b2', !i || p.caps.firmware === 'open') + chip(`down.${c.id}`, '\u25bc', i === p.channels.length - 1 || p.caps.firmware === 'open')), 'ADD CHANNEL', p.caps.max.channels);
  if (l.view === 'zones') return listed(l, p.zones, z => z.name, (z, i) => row(i, l.open === i, esc(z.name || 'no name'), `${z.channels.length} channel${z.channels.length === 1 ? '' : 's'}`, `${line('Name', typed(`zn.${i}.name`, z.name, p.caps.len.zone))}<div class="caption">IN THIS ZONE</div>${z.channels.map((id, k) => `<div class="ctlrow"><span class="info" style="flex:1">${k + 1} \u00b7 ${esc(p.channels.find(c => c.id === id)?.name ?? '?')}</span>${chip(`zup.${i}.${k}`, '\u25b2', !k)}${chip(`zdown.${i}.${k}`, '\u25bc', k === z.channels.length - 1)}${chip(`zout.${i}.${k}`, '\u2715')}</div>`).join('')}<div class="ctlrow"><select class="txin" id="dm-zadd" style="flex:1;min-width:0" aria-label="channel to add">${p.channels.filter(c => !z.channels.includes(c.id)).map(c => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select>${chip(`zin.${i}`, 'ADD', z.channels.length >= p.caps.max.zoneChannels || p.channels.every(c => z.channels.includes(c.id)))}</div>`), 'ADD ZONE', p.caps.max.zones);
  if (l.view === 'contacts') return listed(l, p.contacts, c => `${c.name} ${c.dmr}`, c => row(c.id, l.open === c.id, esc(c.name || 'no name'), `${c.type === 'all' ? 'all call' : `${c.type} ${c.dmr || '?'}`}`, line('Name', typed(`ct.${c.id}.name`, c.name, p.caps.len.contact)) + line('Kind', pick(`ct.${c.id}.type`, c.type, [['group', 'group (talkgroup)'], ['private', 'private (one radio)'], ['all', 'all call']])) + (c.type === 'all' ? '' : line('ID', typed(`ct.${c.id}.dmr`, c.dmr || '', 8)))), 'ADD CONTACT', p.caps.max.contacts);
  if (l.view === 'lists') return note('A group list is the talkgroups a DMR or P25 channel plays besides the one it calls.') + listed(l, p.lists, x => x.name, x => row(x.id, l.open === x.id, esc(x.name || 'no name'), `${x.ids.length} talkgroup${x.ids.length === 1 ? '' : 's'}`, line('Name', typed(`ls.${x.id}.name`, x.name, p.caps.len.list)) + line('Talkgroups', typed(`ls.${x.id}.ids`, x.ids.join(', '), 400), 'numbers, with commas between')), 'ADD GROUP LIST', p.caps.max.lists);
  const groups = [...new Set(p.caps.settings.map(s => s.group))]; return `<fieldset style="border:0;padding:0;margin:0"${off ? ' disabled' : ''}>${groups.map(g => sec(g, p.caps.settings.filter(s => s.group === g).map(s => field(`set.${s.key}`, s, p.settings[s.key])).join(''))).join('')}</fieldset>`;
}
function radio(d: Dm32Desk, l: Look): string {
  const off = !!d.busy, bad = d.plug ? problems(d.plug).length : 0, none = off || !d.plug;
  return `${note('For the Baofeng DM-32 (DM-32UV), with the maker\u2019s own firmware or RadioFoundry\u2019s, on its programming cable. Plug the cable in, switch the radio on and leave it on its main screen.')}
    <div class="fw-acts">${act('read', 'READ THE RADIO', 'its channels, zones, contacts, group lists and settings', off || !l.serial, d.plug ? '' : 'primary')}${act('write', 'WRITE THE RADIO', 'only what changed; what the radio holds now is saved as a file first', none || !l.serial || !!bad, d.plug && !bad && d.changes() ? 'primary' : '')}</div>
    ${sec('FILES', `<div class="fw-acts">${act('open', 'OPEN A CODEPLUG', 'a file saved here', off)}${act('save', 'SAVE THE CODEPLUG', 'all of it, any keys in the radio too, so keep it to yourself', none || !!bad)}${act('csvin', 'IMPORT CHANNELS', 'a CSV with at least Name and RX (MHz)', none)}${act('csvout', 'EXPORT CHANNELS', 'a CSV for a spreadsheet, without any key', none)}</div>`)}
    ${note(`A key in the radio is never shown and stays where it is.${l.serial ? ` ${chip('port', 'USE ANOTHER CABLE', off)}` : ''}`)}`;
}
const VOICE: Record<string, string> = { kept: 'The voice codec that is in the radio stays, so DMR voice keeps working.', radio: 'The DMR voice codec comes from the original firmware in this radio.', file: 'The DMR voice codec comes from the maker\u2019s file you picked.', none: 'This radio holds no DMR voice codec this page knows, so DMR voice would be mute. Pick the maker\u2019s own firmware file and it is taken from there.' };
function firmware(d: Dm32Desk, l: Look): string {
  const off = !!d.busy, s = d.step(), f = d.firmware, pl = d.plan, own = s === 'write';
  const pic = d.sectors.size && d.busy ? note(`${[...d.sectors.values()].filter(x => x === 'written' || x === 'same').length} of ${d.sectors.size} sectors right`) : '';
  return `${note('Puts RadioFoundry\u2019s or the maker\u2019s firmware in a DM-32, or a backup back. The bootloader is never written, so a radio cut off half-way still starts here again.')}
    ${sec('1 \u00b7 THE RADIO', s === 'start' ? `${note('Switch the radio off and plug the cable in. Press START, pick the cable, then switch the radio on.')}<div class="fw-acts">${act('loader', 'START', 'loads a small program into the radio\u2019s RAM; nothing is written', off || !l.serial, 'primary')}</div>` : `<div class="kv"><span>Radio</span><span>ready</span></div><div class="row">${chip('leave', 'LET GO OF THE RADIO', off)}</div>`)}
    ${sec('2 \u00b7 BACKUP', s === 'start' ? note('First the radio.') : `${note(own ? 'A checked backup of this radio is at hand. Keep the file.' : 'Nothing is written before a backup is saved and picked again. An older one of this same radio does too.')}<label class="ctlrow"><input type="checkbox" data-all ${l.all ? 'checked' : ''}${off ? ' disabled' : ''}> <span class="info">all 16 MB, far slower</span></label><div class="fw-acts">${act('backup', 'BACK UP', 'saves a ZIP', off, s === 'backup' ? 'primary' : '')}${act('check', 'PICK THE BACKUP', 'checks that it is whole and of this radio', off, s === 'check' ? 'primary' : '')}</div>`)}
    ${sec('3 \u00b7 FIRMWARE', `<div class="fw-acts">${act('pick', f ? esc(f.label).toUpperCase() : 'PICK A FILE', f ? 'pick another' : 'a RadioFoundry image, the maker\u2019s .bin, or a backup to put back', off)}</div>${pl && pl.voice !== 'not needed' ? `${note(VOICE[pl.voice])}${pl.voice === 'none' ? `<div class="fw-acts">${act('maker', 'PICK THE MAKER\u2019S FIRMWARE', 'only its voice codec is used', off)}</div>` : ''}` : ''}
      ${note('<a href="https://github.com/donttellmeimcute/DM32-nxdn-p25/releases" target="_blank" rel="noopener">RadioFoundry releases</a> \u00b7 the maker\u2019s firmware is on Baofeng\u2019s support page')}`)}
    ${sec('4 \u00b7 WRITE', `<div class="fw-acts">${act('install', 'WRITE THE FIRMWARE', own && pl ? 'only the parts that differ, each read back' : 'after a backup and a file', off || !own || !pl, own && pl ? 'primary' : '')}</div>${pic}`)}`;
}
function trouble(xs: Problem[]): string { return xs.length ? `<div class="fw-result bad"><b>${xs.length === 1 ? 'One thing has' : `${xs.length} things have`} to be put right before a write.</b><br>${xs.slice(0, 5).map(x => esc(x.why)).join('<br>')}${xs.length > 5 ? '<br>\u2026' : ''}</div>` : ''; }
export function dm32Html(d: Dm32Desk, l: Look): string {
  const p = d.plug, edit = l.view !== 'radio' && l.view !== 'firmware', changed = !!p && edit && d.changes() > 0, bad = p ? problems(p) : [];
  return `<section class="controls settings-page fw">
    ${l.serial ? '' : '<div class="fw-result bad"><b>This browser can\u2019t reach the cable.</b> It has no Web Serial: use Chrome or Edge on a computer. Files open and save here all the same.</div>'}
    <div class="bandstrip" style="display:flex;gap:6px;overflow-x:auto;margin-bottom:10px">${VIEWS.map(([v, t]) => `<button class="chip${l.view === v ? ' on' : ''}" data-view="${v}"${d.writing ? ' disabled' : ''}>${t}</button>`).join('')}</div>
    <div id="dm-run">${runHtml(d)}</div>${edit || l.view === 'radio' ? trouble(bad) : ''}
    ${edit && p ? `<div class="row wrap">${chip('write', changed ? 'WRITE THE RADIO' : 'NOTHING CHANGED', !!d.busy || !l.serial || !!bad.length || !changed, changed && !bad.length ? 'primary' : '')}</div>` : ''}
    ${body(d, l)}
    <input type="file" id="dm-file" hidden></section>${l.ask ? `<div class="fw-confirm"><div class="fw-confirm-card">${l.ask === 'install' ? `<b>Write ${esc(d.firmware?.label ?? 'this firmware')} into the radio?</b><p>It takes a few minutes. Keep the cable in and the radio on. The backup you checked puts back what is in it now.</p>` : '<b>Drop the edits that are not in the radio yet?</b>'}<div class="fw-row"><button class="chip" data-d="no">CANCEL</button><button class="chip primary" data-d="yes">${l.ask === 'install' ? 'WRITE' : 'DROP'}</button></div></div></div>` : ''}`;
}
function runHtml(d: Dm32Desk): string {
  return d.busy ? `<div class="fw-stage run"><span>${esc(d.busy)}</span><i><em style="width:${(100 * d.done).toFixed(1)}%"></em></i><b>${Math.round(100 * d.done)}%</b></div>${d.writing ? note('Keep the cable in and the radio on.') : `<div class="row">${chip('stop', 'STOP')}</div>`}` : `${d.error ? `<div class="fw-result bad" role="alert">${esc(d.error)}</div>` : ''}${d.note ? `<div class="fw-result ok" role="status">${esc(d.note)}</div>` : ''}`;
}

// ---- the page itself
export class Dm32Ui {
  private look: Look = { view: 'radio', open: -1, find: '', page: 0, all: false, serial: hasSerial(), ask: '' }; private port: SerialLike | null = null; private bound = false; private after: (() => void) | null = null; private was = '';
  readonly desk: Dm32Desk;
  constructor(private readonly root: HTMLElement, host: { log(m: string): void }) {
    this.desk = new Dm32Desk({ cable: () => this.cable(), save: (name, data) => download(name, new Blob([data as BlobPart])), changed: () => this.tick(), log: host.log });
  }
  /** True while the page may not be closed. */
  get busy(): boolean { return this.desk.writing; }
  private async cable(): Promise<Line> {
    const s = (navigator as unknown as { serial?: { requestPort(): Promise<SerialLike> } }).serial; if (!s) throw new Error('This browser has no Web Serial. Use Chrome or Edge on a computer.');
    this.port ??= await s.requestPort(); try { return await SerialLine.open(this.port); } catch (e) { this.port = null; throw e; }
  }
  private guard = (e: BeforeUnloadEvent): void => { if (this.desk.writing) { e.preventDefault(); e.returnValue = ''; } };
  open(): void {
    if (!this.bound) {
      this.bound = true; this.root.addEventListener('click', e => this.tap(e)); this.root.addEventListener('change', e => this.typed(e.target as HTMLElement)); this.root.addEventListener('input', e => { const t = e.target as HTMLInputElement; if (t.id !== 'dm-find') return; this.look.find = t.value; this.look.page = 0; this.draw(); const f = this.root.querySelector<HTMLInputElement>('#dm-find'); f?.focus(); f?.setSelectionRange(f.value.length, f.value.length); });
    }
    addEventListener('beforeunload', this.guard); this.look.serial = hasSerial(); this.draw();
  }
  async close(): Promise<void> { removeEventListener('beforeunload', this.guard); await this.desk.close(); }
  /** Progress alone redraws only its bar, so that a page being read stays where it is. */
  private tick(): void { const s = `${this.desk.busy}|${this.desk.writing}|${this.desk.step()}`, run = this.root.querySelector('#dm-run'); if (s === this.was && this.desk.busy && run) { run.innerHTML = runHtml(this.desk); return; } this.draw(); }
  private draw(): void { const top = this.root.scrollTop; this.was = `${this.desk.busy}|${this.desk.writing}|${this.desk.step()}`; this.root.innerHTML = dm32Html(this.desk, this.look); this.root.scrollTop = top; }
  private typed(t: HTMLElement): void {
    const i = t as HTMLInputElement; if (i.id === 'dm-file') { const f = i.files?.[0], use = this.use; this.use = null; if (f && use) void f.arrayBuffer().then(b => use(new Uint8Array(b))); return; }
    if ('all' in i.dataset) { this.look.all = i.checked; return; }
    const k = i.dataset.f; if (!k || !this.desk.plug) return; applyEdit(this.desk.plug, k, i.value);
    // after the tap that took the focus away has landed on what is still there
    setTimeout(() => { const next = (document.activeElement as HTMLElement | null)?.dataset?.f; this.draw(); if (next) this.root.querySelector<HTMLElement>(`[data-f="${CSS.escape(next)}"]`)?.focus(); }, 0);
  }
  private use: ((b: Uint8Array) => void) | null = null;
  private file(accept: string, use: (b: Uint8Array) => void): void { const i = this.root.querySelector<HTMLInputElement>('#dm-file')!; i.accept = accept; i.value = ''; this.use = use; i.click(); }
  /** Runs [f] at once, or after a yes when it would throw edits away. */
  private safely(f: () => void): void { if (this.desk.plug && this.desk.changes()) { this.after = f; this.look.ask = 'drop'; this.draw(); } else f(); }
  private tap(e: Event): void {
    const t = (e.target as HTMLElement).closest<HTMLElement>('[data-view],[data-open],[data-d]'), d = this.desk, p = d.plug, l = this.look; if (!t) return;
    if (t.dataset.view) { Object.assign(l, { view: t.dataset.view as View, open: -1, find: '', page: 0 }); if (!d.busy) d.note = d.error = ''; this.root.scrollTop = 0; this.draw(); return; }
    if (t.dataset.open) { const n = Number(t.dataset.open); l.open = l.open === n ? -1 : n; this.draw(); return; }
    const [what, a, b] = t.dataset.d!.split('.'), id = Number(a), k = Number(b), swap = <T>(xs: T[], i: number, j: number) => { if (xs[i] !== undefined && xs[j] !== undefined) [xs[i], xs[j]] = [xs[j], xs[i]]; };
    switch (what) {
      case 'read': this.safely(() => void d.readRadio()); return; case 'write': void d.writeRadio(); return; case 'save': void d.saveCodeplug(); return; case 'stop': d.stop(); return; case 'port': this.port = null; void d.close(); return;
      case 'open': this.safely(() => this.file('.json', x => void d.openFile(x))); return;
      case 'csvout': if (p) download('dm32-channels.csv', new Blob([channelsCsv(p)], { type: 'text/csv' })); return;
      case 'csvin': this.file('.csv,.txt', x => { if (!p) return; try { const r = readChannelsCsv(p, new TextDecoder().decode(x)); d.error = r.skipped.length ? `Left out: ${r.skipped.slice(0, 6).join('; ')}${r.skipped.length > 6 ? ` and ${r.skipped.length - 6} more` : ''}` : ''; d.note = `Added ${r.added} channel${r.added === 1 ? '' : 's'}. WRITE puts them in the radio.`; } catch (err) { d.note = ''; d.error = (err as Error).message; } this.draw(); }); return;
      case 'loader': void d.startLoader(); return; case 'leave': void d.leaveLoader(); return; case 'backup': void d.takeBackup(l.all); return; case 'check': this.file('.zip', x => void d.checkBackup(x)); return; case 'pick': this.file('.bin,.img,.zip', x => void d.pickFirmware(x)); return; case 'maker': this.file('.bin,.zip', x => void d.pickMaker(x)); return;
      case 'install': l.ask = 'install'; break; case 'no': l.ask = ''; this.after = null; break;
      case 'yes': { const was = l.ask, f = this.after; l.ask = ''; this.after = null; this.draw(); if (was === 'install') void d.install(); else f?.(); return; }
      case 'prev': l.page--; break; case 'next': l.page++; break;
    }
    if (p) switch (what) {
      case 'add': if (l.view === 'channels') { const c = newChannel(p); c.name = `Channel ${p.channels.length + 1}`; p.channels.push(c); l.open = c.id; } else if (l.view === 'zones') { p.zones.push({ name: `Zone ${p.zones.length + 1}`, channels: [] }); l.open = p.zones.length - 1; } else if (l.view === 'contacts') { const c = newContact(p); p.contacts.push(c); l.open = c.id; } else { const x = newList(p); p.lists.push(x); l.open = x.id; } l.find = ''; l.page = 1e6; break;
      case 'del': if (l.view === 'channels') removeChannel(p, id); else if (l.view === 'zones') p.zones.splice(id, 1); else if (l.view === 'contacts') removeContact(p, id); else removeList(p, id); l.open = -1; break;
      case 'copy': { const c = p.channels.find(x => x.id === id); if (c) { const n = { ...structuredClone(c), id: newChannel(p).id }; if (!n.fixed) { n.note = ''; p.channels.push(n); l.open = n.id; l.page = 1e6; l.find = ''; } } break; }
      case 'up': case 'down': { const i = p.channels.findIndex(c => c.id === id); swap(p.channels, i, i + (what === 'up' ? -1 : 1)); break; }
      case 'zup': swap(p.zones[id].channels, k, k - 1); break; case 'zdown': swap(p.zones[id].channels, k, k + 1); break; case 'zout': p.zones[id].channels.splice(k, 1); break;
      case 'zin': { const c = Number(this.root.querySelector<HTMLSelectElement>('#dm-zadd')?.value); if (c) p.zones[id].channels.push(c); break; }
    }
    this.draw();
  }
}
function download(name: string, b: Blob): void { const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 10_000); }
