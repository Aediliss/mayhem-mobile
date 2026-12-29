/**
 * FORK: reading and writing a DM-32's memories through the boot ROM in its HR_C7000 chip. The ROM greets once at power-on and
 * waits about 48 ms for an answer; it then takes a small program into RAM (loader-image.ts), and that program reads both
 * flash chips and writes the program memory. The ROM is in the chip, so a radio can be loaded again whatever its flash
 * holds. After RadioFoundry's stub.js (MIT); checked against the simulated radio in test/lib/dm32.ts, not on a real one.
 *
 * The one thing it will never do: write below 0xC000, where the radio's own bootloader is, or write the data memory, where
 * the factory calibration is. Both are refused here, before anything reaches the cable.
 */
import { be32, blank, concat, crc32, find, le32, sleep, u32be, u32 } from './bytes.js';
import type { Line } from './line.js';
import { CableGone } from './line.js';
import { LOADER_LOAD, loaderImage } from './loader-image.js';

export const SECTOR = 4096, APP_START = 0xc000, PROGRAM_SIZE = 0x100000, DATA_SIZE = 0x1000000;
export type Memory = 'program' | 'data';
const MEM: Record<Memory, { head: Uint8Array; size: number; name: string }> = {
  program: { head: concat(be32(0x04000000), Uint8Array.of(1, 0)), size: PROGRAM_SIZE, name: 'program memory' },
  data: { head: concat(be32(0x140a0000), Uint8Array.of(3, 18)), size: DATA_SIZE, name: 'data memory' },
};
const OK = 0x05, BAD_SUM = 0x0a, NO_WRITE = 0x0f, BUSY = 0x0c;
const HELLO = [2, 0x24, 0, 3], ANSWER = Uint8Array.of(2, 0x14, 0, 3), ACK = [2, 5, 0, 3], NAK = [2, 0x0a, 0, 3];
/** The answer to the greeting goes out this often from before the radio is switched on, so that one is always on its way
 *  when the greeting comes: a cable or hub can take longer than the ROM waits to carry a greeting in and an answer out. */
const ANSWER_EVERY = 30, ANSWER_AFTER = 150;
const TRIES = 6;

export class LoaderError extends Error { constructor(m: string, readonly status = 0) { super(m); this.name = 'LoaderError'; } }
export class Stopped extends Error { constructor() { super('Stopped.'); this.name = 'Stopped'; } }
const sum = (b: Uint8Array): number => { let s = 0; for (const x of b) s = (s + x) & 255; return s; };
const hex = (n: number): string => `0x${n.toString(16).toUpperCase()}`;
/** The ROM's last words when nobody answered in time: the address it starts. */
const gaveUp = (b: Uint8Array): boolean => { for (let i = 0; i + 4 <= b.length; i++) if (b[i] === 0 && b[i + 3] === 3 && (b[i + 1] | b[i + 2])) return true; return false; };

export function unpackLz4(src: Uint8Array, size: number): Uint8Array | null {
  const out = new Uint8Array(size); let i = 0, o = 0;
  const more = (v: number): number => { for (;;) { if (i >= src.length) return -1; const b = src[i++]; v += b; if (b !== 255) return v; } };
  while (i < src.length) {
    const tok = src[i++]; let lit = tok >> 4;
    if (lit === 15) lit = more(15);
    if (lit < 0 || i + lit > src.length || o + lit > size) return null;
    out.set(src.subarray(i, i + lit), o); i += lit; o += lit;
    if (i >= src.length) break;
    if (i + 2 > src.length) return null;
    const back = src[i] | (src[i + 1] << 8); i += 2;
    let n = tok & 15; if (n === 15) n = more(15);
    if (n < 0) return null;
    n += 4;
    if (!back || back > o || o + n > size) return null;
    for (let k = 0; k < n; k++, o++) out[o] = out[o - back];
  }
  return o === size ? out : null;
}

export interface ReadOpts { progress?: (done: number, total: number) => void; stop?: () => boolean }
export type SectorState = 'same' | 'todo' | 'writing' | 'written';
export interface WriteOpts extends Pick<ReadOpts, 'stop'> { sector?: (at: number, s: SectorState) => void; progress?: (done: number, total: number) => void }

export class Loader {
  /** The loader's protocol, once it answers. */
  version = 0;
  private ready = false;
  constructor(private readonly line: Line, private readonly log: (m: string) => void = () => undefined) {}

