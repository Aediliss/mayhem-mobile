/**
 * FORK: the DM-32's codeplug over its programming cable, with either firmware running. The original firmware's
 * programming mode is written from qdmr's DM-32UV interface (Hannes Matuschek, GPL-3.0), whose layout is one of 4 KB
 * pages that carry their own number in the last byte and sit wherever the radio put them; RadioFoundry's is its published
 * CPS protocol (MIT), a flat image at 0x700000. Only pages that differ are written, each read first (it has to be as it
 * was when the edit began) and read back after. The factory calibration, which is page 2 of the original firmware's
 * area, is never read into a codeplug and never written.
 */
import { be32, concat, crc16, crc32, ascii, find, same, sleep, text, u16, u32, blank } from './bytes.js';
import { CableGone, type Line } from './line.js';
import { Stopped } from './loader.js';
import { WrongFile, type Backup } from './files.js';

export type Firm = 'original' | 'open';
/** A codeplug as read: its bytes at the firmware's own addresses, and the 4 KB pages that were read. */
export interface Codeplug { firmware: Firm; bytes: Uint8Array; pages: number[] }
export class CpsError extends Error { constructor(m: string) { super(m); this.name = 'CpsError'; } }
export interface CpsOpts { progress?: (done: number) => void; stop?: () => boolean }
export interface Cps {
  readonly firmware: Firm; readonly version: string; readonly features: string[];
  read(o?: CpsOpts): Promise<Codeplug>;
  /** Writes what differs; the pages written. */
  write(want: Codeplug, have: Codeplug, o?: CpsOpts): Promise<number>;
  /** Tells the radio that is all. */
  finish(): Promise<void>;
}
const PAGE = 4096, SILENT = 'The radio stopped answering. Check the plug, switch the radio off and on, and read it again to see what it holds.';
const at = (a: number): string => `0x${a.toString(16)}`;
interface Pace { answer?: number; pause?: number }

async function until<T>(l: Line, test: (b: Uint8Array) => T | undefined, ms: number): Promise<T | undefined> {
  for (const end = Date.now() + ms; ;) { if (l.lost) throw new CableGone(); const r = test(l.buf); if (r !== undefined) return r; if (Date.now() > end) return undefined; await sleep(1); }
}

