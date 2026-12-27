/**
 * FORK: your own channels: the one stored list the waterfall's names and the Audio scanner both read. Imported files
 * (channels-read.ts) and channels added by hand live here, in this browser only. Favorites (`mayhem.bookmarks`) and MY
 * REPEATERS (local/my-repeaters.ts) keep their own places; scanLists() shows them beside these. No DOM.
 */
import { myRepeaters } from './local/my-repeaters.js';

/** What Audio can play; '' when the mode is not known or is one it cannot (DMR, CW ...): the file's word is then in the note. */
export type ChanMode = 'WFM' | 'NFM' | 'AM' | 'USB' | 'LSB' | '';
export interface Channel { hz: number; name: string; mode: ChanMode; /** Hz, when the file says. */ width?: number; note?: string }
/** `show`: its names are drawn on the waterfall (nothing else hangs on it). */
export interface ChannelList { id: string; name: string; show: boolean; /** The file's format, or 'by hand'. */ source: string; channels: Channel[] }

export const CHANNELS_KEY = 'mm.channels.v1', PREFS_KEY = 'mm.channels.names';
export const MAX_CHANNELS = 5000, MAX_LISTS = 40;
/** The list that channels typed in go to. */
export const HAND_LIST = 'hand';
export const LO_HZ = 10_000, HI_HZ = 6e9;

/** Text to show: no control or direction-changing characters, one line, cut to [max]. */
export const plain = (v: unknown, max: number) => typeof v === 'string' ? v.slice(0, 2000).replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, max).trim() : '';
export const okHz = (hz: unknown): hz is number => typeof hz === 'number' && Number.isInteger(hz) && hz >= LO_HZ && hz <= HI_HZ;
const MODES: readonly string[] = ['WFM', 'NFM', 'AM', 'USB', 'LSB'];

/** The mode a list's own word means at [hz]; '' when Audio has none for it. A bare FM is wide only in the broadcast band. */
export function modeOf(word: string, hz: number): ChanMode {
  const w = word.trim().toUpperCase();
  if (/^(WB?FM|FMW|WIDE)\b/.test(w)) return 'WFM';
  if (/^FM$/.test(w)) return hz >= 65e6 && hz <= 108e6 ? 'WFM' : 'NFM';
  if (/^(NB?FM|FMN|NARROW)\b/.test(w)) return 'NFM';
  if (/^(AM|SAM|DSB)\b/.test(w)) return 'AM';
  return w === 'USB' || w === 'LSB' ? w : '';
}

/** An entry checked: the store can be edited, or written by another version. */
export function cleanChannel(v: unknown): Channel | null {
  const c = v as Partial<Channel> | null;
  if (!c || typeof c !== 'object' || !okHz(c.hz)) return null;
  const out: Channel = { hz: c.hz, name: plain(c.name, 60), mode: MODES.includes(c.mode as string) ? c.mode as ChanMode : '' };
  if (typeof c.width === 'number' && c.width > 0 && c.width <= 20e6) out.width = Math.round(c.width);
  const note = plain(c.note, 160); if (note) out.note = note;
  return out;
}
function cleanList(v: unknown): ChannelList | null {
  const l = v as Partial<ChannelList> | null;
  if (!l || typeof l !== 'object' || typeof l.id !== 'string' || !l.id || !Array.isArray(l.channels)) return null;
  return { id: l.id.slice(0, 40), name: plain(l.name, 60) || 'List', show: l.show !== false, source: plain(l.source, 30), channels: l.channels.slice(0, MAX_CHANNELS).map(cleanChannel).filter(c => c !== null) };
}

/** The same for the same frequency and mode, in any list and on any visit. */
export const channelKey = (c: { hz: number; mode: string }): string => `${c.hz}|${c.mode}`;

let lists: ChannelList[] | null = null;
const subs = new Set<() => void>();
const tell = () => { for (const f of [...subs]) f(); };
/** Hear of any change to the lists or to what is drawn, one made in another tab included. Returns the way to stop. */
export function onChannels(fn: () => void): () => void { subs.add(fn); return () => { subs.delete(fn); }; }