  /** Waits for the radio to be switched on, loads the loader and sets it up for a DM-32. `loading` is called once the boot ROM has answered. */
  async start(o: { wait?: number; stop?: () => boolean; loading?: () => void; progress?: (done: number, total: number) => void } = {}): Promise<void> {
    await this.rom(o.wait ?? 60_000, o.stop ?? (() => false));
    o.loading?.();
    await this.load(o.progress ?? (() => undefined));
    await this.setup();
  }

  private async rom(wait: number, stop: () => boolean): Promise<void> {
    const l = this.line, end = Date.now() + wait; let next = 0, heard = 0, quiet = 0, had = 0;
    l.clear();
    while (Date.now() < end) {
      if (stop()) throw new Stopped();
      if (l.lost) throw new CableGone();
      if (Date.now() >= next) { next = Date.now() + ANSWER_EVERY; await l.write(ANSWER); }
      const b = l.buf;
      if (b.length !== had) { had = b.length; quiet = Date.now(); }
      if (!heard && find(b, HELLO) >= 0) heard = Date.now();
      if (find(b, NAK) >= 0) return;                       // it took one answer and refuses the next: it is listening
      if (gaveUp(b) && Date.now() - quiet > 30) throw new LoaderError(heard
        ? 'The radio greeted, but nothing this page sends reaches it, and it started its firmware. Push the plug all the way in, or try another cable (FTDI, CP210x and PL2303 cables work best).'
        : 'The radio started its firmware before this page could answer. Switch it off, press the button again, then switch it on.');
      if (heard && !gaveUp(b) && Date.now() - heard >= ANSWER_AFTER) return;
      await sleep(2);
    }
    throw new LoaderError('The radio did not answer. The cable has to be in and the radio switched off before you start; then switch it on when asked.');
  }

  private async load(progress: (done: number, total: number) => void): Promise<void> {
    const l = this.line, end = Date.now() + 1500;
    for (let still = 0; still < 60 && Date.now() < end; still += 10) { if (l.buf.length) { still = -10; l.clear(); } await sleep(10); }   // refusals of the answers still on their way
    const img = loaderImage(), n = Math.ceil(img.length / 256), full = new Uint8Array(n * 256).fill(0xff); full.set(img);
    this.log(`Boot ROM answered; loading ${full.length} bytes into RAM`);
    for (let i = 0; i < n; i++) { await this.romSend(0x18, concat(be32(LOADER_LOAD + i * 256), Uint8Array.of(0, 0, 0, 0x40), full.subarray(i * 256, i * 256 + 256)), `block ${i + 1} of ${n}`); progress(i + 1, n); }
    await this.romSend(0x1b, be32(LOADER_LOAD), 'the start command');
  }
  private async romSend(op: number, p: Uint8Array, what: string): Promise<void> {
    const f = concat(Uint8Array.of(2, op, sum(p), 3), p), l = this.line;
    for (let t = 0; t < 3; t++) {
      l.clear(); await l.write(f);
      for (const end = Date.now() + 1000; Date.now() < end;) {
        // some cables send back what they are given: the answer is what the bytes end with
        const b = l.buf, tail = b.subarray(-4);
        if (b.length >= 4 && b.length !== f.length && ACK.every((x, i) => tail[i] === x)) { l.clear(); return; }
        if (b.length >= 4 && b.length !== f.length && NAK.every((x, i) => tail[i] === x)) break;
        if (l.lost) throw new CableGone();
        await sleep(1);
      }
      this.log(`The boot ROM did not take ${what}, sending it again`);
    }
    throw new LoaderError(`The radio's boot ROM did not take ${what}. Push the plug all the way in, or try another cable (FTDI, CP210x and PL2303 cables work best).`);
  }

  // ---- the loader's frames: 02 op length checksum 03, then the payload; the answer has the same shape
  private async bytes(n: number, ms: number): Promise<Uint8Array> {
    const l = this.line;
    for (const end = Date.now() + ms; l.buf.length < n && Date.now() < end;) { if (l.lost) throw new CableGone(); await sleep(1); }
    return l.take(Math.min(n, l.buf.length));
  }
  private frame(op: number, p: Uint8Array): Uint8Array { return concat(Uint8Array.of(2, op, p.length >> 8, p.length & 255, sum(p), 3), p); }
  /** One answer, or null for a damaged or missing one. */
  private async answer(ms: number): Promise<{ status: number; body: Uint8Array } | null> {
    const h = await this.bytes(6, ms);
    if (h.length < 6 || h[0] !== 2 || h[5] !== 3) return null;
    const n = (h[2] << 8) | h[3], body = await this.bytes(n, 500 + n * 0.2);
    return body.length === n && sum(body) === h[4] ? { status: h[1], body } : null;
  }
  private async ask(op: number, p: Uint8Array = new Uint8Array(0), ms = 1000, tries = TRIES): Promise<Uint8Array> {
    for (let t = 0; t < tries; t++) {
      this.line.clear(); await this.line.write(this.frame(op, p));
      const a = await this.answer(ms);
      if (a?.status === OK) return a.body;
      if (a && a.status !== BAD_SUM) throw new LoaderError(`The radio refused a request (${hex(op)}, status ${hex(a.status)}).`, a.status);
      await sleep(20);
    }
    throw new LoaderError('The radio stopped answering. Switch it off and on again, then start over.');
  }

