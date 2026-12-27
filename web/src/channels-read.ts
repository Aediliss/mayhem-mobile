/**
 * FORK: reads frequency lists written by other programs into channels.ts lists. The formats, from each program's own
 * source or files; no code is taken from them:
 * - PortaPack Mayhem FREQMAN .TXT: "f=162550000,m=NFM,bw=12k5,d=NOAA" (firmware/application/freqman_db.cpp)
 * - SDR++: JSON, one exported list ("bookmarks") or its whole config ("lists") (misc_modules/frequency_manager)
 * - SDR#: frequencies.xml, <MemoryEntry> elements
 * - Gqrx: bookmarks.csv, "frequency; name; modulation; bandwidth; tags" after its tag block (src/qtgui/bookmarks.cpp)
 * - any other table with a frequency column: CHIRP, RadioReference, a spreadsheet; the columns go by their names
 * The file is a stranger's: everything is checked and cut to length here, and escaped where it is drawn.
 */
import { MAX_CHANNELS, MAX_LISTS, channelKey, cleanChannel, modeOf, okHz, plain, type Channel } from './channels.js';

export const MAX_FILE = 4_000_000;
export interface ReadChannels {
  format: string;
  lists: { name: string; show: boolean; channels: Channel[] }[];
  /** Rows left out: no frequency this app can use. */ skipped: number;
  /** Rows that repeat an earlier one. */ twice: number;
  /** Ranges left out (a FREQMAN "a=...,b=..."): a name needs one frequency. */ ranges: number;
}

/** A frequency as written: "146.52", "146.520 MHz", "14074 kHz", "162550000". Without a unit its size says. NaN when it is not one. */
export function readHz(text: string, unit = 0): number {
  const m = /^(\d{1,11}(?:\.\d{1,17})?)\s*([kmg]?hz)?$/i.exec(text.trim()); if (!m) return NaN;
  const v = Number(m[1]), said = m[2] ? ({ hz: 1, khz: 1e3, mhz: 1e6, ghz: 1e9 } as Record<string, number>)[m[2].toLowerCase()] : unit;
  return Math.round(v * (said || (v <= 6000 ? 1e6 : v < 100_000 ? 1e3 : 1)));
}
function channel(hz: number, name: string, word: string, width = 0, note = ''): Channel | null {
  if (!okHz(hz)) return null;
  const mode = modeOf(word, hz);
  return cleanChannel({ hz, name, mode, width: width > 0 ? width : undefined, note: [mode ? '' : plain(word, 20), note].filter(Boolean).join(' · ') });
}

/** Cells of a table, quotes honored (a quoted cell may hold the separator and line breaks). */
function cells(text: string, sep: string): string[][] {
  const rows: string[][] = []; let row: string[] = [], cell = '', quoted = false;
  const end = () => { row.push(cell.trim()); cell = ''; if (row.some(c => c)) rows.push(row); row = []; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c !== '"') cell += c; else if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
    else if (c === '"' && !cell.trim()) { cell = ''; quoted = true; }
    else if (c === sep) { row.push(cell.trim()); cell = ''; }
    else if (c === '\n' || c === '\r') end();
    else cell += c;
  }
  end();
  return rows;
}

const FREQ = ['frequency output', 'output frequency', 'receive frequency', 'rx frequency', 'rx freq', 'frequency', 'freq', 'output', 'downlink'];
const NAME = ['alpha tag', 'name', 'channel name', 'label', 'title', 'station', 'description', 'callsign', 'fcc callsign', 'call'];
const MODE = ['mode', 'modulation', 'demod', 'demodulator', 'type'];
const WIDTH = ['bandwidth', 'width', 'bw'];
const NOTE = ['description', 'comment', 'comments', 'note', 'notes', 'location', 'agency/category'];

