/**
 * FORK: a DM-32 on its programming cable, for the tests: the chip's boot ROM, the loader it takes, the original
 * firmware's programming mode and RadioFoundry's. Nothing here comes from a real radio: the memories hold made-up bytes in
 * the shape a DM-32's have. A write to the bootloader or over the calibration page throws, whoever asks for it.
 */
import { crc16, crc32, concat } from '../../src/dm32/bytes.js';
import type { Line } from '../../src/dm32/line.js';

const enc = new TextEncoder();
export const CAL_PAGE = 0x7c000;
export function noise(n: number, seed: number): Uint8Array {
  const o = new Uint8Array(n); let x = seed >>> 0 || 1;
  for (let i = 0; i < n; i++) { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; o[i] = x & 255; }
  return o;
}
const bcdLe = (hz: number): number[] => { const s = String(Math.round(hz / 10)).padStart(8, '0'); return [6, 4, 2, 0].map(i => parseInt(s.slice(i, i + 2), 16)); };

/** The original firmware's codeplug pages: two channels, a zone, two contacts, a group list and a radio ID. */
export function stockData(): Uint8Array {
  const d = new Uint8Array(0x1000000).fill(0xff);
  const page = (at: number, block: number, fill = 0xff) => { d.fill(fill, at, at + 0xfff); d[at + 0xfff] = block; return d.subarray(at, at + 0xfff); };
  page(0x1000, 0x00);   // a page the radio gave up
  const ch = page(0x5000, 0x12); ch.set([2, 0], 0);
  const rec = (n: number, name: string, rx: number, tx: number, more: [number, number][]) => {
    const r = ch.subarray(0x10 + 48 * n, 0x40 + 48 * n); r.fill(0); r.set(enc.encode(name)); r.set(bcdLe(rx), 0x10); r.set(bcdLe(tx), 0x14);
    r.fill(0xff, 0x21, 0x25); for (const [o, v] of more) r[o] = v;
  };
  rec(0, 'Repeater', 443_100_000, 448_100_000, [[0x18, 0x04], [0x19, 0x80 | (1 << 2)], [0x23, 0x35], [0x24, 0x10], [0x2d, 0x5a]]);
  rec(1, 'Local DMR', 441_000_000, 446_000_000, [[0x18, 0x12], [0x1d, 0x13], [0x1f, 1]]);
  page(0x6000, 0x13);
  const ext = page(0x9000, 0x42, 0); ext.set([1, 0, 1, 2]);
  const set = page(0x3000, 0x04, 0); set.set(enc.encode('HELLO'), 1); set.set(enc.encode('THERE'), 0x0f); set[0x20] = 0x41; set[0x30] = 3; set[0xa0] = 9; set.fill(0xff, 0x43b, 0x44b);
  const idx = page(0xa000, 0x0b); idx.set([2, 0, 1, 0, 1, 0]); idx[0x10] = 0xfc; idx.set([0x01, 0x40, 0x02, 0x30], 0x100); idx.set([0x01, 0x40, 0x02, 0x30], 0x740);
  const ct = page(0xb000, 0x44);
  [[91, 4, 'World'], [3101234, 3, 'A friend']].forEach(([id, t, name], n) => { const r = ct.subarray(24 * n, 24 * n + 24); r.fill(0); r.set(enc.encode(name as string), 2); r.set([(id as number) & 255, ((id as number) >> 8) & 255, (id as number) >> 16, t as number], 0x13); });
  const gl = page(0xc000, 0x0f, 0); gl[0] = 1; gl[0x10] = 1; gl.set(enc.encode('Talk'), 0x11); gl.set([91, 0, 0], 0x1c);
  const zn = page(0xd000, 0x5c); zn.fill(0xff); zn[0] = 1; zn.set(enc.encode('Home'), 0x10); zn[0x20] = 2; zn.set([1, 0, 2, 0], 0x21);
  const sl = page(0xe000, 0x11, 0); sl[0] = 1; sl.set(enc.encode('Scan'), 1); sl[1 + 0x0b] = 1; sl.set([1, 0], 1 + 0x18);
  const id = page(0xf000, 0x67, 0); id[0] = 1; id.set([0x39, 0x30, 0x00], 0x10); id.set(enc.encode('MY RADIO'), 0x13);
  d.set(noise(0xfff, 77), CAL_PAGE); d[CAL_PAGE + 0xfff] = 2;   // the factory calibration
  return d;
}
/** RadioFoundry's codeplug at 0x700000, laid down by hand from its layout document: an FM, a DMR and a P25 channel, a zone, two contacts, a group list, settings and the radio's own keys. */
export function openData(d = stockData()): Uint8Array {
  const at = (a: number) => 0x700000 + a, bcdBe = (id: number) => { const s = String(id).padStart(8, '0'); return [0, 2, 4, 6].map(i => parseInt(s.slice(i, i + 2), 16)); };
  const name = (s: string, n = 16) => { const r = new Uint8Array(n).fill(0xff); r.set(enc.encode(s)); return r; };
  d.fill(0xff, at(0), at(0xaf000));
  d.fill(0, at(0x3780), at(0x3790)); for (let b = 0; b < 7; b++) { const a = at(0x9b1b0 + b * 0x1c10); d.fill(0, a, a + 16); }
  d.fill(0, at(0x8010), at(0x8030 + 68 * 0xb0)); d.fill(0, at(0xad620), at(0xad620 + 76)); d.fill(0x33, at(0x604b), at(0x6060));   // the radio's own settings
  d.set(name('DM32', 8), at(0xe0)); d.set(bcdBe(3101111), at(0xe8)); d[at(0xf8)] = 10; d[at(0xf9)] = 20; d.set(name('HELLO'), at(0x7540)); d.set(name('THERE'), at(0x7550));
  const ch = (n: number, nm: string, rx: number, tx: number, more: [number, number][]) => { const a = at(0x3790 + 56 * (n - 1)); d.fill(0, a, a + 56); d.set(name(nm), a); d.set(bcdLe(rx), a + 0x10); d.set(bcdLe(tx), a + 0x14); d.fill(0xff, a + 0x20, a + 0x24); d[a + 0x28] = 0x16; for (const [o, v] of more) d[a + o] = v; d[at(0x3780) + ((n - 1) >> 3)] |= 1 << ((n - 1) & 7); };
  ch(1, 'Repeater', 443_100_000, 448_100_000, [[0x19, 9], [0x1b, 12], [0x22, 0x35], [0x23, 0x10], [0x33, 0x02], [0x37, 5], [0x35, 0x77]]);
  ch(2, 'Local DMR', 441_000_000, 446_000_000, [[0x18, 1], [0x2c, 3], [0x31, 0x40], [0x2e, 1], [0x2b, 1], [0x34, 0xa5], [0x35, 0x5a], [0x36, 9]]);   // AES with key 9
  ch(3, 'City P25', 460_100_000, 465_100_000, [[0x18, 1], [0x33, 0x04], [0x2e, 1]]);
  const zone = at(0x8030); d.set(name('Home'), zone); d.set([1, 0, 2, 0, 3, 0], zone + 16); d[at(0x8010)] = 1;
  [['World', 91, 0], ['A friend', 3101234, 1]].forEach(([nm, id, t], i) => { const a = at(0xa7620 + 24 * i); d.set(name(nm as string), a); d.set(bcdBe(id as number), a + 0x10); d[a + 0x14] = t as number; d[a + 0x15] = d[a + 0x16] = 0; d[a + 0x17] = 1; });
  const l = at(0xad6a0); d.fill(0, l, l + 80); d.set(name('Talk'), l); d[l + 16] = 1; d[at(0xad620)] = 2;
  let h = 0x811c9dc5; const nm = new Uint8Array(16); nm.set(enc.encode('City P25')); for (const c of nm) h = Math.imul(h ^ c, 0x01000193) >>> 0;
  const chk = (h ^ (h >>> 16)) & 0xffff, rec = (key: number, v: number[]) => [key & 255, key >> 8, v.length & 255, v.length >> 8, ...v];
  const body = Uint8Array.from([...rec(13, [4]), ...rec(0x402, [2, 0xff, chk & 255, chk >> 8, 1, 1, 0x23, 0x81, 0, 0, 0, 0, 0]), ...rec(0x1900, [0xff, 0x25, 9, 0, 0, ...noise(32, 3)])]);
  const kv = at(0xe000); d.set([0x52, 0x46, 0x4b, 0x56, 1, 16, body.length & 255, body.length >> 8, ...be(crc32(body)).reverse(), 0, 0, 0, 0], kv); d.set(body, kv + 16);
  return d;
}
/** Program memory as shipped: a bootloader that names itself, then the original firmware. */
export function stockProgram(): Uint8Array {
  const p = new Uint8Array(0x100000).fill(0xff);
  p.set(noise(0xa000, 5)); p.set(enc.encode('BFUV32-V2'), 0x5000);
  p.set(noise(0x60000, 6), 0xc000); p.set([0x80, 0xc0, 0x20, 0x70], 0xc000);
  return p;
}
/** An image as RadioFoundry builds one for the DM-32: its own name and the board's inside. */
export function openImage(board = 'DM-32UV', len = 0x20000): Uint8Array {
  const p = noise(len, 9); p.set([0x80, 0xc0, 0x20, 0x70]); p.set(enc.encode(`\0RadioFoundry\0${board}\0`), 0x4000);
  return p;
}
export const stockFile = (app: Uint8Array): Uint8Array => { const h = new Uint8Array(256).fill(0xff); h.set(enc.encode('BFUV32-V2')); h.set(enc.encode('END'), 0xfd); return concat(h, app); };

