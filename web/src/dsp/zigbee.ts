/**
 * FORK: IEEE 802.15.4 at 2.4 GHz (Zigbee, Thread, Matter over Thread), receive only. Written from IEEE 802.15.4-2020
 * clause 12 (O-QPSK PHY) and clause 7 (MAC frames); no code used. Sixteen 32-chip sequences carry 4 bits each at
 * 2 Mchip/s; even chips go on I, odd chips on Q half a chip later, each a half-sine two chips long: the same signal as
 * MSK, so a frequency discriminator sees one sign per chip. The table of those signs per symbol is made here by running
 * the modulator once, so it matches it by construction; the receiver sums the discriminator over each chip, finds the
 * preamble (eight symbols 0), the SFD (0xA7), the PHR (length) and the PSDU, and checks the FCS (CRC-16, ITU-T, LSB
 * first). The MAC header gives the frame type, sequence, PAN and addresses; Zigbee and Thread beacons their network.
 */
import type { Emit, IqProcessor } from './core.js';

/** Symbol 0's chips, c0 first; symbols 1–7 are it rotated right by 4n chips, 8–15 those with their odd chips inverted. */
const S0 = '11011001110000110101001000101110';
export const CHIPS: number[][] = Array.from({ length: 16 }, (_, s) => {
  const base = Array.from(S0, c => Number(c)), r = (s & 7) * 4;
  const rot = base.map((_, i) => base[(i - r + 32) % 32]);
  return s >= 8 ? rot.map((c, i) => (i & 1 ? 1 - c : c)) : rot;
});
export const ZB_CHIP_RATE = 2_000_000;
/** Channel 11–26 → centre frequency. */
export const zbFreq = (ch: number) => 2_405_000_000 + 5_000_000 * (ch - 11);

/** The modulator (tests, and the receiver's sign table): chips → complex baseband at [sps] samples a chip. */
export function oqpsk(chips: number[], sps: number): Float32Array {
  const n = (chips.length + 2) * sps, out = new Float32Array(2 * n);
  for (let k = 0; k < chips.length; k++) {
    const v = chips[k] ? 1 : -1, at = k * sps, ch = k & 1;
    for (let m = 0; m < 2 * sps; m++) out[2 * (at + m) + ch] += v * Math.sin(Math.PI * m / (2 * sps));
  }
  return out;
}
/** Discriminator per chip interval, the sign a chip of each symbol shows (after one symbol of the same before it). */
function signTable(sps: number): number[][] {
  return CHIPS.map(c => {
    const x = oqpsk([...c, ...c, ...c], sps), soft = chipSums(x, sps, 32 * sps + Math.floor(sps / 2), 32);
    return soft.map(v => (v > 0 ? 1 : -1));
  });
}
/** Sum of the phase step over each of [n] chip intervals starting at sample [at]. */
function chipSums(x: Float32Array, sps: number, at: number, n: number): number[] {
  const out: number[] = [];
  for (let k = 0; k < n; k++) {
    let s = 0;
    for (let m = 0; m < sps; m++) { const i = at + k * sps + m; if (i < 1) continue; const a = x[2 * i], b = x[2 * i + 1], c = x[2 * i - 2], d = x[2 * i - 1]; s += Math.atan2(b * c - a * d, a * c + b * d); }
    out.push(s);
  }
  return out;
}

export function crc16itu(b: ArrayLike<number>, n: number): number {
  let c = 0; for (let i = 0; i < n; i++) { c ^= b[i]; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0x8408 : c >>> 1; } return c;
}