  private async hello(tries: number): Promise<Uint8Array> {
    const r = await this.ask(1, undefined, 1000, tries);
    if (String.fromCharCode(...r.subarray(0, 6)) !== 'C7STUB' || r.length < 43) throw new LoaderError('Something else than the loader answered.');
    this.version = r[6]; return r;
  }
  private async setup(): Promise<void> {
    await this.hello(4);
    if (this.version < 7) throw new LoaderError('The loader is an older one than this page brings.');
    const id = await this.jedec('program'), did = await this.jedec('data');
    this.log(`Program memory ${id}, data memory ${did}`);
    // the loader keeps its own time from the chip's clock, which it is told; every clock here is a whole MHz
    const t0 = performance.now(), a = u32(await this.ask(2, concat(be32(0x14000018), Uint8Array.of(0, 4))), 0); await sleep(300);
    const t1 = performance.now(), b = u32(await this.ask(2, concat(be32(0x14000018), Uint8Array.of(0, 4))), 0);
    const hz = Math.round(((a - b) >>> 0) / (t1 - t0) / 1000) * 1e6;
    if (hz < 1e6 || hz > 4e8) throw new LoaderError('The radio\u2019s clock reads wrong, so nothing is written.');
    await this.ask(0x0d, concat(be32(hz), be32(hz), Uint8Array.of(255, 255, 33, 32, 1, 0, 3, 0)));
    const h = await this.hello(TRIES);
    if (h[17] !== 1 || h[18] !== 0) throw new LoaderError('The loader did not take the DM-32\u2019s settings, so nothing is written.');
    this.ready = true;
  }
  /** The flash chip's ID; a chip that does not answer means the wrong radio or a bad cable. */
  private async jedec(m: Memory): Promise<string> {
    const r = await this.ask(5, concat(MEM[m].head, Uint8Array.of(0, 1, 0, 3, 0x9f)));
    const id = [...r].map(x => x.toString(16).padStart(2, '0')).join('');
    if (r.length !== 3 || /^(ff)+$|^(00)+$/.test(id)) throw new LoaderError(`The ${MEM[m].name} does not answer. Is this a DM-32?`);
    return id;
  }

  /** The radio's own CRC-32 of each 4 KB sector: no memory crosses the cable. */
  async sums(m: Memory, at: number, count: number): Promise<{ crc: number; blank: boolean }[]> {
    const out: { crc: number; blank: boolean }[] = [];
    for (let i = 0; i < count; i += 16) {
      const n = Math.min(16, count - i), r = await this.ask(7, concat(MEM[m].head, be32(at + i * SECTOR), Uint8Array.of(0, n)), 1000 + n * 150);
      if (r.length !== n * 5) throw new LoaderError('The radio sent a checksum list of the wrong length.');
      for (let k = 0; k < n; k++) out.push({ crc: u32be(r, k * 5), blank: r[k * 5 + 4] === 1 });
    }
    return out;
  }
  /** Which sectors of the radio differ from `want`. */
  async differing(m: Memory, want: Uint8Array, at: number): Promise<number[]> {
    const s = await this.sums(m, at, want.length / SECTOR);
    return s.flatMap((x, i) => crc32(want.subarray(i * SECTOR, (i + 1) * SECTOR)) === x.crc ? [] : [at + i * SECTOR]);
  }

