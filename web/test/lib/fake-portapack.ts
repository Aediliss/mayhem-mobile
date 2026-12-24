/**
 * A pretend PortaPack in Mayhem mode, byte for byte as the firmware's sources have it (os/various/shell.c,
 * usb_serial_shell_filesystem.cpp, v2.4.0): the echo, the 63 character line, fopen at the END of a file, `fwb` that waits
 * for all its data across a closed page, and data left over after a card error being read as typed commands. It freezes as a real one does.
 */
import type { SerialLike } from '../../src/multi/espsdr.js';

const enc = new TextEncoder();
export class FakePortaPack {
  sd = new Map<string, Uint8Array>();      // '/APPS/x.ppma' -> bytes; a folder is a path ending in '/'
  card = true; type = 'PORTAPACK';
  /** The version word this firmware accepts in a .ppma (byte 12). */
  version = 0x1234;
  lines: string[] = [];
  /** Files on the card that applist leaves out all the same. */
  hidden: string[] = [];
  /** Faults. */
  dropAfter = Infinity; roomLeft = Infinity; spoilWrites = 0; spoilReads = 0; dead = false; frozen = false;
  /** Each write from the page takes this long. */
  delayMs = 0;
  /** Called with each byte count written to the card. */
  onWrite: ((path: string) => void) | null = null;
  private line = ''; private started = false; private file: { path: string; at: number } | null = null;
  private want = 0; private got: number[] = [];
  private out: ((b: Uint8Array) => void) | null = null; private gone: (() => void) | null = null;

