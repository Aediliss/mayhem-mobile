/**
 * FORK: the logbook's own rules: whether a save really happened, what an import adds, and how an old contact is found.
 * No page here: main.ts draws it.
 */
import { bandOfHz, offlineInfo, type Qso } from './callsign.js';

export const LOG_KEY = 'mayhem.logbook';
/** Contacts drawn at a time: a phone is slow with thousands of rows. SHOW MORE brings the next ones. */
export const LOG_PAGE = 300;

/** The band: from the frequency, else as the imported file gave it. */
export const qsoBand = (q: Qso): string => bandOfHz(q.freq) || q.band || '';
/** The frequency for a line of text; the band when that is all the contact came with. */
export const qsoFreq = (q: Qso): string => q.freq ? (q.freq / 1e6).toFixed(4) : q.band || 'no frequency';

export type SaveFail = '' | 'full' | 'blocked';
/** Write the whole log. '' when it is kept; what the browser kept before stays when it is not. */
export function storeLog(entries: Qso[], store: Pick<Storage, 'setItem'>): SaveFail {
  try { store.setItem(LOG_KEY, JSON.stringify(entries)); return ''; }
  catch (e) { return /quota/i.test((e as Error | null)?.name ?? '') ? 'full' : 'blocked'; }
}
export const saveFailText = (f: SaveFail): string => f === 'full' ? 'this browser\'s storage for the app is full' : 'this browser does not let the app keep data';

/** Another tab saved its copy: take it, with what this page could not save yet: contacts made or changed, and [gone], the deleted. */
export function mergeUnsaved(stored: Qso[], mine: Qso[], unsaved: ReadonlySet<string>, gone: ReadonlySet<string> = new Set()): Qso[] {
  if (gone.size) stored = stored.filter(q => !gone.has(q.id));
  const keep = mine.filter(q => unsaved.has(q.id));
  return keep.length ? [...keep, ...stored.filter(q => !unsaved.has(q.id))].sort((a, b) => b.ts - a.ts) : stored;
}

/** One id per contact: edit and delete go by it, and two bands in the same second used to share one. */
export function uniqueIds(entries: Qso[]): Qso[] {
  const seen = new Set<string>();
  return entries.map(q => {
    let id = q.id;
    for (let n = 2; seen.has(id); n++) id = `${q.id}-${n}`;
    seen.add(id);
    return id === q.id ? q : { ...q, id };
  });
}

/** What the log becomes with a file's contacts. [have] is not touched, so an import that cannot be saved changes nothing. */
export function importContacts(have: Qso[], got: Qso[]): { entries: Qso[]; added: number; filled: number } {
  const at = (q: Qso) => `${q.call}|${Math.floor(q.ts / 60_000)}`, key = (q: Qso) => `${at(q)}|${qsoBand(q)}`;
  const entries = have.slice(), seen = new Set(have.map(key));
  // contacts that came in before the band was kept: the same file again gives it to them
  const bare = new Map<string, number[]>();
  have.forEach((q, i) => { if (!q.freq && !q.band) bare.set(at(q), [...(bare.get(at(q)) ?? []), i]); });
  let added = 0, filled = 0;
  for (const q of got) {
    if (seen.has(key(q))) continue;
    seen.add(key(q));
    const i = qsoBand(q) ? bare.get(at(q))?.shift() : undefined;
    if (i !== undefined) { entries[i] = { ...entries[i], freq: q.freq, band: q.band }; filled++; }
    else { entries.push(q); added++; }
  }
  return { entries: uniqueIds(entries).sort((a, b) => b.ts - a.ts), added, filled };
}

const plain = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
/** Contacts that hold every word: callsign, name, place, grid, country, notes, mode, band, frequency or date (2026-12-23, 2026-12). */
export function searchLog(entries: Qso[], query: string): Qso[] {
  const words = plain(query).split(/\s+/).filter(Boolean);
  if (!words.length) return entries;
  return entries.filter(q => {
    const text = plain([q.call, q.name, q.qth, q.grid, q.country ?? offlineInfo(q.call).country, q.notes, q.mode, qsoBand(q), qsoFreq(q), new Date(q.ts).toISOString().slice(0, 10)].join('\n'));
    return words.every(w => text.includes(w));
  });
}

// ---- a contact's own time, frequency and mode, typed by hand -----------------------------------------------------------
/** "2026-12-26 12:34" in UTC, the way logs are kept. */
export const whenText = (ts: number): string => new Date(ts).toISOString().slice(0, 16).replace('T', ' ');
export interface Typed { when: string; mhz: string; mode: string }
/** What was changed in the three boxes since they were filled as [was], and the first thing in them nobody can read. */
export function readTyped(was: Typed, now: Typed): { set: Partial<Pick<Qso, 'ts' | 'freq' | 'mode'>>; bad: string } {
  const set: Partial<Pick<Qso, 'ts' | 'freq' | 'mode'>> = {}, same = (k: keyof Typed) => was[k].trim() === now[k].trim();
  if (!same('when')) {
    const m = /^(\d{4})-(\d\d?)-(\d\d?)[ T]+(\d\d?):?(\d\d)(?::?(\d\d))?\s*z?$/i.exec(now.when.trim());
    const [y, mo, d, h, mi, s] = (m ?? []).slice(1).map(x => Number(x ?? 0)), ts = m ? Date.UTC(y, mo - 1, d, h, mi, s) : NaN, back = new Date(ts);
    if (!m || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d || back.getUTCHours() !== h || mi > 59) return { set: {}, bad: 'time as 2026-12-26 18:30, in UTC' };
    set.ts = ts;
  }
  if (!same('mhz')) {
    const v = Number(now.mhz.trim().replace(',', '.').replace(/\s*mhz$/i, ''));
    if (!(v > 0 && v < 300_000)) return { set: {}, bad: 'frequency in MHz, like 14.074' };
    set.freq = Math.round(v * 1e6);
  }
  if (!same('mode')) {
    const m = now.mode.trim().toUpperCase(); if (!m) return { set: {}, bad: 'a mode, like SSB or FT8' };
    set.mode = m;
  }
  return { set, bad: '' };
}