// ---- the original firmware
export const ORIGINAL_END = 0xc9000, CALIBRATION = 0x02;
const usable = (block: number): boolean => block !== 0 && block !== 0xff && block !== CALIBRATION;
export class OriginalCps implements Cps {
  readonly firmware = 'original' as const; readonly features: string[] = []; version = '';
  private lo = 0x1000; private hi = ORIGINAL_END; private constructor(private readonly l: Line, private readonly ms: number, private readonly pause: number) {}
  private async ask(req: Uint8Array, n: number, ms = this.ms): Promise<Uint8Array | null> { this.l.clear(); await this.l.write(req); return await until(this.l, b => b.length >= n ? b.slice(0, n) : undefined, ms) ?? null; }
  /** Null when no original firmware answers. */
  static async open(l: Line, p: Pace = {}): Promise<OriginalCps | null> {
    const c = new OriginalCps(l, p.answer ?? 1000, p.pause ?? 100); let id: Uint8Array | null = null;
    for (let t = 0; t < 3 && !id; t++) { if (t) await sleep(5 * c.pause); id = await c.ask(ascii('PSEARCH'), 8); }
    if (!id || id[0] !== 6) return null;
    const model = text(id, 1, 7); if (!model.startsWith('DP570UV')) throw new CpsError(`The radio on the cable calls itself \u201c${model}\u201d. That is not a DM-32.`);
    await sleep(c.pause);
    const pass = await c.ask(ascii('PASSSTA'), 3); if (!pass || pass[0] !== 0x50) throw new CpsError(SILENT);
    if (pass[1]) throw new CpsError('A programming password is set in this radio. Take it off in the radio\u2019s menu, then connect again.');
    await sleep(c.pause);
    if ((await c.ask(ascii('SYSINFO'), 1))?.[0] !== 6) throw new CpsError(SILENT);
    c.version = text(await c.value(1), 0, 64);
    const m = await c.value(0x0a);
    if (m.length >= 8) { c.lo = Math.max(0x1000, u32(m, 0)); c.hi = Math.min(ORIGINAL_END, u32(m, 4) + 1); }
    await sleep(c.pause);
    if ((await c.ask(concat(Uint8Array.of(255, 255, 255, 255, 12), ascii('PROGRAM')), 1))?.[0] !== 6) throw new CpsError('The radio would not enter programming mode. Switch it off and on and try again.');
    await sleep(c.pause); if (!await c.ask(Uint8Array.of(2), 8)) throw new CpsError(SILENT);
    await sleep(c.pause); if ((await c.ask(Uint8Array.of(6), 1))?.[0] !== 6) throw new CpsError(SILENT);
    return c;
  }
  private async value(id: number): Promise<Uint8Array> {
    this.l.clear(); await this.l.write(Uint8Array.of(0x56, 0, 0, 0, id));
    const r = await until(this.l, b => b.length >= 3 && b.length >= 3 + b[2] ? b.slice(0, 3 + b[2]) : undefined, this.ms);
    if (!r || r[0] !== 0x56 || r[1] !== id) throw new CpsError(SILENT); return r.subarray(3);
  }
  private async get(a: number, n: number): Promise<Uint8Array> {
    const req = Uint8Array.of(0x52, a & 255, (a >> 8) & 255, (a >> 16) & 255, n & 255, n >> 8);
    for (let t = 0; t < 4; t++) {
      if (t) await sleep(this.pause * t);
      const r = await this.ask(req, 6 + n, this.ms + n);
      if (r && r[0] === 0x57 && same(r.subarray(1, 6), req.subarray(1))) return r.slice(6);
    }
    throw new CpsError(SILENT);
  }
  async read(o: CpsOpts = {}): Promise<Codeplug> {
    const map: number[] = [], bytes = new Uint8Array(ORIGINAL_END).fill(0xff), n = Math.floor((this.hi - this.lo) / PAGE);
    for (let i = 0; i < n; i++) {
      if (o.stop?.()) throw new Stopped();
      const a = this.lo + i * PAGE; if (usable((await this.get(a + PAGE - 1, 1))[0])) map.push(a);
      o.progress?.(0.2 * (i + 1) / n);
    }
    for (const [i, a] of map.entries()) { if (o.stop?.()) throw new Stopped(); bytes.set(await this.get(a, PAGE), a); o.progress?.(0.2 + 0.8 * (i + 1) / map.length); }
    return { firmware: 'original', bytes, pages: map };
  }
  async write(want: Codeplug, have: Codeplug, o: CpsOpts = {}): Promise<number> {
    const todo = want.pages.filter(a => !same(want.bytes.subarray(a, a + PAGE), have.bytes.subarray(a, a + PAGE))), ready: [number, Uint8Array][] = [];
    for (const a of todo) {
      const w = want.bytes.slice(a, a + PAGE), h = have.bytes.subarray(a, a + PAGE), block = w[PAGE - 1];
      if (a < this.lo || a + PAGE > this.hi || a % PAGE || !usable(block) || block !== h[PAGE - 1]) throw new CpsError(`The page at ${at(a)} is not one this page may write.`);
      const now = await this.get(a, PAGE);
      if (!same(now, h)) {
        // the settings page also holds what the radio notes for itself, like the channel it is on: those bytes stay
        if (block !== 0x04 || now.some((x, i) => x !== h[i] && w[i] !== h[i])) throw new CpsError(CHANGED);
        now.forEach((x, i) => { if (w[i] === h[i]) w[i] = x; });
      }
      ready.push([a, w]);
    }
    for (const [i, [a, w]] of ready.entries()) {
      if (o.stop?.()) throw new Stopped();
      const ok = await this.ask(concat(Uint8Array.of(0x57, a & 255, (a >> 8) & 255, (a >> 16) & 255, 0, 0x10), w), 1, this.ms * 5 + PAGE);
      if (ok?.[0] !== 6) throw new CpsError(ok ? `The radio refused the page at ${at(a)}.` : SILENT);
      if (!same(await this.get(a, PAGE), w)) throw new CpsError(`The page at ${at(a)} reads back wrong. Write again before you switch the radio off.`);
      o.progress?.((i + 1) / ready.length);
    }
    return ready.length;
  }
  /** There is no such request: the radio leaves programming mode when it is switched off. */
  async finish(): Promise<void> { /* nothing to send */ }
}
const CHANGED = 'The radio\u2019s codeplug has changed since it was read. Read it again, so nothing in it is lost.';

