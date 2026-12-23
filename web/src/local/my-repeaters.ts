/**
 * FORK (local): your own repeater list. Read from a CHIRP CSV file, the format the free radio programmer CHIRP saves and
 * many repeater directories export, kept in this browser only and never sent anywhere. my-repeaters-ui.ts draws it.
 *
 * Columns and their meaning: CHIRP's own source (chirp_common.py: CSV_FORMAT, MODES, CROSS_MODES) and its wiki page
 * MemoryEditorColumns. No code is taken from it. The file is a stranger's: every cell is checked, cut to length and
 * stripped of control characters here, and escaped where it is drawn.
 */
import { offsetText } from './repeaters.js';

export interface MyRepeater {
  /** The output, the frequency you listen on. */
  hz: number;
  /** Input minus output; 0 simplex, null when the file says never to transmit there. */
  shift: number | null;
  /** The CTCSS tone (Hz) or DCS code the repeater wants to hear, 0 for none. */
  tone: number; dcs: number;
  mode: string; name: string; note: string;
}
export interface ReadList { list: MyRepeater[]; /** Rows left out: not a frequency, or not a shift. */ skipped: number; /** Rows that repeat an earlier one. */ twice: number }

export const MAX_ROWS = 2000, MAX_BYTES = 1_000_000;
const KEY = 'mm.repeaters.mine.v1';
const LO = 1e6, HI = 6e9;   // what the widest radio here tunes

/** A cell as text to show: no control or direction-changing characters, one line, cut to [max]. */
const words = (v: unknown, max: number) => typeof v === 'string' ? v.slice(0, 2000).replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, max).trim() : '';
/** A plain decimal number, else NaN: no signs, exponents or hex. */
const num = (s: string) => /^\d{1,6}(\.\d{1,9})?$/.test(s) ? Number(s) : NaN;
const mhz = (s: string) => Math.round(num(s) * 1e6);
const tunes = (hz: unknown): hz is number => typeof hz === 'number' && Number.isInteger(hz) && hz >= LO && hz <= HI;
const toneOk = (t: unknown) => typeof t === 'number' && t > 50 && t < 300 ? t : 0;
const dcsOk = (c: unknown) => typeof c === 'number' && /^[0-7]{1,3}$/.test(String(c)) ? c : 0;

/** Comma-separated cells, quotes honored (a quoted cell may hold commas and line breaks). */
function cells(text: string): string[][] {
  const rows: string[][] = []; let row: string[] = [], cell = '', quoted = false;
  const endRow = () => { row.push(cell); cell = ''; if (row.some(c => c.trim())) rows.push(row); row = []; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c !== '"') cell += c; else if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
    else if (c === '"' && !cell) quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') endRow();
    else cell += c;
  }
  endRow();
  return rows;
}

