/**
 * FORK: a DM-32's codeplug as people edit it: channels, zones, contacts, group lists and settings, the same for both
 * firmwares. plug-original.ts and plug-open.ts read it out of a radio's bytes and write it back; what each can hold is in
 * `caps`. Nothing here ever holds an encryption key: a channel that uses one says so in its note, and keeps it.
 */
export type Val = string | number | boolean;
export interface Field { key: string; label: string; kind: 'int' | 'hex' | 'text' | 'pick' | 'yes'; min?: number; max?: number; pick?: [number, string][]; help?: string }
export interface Mode { id: string; label: string; fm?: boolean; dmr?: boolean; contact?: boolean; list?: boolean; listen?: boolean; fields: Field[]; fresh?: Record<string, Val>; check?: (p: Record<string, Val>) => string }
export interface Setting extends Field { group: string }
export interface Channel {
  id: number; name: string; rx: number; tx: number; mode: string; power: number; wide: boolean; rxTone: string; txTone: string; squelch: number; cc: number; slot: 1 | 2; contact: number; list: number; rxOnly: boolean; params: Record<string, Val>;
  /** Kept as the radio has it: this page has no editor for it. */
  fixed: boolean; note: string;
}
export interface Zone { name: string; channels: number[] }
export type CallType = 'group' | 'private' | 'all';
export interface Contact { id: number; name: string; dmr: number; type: CallType }
export interface GroupList { id: number; name: string; ids: number[] }
export interface Caps { firmware: 'original' | 'open'; modes: Mode[]; powers: [number, string][]; squelch: number; rxOnly: boolean; settings: Setting[]; max: { channels: number; zones: number; zoneChannels: number; contacts: number; lists: number; listIds: number }; len: { channel: number; zone: number; contact: number; list: number }; listsNeedContacts: boolean }
export interface Plug { caps: Caps; channels: Channel[]; zones: Zone[]; contacts: Contact[]; lists: GroupList[]; settings: Record<string, Val> }
export const FM: Mode = { id: 'fm', label: 'FM', fm: true, fields: [] }, DMR: Mode = { id: 'dmr', label: 'DMR', dmr: true, contact: true, list: true, fields: [] };

// ---- what people write
export const freqText = (hz: number): string => (hz / 1e6).toFixed(5).replace(/0{1,2}$/, '');
/** MHz, or Hz from ten thousand up, on the radio's 10 Hz grid. */
export function parseFreq(s: string): number | null {
  const t = s.trim(); if (!/^\d+(\.\d+)?$/.test(t)) return null; const n = Number(t), hz = n < 1e4 ? Math.round(n * 1e5) * 10 : Math.round(n / 10) * 10; return hz > 0 && hz < 1e9 ? hz : null;
}
/** '' for none, '88.5', 'D023N' or 'D023I'; null for what is no tone. */
export function parseTone(s: string): string | null {
  const t = s.trim().toUpperCase(); if (!t || t === 'NONE' || t === 'OFF') return '';
  const d = /^D([0-7]{1,3})([NI]?)$/.exec(t); if (d) return `D${d[1].padStart(3, '0')}${d[2] || 'N'}`;
  const c = /^(\d{2,3})(\.\d)?$/.exec(t), v = c ? Number(t) : 0; return v >= 30 && v <= 300 ? v.toFixed(1) : null;
}
export function toneWord(t: string): number {
  if (!t) return 0xffff; if (t[0] === 'D') return 0x8000 | (t[4] === 'I' ? 0x4000 : 0) | (Number(t[1]) << 8) | (Number(t[2]) << 4) | Number(t[3]);
  return parseInt(String(Math.round(Number(t) * 10)).padStart(4, '0'), 16);
}
export function toneOf(w: number): string {
  if (!w || w === 0xffff) return ''; const h = (w & 0x3fff).toString(16);
  if (w & 0x8000) return h.length <= 3 && /^[0-7]+$/.test(h) ? `D${h.padStart(3, '0')}${w & 0x4000 ? 'I' : 'N'}` : '';
  const s = w.toString(16); return /^\d+$/.test(s) && Number(s) >= 300 && Number(s) <= 3000 ? (Number(s) / 10).toFixed(1) : '';
}