// ---- RadioFoundry
export const OPEN_BASE = 0x700000, OPEN_SIZE = 0xaf000;
/** What the firmware's codeplug is made of; the rest of the area belongs to the radio. */
export const OPEN_REGIONS: [number, number][] = [[0x80, 0x604b], [0x7500, 0xb000], [0xe000, 0xf000], [0x20000, 0x211a0], [0x9b000, 0xaee60]];
/** The channel each zone was left on, and the pair of VFOs: they change as the radio is used, and a read shows the VFOs as they are now. */
const LIVE: [number, number][] = [[0x6000, 0x604b], [0x7590, 0x7600]];
const live = (a: number): boolean => LIVE.some(([x, y]) => a >= x && a < y);
const openPages = (): number[] => [...new Set(OPEN_REGIONS.flatMap(([a, b]) => { const o: number[] = []; for (let s = a - a % PAGE; s < b; s += PAGE) o.push(s); return o; }))];
export class OpenCps implements Cps {
  readonly firmware = 'open' as const; version = ''; features: string[] = []; private seq = 0x40;
  private constructor(private readonly l: Line, private readonly ms: number, private readonly pause: number) {}
  /** The link's request; null without an answer, a number for a refusal. */
  private async ask(cmd: number, p: Uint8Array = new Uint8Array(0)): Promise<Uint8Array | number | null> {
    const seq = this.seq = (this.seq + 1) & 255, body = concat(Uint8Array.of(cmd, seq, p.length & 255, p.length >> 8), p), c = crc16(body);
    this.l.clear(); await this.l.write(concat(Uint8Array.of(0xa5, 0x5a), body, Uint8Array.of(c & 255, c >> 8)));
    const r = await until(this.l, b => {
      for (let i = find(b, [0xa5, 0x5a]); i >= 0; i = find(b, [0xa5, 0x5a], i + 1)) {
        if (b.length < i + 8) return undefined; const n = u16(b, i + 4); if (b.length < i + 8 + n) continue;
        const f = b.subarray(i + 2, i + 6 + n); if (f[1] === seq && (f[0] === (cmd | 0x80) || f[0] === 0xff) && crc16(f) === u16(b, i + 6 + n)) return f.slice(4);
      }
      return undefined;
    }, this.ms);
    return !r ? null : r[0] === 0 ? r.subarray(1) : r[0] ?? 255;
  }
  /** Null when no RadioFoundry firmware answers. */
  static async open(l: Line, p: Pace = {}): Promise<OpenCps | null> {
    const c = new OpenCps(l, p.answer ?? 1000, p.pause ?? 100); let v: Uint8Array | number | null = null;
    for (let t = 0; t < 2 && v === null; t++) v = await c.ask(2);
    if (v === null) return null; if (typeof v === 'number') throw new CpsError('The radio would not say what it is.');
    const kv = new Map(new TextDecoder().decode(v).split('\n').map(s => { const i = s.indexOf('='); return [s.slice(0, i), s.slice(i + 1).trim()] as [string, string]; }));
    const board = kv.get('board') ?? ''; if (board !== 'DM-32UV') throw new CpsError(`The radio on the cable is a \u201c${board || 'radio that gives no name'}\u201d. That is not a DM-32.`);
    if (kv.get('programming_locked') === '1') throw new CpsError('Programming is locked in this radio. Unlock it in the radio\u2019s menu, then connect again.');
    c.version = kv.get('version') || kv.get('git') || ''; c.features = (kv.get('features') ?? '').split(',').map(s => s.trim()).filter(Boolean);
    const st = await c.ask(0x0f, Uint8Array.of(0)); if (st instanceof Uint8Array && st.length && st[0] !== 1) throw new CpsError(st[0] === 2 ? 'The radio\u2019s storage still holds another firmware\u2019s data, so it stores nothing yet. Say yes to the question it asks on its own screen, then connect again.' : 'The radio\u2019s storage did not start, so it can\u2019t be programmed.');
    return c;
  }
  private async get(a: number, n: number): Promise<Uint8Array> {
    const req = concat(Uint8Array.of(0x52, 1), be32(OPEN_BASE + a), Uint8Array.of(n >> 8, n & 255));
    for (let t = 0; t < 4; t++) {
      if (t) await sleep(this.pause * 3 * t);
      this.l.clear(); await this.l.write(req);
      const r = await until(this.l, b => b[0] === 0x2d ? null : b.length >= 3 && b[0] === 0x52 && b.length >= 3 + ((b[1] << 8) | b[2]) ? b.slice(3, 3 + ((b[1] << 8) | b[2])) : undefined, this.ms + n);
      if (r === null) throw new CpsError(`The radio refused to read ${at(a)}.`);
      if (r && r.length === n) return r;
    }
    throw new CpsError(SILENT);
  }
  async read(o: CpsOpts = {}): Promise<Codeplug> {
    const bytes = new Uint8Array(OPEN_SIZE).fill(0xff), total = OPEN_REGIONS.reduce((s, [a, b]) => s + b - a, 0); let done = 0;
    for (const [a, b] of OPEN_REGIONS) for (let p = a; p < b;) { if (o.stop?.()) throw new Stopped(); const n = Math.min(PAGE - p % PAGE, b - p); bytes.set(await this.get(p, n), p); p += n; done += n; o.progress?.(done / total); }
    return { firmware: 'open', bytes, pages: openPages() };
  }
  private async part(req: Uint8Array): Promise<boolean> { this.l.clear(); await this.l.write(req); const r = await until(this.l, b => b[0] === 0x2d ? false : b.length >= 2 ? true : undefined, Math.max(3000, this.ms)); if (r === undefined) throw new CpsError(SILENT); return r; }
  async write(want: Codeplug, have: Codeplug, o: CpsOpts = {}): Promise<number> {
    const todo: { page: number; runs: [number, number][]; own: [number, number][] }[] = [];
    for (const page of openPages()) {
      const own = OPEN_REGIONS.map(([a, b]) => [Math.max(a, page), Math.min(b, page + PAGE)] as [number, number]).filter(([a, b]) => b > a), runs: [number, number][] = [];
      for (const [a, b] of own) for (let i = a; i < b; i++) {
        if (want.bytes[i] === have.bytes[i]) continue;
        const last = runs[runs.length - 1]; if (last && last[0] >= a && i - last[1] < 16 && i - last[0] < 1024) last[1] = i + 1; else runs.push([i, i + 1]);
      }
      if (runs.length) todo.push({ page, runs, own });
    }
    for (const t of todo) for (const [a, b] of t.own) { const now = await this.get(a, b - a); for (let i = a; i < b; i++) if (now[i - a] !== have.bytes[i] && !live(i)) throw new CpsError(CHANGED); }
    for (const [i, { page, runs }] of todo.entries()) {
      if (o.stop?.()) throw new Stopped();
      const s = (OPEN_BASE + page) / PAGE;
      const once = async (): Promise<boolean> => {
        if (!await this.part(Uint8Array.of(0x58, 1, s >> 16, (s >> 8) & 255, s & 255))) return false;
        for (const [a, b] of runs) if (!await this.part(concat(Uint8Array.of(0x58, 2), be32(OPEN_BASE + a), Uint8Array.of((b - a) >> 8, (b - a) & 255), want.bytes.subarray(a, b)))) return false;
        return this.part(Uint8Array.of(0x58, 3));
      };
      if (!await once()) { await sleep(2 * this.pause); if (!await once()) throw new CpsError(`The radio refused the page at ${at(page)}.`); }   // one left half-way by a session cut short is refused once
      for (const [a, b] of runs) { const now = await this.get(a, b - a); for (let k = a; k < b; k++) if (now[k - a] !== want.bytes[k] && !live(k)) throw new CpsError(`The page at ${at(page)} reads back wrong. Write again before you switch the radio off.`); }
      o.progress?.((i + 1) / todo.length);
    }
    return todo.length;
  }
  /** The radio takes up the new codeplug without a restart. */
  async finish(): Promise<void> { this.l.clear(); await this.l.write(Uint8Array.of(0x43, 5)); await until(this.l, b => b.length ? true : undefined, Math.min(500, this.ms)); this.l.clear(); }
}

