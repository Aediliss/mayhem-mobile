/**
 * FORK: Bluetooth Classic (BR) presence: the LAP (lower address part, 24 bits of the master's address) of every piconet
 * heard on one 1 MHz channel. Each BR packet opens with its access code, whose 64-bit sync word is a (64,30) block code
 * of the LAP (and a Barker tail) over a fixed PN sequence; a valid sync word at any bit position gives the LAP. The
 * sync word's generator (the rows for each LAP bit and the default codeword with the PN and Barker folded in) is
 * libbtbb's (Dominic Spill, Michael Ossmann, Will Code; GPL-2.0-or-later: lib/src/bluetooth_packet.c sw_matrix,
 * DEFAULT_CODEWORD, btbb_gen_syncword); the search is written here: it regenerates the sync word of the LAP a
 * candidate carries and counts the bits that differ. GFSK at 1 Mbit/s through a frequency discriminator at 2 MS/s, both
 * sample phases sliced. Receive only; nothing is followed (BR hops 1600 times a second over 79 channels: one channel
 * catches about one packet in 79 of each piconet).
 */
import type { Emit, IqProcessor } from './core.js';

const HI = (v: bigint) => Number((v >> 32n) & 0xffffffffn), LO = (v: bigint) => Number(v & 0xffffffffn);
const MATRIX = [0xfe000002a0d1c014n, 0x01000003f0b9201fn, 0x008000033ae40edbn, 0x004000035fca99b9n, 0x002000036d5dd208n, 0x00100001b6aee904n,
  0x00080000db577482n, 0x000400006dabba41n, 0x00020002f46d43f4n, 0x000100017a36a1fan, 0x00008000bd1b50fdn, 0x000040029c3536aan,
  0x000020014e1a9b55n, 0x0000100265b5d37en, 0x0000080132dae9bfn, 0x000004025bd5ea0bn, 0x00000203ef526bd1n, 0x000001033511ab3cn,
  0x000000819a88d59en, 0x00000040cd446acfn, 0x00000022a41aabb3n, 0x0000001390b5cb0dn, 0x0000000b0ae27b52n, 0x0000000585713da9n];
const MH = MATRIX.map(HI), ML = MATRIX.map(LO);
const DEF_H = HI(0xb0000002c7820e7en), DEF_L = LO(0xb0000002c7820e7en);
/** The sync word of [lap] in host order (bit i is the i-th bit on air), as [high, low] 32-bit halves. */
export function syncWord(lap: number): [number, number] {
  let h = DEF_H, l = DEF_L;
  for (let i = 0; i < 24; i++) if (lap & (0x800000 >> i)) { h ^= MH[i]; l ^= ML[i]; }
  return [h >>> 0, l >>> 0];
}
const pop = (x: number) => { x -= (x >>> 1) & 0x55555555; x = (x & 0x33333333) + ((x >>> 2) & 0x33333333); return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24; };
/** Inquiry / discovery LAPs (the GIAC and the DIACs). */
export function lapName(lap: number): string { return lap === 0x9e8b33 ? 'GIAC (inquiry)' : lap >= 0x9e8b00 && lap <= 0x9e8b3f ? 'DIAC (inquiry)' : ''; }
export const brFreq = (ch: number) => 2_402_000_000 + 1_000_000 * ch;

/** Looks for sync words in a stream of bits (one stream per sample phase). */
class SyncSearch {
  private h = 0; private l = 0;   // the last 64 bits in host order: the oldest at bit 0 (of l), the newest at bit 63 (of h)
  private n = 0;
  constructor(private readonly found: (lap: number, errors: number) => void, private readonly maxErr = 2) {}
  bit(b: number): void {
    // shift right: the oldest bit leaves at bit 0, the newest enters at bit 63 (host order of the last 64 bits)
    this.l = ((this.l >>> 1) | ((this.h & 1) << 31)) >>> 0; this.h = ((this.h >>> 1) | (b << 31)) >>> 0;
    if (++this.n < 64) return;
    // the Barker tail (bits 58–63) must be 001101 or 110010 give or take one: a cheap filter before the full check
    const bk = (this.h >>> 26) & 0x3f, d1 = pop(bk ^ 0x2c), d2 = pop(bk ^ 0x13);
    if (d1 > 1 && d2 > 1) return;
    const lap = (this.h >>> 2) & 0xffffff;   // bits 34..57
    const [sh, sl] = syncWord(lap), err = pop((sh ^ this.h) >>> 0) + pop((sl ^ this.l) >>> 0);
    if (err <= this.maxErr) { this.found(lap, err); this.n = 0; }
  }
}

export interface BrHit { lap: number; errors: number; db: number }
export class BrRx {
  onLap: (h: BrHit) => void = () => undefined;
  private pi = 0; private pq = 0; private mean = 0; private k = 0; private mag = 0;
  private readonly s: SyncSearch[];
  private acc = [0, 0];
  constructor() { this.s = [0, 1].map(() => new SyncSearch((lap, e) => this.onLap({ lap, errors: e, db: 20 * Math.log10(this.mag / 128 + 1e-6) }))); }
  reset(): void { this.mean = 0; this.k = 0; }
  /** int8 IQ at 2 MS/s. */
  push(iq: ArrayLike<number>): void {
    for (let i = 0; i < iq.length; i += 2) {
      const x = iq[i], y = iq[i + 1], d = Math.atan2(y * this.pi - x * this.pq, x * this.pi + y * this.pq); this.pi = x; this.pq = y;
      this.mag += 0.01 * (Math.abs(x) + Math.abs(y) - this.mag);
      this.mean += 0.002 * (d - this.mean);   // the carrier offset (BR is roughly balanced over a packet)
      const ph = this.k++ & 1;
      // each phase: a bit is the sum of its two samples, sliced against the offset
      this.acc[ph] += d - this.mean; this.acc[ph ^ 1] += d - this.mean;
      this.s[ph].bit(this.acc[ph] > 0 ? 1 : 0); this.acc[ph] = 0;
    }
  }
}

export class BrProcessor implements IqProcessor {
  readonly rx = new BrRx();
  channel = 39;
  private laps = new Map<number, { lap: number; count: number; first: number; last: number; db: number; channels: Set<number> }>();
  private postAt = 0;
  constructor(private readonly emit: Emit) {
    this.rx.onLap = h => {
      const now = Date.now(), e = this.laps.get(h.lap) ?? { lap: h.lap, count: 0, first: now, last: now, db: h.db, channels: new Set<number>() };
      e.count++; e.last = now; e.db = h.db; e.channels.add(this.channel); this.laps.set(h.lap, e);
      const name = lapName(h.lap);
      this.emit({ type: 'packet', line: `LAP ${h.lap.toString(16).toUpperCase().padStart(6, '0')}${name ? ` · ${name}` : ''} · ch ${this.channel} · ${h.errors} bit error${h.errors === 1 ? '' : 's'} · ${h.db.toFixed(0)} dB` });
    };
  }
  reset(_rate: number): void { this.rx.reset(); }
  clear(): void { this.laps.clear(); }
  onIq(iq: Int8Array): void {
    this.rx.push(iq);
    const now = Date.now(); if (now - this.postAt < 700) return; this.postAt = now;
    this.emit({ type: 'btbr', laps: [...this.laps.values()].map(e => ({ ...e, channels: [...e.channels], name: lapName(e.lap) })) });
  }
}