  /** Reads whole sectors; each comes with the radio's checksum, and the whole range is checked against the radio again at the end. */
  async read(m: Memory, from: number, to: number, o: ReadOpts = {}): Promise<Uint8Array> {
    if (from % SECTOR || to % SECTOR || from >= to || to > MEM[m].size) throw new LoaderError('A read has to be whole 4 KB sectors inside the memory.');
    const out = new Uint8Array(to - from); let at = from, bad = 0;
    const run = async (end: number, count: number): Promise<void> => {
      while (at < end) {
        if (o.stop?.()) { await this.drain(); throw new Stopped(); }
        const n = Math.min(bad ? 1 : count, (end - at) / SECTOR);
        this.line.clear(); await this.line.write(this.frame(9, concat(MEM[m].head, be32(at), Uint8Array.of(n, bad > 1 ? 0 : 1))));
        for (let i = 0; i < n; i++) {
          const a = await this.answer(i ? 1500 : 3000), r = a?.body, pay = r?.subarray(7);
          const s = !r || a!.status !== OK || r.length < 7 || r.length !== 7 + ((r[5] << 8) | r[6]) ? null : r[4] === 2 ? new Uint8Array(SECTOR).fill(0xff) : r[4] === 1 ? unpackLz4(pay!, SECTOR) : pay!;
          if (!s || s.length !== SECTOR || crc32(s) !== u32be(r!, 0)) {
            if (++bad > TRIES) throw new LoaderError(`The radio's ${MEM[m].name} could not be read at ${hex(at)}. Push the plug all the way in, or try another cable.`);
            this.log(`${hex(at)} came in damaged, reading it again`); await this.drain(); break;
          }
          out.set(s, at - from); at += SECTOR; bad = 0; o.progress?.(at - from, to - from);
        }
      }
    };
    await run(to, 16);
    for (let t = 0; ; t++) {
      const wrong = await this.differing(m, out, from);
      if (!wrong.length) return out;
      if (t >= 3) throw new LoaderError(`What came from the radio does not match its own checksum at ${hex(wrong[0])}.`);
      for (const w of wrong) { at = w; await run(w + SECTOR, 1); }
    }
  }
  private async drain(): Promise<void> { for (const end = Date.now() + 8000; Date.now() < end;) { this.line.clear(); await sleep(this.version ? 60 : 200); if (!this.line.buf.length) return; } }

  /**
   * Writes the application area: only the sectors that differ, each read back at once, the first one last so that the radio
   * has a start address only when all the rest is in place.
   */
  async writeProgram(data: Uint8Array, at: number, o: WriteOpts = {}): Promise<{ written: number; same: number }> {
    if (!data.length || data.length % SECTOR || at % SECTOR) throw new LoaderError('A write has to be whole 4 KB sectors.');
    if (at < APP_START || at + data.length > PROGRAM_SIZE) throw new LoaderError(`Refusing to write outside the firmware's own area (${hex(APP_START)} to ${hex(PROGRAM_SIZE)}).`);
    if (!this.ready) throw new LoaderError('The loader is not set up, so nothing is written.');
    const todo = await this.differing('program', data, at), all = data.length / SECTOR;
    for (let i = 0; i < all; i++) o.sector?.(at + i * SECTOR, todo.includes(at + i * SECTOR) ? 'todo' : 'same');
    const order = [...todo.filter(a => a !== APP_START), ...todo.filter(a => a === APP_START)]; let done = 0;
    for (const a of order) {
      if (o.stop?.()) throw new Stopped();
      const s = data.subarray(a - at, a - at + SECTOR); o.sector?.(a, 'writing');
      for (let t = 1; ; t++) {
        if (await this.writeSector(a, s) === crc32(s)) break;
        this.log(`${hex(a)} reads back different, writing it again`);
        if (t === 3) throw new LoaderError(`The radio's memory at ${hex(a)} reads back wrong after three writes.`);
      }
      o.sector?.(a, 'written'); o.progress?.(++done, order.length);
    }
    if (order.length && (await this.differing('program', data, at)).length) throw new LoaderError('The radio does not hold what was written. Do not switch it off: write it again.');
    return { written: order.length, same: all - order.length };
  }
  private async writeSector(at: number, s: Uint8Array): Promise<number> {
    try { return u32be(await this.ask(0x0e, concat(MEM.program.head, be32(at), blank(s) ? new Uint8Array(0) : s), 4500), 0); }
    catch (e) {
      const st = (e as LoaderError).status;
      throw st === NO_WRITE ? new LoaderError(`The radio's memory at ${hex(at)} is write-protected.`) : st === BUSY ? new LoaderError(`The radio's memory at ${hex(at)} stayed busy too long.`) : e;
    }
  }

  /** Starts the radio's firmware, as switching it off and on would. */
  async restart(): Promise<void> {
    const poke = (a: number, v: number) => concat(be32(a), le32(v));
    // the watchdog off (the bootloader never feeds it), the flash back to plain reads, then the chip's own reset
    for (const [a, v] of [[0x18007ef4, 0x54464f53], [0x14010000, 0x5ada7200], [0x14010010, 0], [0x14010000, 0], [0x1100005c, 0], [0x11000030, 4]]) await this.ask(3, poke(a, v));
    this.line.clear(); await this.line.write(this.frame(3, poke(0x11000000, 0))); await sleep(60); this.ready = false;
  }
}