/** Finds out which firmware answers on the cable. The radio has to be switched on. */
export async function connectCps(l: Line, p: Pace = {}): Promise<Cps> {
  const c = await OpenCps.open(l, p) ?? await OriginalCps.open(l, p);
  if (!c) throw new CpsError('The radio did not answer. Switch it on, push the plug all the way in, and leave it on its main screen. If it was programmed a moment ago, switch it off and on first.');
  return c;
}

// ---- files
const FORMAT = 'dm32-codeplug/1', b64 = (b: Uint8Array): string => { let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s); };
/** A codeplug as a file. It holds all that was read, any keys in the radio included. */
export async function packCodeplug(c: Codeplug, when = Date.now()): Promise<Uint8Array> {
  return new TextEncoder().encode(JSON.stringify({ format: FORMAT, radio: 'DM-32UV', firmware: c.firmware, taken: new Date(when).toISOString(), pages: c.pages.filter(a => !blank(c.bytes.subarray(a, a + PAGE))).map(a => { const b = c.bytes.subarray(a, a + PAGE); return { at: a, crc: crc32(b), data: b64(b) }; }) }));
}
export async function openCodeplug(f: Uint8Array): Promise<Codeplug> {
  let m: { format?: string; firmware?: Firm; pages?: { at: number; crc: number; data: string }[] };
  try { m = JSON.parse(new TextDecoder().decode(f)); } catch { throw new WrongFile('This is not a DM-32 codeplug saved here.'); }
  if (m?.format !== FORMAT || (m.firmware !== 'original' && m.firmware !== 'open') || !Array.isArray(m.pages)) throw new WrongFile('This is not a DM-32 codeplug saved here.');
  const bytes = new Uint8Array(m.firmware === 'open' ? OPEN_SIZE : ORIGINAL_END).fill(0xff), pages: number[] = [];
  for (const p of m.pages) {
    let b: Uint8Array; try { b = Uint8Array.from(atob(p.data), c => c.charCodeAt(0)); } catch { throw new WrongFile('This codeplug file is damaged.'); }
    if (b.length !== PAGE || crc32(b) !== p.crc || !Number.isInteger(p.at) || p.at % PAGE || p.at < 0 || p.at + PAGE > bytes.length) throw new WrongFile('This codeplug file is damaged.');
    bytes.set(b, p.at); pages.push(p.at);
  }
  return { firmware: m.firmware, bytes, pages: m.firmware === 'open' ? openPages() : pages.filter(a => usable(bytes[a + PAGE - 1])) };
}
/** The codeplug of [firmware] inside a whole-radio backup, or null when it holds none. */
export function codeplugOf(b: Backup, firmware: Firm): Codeplug | null {
  const base = firmware === 'open' ? OPEN_BASE : 0, size = firmware === 'open' ? OPEN_SIZE : ORIGINAL_END, a = b.data.find(([x, d]) => x <= base && x + d.length >= base + size);
  if (!a) return null;
  const src = a[1].subarray(base - a[0], base - a[0] + size), bytes = new Uint8Array(size).fill(0xff);
  if (firmware === 'open') { for (const [x, y] of OPEN_REGIONS) bytes.set(src.subarray(x, y), x); return blank(bytes) ? null : { firmware, bytes, pages: openPages() }; }
  const pages: number[] = []; for (let p = PAGE; p < size; p += PAGE) if (usable(src[p + PAGE - 1])) { pages.push(p); bytes.set(src.subarray(p, p + PAGE), p); }
  return pages.length ? { firmware, bytes, pages } : null;
}
/** A saved codeplug laid over the radio's as it is now: what to write, and the pages the radio has no place for. */
export function restored(file: Codeplug, now: Codeplug): { want: Codeplug; missing: number[] } {
  if (file.firmware !== now.firmware) throw new WrongFile('This codeplug was saved with the other firmware in the radio, and the two lay it out differently. Export its channels as CSV and import those.');
  const bytes = now.bytes.slice();
  if (file.firmware === 'open') { for (const [a, b] of OPEN_REGIONS) bytes.set(file.bytes.subarray(a, b), a); return { want: { ...now, bytes }, missing: [] }; }
  const home = new Map(now.pages.map(a => [now.bytes[a + PAGE - 1], a])), missing: number[] = [];
  for (const a of file.pages) { const block = file.bytes[a + PAGE - 1], to = home.get(block); if (to === undefined) missing.push(block); else bytes.set(file.bytes.subarray(a, a + PAGE), to); }
  return { want: { ...now, bytes }, missing };
}
