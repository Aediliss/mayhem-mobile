/**
 * FORK: IEEE 802.11b DSSS at 1 and 2 Mbit/s (most 2.4 GHz beacons), receive only, at 20 MS/s. Written from IEEE
 * 802.11-2020 clauses 15 and 16 (no code used). Each 1 µs symbol is the 11-chip Barker sequence; at 20 MS/s a symbol is
 * exactly 20 samples, so the matched filter is the Barker sequence sampled at 20 MS/s and runs once per symbol: a packet
 * is found by its power rising over the floor, the sample phase by the filter's output over all twenty phases (kept
 * by an early / late check), the bits by differential detection (DBPSK; DQPSK at 2 Mbit/s), the self-synchronising
 * descrambler (x^7 + x^4 + 1) and the long (SYNC 128 ones, SFD F3A0) or short (SYNC 56 zeros, SFD 05CF, header at
 * 2 Mbit/s) preamble; the PLCP header's CRC-16; the PSDU's FCS. CCK (5.5 and 11 Mbit/s) is not decoded: its header is.
 */
export const BARKER = [1, -1, 1, 1, -1, 1, 1, 1, -1, -1, -1];
/** The Barker sequence at 20 MS/s: sample n of a symbol carries chip floor(n · 11 / 20). */
const TPL = Array.from({ length: 20 }, (_, n) => BARKER[Math.floor((n + 0.5) * 11 / 20)]);

export interface DsssFrame { psdu: Uint8Array; fcsOk: boolean; mbps: number; preamble: 'long' | 'short'; snrDb: number }

const crc16 = (bits: number[]) => {   // CCITT x^16+x^12+x^5+1, register all ones, over the bits as sent; complemented
  let c = 0xffff; for (const b of bits) { const f = ((c >> 15) ^ b) & 1; c = (c << 1) & 0xffff; if (f) c ^= 0x1021; } return c ^ 0xffff;
};
import { crc32 } from './ofdm.js';

