/**
 * FORK: DECT base stations by identity only (the RFPI), receive only. A DECT fixed part keeps at least one bearer on
 * the air (its dummy bearer): every 10 ms frame it sends a burst whose A-field carries, in turn, its identity (tail type
 * Nt: the 40-bit RFPI), system information (Qt) and paging. Written from ETSI EN 300 175-2 / -3 (the physical and MAC
 * layers: GFSK at 1.152 Mbit/s, the 32-bit S-field with the fixed part's sync word AAAA E98A, the 64-bit A-field: a
 * header, a 40-bit tail, the R-CRC); the R-CRC's register and final inversion as gr-dect2 (Pavel Yazev, GPL-3.0) does
 * them. The B-field (speech and data) is not read: this names base stations and nothing more.
 */
import type { Emit, IqProcessor } from './core.js';

export const DECT_RATE = 2_304_000;   // two samples a bit
/** Carrier [ch]: Europe 0–9 (1897.344 MHz down in 1.728 MHz steps), US DECT 6.0 23–27. */
export const dectFreq = (ch: number) => Math.round((ch >= 23 ? 1928.448 - 1.728 * (ch - 23) : 1897.344 - 1.728 * ch) * 1e6);
const FP_SYNC = 0xaaaae98a | 0, PP_SYNC = ~0xaaaae98a | 0;

/** R-CRC: x^16 + x^10 + x^8 + x^7 + x^3 + 1 over the header and tail (6 bytes), the last bit inverted. */
export function rcrc(b: ArrayLike<number>, n = 6): number {
  let c = 0;
  for (let i = 0; i < n; i++) for (let k = 7; k >= 0; k--) { const f = ((c >> 15) ^ (b[i] >> k)) & 1; c = (c << 1) & 0xffff; if (f) c ^= 0x0589; }
  return c ^ 1;
}
const TA = ['Ct (data)', 'Ct (data)', 'Nt (connectionless)', 'Nt (identity)', 'Qt (system information)', 'escape', 'Mt (MAC control)', 'Pt (paging)'];
export interface DectBurst { rfpi: string | null; ta: number; tail: string; fixedPart: boolean; inverted: boolean }

/** Bits at 2 MS/s-ish: both sample phases sliced, a 32-bit window searched for the sync word, then the A-field. */
class BitHunt {
  private w = 0; private take = -1; private bits: number[] = []; private inv = false; private fp = true;
  constructor(private readonly found: (a: number[], fp: boolean, inverted: boolean) => void) {}
  bit(b: number): void {
    if (this.take >= 0) { this.bits.push(this.inv ? 1 - b : b); if (this.bits.length === 64) { this.take = -1; this.found(this.bits, this.fp, this.inv); } return; }
    this.w = ((this.w << 1) | b) | 0;
    const hit = this.w === FP_SYNC ? [true, false] : this.w === PP_SYNC ? [true, true] : null;
    if (hit) { this.take = 0; this.bits = []; this.fp = true; this.inv = hit[1]; }
  }
}

export class DectRx {
  onBurst: (b: DectBurst, db: number) => void = () => undefined;
  bursts = 0; bad = 0;
  private pi = 0; private pq = 0; private mean = 0; private k = 0; private mag = 0; private acc = [0, 0];
  private readonly h: BitHunt[];
  constructor() {
    this.h = [0, 1].map(() => new BitHunt((a, fp, inv) => {
      const bytes = Array.from({ length: 8 }, (_, i) => a.slice(8 * i, 8 * i + 8).reduce((v, x) => (v << 1) | x, 0));
      if (rcrc(bytes) !== ((bytes[6] << 8) | bytes[7])) { this.bad++; return; }
      this.bursts++;
      const ta = (bytes[0] >> 5) & 7, tail = bytes.slice(1, 6).map(x => x.toString(16).padStart(2, '0')).join('').toUpperCase();
      this.onBurst({ rfpi: ta === 3 ? tail : null, ta, tail, fixedPart: fp, inverted: inv }, 20 * Math.log10(this.mag / 128 + 1e-6));
    }));
  }
  reset(): void { this.mean = 0; this.k = 0; }
  push(iq: ArrayLike<number>): void {
    for (let i = 0; i < iq.length; i += 2) {
      const x = iq[i], y = iq[i + 1], d = Math.atan2(y * this.pi - x * this.pq, x * this.pi + y * this.pq); this.pi = x; this.pq = y;
      this.mag += 0.01 * (Math.abs(x) + Math.abs(y) - this.mag);
      this.mean += 0.002 * (d - this.mean);
      const ph = this.k++ & 1;
      this.acc[ph] += d - this.mean; this.acc[ph ^ 1] += d - this.mean;
      this.h[ph].bit(this.acc[ph] > 0 ? 1 : 0); this.acc[ph] = 0;
    }
  }
}

export interface DectStation { rfpi: string; count: number; qt: number; channels: number[]; first: number; last: number; db: number; inverted: boolean }
export class DectProcessor implements IqProcessor {
  readonly rx = new DectRx();
  channel = 0;
  private st = new Map<string, DectStation & { ch: Set<number> }>();
  private lastRfpi: string | null = null; private postAt = 0;
  constructor(private readonly emit: Emit) {
    this.rx.onBurst = (b, db) => {
      const now = Date.now();
      if (b.rfpi) {
        const s = this.st.get(b.rfpi) ?? { rfpi: b.rfpi, count: 0, qt: 0, channels: [], first: now, last: now, db, inverted: b.inverted, ch: new Set<number>() };
        s.count++; s.last = now; s.db = db; s.ch.add(this.channel); this.st.set(b.rfpi, s);
        if (s.count === 1) this.emit({ type: 'packet', line: `RFPI ${b.rfpi} · ch ${this.channel} (${(dectFreq(this.channel) / 1e6).toFixed(3)} MHz) · ${db.toFixed(0)} dB${b.inverted ? ' · spectrum inverted' : ''}` });
        this.lastRfpi = b.rfpi;
      } else if (b.ta === 4 && this.lastRfpi) { const s = this.st.get(this.lastRfpi); if (s) s.qt++; }
    };
  }
  reset(_rate: number): void { this.rx.reset(); this.lastRfpi = null; }
  clear(): void { this.st.clear(); }
  onIq(iq: Int8Array): void {
    this.rx.push(iq);
    const now = Date.now(); if (now - this.postAt < 700) return; this.postAt = now;
    this.emit({ type: 'dect', stations: [...this.st.values()].map(({ ch, ...s }) => ({ ...s, channels: [...ch] })), bursts: this.rx.bursts });
  }
}
export const dectTail = (ta: number) => TA[ta];