const sum = (b: Uint8Array) => b.reduce((a, x) => (a + x) & 255, 0);
const be = (n: number) => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const rdBe = (b: Uint8Array, o: number) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;

export type Runs = 'off' | 'rom' | 'romload' | 'loader' | 'stock' | 'open' | 'dead';
export class FakeDm32 implements Line {
  buf = new Uint8Array(0); lost = false; closed = false;
  state: Runs = 'off';
  /** What the radio saw, in order. */
  events: string[] = [];
  writes: number[] = [];
  configured = false;
  /** How often the loader's next answers come damaged. */
  damage = 0;
  /** WRITEs that leave a wrong bit. */
  badWrites = 0;
  /** Stop answering after this many loader writes. */
  dieAfter = Infinity;
  password = 0;
  model = 'DP570UV';
  board = 'DM-32UV';
  features = 'FM,DMR,P25,NXDN,YSF,M17,DSTAR';
  region = 1;
  private inb = new Uint8Array(0); private loaded: number[] = []; private prog = 0; private sector: { at: number; data: Uint8Array } | null = null;
  constructor(public progmem = stockProgram(), public data = stockData()) {}

  // ---- the cable
  clear(): void { this.buf = new Uint8Array(0); }
  take(n: number): Uint8Array { const b = this.buf.slice(0, n); this.buf = this.buf.slice(n); return b; }
  async close(): Promise<void> { this.closed = true; if (this.state === 'stock') this.start(), this.prog = 0; }   // DTR drops, which is how the original firmware leaves its programming mode
  private say(...b: (number[] | Uint8Array)[]): void { this.buf = concat(this.buf, ...b.map(x => Uint8Array.from(x))); }
  async write(b: Uint8Array): Promise<void> {
    if (this.state === 'off' || this.state === 'dead') return;
    this.inb = concat(this.inb, b);
    for (let n = -1; this.inb.length && n !== this.inb.length;) {
      n = this.inb.length;
      if (this.state === 'rom' || this.state === 'romload') this.rom(); else if (this.state === 'loader') this.loader(); else if (this.state === 'stock') this.stock(); else if (this.state === 'open') this.open();
    }
  }
  private eat(n: number): Uint8Array { const b = this.inb.slice(0, n); this.inb = this.inb.slice(n); return b; }