function readTable(text: string): { channels: (Channel | null)[]; format: string } {
  const first = text.slice(0, text.search(/[\r\n]|$/)), count = (c: string) => first.split(c).length;
  const sep = ['\t', ';', ','].reduce((a, b) => count(b) > count(a) ? b : a, ',');
  const rows = cells(text, sep), num = (s: string) => sep === ',' ? s : s.replace(/^(\d+),(\d+)/, '$1.$2');   // "146,52" where the comma is not the separator
  if (!rows.length) throw new Error('The file is empty.');
  const head = rows[0].map(h => h.toLowerCase().replace(/^[#\s]+/, '').replace(/\s*[([].*$/, '').trim());
  const col = (names: string[], not = -1) => { for (const n of names) { const i = head.indexOf(n); if (i >= 0 && i !== not) return i; } return -1; };
  let f = col(FREQ), body = rows.slice(1), unit = 0;
  if (f >= 0) { const u = /\b([kmg]?hz)\b/i.exec(rows[0][f]); if (u) unit = readHz(`1 ${u[1]}`); }
  else {   // no column names: the frequency is the first column that reads as one, the name the first with letters after it
    f = rows[0].findIndex(c => okHz(readHz(num(c))));
    if (f < 0) throw new Error('No frequency column found. The first line should name the columns, with one called Frequency and one called Name.');
    body = rows;
    const nm = rows[0].findIndex((c, i) => i !== f && /\p{L}/u.test(c) && !modeOf(c, 1e6)), md = rows[0].findIndex((c, i) => i !== f && i !== nm && !!modeOf(c, 1e6));
    return { format: 'CSV', channels: body.map(r => channel(readHz(num(r[f] ?? '')), r[nm] ?? '', r[md] ?? '')) };
  }
  const n = col(NAME, f), m = col(MODE), w = col(WIDTH), t = col(NOTE, n), chirp = head.includes('duplex') && head.includes('rtonefreq');
  return { format: chirp ? 'CHIRP' : head.includes('alpha tag') ? 'RadioReference' : 'CSV',
    channels: body.map(r => channel(readHz(num(r[f] ?? ''), unit), (r[n] || r[t]) ?? '', r[m] ?? '', Number(r[w]) || 0, r[n] ? r[t] ?? '' : '')) };
}

const XML: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unxml = (s: string) => s.replace(/&(amp|lt|gt|quot|apos|#\d{1,7}|#x[\da-f]{1,6});/gi, (all, e: string) => {
  if (e[0] !== '#') return XML[e.toLowerCase()] ?? all;
  const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1)); return n <= 0x10ffff ? String.fromCodePoint(n) : ' ';
});

/** Read a list, whatever wrote it. Throws an Error whose message is for the person when nothing in it can be used. */
export function readChannels(text: string, fileName: string): ReadChannels {
  if (text.length > MAX_FILE) throw new Error('The file is too big for a frequency list (over 4 MB).');
  text = text.replace(/^\uFEFF/, '');
  if (!text.trim()) throw new Error('The file is empty.');
  const title = plain(fileName.replace(/\.[^.]{1,5}$/, ''), 60) || 'List';
  let format = '', ranges = 0, raw: { name: string; show: boolean; channels: (Channel | null)[] }[] = [];
  if (/^\s*\{/.test(text)) {
    format = 'SDR++';
    let v: { bookmarks?: unknown; lists?: Record<string, { showOnWaterfall?: boolean; bookmarks?: unknown }> };
    try { v = JSON.parse(text); } catch { throw new Error('The file looks like an SDR++ list but is damaged (not valid JSON).'); }
    const words = ['NFM', 'WFM', 'AM', 'DSB', 'USB', 'CW', 'LSB', 'RAW'];
    const read = (b: unknown) => Object.entries(b && typeof b === 'object' ? b as Record<string, { frequency?: number; bandwidth?: number; mode?: number } | null> : {})
      .map(([name, x]) => channel(Math.round(Number(x?.frequency)), name, words[Number(x?.mode)] ?? '', Number(x?.bandwidth) || 0));
    if (v.lists && typeof v.lists === 'object') raw = Object.entries(v.lists).map(([name, l]) => ({ name: plain(name, 60) || title, show: l?.showOnWaterfall !== false, channels: read(l?.bookmarks) }));
    else if (v.bookmarks) raw = [{ name: title, show: true, channels: read(v.bookmarks) }];
    else throw new Error('This JSON file has no SDR++ bookmarks in it.');
  } else if (/<MemoryEntry\b/.test(text)) {
    format = 'SDR#';
    const channels = [...text.matchAll(/<MemoryEntry\b[^>]*>([\s\S]*?)<\/MemoryEntry>/g)].map(([, x]) => {
      const at = (n: string) => { const m = new RegExp(`<${n}>([^<]*)</${n}>`).exec(x); return m ? unxml(m[1]).trim() : ''; };
      return channel(/^\d+$/.test(at('Frequency')) ? Number(at('Frequency')) : NaN, at('Name'), at('DetectorType'), Number(at('FilterBandwidth')) || 0, at('GroupName'));
    });
    raw = [{ name: title, show: true, channels }];
  } else if (/^[ \t]*[afrl]=\d+/m.test(text)) {
    format = 'PortaPack';
    const channels: (Channel | null)[] = [];
    for (const line of text.split(/[\r\n]+/)) {
      if (!line.trim() || /^\s*#/.test(line)) continue;
      const at: Record<string, string> = {};
      for (const c of line.split(',')) { const i = c.indexOf('='); if (i > 0) at[c.slice(0, i).trim()] = c.slice(i + 1).trim(); }
      if (at.a) { ranges++; continue; }
      const side = /^(USB|LSB|CW)/.exec(at.bw ?? '')?.[1], hz = at.f ?? at.r ?? at.l ?? '';
      const w = /^(\d+)k(\d?)$/.exec(at.bw ?? '');
      channels.push(channel(/^\d+$/.test(hz) ? Number(hz) : NaN, at.d ?? '', at.m === 'AM' && side ? side : at.m ?? '', w ? Number(`${w[1]}.${w[2] || 0}`) * 1000 : 0));
    }
    raw = [{ name: title, show: true, channels }];
  } else if (/^\s*#\s*(Tag name|Frequency)\s*;/m.test(text)) {
    format = 'Gqrx';
    // the block of tags ends at the first empty line; its own rows have a color, not a frequency
    const channels = text.split(/\r?\n/).filter(l => l.trim() && !/^\s*#/.test(l) && l.split(';').length >= 4).map(l => {
      const [hz, name, mode, width, tags] = l.split(';').map(s => s.trim());
      return channel(/^\d+$/.test(hz) ? Number(hz) : NaN, name, mode, Number(width) || 0, tags === 'Untagged' ? '' : tags ?? '');
    });
    raw = [{ name: title, show: true, channels }];
  } else { const t = readTable(text); format = t.format; raw = [{ name: title, show: true, channels: t.channels }]; }

  const out: ReadChannels = { format, lists: [], skipped: 0, twice: 0, ranges };
  for (const l of raw) {
    const have = new Set<string>(), channels: Channel[] = [];
    for (const c of l.channels) {
      if (!c) { out.skipped++; continue; }
      const k = `${channelKey(c)}|${c.name}`; if (have.has(k)) { out.twice++; continue; }
      have.add(k); channels.push(c);
    }
    if (channels.length > MAX_CHANNELS) throw new Error(`Too many channels: ${channels.length}, and the most a list can hold is ${MAX_CHANNELS}.`);
    if (channels.length) out.lists.push({ name: l.name, show: l.show, channels: channels.sort((a, b) => a.hz - b.hz) });
  }
  if (!out.lists.length) throw new Error(ranges ? 'It holds only ranges, and a name needs one frequency.' : 'No row in it has a frequency this app can use.');
  if (out.lists.length > MAX_LISTS) throw new Error(`It holds ${out.lists.length} lists, and the most this app keeps is ${MAX_LISTS}.`);
  return out;
}

/** A list as a CSV file this reader, CHIRP-like tools and a spreadsheet can open. */
export function channelsCsv(channels: readonly Channel[]): string {
  // a leading = + - @ would run as a formula in a spreadsheet
  const cell = (s: string) => { const t = /^[=+\-@]/.test(s) ? `'${s}` : s; return /[",\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
  return ['Frequency (MHz),Name,Mode,Bandwidth,Comment', ...channels.map(c => [(c.hz / 1e6).toFixed(6), cell(c.name), c.mode, c.width ?? '', cell(c.note ?? '')].join(','))].join('\r\n') + '\r\n';
}