// ---- editing
export const modeOf = (p: Plug, id: string): Mode | undefined => p.caps.modes.find(m => m.id === id);
const free = (xs: { id: number }[]): number => { const s = new Set(xs.map(x => x.id)); let n = 1; while (s.has(n)) n++; return n; };
export const newChannel = (p: Plug): Channel => ({ id: free(p.channels), name: '', rx: 446_006_250, tx: 446_006_250, mode: 'fm', power: p.caps.powers[p.caps.powers.length - 1][0], wide: false, rxTone: '', txTone: '', squelch: Math.min(3, p.caps.squelch), cc: 1, slot: 1, contact: 0, list: 0, rxOnly: false, params: {}, fixed: false, note: '' });
export const newContact = (p: Plug): Contact => ({ id: free(p.contacts), name: '', dmr: 0, type: 'group' });
export const newList = (p: Plug): GroupList => ({ id: free(p.lists), name: '', ids: [] });
export function removeChannel(p: Plug, id: number): void { p.channels = p.channels.filter(c => c.id !== id); for (const z of p.zones) z.channels = z.channels.filter(x => x !== id); }
export function removeContact(p: Plug, id: number): void { p.contacts = p.contacts.filter(c => c.id !== id); for (const c of p.channels) if (c.contact === id) c.contact = 0; }
export function removeList(p: Plug, id: number): void { p.lists = p.lists.filter(l => l.id !== id); for (const c of p.channels) if (c.list === id) c.list = 0; }
export function setMode(p: Plug, c: Channel, mode: string): void {
  if (c.mode === mode || c.fixed) return; const was = modeOf(p, c.mode), m = modeOf(p, mode); if (!m) return;
  c.mode = mode; c.params = { ...m.fresh }; c.note = ''; if (m.listen) c.rxOnly = true; else if (was?.listen) c.rxOnly = false;
  if (!m.contact) c.contact = 0; if (!m.list) c.list = 0;
}