  /** Switched on: the boot ROM greets once and waits a moment for an answer, then starts what is in the flash. */
  powerOn(window = 60): void {
    this.state = 'rom'; this.inb = new Uint8Array(0); this.loaded = []; this.configured = false; this.prog = 0; this.events.push('on');
    this.say([0], [0x02, 0x24, 0x00, 0x03]);
    setTimeout(() => { if (this.state === 'rom') { this.say([0x00, 0x10, 0x00, 0x03]); this.start(); } }, window);
  }
  /** Straight to the firmware, as a radio that was on before the cable went in. */
  start(): void { this.state = new TextDecoder('latin1').decode(this.progmem.subarray(0xc000, 0xe8000)).includes('RadioFoundry') ? 'open' : 'stock'; this.inb = new Uint8Array(0); }

  private rom(): void {
    const b = this.inb;
    if (b.length < 4) return;
    if (b[0] === 2 && b[1] === 0x14) { this.eat(4); if (this.state === 'romload') this.say([2, 0x0a, 0, 3]); this.state = 'romload'; return; }
    if (this.state !== 'romload') { this.eat(1); return; }
    const n = b[1] === 0x18 ? 268 : b[1] === 0x1b ? 8 : 0;
    if (!n) { this.inb = new Uint8Array(0); return; }
    if (b.length < n) return;
    const f = this.eat(n), p = f.subarray(4);
    if (sum(p) !== f[2]) { this.say([2, 0x0a, 0, 3]); return; }
    if (b[1] === 0x18) { if (rdBe(p, 0) !== 0x10000 + this.loaded.length) throw new Error('loader block at the wrong address'); this.loaded.push(...p.subarray(8)); }
    else { this.state = 'loader'; this.events.push('loader'); }
    this.say([2, 5, 0, 3]);
  }