  private say(s: string | Uint8Array): void {
    const b = typeof s === 'string' ? enc.encode(s) : s;
    for (let i = 0; i < b.length; i += 61) this.out?.(b.slice(i, i + 61));   // in pieces that match nothing
  }
  unplug(): void { this.dead = true; this.gone?.(); }
  attach(out: (b: Uint8Array) => void, gone: () => void): void {
    this.out = out; this.gone = gone;
    if (!this.started) { this.started = true; this.say('\r\nChibiOS/RT Shell\r\nch> '); }
  }
  feed(b: Uint8Array): void {
    if (b.length > 64) this.frozen = true;   // as a real one did: more than a USB packet at once and it never answers again
    if (this.frozen) return;
    for (const c of b) {
      if (this.dead) return;
      if (--this.dropAfter < 0) { this.unplug(); return; }
      if (this.want) { this.got.push(c); if (this.got.length === Math.min(64, this.want)) this.block(); continue; }
      if (c === 4) { this.say('^D\r\nlogout'); this.out = null; return; }        // the shell ends here, for good
      if (c === 8 || c === 127) { if (this.line) { this.line = this.line.slice(0, -1); this.say('\b \b'); } continue; }
      if (c === 13) { this.say('\r\n'); const l = this.line; this.line = ''; this.run(l); if (!this.want) this.say('ch> '); continue; }
      if (c < 32) continue;
      if (this.line.length < 63) { this.line += String.fromCharCode(c); this.say(String.fromCharCode(c)); }
    }
  }
  private block(): void {
    const b = Uint8Array.from(this.got); this.got = []; this.want -= b.length;
    const more = Math.max(0, this.file!.at + b.length - this.sd.get(this.file!.path)!.length);
    if ((this.roomLeft -= more) < 0) { this.want = 0; this.say('Error calling delete_file: 256 disk full\r\nch> '); return; }
    if (this.spoilWrites > 0) { this.spoilWrites--; b[0] ^= 1; }
    this.poke(b);
    if (!this.want) this.say('ok\r\nch> ');
  }
  private poke(b: Uint8Array): void {
    const f = this.file!, old = this.sd.get(f.path)!, n = new Uint8Array(Math.max(old.length, f.at + b.length));
    n.set(old); n.set(b, f.at); f.at += b.length; this.sd.set(f.path, n); this.onWrite?.(f.path);
  }
  private find(p: string): string | undefined { return [...this.sd.keys()].find(k => k.toLowerCase() === p.toLowerCase()); }
  private isDir(p: string): boolean { return this.find(`${p}/`) !== undefined || [...this.sd.keys()].some(k => k.toLowerCase().startsWith(`${p.toLowerCase()}/`)); }
  /** What Mayhem's loader would offer in a menu. */
  listed(): string[] {
    return [...this.sd].filter(([k]) => /^\/APPS\/.+/i.test(k)).filter(([k, d]) => {
      const v = new DataView(d.buffer, d.byteOffset, d.length), u = (o: number) => d.length >= o + 4 ? v.getUint32(o, true) : 0;
      return /\.ppma$/i.test(k) ? u(8) === 3 && u(12) === this.version : /\.ppmp$/i.test(k) && u(0) <= 4;
    }).map(([k]) => k.slice(6).replace(/\.\w+$/, ''));
  }
  private title(app: string): string {
    const k = this.find(`/APPS/${app}.ppma`), d = this.sd.get(k ?? this.find(`/APPS/${app}.ppmp`)!)!, at = k ? 16 : 4;
    return String.fromCharCode(...d.subarray(at, at + 16)).split('\0')[0];
  }
  private run(l: string): void {
    this.lines.push(l);
    const [cmd, ...args] = l.split(/[ \t]+/).filter(Boolean), p = args.join(' ');
    if (!cmd) return;
    const err = (n: number, w: string) => this.say(`Error calling delete_file: ${n} ${w}\r\n`), ok = () => this.say('ok\r\n');
    const needFile = () => { if (!this.file) this.say('no open file\r\n'); return this.file; };
    const noCard = () => { if (!this.card) err(3, 'SD card not ready'); return !this.card; };
    switch (cmd) {
      case 'getdevtype': if (!this.type) { this.say('getdevtype ?\r\n'); break; } this.say(`${this.type}\r\nok\r\n`); break;
      case 'filesize': { if (noCard()) break; if (this.isDir(p)) { this.say('0\r\nok\r\n'); break; } const k = this.find(p); if (!k) err(4, 'no file'); else this.say(`${this.sd.get(k)!.length}\r\nok\r\n`); break; }
      case 'mkdir': if (noCard()) break; if (this.isDir(p)) { this.say('directory already exists.\r\n'); break; } this.sd.set(`${p}/`, new Uint8Array(0)); ok(); break;
      case 'ls': for (const k of this.sd.keys()) if (k.toLowerCase().startsWith(`${p.toLowerCase()}/`) && !k.endsWith('/')) this.say(`${k.slice(p.length + 1)}\r\n`); break;
      case 'unlink': { if (noCard()) break; const k = this.find(p); if (!k) err(4, 'no file'); else { this.sd.delete(k); ok(); } break; }
      case 'fopen': {
        if (this.file) { this.say('file already open\r\n'); break; } if (noCard()) break;
        const k = this.find(p) ?? p; if (!this.sd.has(k)) this.sd.set(k, new Uint8Array(0));
        this.file = { path: k, at: this.sd.get(k)!.length }; ok(); break;
      }
      case 'fseek': { const f = needFile(); if (!f) break;
        const to = parseInt(args[0], 10), d = this.sd.get(f.path)!, more = Math.max(0, to - d.length), can = Math.min(more, this.roomLeft);   // past the end: the file grows, as far as the card has room
        if (more) { const n = new Uint8Array(d.length + can); n.set(d); this.sd.set(f.path, n); this.roomLeft -= can; }
        f.at = to - more + can; if (can < more) err(257, 'bad seek'); else ok(); break; }
      case 'ftruncate': { const f = needFile(); if (f) { this.sd.set(f.path, this.sd.get(f.path)!.slice(0, f.at)); ok(); } break; }
      case 'fsync': if (needFile()) ok(); break;
      case 'fclose': if (needFile()) { this.file = null; ok(); } break;
      case 'fwb': { if (!needFile()) break; this.want = parseInt(args[0], 10); this.say(`send ${this.want} bytes\r\n`); break; }
      case 'frb': {
        const f = needFile(); if (!f) break;
        const n = parseInt(args[0], 10), d = this.sd.get(f.path)!.slice(f.at, f.at + n); f.at += d.length;
        if (this.spoilReads > 0 && d.length) { this.spoilReads--; d[d.length >> 1] ^= 4; }
        this.say(d); if (d.length === n) this.say('\r\nok\r\n'); break;
      }
      case 'applist': this.say('audio Audio [RX]\r\n'); for (const a of this.listed()) if (!this.hidden.includes(a)) this.say(`${a} ${this.title(a)} ${a.length % 2 ? '[RX]\r\n' : ''}`); ok(); break;   // games get no line end
      default: this.say(`${cmd} ?\r\n`);
    }
  }
  /** It as Web Serial has it. */
  port(): SerialLike {
    const pp = this; let rc: ReadableStreamDefaultController<Uint8Array>;
    const self: SerialLike = {
      readable: null, writable: null, getInfo: () => ({ usbVendorId: 0x1d50, usbProductId: 0x6018 }),
      async open() {
        self.readable = new ReadableStream<Uint8Array>({ start(c) { rc = c; } });
        self.writable = new WritableStream<Uint8Array>({ async write(b) { if (pp.delayMs) await new Promise(r => setTimeout(r, pp.delayMs)); if (pp.dead) throw new Error('The device has been lost.'); pp.feed(b); } });
        pp.attach(b => { try { rc.enqueue(b); } catch { /* closed */ } }, () => { try { rc.error(new Error('The device has been lost.')); } catch { /* closed */ } });
      },
      async close() { if (self.readable?.locked || self.writable?.locked) throw new Error('locked'); },
    };
    return self;
  }
  /** It as WebUSB has it; `mac`: the system keeps the control interface. */
  usb(mac = false): USBDevice & { control: string[] } {
    const q: Uint8Array[] = []; let wake: (() => void) | null = null, open = false; const pp = this, control: string[] = [], claimed: number[] = [];
    const end = (dir: string, n: number) => ({ endpointNumber: n, direction: dir, type: 'bulk' });
    const d = {
      vendorId: 0x1d50, productId: 0x6018, control, get opened() { return open; },
      configuration: { interfaces: [{ interfaceNumber: 0, alternate: { interfaceClass: 2, endpoints: [] } }, { interfaceNumber: 1, alternate: { interfaceClass: 10, endpoints: [end('in', 2), end('out', 1)] } }] },
      async open() { open = true; }, async close() { open = false; wake?.(); },
      async claimInterface(n: number) { if (mac && n === 0) throw new Error('Unable to claim interface.'); claimed.push(n); },
      async controlTransferOut(s: USBControlTransferParameters) { control.push(`${s.request}:${s.value}:${s.recipient}`); if (s.request === 0x22) pp.attach(b => { q.push(b); wake?.(); }, () => { open = false; wake?.(); }); return { status: 'ok' }; },
      async transferOut(n: number, b: Uint8Array) { if (pp.dead || n !== 1 || !claimed.includes(1)) throw new Error('gone'); pp.feed(b); return { status: 'ok' }; },
      async transferIn() { while (!q.length) { if (!open) throw new Error('closed'); await new Promise<void>(r => { wake = r; }); } const b = q.shift()!; return { status: 'ok', data: new DataView(b.buffer, b.byteOffset, b.length) }; },
    };
    return d as unknown as USBDevice & { control: string[] };
  }
}