export interface ZbFrame { type: string; seq: number; panId?: string; dst?: string; src?: string; srcPan?: string; secured: boolean; text: string; network?: string; len: number; ok: boolean }
const hex = (b: ArrayLike<number>, at: number, n: number) => Array.from({ length: n }, (_, i) => b[at + n - 1 - i].toString(16).padStart(2, '0')).join(n > 2 ? ':' : '').toUpperCase();
/** The MAC header (clause 7.2), and a Zigbee or Thread beacon's payload. */
export function parseMac(p: ArrayLike<number>, len: number): ZbFrame {
  const fc = p[0] | (p[1] << 8), type = fc & 7, sec = (fc >> 3) & 1, panComp = (fc >> 6) & 1, dm = (fc >> 10) & 3, sm = (fc >> 14) & 3, ver = (fc >> 12) & 3;
  const names = ['beacon', 'data', 'ack', 'command', 'reserved', 'multipurpose', 'fragment', 'extended'];
  const f: ZbFrame = { type: names[type], seq: p[2], secured: !!sec, text: '', len, ok: true };
  let q = 3;
  if (dm) { f.panId = hex(p, q, 2); q += 2; f.dst = dm === 2 ? hex(p, q, 2) : hex(p, q, 8); q += dm === 2 ? 2 : 8; }
  if (sm) { if (!(panComp && dm) || (ver === 2 && !dm)) { f.srcPan = hex(p, q, 2); q += 2; } f.src = sm === 2 ? hex(p, q, 2) : hex(p, q, 8); q += sm === 2 ? 2 : 8; }
  if (type === 0 && q + 4 <= len - 2) {
    // superframe spec (2), GTS (1 + ...), pending addresses (1 + ...), then the beacon payload
    q += 2; const gts = p[q] & 7; q += 1 + (gts ? 1 + 3 * gts : 0); const pend = p[q]; q += 1 + 2 * (pend & 7) + 8 * ((pend >> 4) & 7);
    const pay = len - 2 - q;
    if (pay >= 15 && p[q] === 0) { f.network = `Zigbee · stack profile ${p[q + 1] & 15} · protocol ${p[q + 1] >> 4} · ext PAN ${hex(p, q + 3, 8)}${p[q + 2] & 0x80 ? ' · joining permitted' : ''}`; }
    else if (pay >= 26 && p[q] === 3) { const name = String.fromCharCode(...Array.from({ length: 16 }, (_, i) => p[q + 2 + i])).replace(/\0.*$/, ''); f.network = `Thread · "${name}" · ext PAN ${hex(p, q + 18, 8)}${p[q + 1] & 1 ? ' · joining permitted' : ''}`; }
  }
  const cmds: Record<number, string> = { 1: 'association request', 2: 'association response', 3: 'disassociation', 4: 'data request', 7: 'beacon request', 8: 'coordinator realignment' };
  if (type === 3 && !sec && q < len - 2) f.text = cmds[p[q]] ?? `command 0x${p[q].toString(16)}`;
  return f;
}