/** The stored lists. Change them only through the functions here. */
export function channelLists(): ChannelList[] { return lists ?? loadChannels(); }
export function loadChannels(): ChannelList[] {
  let v: unknown = null;
  try { v = JSON.parse(localStorage.getItem(CHANNELS_KEY) ?? '[]'); } catch { /* storage blocked, or not JSON */ }
  const seen = new Set<string>();
  return lists = Array.isArray(v) ? v.slice(0, MAX_LISTS).map(cleanList).filter(l => l !== null).filter(l => !seen.has(l.id) && !!seen.add(l.id)) : [];
}
/** False when the browser would not keep the change past this visit. */
function store(next: ChannelList[]): boolean {
  lists = next;
  let ok = true;
  try { localStorage.setItem(CHANNELS_KEY, JSON.stringify(next)); } catch { ok = false; }
  tell();
  return ok;
}
let made = 0;
const newId = () => `l${Date.now().toString(36)}${(made++).toString(36)}`;

export function addLists(add: { name: string; show: boolean; source: string; channels: Channel[] }[]): boolean {
  if (channelLists().length + add.length > MAX_LISTS) throw new Error(`That would be more than ${MAX_LISTS} lists. Remove some first.`);
  return store([...channelLists(), ...add.map(l => ({ id: newId(), ...l }))]);
}
export const removeList = (id: string): boolean => store(channelLists().filter(l => l.id !== id));
export function changeList(id: string, to: Partial<Pick<ChannelList, 'name' | 'show' | 'channels'>>): boolean {
  return store(channelLists().map(l => l.id === id ? { ...l, ...to } : l));
}
/** A channel typed in: into the "My channels" list, in place of one there on the same frequency and mode. */
export function addChannel(c: Channel): boolean {
  const have = channelLists().find(l => l.id === HAND_LIST), rest = (have?.channels ?? []).filter(x => channelKey(x) !== channelKey(c));
  if (rest.length >= MAX_CHANNELS) throw new Error('My channels is full.');
  const channels = [...rest, c].sort((a, b) => a.hz - b.hz);
  return have ? changeList(HAND_LIST, { channels }) : store([{ id: HAND_LIST, name: 'My channels', show: true, source: 'by hand', channels }, ...channelLists()]);
}

/** The stored lists, then the favorites passed in ('fav') and MY REPEATERS ('mine') as read-only lists when they hold something. */
export function scanLists(favorites: readonly { hz: number; name: string; mode: string }[]): ChannelList[] {
  const out = [...channelLists()];
  const fav = favorites.map(b => cleanChannel({ hz: Math.round(b.hz), name: b.name, mode: b.mode as ChanMode })).filter(c => c !== null);
  if (fav.length) out.push({ id: 'fav', name: 'Favorites', show: true, source: 'favorites', channels: fav });
  const mine = myRepeaters().map(r => { const mode = modeOf(r.mode, r.hz); return cleanChannel({ hz: r.hz, name: r.name, mode, note: [mode ? '' : r.mode, r.note].filter(Boolean).join(' · ') }); }).filter(c => c !== null);
  if (mine.length) out.push({ id: 'mine', name: 'My repeaters', show: true, source: 'Repeaters', channels: mine });
  return out;
}

/** What the waterfall draws: names at all, and the built-in ones. */
export interface NamePrefs { on: boolean; builtin: boolean }
let prefs: NamePrefs | null = null;
export function namePrefs(): NamePrefs {
  if (prefs) return prefs;
  let v: Partial<NamePrefs> | null = null;
  try { v = JSON.parse(localStorage.getItem(PREFS_KEY) ?? 'null'); } catch { /* storage blocked */ }
  return prefs = { on: v?.on !== false, builtin: v?.builtin !== false };
}
export function setNamePrefs(to: Partial<NamePrefs>): void {
  prefs = { ...namePrefs(), ...to };
  try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch { /* storage blocked */ }
  tell();
}

if (typeof window !== 'undefined') addEventListener('storage', e => {
  if (e.key !== null && e.key !== CHANNELS_KEY && e.key !== PREFS_KEY) return;
  lists = null; prefs = null; tell();
});