/** Read a CHIRP CSV file. Throws an Error whose message is for the person when nothing in it can be used. */
export function parseChirp(text: string): ReadList {
  if (!text.trim()) throw new Error('The file is empty.');
  if (text.length > MAX_BYTES) throw new Error('The file is too big for a repeater list (over 1 MB).');
  const [head, ...rows] = cells(text.replace(/^\uFEFF/, ''));
  const names = (head ?? []).map(h => h.trim().toLowerCase()), col = (n: string) => names.indexOf(n.toLowerCase());
  if (names.length === 1 && /;/.test(names[0]) && /frequency/.test(names[0])) throw new Error('The cells are separated by semicolons. Save the file with commas, as CHIRP does.');
  if (col('Frequency') < 0 || col('Name') < 0) throw new Error('This is not a CHIRP CSV file: its first line has no Name and Frequency columns.');
  if (!rows.length) throw new Error('The file has no repeaters in it, only the column names.');
  if (rows.length > MAX_ROWS) throw new Error(`Too many rows: ${rows.length}, and the most a list can hold is ${MAX_ROWS}.`);
  const out: ReadList = { list: [], skipped: 0, twice: 0 }, have = new Set<string>();
  for (const r of rows) {
    const at = (n: string) => (r[col(n)] ?? '').trim();
    const hz = mhz(at('Frequency')), dup = at('Duplex'), off = mhz(at('Offset'));
    const shift = dup === 'off' ? null : dup === '+' ? off : dup === '-' ? -off : dup === 'split' ? off - hz : dup === '' ? 0 : NaN;
    if (!tunes(hz) || (shift !== null && !tunes(hz + shift))) { out.skipped++; continue; }
    // what the repeater wants to hear is what a radio would send: the side of the arrow before it, in a cross mode
    const kind = at('Tone'), send = kind === 'Cross' ? at('CrossMode').split('->')[0] : kind.replace(/-R$/, '');
    const item: MyRepeater = {
      hz, shift, tone: send === 'Tone' ? toneOk(num(at('rToneFreq'))) : send === 'TSQL' ? toneOk(num(at('cToneFreq'))) : 0,
      dcs: send === 'DTCS' ? dcsOk(num(at('DtcsCode'))) : 0, mode: words(at('Mode'), 8) || 'FM', name: words(at('Name'), 40), note: words(at('Comment'), 120),
    };
    const same = [hz, shift, item.tone, item.dcs, item.mode, item.name].join('|');
    if (have.has(same)) { out.twice++; continue; }
    have.add(same); out.list.push(item);
  }
  if (!out.list.length) throw new Error(`None of the ${rows.length} rows has a frequency and offset this app can read.`);
  return out;
}

/** A kept entry checked again: the store can be edited, or written by another version. */
function kept(v: unknown): MyRepeater | null {
  const r = v as Partial<MyRepeater> | null;
  if (!r || typeof r !== 'object' || !tunes(r.hz) || !(r.shift === null || (typeof r.shift === 'number' && tunes(r.hz + r.shift))) || typeof r.name !== 'string') return null;
  return { hz: r.hz, shift: r.shift, tone: toneOk(r.tone), dcs: dcsOk(r.dcs), mode: words(r.mode, 8) || 'FM', name: words(r.name, 40), note: words(r.note, 120) };
}

let mine: MyRepeater[] | null = null;
/** Your list as it is now in use. */
export const myRepeaters = (): MyRepeater[] => mine ?? loadMine();
/** Read the list from the store again. */
export function loadMine(): MyRepeater[] {
  let v: unknown = null;
  try { v = JSON.parse(localStorage.getItem(KEY) ?? '[]'); } catch { /* storage blocked, or not JSON */ }
  return mine = Array.isArray(v) ? v.slice(0, MAX_ROWS).map(kept).filter(r => r !== null) : [];
}
/** Use this list from now on, in place of the one before. False when the browser would not keep it past this visit. */
export function saveMine(list: MyRepeater[]): boolean {
  mine = list;
  try { localStorage.setItem(KEY, JSON.stringify(list)); return true; } catch { return false; }
}
export function clearMine(): void { mine = []; try { localStorage.removeItem(KEY); } catch { /* storage blocked */ } }
export const isMineKey = (key: string | null) => key === null || key === KEY;

/** Your name for the repeater on this output (within 2.5 kHz), or ''. With several there, [tone] heard picks one. */
export function mineName(hz: number, tone = 0): string {
  const here = myRepeaters().filter(r => r.name && Math.abs(r.hz - hz) <= 2_500); if (!here.length) return '';
  const by = tone > 0 ? here.filter(r => Math.abs(r.tone - tone) < 0.5) : [], pick = by.length ? by : here;
  const names = [...new Set(pick.map(r => r.name.toUpperCase()))];
  return names.length > 1 ? `${names[0]} OR ${names.length - 1} MORE` : names[0];
}
/** "−600 kHz · tone 103.5 · FM · north side" */
export function mineText(r: MyRepeater): string {
  return [r.shift === null ? 'receive only' : r.shift ? offsetText(r.shift) : 'simplex', r.tone ? `tone ${r.tone.toFixed(1)}` : r.dcs ? `DCS ${String(r.dcs).padStart(3, '0')}` : 'no tone', r.mode, r.note].filter(Boolean).join(' · ');
}