/** The receiver: complex int8 at [sps] × 2 MS/s. */
export class ZigbeeRx {
  onFrame: (f: ZbFrame, psdu: number[], rssiDb: number) => void = () => undefined;
  frames = 0; bad = 0;
  private sps = 2; private table: number[][] = signTable(2);
  private d = new Float32Array(1 << 16); private cs = new Float32Array(1 << 16); private n = 0; private pi = 0; private pq = 0; private mag = 0;
  private busyUntil = 0;
  reset(rate: number): void { this.sps = Math.max(2, Math.round(rate / ZB_CHIP_RATE)); this.table = signTable(this.sps); this.n = 0; this.busyUntil = 0; }
  push(iq: ArrayLike<number>): void {
    const M = this.d.length - 1, sps = this.sps, L = 32 * sps;
    for (let i = 0; i < iq.length; i += 2) {
      const x = iq[i], y = iq[i + 1];
      const dv = Math.atan2(y * this.pi - x * this.pq, x * this.pi + y * this.pq); this.pi = x; this.pq = y;
      // the discriminator, and its sum over the last chip's samples (cs[n] = d[n − sps + 1 .. n])
      this.d[this.n & M] = dv; this.cs[this.n & M] = (this.n ? this.cs[(this.n - 1) & M] : 0) + dv - (this.n >= sps ? this.d[(this.n - sps) & M] : 0);
      const a = Math.abs(x) + Math.abs(y); this.mag += 0.001 * (a - this.mag);
      const n = this.n++;
      // every half chip: does the last symbol look like symbol 0 (the preamble), at either chip alignment?
      if (this.pend) { if (n % L === 0) this.poll(); continue; }   // a frame is being read: no new search inside it
      if (n < 4 * L || n < this.busyUntil || n % sps) continue;
      const c = this.corr(n - L + 1, 0);
      if (c > 0.8) this.frame(n - L + 1);
    }
  }
  /** How well the 32 chips from sample [at] fit symbol [s] (−1..1), the first chip left out (it follows the one before). */
  private corr(at: number, s: number): number {
    const sps = this.sps, t = this.table[s]; let acc = 0, e = 0;
    let weak = 0;
    const cs = this.cs, M = cs.length - 1;
    for (let k = 1; k < 32; k++) { const v = cs[(at + k * sps + sps - 1) & M]; acc += v * t[k]; e += v < 0 ? -v : v; if (v < 0.4 && v > -0.4) weak++; }
    // a chip turns the phase by ±π/2: a window that is mostly silence (or the edge of a burst) does not count
    return weak > 3 ? 0 : acc / (e || 1);
  }
  private sym(at: number): { s: number; c: number } { let best = { s: 0, c: -2 }; for (let s = 0; s < 16; s++) { const c = this.corr(at, s); if (c > best.c) best = { s, c }; } return best; }
  /** A preamble symbol ends just now at [at]: follow the symbols to the SFD, then the PHR and PSDU (samples permitting). */
  private frame(start: number): void {
    const L = 32 * this.sps;
    // fine timing: the best of the nearby sample offsets
    let best = start, bc = -2; for (let o = -this.sps; o <= this.sps; o++) { const c = this.corr(start + o, 0); if (c > bc) { bc = c; best = o + start; } }
    this.pend = { at: best, stage: 0 };
    void L;
  }
  private pend: { at: number; stage: number } | null = null;
  /** Run after each push: decode what has arrived of a pending frame. */
  poll(): void {
    const p = this.pend; if (!p) return;
    const L = 32 * this.sps, have = (k: number) => p.at + (k + 1) * L + 2 <= this.n;
    // symbols after the preamble symbol: zeros until 7, A (the SFD, low nibble first)
    let k = 1; let found = -1;
    for (; k < 12; k++) {
      if (!have(k)) return;
      const s = this.sym(p.at + k * L).s;
      if (s === 7) { if (!have(k + 1)) return; if (this.sym(p.at + (k + 1) * L).s === 0xa) { found = k + 2; break; } }
      if (s !== 0) break;
    }
    if (found < 0) { this.pend = null; this.busyUntil = p.at + k * L; return; }
    if (!have(found + 1)) return;
    const phr = this.sym(p.at + found * L).s | (this.sym(p.at + (found + 1) * L).s << 4), len = phr & 0x7f;
    if (len < 5) { this.pend = null; return; }
    if (!have(found + 1 + 2 * len)) return;
    const psdu: number[] = [];
    for (let i = 0; i < len; i++) psdu.push(this.sym(p.at + (found + 2 + 2 * i) * L).s | (this.sym(p.at + (found + 3 + 2 * i) * L).s << 4));
    this.pend = null; this.busyUntil = p.at + (found + 2 + 2 * len) * L;
    const ok = crc16itu(psdu, len - 2) === (psdu[len - 2] | (psdu[len - 1] << 8));
    if (!ok) { this.bad++; return; }
    this.frames++;
    this.onFrame(parseMac(psdu, len), psdu, 20 * Math.log10(this.mag / 128 + 1e-6));
  }
}

/** The app's processor: frames to the log and a table of networks and devices. */
export class ZigbeeProcessor implements IqProcessor {
  readonly rx = new ZigbeeRx();
  channel = 15;
  constructor(private readonly emit: Emit) {
    this.rx.onFrame = (f, p, db) => {
      const who = [f.srcPan ?? f.panId ? `PAN ${f.srcPan ?? f.panId}` : '', f.src ? `${f.src} →` : '', f.dst ?? ''].filter(Boolean).join(' ');
      this.emit({ type: 'packet', line: `${f.type.toUpperCase().padEnd(8)} #${String(f.seq).padStart(3)} ${who}${f.secured ? ' · secured' : ''}${f.network ? ` · ${f.network}` : ''}${f.text ? ` · ${f.text}` : ''} · ${f.len} B ${db.toFixed(0)} dB` });
      this.emit({ type: 'zigbee', f, ch: this.channel, db, raw: p.map(b => b.toString(16).padStart(2, '0')).join('') });
    };
  }
  reset(rate: number): void { this.rx.reset(rate); }
  onIq(iq: Int8Array): void { this.rx.push(iq); this.rx.poll(); }
}