  private answer(status: number, body: ArrayLike<number>): void {
    const b = Uint8Array.from(body), f = concat(Uint8Array.of(2, status, b.length >> 8, b.length & 255, sum(b), 3), b);
    if (this.damage > 0 && b.length > 8) { this.damage--; f[6 + (b.length >> 1)] ^= 0x10; }
    this.say(f);
  }
  private loader(): void {
    const b = this.inb;
    if (b[0] !== 2) { this.eat(1); return; }
    if (b.length < 6) return;
    const n = (b[2] << 8) | b[3];
    if (b.length < 6 + n) return;
    const f = this.eat(6 + n), p = f.subarray(6), op = f[1];
    if (sum(p) !== f[4]) { this.answer(0x0a, []); return; }
    const mem = () => (rdBe(p, 0) === 0x04000000 && p[4] === 1 ? this.progmem : rdBe(p, 0) === 0x140a0000 && p[4] === 3 && p[5] === 18 ? this.data : null);
    if (op === 1) this.answer(5, [...enc.encode('C7STUB'), 7, 4, 8, ...be(0x10000), ...be(0x808), this.configured ? 1 : 0, 0, ...be(0x30000), ...be(this.loaded.length), ...be(0x36c90), ...be(0x36c94), ...be(0x37c90), ...be(200)]);
    else if (op === 2) { const t = (-Math.floor(performance.now() * 24000)) >>> 0; this.answer(5, [t & 255, (t >>> 8) & 255, (t >>> 16) & 255, t >>> 24]); }
    else if (op === 3) { if (rdBe(p, 0) === 0x11000000) { this.events.push('reset'); this.powerOn(5); } else this.answer(5, []); }
    else if (op === 0x0d) { this.configured = p[12] === 1; this.answer(5, []); }
    else if (op === 5) this.answer(5, p[10] === 0x9f ? (mem() === this.progmem ? [0xc8, 0x40, 0x14] : [0xc8, 0x40, 0x18]) : new Uint8Array((p[8] << 8) | p[9]));
    else if (op === 7) { const m = mem()!, a = rdBe(p, 6), o: number[] = []; for (let i = 0; i < ((p[10] << 8) | p[11]); i++) { const s = m.subarray(a + i * 4096, a + i * 4096 + 4096); o.push(...be(crc32(s)), s.every(x => x === 255) ? 1 : 0); } this.answer(5, o); }
    else if (op === 9) { const m = mem()!, a = rdBe(p, 6); for (let i = 0; i < p[10]; i++) { const s = m.subarray(a + i * 4096, a + i * 4096 + 4096), blank = s.every(x => x === 255); this.answer(5, blank ? [...be(crc32(s)), 2, 0, 0] : [...be(crc32(s)), 0, 0x10, 0, ...s]); } }
    else if (op === 0x0e) {
      const m = mem()!, a = rdBe(p, 6);
      if (!this.configured) throw new Error('a write before the loader was set up');
      if (m !== this.progmem || a < 0xc000) throw new Error(`a write reached ${m === this.progmem ? 'the bootloader' : 'the data memory'} at 0x${a.toString(16)}`);
      if (this.writes.length >= this.dieAfter) { this.state = 'dead'; return; }
      m.fill(255, a, a + 4096); if (p.length > 10) m.set(p.subarray(10), a);
      if (this.badWrites > 0) { this.badWrites--; m[a + 100] ^= 0x10; }
      this.writes.push(a); this.answer(5, be(crc32(m.subarray(a, a + 4096))));
    } else this.answer(5, []);
  }