// ---- what a radio can't hold
export interface Problem { where: 'channel' | 'zone' | 'contact' | 'list' | 'setting'; at: number; field: string; why: string }
/** The radio's fields hold Latin letters only. */
const plain = (s: string): boolean => [...s].every(c => { const n = c.codePointAt(0)!; return n >= 0x20 && n < 0x7f; });
function badField(f: Field, v: Val | undefined): string {
  if (f.kind === 'text') return typeof v !== 'string' ? `${f.label} is missing` : v.length > (f.max ?? 99) ? `${f.label} is longer than ${f.max} characters` : plain(v) ? '' : `${f.label} has a character the radio can\u2019t show`;
  if (f.kind === 'yes') return typeof v === 'boolean' ? '' : `${f.label} is missing`;
  if (typeof v !== 'number' || !Number.isInteger(v)) return `${f.label} is not a number`;
  if (f.kind === 'pick') return f.pick!.some(([n]) => n === v) ? '' : `${f.label} is not one of its choices`;
  const say = (n: number): string => f.kind === 'hex' ? n.toString(16).toUpperCase() : String(n); return v < f.min! || v > f.max! ? `${f.label} goes from ${say(f.min!)} to ${say(f.max!)}` : '';
}
export function problems(p: Plug): Problem[] {
  const out: Problem[] = [], { max, len } = p.caps, say = (where: Problem['where'], at: number, field: string, why: string) => { if (why) out.push({ where, at, field, why }); };
  const named = (s: string, n: number, what: string): string => !s.trim() ? `${what} needs a name` : s.length > n ? `The name of ${what} is longer than ${n} characters` : plain(s) ? '' : `The name \u201c${s}\u201d has a character the radio can\u2019t show`;
  const many = (where: Problem['where'], n: number, top: number, what: string) => say(where, -1, '', n > top ? `This radio holds ${top} ${what} as it is laid out now, and there are ${n}` : '');
  many('channel', p.channels.length, max.channels, 'channels'); many('zone', p.zones.length, max.zones, 'zones'); many('contact', p.contacts.length, max.contacts, 'contacts'); many('list', p.lists.length, max.lists, 'group lists');
  p.channels.forEach((c, i) => {
    const who = c.name || `Channel ${i + 1}`, m = modeOf(p, c.mode); say('channel', i, 'name', named(c.name, len.channel, `channel ${i + 1}`)); if (c.fixed) return;
    for (const k of ['rx', 'tx'] as const) say('channel', i, k, Number.isInteger(c[k]) && c[k] >= 18e6 && c[k] < 1e9 ? '' : `${who}: ${k.toUpperCase()} has to be a frequency in MHz, below 1000`);
    if (!m) { say('channel', i, 'mode', `${who}: this radio has no ${c.mode.toUpperCase()}`); return; }
    if (m.fm) { for (const k of ['rxTone', 'txTone'] as const) say('channel', i, k, parseTone(c[k]) === c[k] ? '' : `${who}: \u201c${c[k]}\u201d is no tone (88.5, or D023N for DCS)`); say('channel', i, 'squelch', c.squelch >= 0 && c.squelch <= p.caps.squelch ? '' : `${who}: squelch goes from 0 to ${p.caps.squelch}`); }
    if (m.dmr) say('channel', i, 'cc', Number.isInteger(c.cc) && c.cc >= 0 && c.cc <= 15 ? '' : `${who}: the color code goes from 0 to 15`);
    say('channel', i, 'power', p.caps.powers.some(([v]) => v === c.power) || c.power >= 0 && c.power < 256 ? '' : `${who}: no such power`);
    if (c.contact && !p.contacts.some(x => x.id === c.contact)) say('channel', i, 'contact', `${who}: its contact is gone`); if (c.list && !p.lists.some(x => x.id === c.list)) say('channel', i, 'list', `${who}: its group list is gone`);
    for (const f of m.fields) { const w = badField(f, c.params[f.key]); if (w) say('channel', i, f.key, `${who}: ${w}`); } const w = m.check?.(c.params); if (w) say('channel', i, '', `${who}: ${w}`);
  });
  p.zones.forEach((z, i) => { say('zone', i, 'name', named(z.name, len.zone, `zone ${i + 1}`)); say('zone', i, 'channels', z.channels.length > max.zoneChannels ? `${z.name}: a zone holds ${max.zoneChannels} channels` : ''); });
  p.contacts.forEach((c, i) => { say('contact', i, 'name', named(c.name, len.contact, `contact ${i + 1}`)); say('contact', i, 'dmr', c.type === 'all' || Number.isInteger(c.dmr) && c.dmr >= 1 && c.dmr <= 0xffffff ? '' : `${c.name || `Contact ${i + 1}`}: the ID goes from 1 to 16777215`); });
  const groups = new Set(p.contacts.filter(c => c.type === 'group').map(c => c.dmr));
  p.lists.forEach((l, i) => {
    say('list', i, 'name', named(l.name, len.list, `group list ${i + 1}`)); say('list', i, 'ids', l.ids.length > max.listIds ? `${l.name}: a group list holds ${max.listIds} talkgroups` : '');
    for (const g of l.ids) if (!Number.isInteger(g) || g < 1 || g > 0xffffff) say('list', i, 'ids', `${l.name}: ${g} is no talkgroup`); else if (p.caps.listsNeedContacts && !groups.has(g)) say('list', i, 'ids', `${l.name}: talkgroup ${g} needs a group contact first`);
  });
  p.caps.settings.forEach((f, i) => say('setting', i, f.key, badField(f, p.settings[f.key])));
  return out;
}