export class DsssRx {
  onFrame: (f: DsssFrame) => void = () => undefined;
  headers = 0; cck = 0;
  private re = new Float32Array(1 << 18); private im = new Float32Array(1 << 18); private n = 0;
  private pAcc = 0; private floor = 0; private hold = 0;
  private job: { at: number; phase: number } | null = null;
  reset(): void { this.n = 0; this.pAcc = 0; this.floor = 0; this.hold = 0; this.job = null; }
  private corr(at: number): [number, number] {
    const M = this.re.length - 1; let r = 0, i = 0;
    for (let k = 0; k < 20; k++) { const t = (at + k) & M; r += this.re[t] * TPL[k]; i += this.im[t] * TPL[k]; }
    return [r, i];
  }
  push(iq: ArrayLike<number>, m = iq.length >> 1): void {
    const M = this.re.length - 1;
    for (let k = 0; k < m; k++) {
      const n = this.n++, a = iq[2 * k], b = iq[2 * k + 1];
      this.re[n & M] = a; this.im[n & M] = b;
      const p = a * a + b * b; this.pAcc += p;
      if ((n % 20) !== 19) continue;
      // per µs: the power against a slowly following floor
      const pw = this.pAcc / 20; this.pAcc = 0;
      if (this.floor === 0) this.floor = pw + 1e-9;
      if (this.resume) { if (n >= this.resume.need) { const r = this.resume; this.resume = null; this.headers--; this.packet(r.start); } continue; }
      // the long preamble and header take 192 µs: decode once they are all in
      if (this.job) { if (n >= this.job.at + 260 * 20) { const j = this.job; this.job = null; this.packet(j.at); } continue; }
      if (this.hold > 0) { this.hold--; this.floor += 0.01 * (pw - this.floor); continue; }
      if (pw > 4 * this.floor) this.job = { at: n + 1, phase: 0 };   // the preamble runs on: look at it from here
      else this.floor += (pw < this.floor ? 0.05 : 0.002) * (pw - this.floor);
    }
  }
  /** Demodulate from [start] while samples last: the phase from 64 symbols, then symbol by symbol. */
  private packet(start: number): void {
    // the sample phase: the filter's output summed over the symbols seen so far, for each of 20 phases
    let best = 0, ph = 0, total = 0;
    for (let f = 0; f < 20; f++) { let s = 0; for (let k = 0; k < 60; k++) { const [r, i] = this.corr(start + f + 20 * k); s += Math.hypot(r, i); } total += s; if (s > best) { best = s; ph = f; } }
    // a Barker signal concentrates in one phase (and its neighbours); noise or OFDM spreads over all
    if (best < 3.5 * total / 20) { this.hold = 20; return; }
    let at = start + ph;
    const sym: [number, number][] = [];
    const take = (): [number, number] | null => {
      if (at + 22 > this.n) return null;
      // early / late: keep the phase on the peak as the clocks drift
      if (sym.length % 16 === 15) { const e = Math.hypot(...this.corr(at - 1)), c = Math.hypot(...this.corr(at)), l = Math.hypot(...this.corr(at + 1)); if (e > c && e > l) at--; else if (l > c) at++; }
      const v = this.corr(at); at += 20; sym.push(v); return v;
    };
    // bits: DBPSK until the header says otherwise
    const desc = { z: 0 };
    const descramble = (b: number) => { const o = b ^ ((desc.z >> 3) & 1) ^ ((desc.z >> 6) & 1); desc.z = ((desc.z << 1) | b) & 0x7f; return o; };
    let prev = take(); if (!prev) return;
    const dbpsk = (): number | null => { const v = take(); if (!v) return null; const d = v[0] * prev![0] + v[1] * prev![1]; prev = v; return descramble(d < 0 ? 1 : 0); };
    const dqpsk = (): [number, number] | null => {
      const v = take(); if (!v) return null;
      const dr = v[0] * prev![0] + v[1] * prev![1], di = v[1] * prev![0] - v[0] * prev![1]; prev = v;
      const q = Math.round(Math.atan2(di, dr) / (Math.PI / 2)) & 3;   // 0, π/2, π, 3π/2
      const d = [[0, 0], [0, 1], [1, 1], [1, 0]][q];
      return [descramble(d[0]), descramble(d[1])];
    };
    // the SFD: long F3A0 or short 05CF, LSB first (searched within the SYNC field's length)
    let reg = 0, kind: 'long' | 'short' | null = null;
    for (let i = 0; i < 200 && !kind; i++) {
      const b = dbpsk(); if (b === null) return;
      reg = ((reg >>> 1) | (b << 15)) & 0xffff;
      if (reg === 0xf3a0) kind = 'long'; else if (reg === 0x05cf) kind = 'short';
    }
    if (!kind) { this.hold = 10; return; }
    const hdr: number[] = [];
    while (hdr.length < 48) {
      if (kind === 'long') { const b = dbpsk(); if (b === null) return; hdr.push(b); }
      else { const d = dqpsk(); if (!d) return; hdr.push(...d); }
    }
    const val = (from: number, len: number) => { let v = 0; for (let i = 0; i < len; i++) v |= hdr[from + i] << i; return v; };
    const signal = val(0, 8), length = val(16, 16);
    let crcRx = 0; for (let i = 0; i < 16; i++) crcRx = (crcRx << 1) | hdr[32 + i];
    if (crc16(hdr.slice(0, 32)) !== crcRx) { this.hold = 10; return; }
    this.headers++;
    const mbps = signal === 0x0a ? 1 : signal === 0x14 ? 2 : signal === 0x37 ? 5.5 : signal === 0x6e ? 11 : 0;
    if (mbps !== 1 && mbps !== 2) { if (mbps) this.cck++; this.hold = Math.round(length / 20) + 1; return; }
    const nbytes = Math.floor(length * mbps / 8);
    if (nbytes < 14 || nbytes > 2400) return;
    // wait for the whole PSDU (each byte is 8 / mbps symbols of 20 samples)
    const need = at + Math.ceil(nbytes * 8 / mbps) * 20 + 40;
    if (need > this.n + this.re.length / 2) return;
    if (need > this.n) { this.resume = { start, need }; return; }
    const psdu = new Uint8Array(nbytes);
    for (let j = 0; j < 8 * nbytes;) {
      if (mbps === 1) { const b = dbpsk(); if (b === null) return; psdu[j >> 3] |= b << (j & 7); j++; }
      else { const d = dqpsk(); if (!d) return; psdu[j >> 3] |= d[0] << (j & 7); j++; psdu[j >> 3] |= d[1] << (j & 7); j++; }
    }
    const fcs = crc32(psdu, nbytes - 4), got = (psdu[nbytes - 4] | (psdu[nbytes - 3] << 8) | (psdu[nbytes - 2] << 16) | (psdu[nbytes - 1] << 24)) >>> 0;
    // the signal-to-noise from the filter outputs: their spread about their mean magnitude
    const mags = sym.map(v => Math.hypot(v[0], v[1])), mean = mags.reduce((a2, b2) => a2 + b2, 0) / mags.length, vr = mags.reduce((a2, b2) => a2 + (b2 - mean) ** 2, 0) / mags.length;
    this.hold = 2;
    this.onFrame({ psdu, fcsOk: fcs === got, mbps, preamble: kind, snrDb: Math.round(10 * Math.log10(mean * mean / (vr + 1e-9)) * 10) / 10 });
  }
  /** A header found before the PSDU had arrived: decode the packet again once it is in. */
  private resume: { start: number; need: number } | null = null;
}