  private stock(): void {
    const b = this.inb, word = new TextDecoder('latin1').decode(b.subarray(0, 12));
    if (this.prog === 0) {
      if (word.startsWith('PSEARCH')) { this.eat(7); this.say([6], enc.encode(this.model)); return; }
      if (word.startsWith('PASSSTA')) { this.eat(7); this.say([0x50, this.password, 0]); return; }
      if (word.startsWith('SYSINFO')) { this.eat(7); this.say([6]); return; }
      if (b[0] === 0x56) { if (b.length < 5) return; const id = this.eat(5)[4], v = id === 1 ? [...enc.encode('DM32.01.01.049')] : id === 0x0a ? [0, 0x10, 0, 0, 0xff, 0x8f, 0x0c, 0] : []; this.say([0x56, id, v.length], v); return; }
      if (word.startsWith('\xff\xff\xff\xff\x0cPROGRAM')) { this.eat(12); this.say([6]); this.prog = 1; this.events.push('program'); return; }
      if (b.length >= 12) this.inb = new Uint8Array(0);
      return;
    }
    if (this.prog === 1) { if (b[0] === 2) { this.eat(1); this.say(new Uint8Array(8).fill(255)); } else if (b[0] === 6) { this.eat(1); this.say([6]); this.prog = 2; } else this.eat(1); return; }
    if (b.length < 6) return;
    const at = b[1] | (b[2] << 8) | (b[3] << 16), n = b[4] | (b[5] << 8);
    if (b[0] === 0x52) { this.eat(6); this.say([0x57, b[1], b[2], b[3], b[4], b[5]], this.data.subarray(at, at + n)); return; }
    if (b[0] === 0x57) {
      if (b.length < 6 + n) return;
      const d = this.eat(6 + n).subarray(6);
      if (n !== 4096 || at % 4096 || at < 0x1000 || at >= 0xc9000) throw new Error(`a write outside the codeplug at 0x${at.toString(16)}`);
      if (this.data[at + 0xfff] === 2 || d[0xfff] !== this.data[at + 0xfff]) throw new Error('a write over the calibration or onto another page');
      this.data.set(d, at); this.writes.push(at); this.say([6]);
      return;
    }
    this.eat(1);
  }

  private open(): void {
    const b = this.inb;
    if (b[0] === 0xa5) {
      if (b.length < 6) return; const n = b[4] | (b[5] << 8); if (b.length < 8 + n) return;
      const f = this.eat(8 + n), seq = f[3], cmd = f[2];
      const reply = (p: ArrayLike<number>) => { const body = Uint8Array.of(cmd | 0x80, seq, p.length & 255, p.length >> 8, ...Array.from(p)), c = crc16(body); this.say([0xa5, 0x5a], body, [c & 255, c >> 8]); };
      if (cmd === 2) reply([0, ...enc.encode(`proto=1\ngit=0123abcd\nboard=${this.board}\nfeatures=${this.features}\ncodec=present\n`)]);
      else if (cmd === 0x0f) reply([0, this.region, 0, ...new Uint8Array(24)]);
      else reply([4]);
      return;
    }
    const refuse = () => { this.sector = null; this.inb = new Uint8Array(0); this.say([0x2d]); };
    if (b[0] === 0x52) {
      if (b.length < 8) return; const r = this.eat(8), at = rdBe(r, 2), n = (r[6] << 8) | r[7];
      if (r[1] !== 1) return refuse();
      this.say([0x52, n >> 8, n & 255], this.data.subarray(at, at + n)); return;
    }
    if (b[0] === 0x58) {
      if (b[1] === 1) { if (b.length < 5) return; const r = this.eat(5), at = ((r[2] << 16) | (r[3] << 8) | r[4]) * 4096; this.sector = { at, data: this.data.slice(at, at + 4096) }; this.say([0x58, 1]); return; }
      if (b[1] === 2) {
        if (b.length < 8) return; const n = (b[6] << 8) | b[7]; if (b.length < 8 + n) return;
        const r = this.eat(8 + n), at = rdBe(r, 2), s = this.sector;
        if (at < 0x706060 && at + n > 0x70604b) throw new Error('a write over the radio\'s own settings');
        if (!s || at < s.at || at + n > s.at + 4096 || at < 0x700000 || (at + n > 0x710000 && at < 0x720000)) return refuse();
        s.data.set(r.subarray(8), at - s.at); this.say([0x58, 2]); return;
      }
      if (b[1] === 3) { this.eat(2); if (!this.sector) return refuse(); this.data.set(this.sector.data, this.sector.at); this.writes.push(this.sector.at); this.sector = null; this.say([0x58, 3]); return; }
    }
    if (b[0] === 0x43) { if (b.length < 2) return; this.eat(2); this.events.push('reload'); this.say([0x2d]); return; }
    this.eat(1);
  }
}