// ---- CSV
const HEAD = ['Name', 'RX (MHz)', 'TX (MHz)', 'Mode', 'Power', 'Bandwidth (kHz)', 'RX tone', 'TX tone', 'Squelch', 'Color code', 'Slot', 'Contact', 'Group list', 'Receive only', 'Details', 'Zones'];
const cell = (v: string | number): string => { const s = String(v); return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
export function csvRows(s: string): string[][] {
  const out: string[][] = []; let row: string[] = [], v = '', q = false; const t = s.replace(/^\ufeff/, '');
  for (let i = 0; i < t.length; i++) { const c = t[i]; if (q) { if (c === '"') { if (t[i + 1] === '"') { v += '"'; i++; } else q = false; } else v += c; } else if (c === '"' && !v) q = true; else if (c === ',' || c === '\t' || c === ';' && !t.slice(0, t.indexOf('\n')).includes(',')) { row.push(v); v = ''; } else if (c === '\n') { row.push(v); out.push(row); row = []; v = ''; } else if (c !== '\r') v += c; }
  if (v || row.length) { row.push(v); out.push(row); } return out.filter(r => r.some(x => x.trim()));
}
const fieldText = (f: Field, v: Val): string => f.kind === 'hex' ? Number(v).toString(16).toUpperCase() : String(v);
/** The channels as a spreadsheet, with the zones each is in. A key is never part of it. */
export function channelsCsv(p: Plug): string {
  const rows = p.channels.map(c => {
    const m = modeOf(p, c.mode), contact = p.contacts.find(x => x.id === c.contact), list = p.lists.find(x => x.id === c.list);
    return [c.name, freqText(c.rx), freqText(c.tx), m?.label ?? c.mode, p.caps.powers.find(([v]) => v === c.power)?.[1] ?? c.power, m?.fm ? (c.wide ? 25 : 12.5) : '', c.rxTone, c.txTone, m?.fm ? c.squelch : '', m?.dmr ? c.cc : '', m?.dmr ? c.slot : '', contact?.name ?? '', list?.name ?? '', c.rxOnly ? 'yes' : '', (m?.fields ?? []).map(f => `${f.key}=${fieldText(f, c.params[f.key])}`).join(' | '), p.zones.filter(z => z.channels.includes(c.id)).map(z => z.name).join(' | ')];
  });
  return [HEAD, ...rows].map(r => r.map(cell).join(',')).join('\r\n') + '\r\n';
}
const NAMES: Record<string, string[]> = { name: ['name', 'channelname', 'channel', 'alphatag'], rx: ['rxmhz', 'rx', 'rxfrequency', 'receivefrequency', 'frequency', 'freq', 'rxfreq'], tx: ['txmhz', 'tx', 'txfrequency', 'transmitfrequency', 'txfreq'], mode: ['mode', 'channeltype', 'type'], power: ['power', 'txpower'], bw: ['bandwidthkhz', 'bandwidth', 'width'], rxt: ['rxtone', 'rxctcssdcs', 'ctcssdcsdecode'], txt: ['txtone', 'txctcssdcs', 'ctcssdcsencode'], sq: ['squelch', 'squelchlevel'], cc: ['colorcode'], slot: ['slot', 'timeslot'], contact: ['contact', 'txcontact'], list: ['grouplist', 'rxgrouplist'], ro: ['receiveonly', 'rxonly'], more: ['details'], zones: ['zones', 'zone'] };
/** Adds a CSV's channels. What this radio can't hold is left out and named. */
export function readChannelsCsv(p: Plug, csv: string): { added: number; skipped: string[] } {
  const [head, ...rows] = csvRows(csv), norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, ''), col: Record<string, number> = {}, skipped: string[] = []; let added = 0;
  for (const [k, names] of Object.entries(NAMES)) { const i = names.map(n => (head ?? []).findIndex(h => norm(h) === n)).find(x => x >= 0); if (i !== undefined) col[k] = i; }
  if (col['name'] === undefined || col['rx'] === undefined) throw new Error('The first row has to name the columns, with at least Name and RX (MHz).');
  for (const r of rows) {
    const at = (k: string): string => (col[k] === undefined ? '' : r[col[k]] ?? '').trim(), name = (col['name'] === undefined ? '' : r[col['name']] ?? '').trim(), no = (why: string) => { skipped.push(`${name || 'A row without a name'}: ${why}`); };
    const rx = parseFreq(at('rx')), off = /^[+-]/.test(at('tx')) ? Number(at('tx')) : NaN, tx = !at('tx') ? rx : Number.isFinite(off) && rx ? Math.round((rx / 1e6 + off) * 1e5) * 10 : parseFreq(at('tx')); if (!rx || !tx) { no('no frequency'); continue; }
    const want = at('mode').toLowerCase(), mode = !want || /^(nfm|wfm|analog|a-analog)$/.test(want) ? p.caps.modes[0] : /^(d-digital|digital)$/.test(want) ? DMR : p.caps.modes.find(m => m.label.toLowerCase() === want || m.id === want);
    if (!mode) { no(`this firmware has no ${at('mode')} channels`); continue; }
    const rxTone = parseTone(at('rxt')), txTone = parseTone(at('txt')); if (rxTone === null || txTone === null) { no('a tone that is none'); continue; }
    const c = newChannel(p); setMode(p, c, mode.id); Object.assign(c, { name, rx, tx, rxTone: mode.fm ? rxTone : '', txTone: mode.fm ? txTone : '', wide: !!mode.fm && Number(at('bw').replace(/[^\d.]/g, '')) >= 20 });
    const pw = at('power').toLowerCase(), hit = p.caps.powers.find(([v, l]) => l.toLowerCase() === pw || String(v) === pw && !p.caps.powers.some(([, x]) => x.toLowerCase() === pw)); if (hit) c.power = hit[0];
    const num = (k: string, lo: number, hi: number, d: number): number => { const v = Number(at(k)); return at(k) && Number.isInteger(v) && v >= lo && v <= hi ? v : d; };
    if (mode.fm) c.squelch = num('sq', 0, p.caps.squelch, at('sq') ? p.caps.squelch : c.squelch); if (mode.dmr) { c.cc = num('cc', 0, 15, 1); c.slot = num('slot', 1, 2, 1) as 1 | 2; }
    if (mode.contact) c.contact = p.contacts.find(x => x.name === at('contact') || String(x.dmr) === at('contact'))?.id ?? 0; if (mode.list) c.list = p.lists.find(x => x.name === at('list'))?.id ?? 0;
    if (p.caps.rxOnly && !mode.listen) c.rxOnly = /^(y|yes|on|true|1)$/i.test(at('ro'));
    for (const kv of at('more').split('|')) { const i = kv.indexOf('='), f = mode.fields.find(x => x.key === kv.slice(0, i).trim()); if (!f) continue; const v = kv.slice(i + 1).replace(/^ | $/g, ''); c.params[f.key] = f.kind === 'text' ? v : f.kind === 'yes' ? v === 'true' : parseInt(v, f.kind === 'hex' ? 16 : 10); }
    const why = problems({ ...p, channels: [c], zones: [], lists: p.lists, settings: p.settings }).find(x => x.where === 'channel'); if (why) { no(why.why.replace(`${name}: `, '')); continue; }
    if (p.channels.length >= p.caps.max.channels) { no('the radio is full'); continue; }
    c.id = free(p.channels); p.channels.push(c); added++;
    for (const z of at('zones').split('|').map(s => s.trim()).filter(Boolean)) { let zone = p.zones.find(x => x.name === z); if (!zone && p.zones.length < p.caps.max.zones) p.zones.push(zone = { name: z, channels: [] }); if (zone && zone.channels.length < p.caps.max.zoneChannels) zone.channels.push(c.id); }
  }
  return { added, skipped };
}
