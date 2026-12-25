/**
 * FORK: GOES-R / S HRIT (and GOES-N LRIT) below the demodulator, receive only. The layers as NOAA's "LRIT Mission
 * Specific Data" document (from goestools' docs) and goestools (BSD-2-Clause, Pieter Noordhuis) describe and do them:
 * symbols of the rate-1/2 K=7 code (0x4F / 0x6D: upstream's LRPT Viterbi, which is the same code), NRZ-M, 1024-byte
 * CADUs behind the 0x1ACFFC1D marker, the CCSDS derandomiser, Reed-Solomon (255,223) interleaved 4 in the dual basis
 * (CCSDS 101.0-B-6 Annex A's T_α), the VCDU header (VCID 63 fill), M_PDUs (an 11-bit first header pointer, 2047: none)
 * carrying CCSDS packets (6-byte header, APID, sequence flags, length − 1; a CRC-16 0x1021 from all ones over the
 * user data, in its last two bytes), packets joined per APID into a transport file (10 bytes: counter, length) holding
 * an LRIT file: the primary header (type 0, 16 bytes: file type, total header length, data length in bits) and the
 * secondary headers. Rice-compressed images (image structure compression 1) are decompressed a packet at a time. Our
 * own code. No DOM.
 */
import { Viterbi, descramble, rsFix, G1, G2 } from '../ham/lrpt-fec.js';
import { riceDecode } from './rice.js';

export const HRIT_BAUD = 927_000, LRIT_BAUD = 293_883, CADU = 1024;
const ASM = 0x1acffc1d;
const par = (x: number) => { x ^= x >> 4; x ^= x >> 2; x ^= x >> 1; return x & 1; };

/** CCSDS 101.0-B-6 Annex A: conventional ↔ dual basis (TAL: conventional → dual, TAL1: dual → conventional). */
const TALM = [0x8d, 0xef, 0xec, 0x86, 0xfa, 0x99, 0xaf, 0x7b];
export const TAL = new Uint8Array(256), TAL1 = new Uint8Array(256);
for (let i = 0; i < 256; i++) { let v = 0; for (let j = 0; j < 8; j++) for (let k = 0; k < 8; k++) if (i & (1 << k)) v ^= TALM[7 - k] & (1 << j); TAL[i] = v; TAL1[v] = i; }
/** RS in the dual basis: bytes 4..1023 of a CADU corrected in place; corrections, or −1. */
export function rsFixDual(cadu: Uint8Array): number {
  const t = cadu.slice(); for (let i = 4; i < CADU; i++) t[i] = TAL1[t[i]];
  const e = rsFix(t); if (e < 0) return -1;
  for (let i = 4; i < CADU; i++) cadu[i] = TAL[t[i]];
  return e;
}
export function crc16(b: ArrayLike<number>, from: number, to: number): number {
  let c = 0xffff;
  for (let i = from; i < to; i++) { c ^= b[i] << 8; for (let k = 0; k < 8; k++) c = c & 0x8000 ? ((c << 1) ^ 0x1021) & 0xffff : (c << 1) & 0xffff; }
  return c;
}

/** The conv-coded, NRZ-M marker as 64 ±1 symbols (G1 first), from state 0 and a previous bit 0. */
export const ASM_SYMBOLS: Int8Array = (() => {
  const out = new Int8Array(64); let st = 0, e = 0;
  for (let i = 0; i < 32; i++) { const d = (ASM >>> (31 - i)) & 1; e ^= d; st = ((st >> 1) | (e << 6)) & 127; out[2 * i] = par(st & G1) ? 1 : -1; out[2 * i + 1] = par(st & G2) ? 1 : -1; }
  return out;
})();

// ---- LRIT files -------------------------------------------------------------------------------------------------------------
export interface LritFile {
  fileType: number; headerLength: number; dataBits: number; name: string; vcid: number; apid: number;
  image?: { bits: number; columns: number; lines: number; compression: number };
  noaa?: { agency: string; product: number; subProduct: number; parameter: number; compression: number };
  segment?: { image: number; seq: number; startCol: number; startLine: number; maxSeg: number; maxCol: number; maxLine: number };
  rice?: { flags: number; ppb: number; lpp: number };
  ancillary?: string; time?: number; navigation?: string; data: Uint8Array; headers: Record<number, Uint8Array>;
}
const u16 = (b: ArrayLike<number>, i: number) => (b[i] << 8) | b[i + 1], u32 = (b: ArrayLike<number>, i: number) => ((b[i] << 24) >>> 0) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3];
const text = (b: Uint8Array) => String.fromCharCode(...b).replace(/\0+$/, '');
/** The headers of an LRIT file (or as much of it as is there): null until the primary header and all its headers are in. */
export function lritHeaders(b: Uint8Array, vcid: number, apid: number): Omit<LritFile, 'data'> | null {
  if (b.length < 16 || b[0] !== 0 || u16(b, 1) !== 16) return null;
  const total = u32(b, 4), bits = u32(b, 8) * 2 ** 32 + u32(b, 12);
  if (b.length < total || total < 16) return null;
  const f: Omit<LritFile, 'data'> = { fileType: b[3], headerLength: total, dataBits: bits, name: '', vcid, apid, headers: {} };
  for (let p = 16; p + 3 <= total;) {
    const t = b[p], len = u16(b, p + 1); if (len < 3 || p + len > total) break;
    const h = b.subarray(p + 3, p + len); f.headers[t] = h;
    if (t === 1 && h.length >= 6) f.image = { bits: h[0], columns: u16(h, 1), lines: u16(h, 3), compression: h[5] };
    else if (t === 2) f.navigation = text(h.subarray(0, 32)).trim();
    else if (t === 4) f.name = text(h);
    else if (t === 5 && h.length >= 7) f.time = (u16(h, 1) - 4383) * 86_400_000 + u32(h, 3);
    else if (t === 6) f.ancillary = text(h);
    else if (t === 128 && h.length >= 14) f.segment = { image: u16(h, 0), seq: u16(h, 2), startCol: u16(h, 4), startLine: u16(h, 6), maxSeg: u16(h, 8), maxCol: u16(h, 10), maxLine: u16(h, 12) };
    else if (t === 129 && h.length >= 11) f.noaa = { agency: text(h.subarray(0, 4)), product: u16(h, 4), subProduct: u16(h, 6), parameter: u16(h, 8), compression: h[10] };
    else if (t === 131 && h.length >= 4) f.rice = { flags: u16(h, 0), ppb: h[2], lpp: h[3] };
    p += len;
  }
  return f;
}

/** One APID's transport file being put together. */
class Session {
  buf: number[] = []; head: Omit<LritFile, 'data'> | null = null; lines = 0; rice = false; bad = false;
  constructor(readonly vcid: number, readonly apid: number) {}
  add(d: Uint8Array): void {
    if (this.head && this.rice) {
      const im = this.head.image!, r = this.head.rice ?? { flags: 49, ppb: 16, lpp: 1 };
      const px = riceDecode(d, im.columns * Math.max(1, r.lpp), im.bits, r.ppb, r.flags);
      if (!px) { this.bad = true; for (let i = 0; i < im.columns; i++) this.buf.push(0); return; }
      for (const v of px) this.buf.push(im.bits > 8 ? v >> (im.bits - 8) : v);
      this.lines++; return;
    }
    for (const x of d) this.buf.push(x);
    if (!this.head) {
      const h = lritHeaders(Uint8Array.from(this.buf), this.vcid, this.apid);
      if (h) {
        this.head = h; this.rice = !!h.image && h.image.compression === 1;
        if (this.rice) { const rest = this.buf.splice(h.headerLength); if (rest.length) this.add(Uint8Array.from(rest)); }
      }
    }
  }
  finish(): LritFile | null {
    if (!this.head) return null;
    const data = Uint8Array.from(this.buf.slice(this.head.headerLength));
    return { ...this.head, data };
  }
}

export interface HritStats { lock: boolean; frames: number; rsBad: number; rsFixed: number; packets: number; crcBad: number; files: number; vcids: Record<number, number>; ber: number }

export class HritDecoder {
  onFile: (f: LritFile) => void = () => undefined;
  onLog: (s: string) => void = () => undefined;
  readonly st: HritStats = { lock: false, frames: 0, rsBad: 0, rsFixed: 0, packets: 0, crcBad: 0, files: 0, vcids: {}, ber: 0 };
  // symbols: a ring long enough for a frame, a lookahead and the next marker
  private static readonly FS = CADU * 16; private static readonly LOOK = 96; private static readonly RING = 1 << 16;
  private ring = new Int8Array(HritDecoder.RING); private n = 0; private start = -1; private miss = 0; private scan = 0; private tentative = false;
  private vit = new Viterbi(CADU * 8 + HritDecoder.LOOK / 2); private soft = new Int8Array((CADU * 8 + HritDecoder.LOOK / 2) * 2);
  private out = new Uint8Array(Math.ceil((CADU * 8 + HritDecoder.LOOK / 2) / 8)); private lastE = 0;
  private vc = new Map<number, { buf: number[]; counter: number; synced: boolean }>();
  private sessions = new Map<string, Session>();
  private score(at: number): number {
    let c = 0, a = 0; for (let k = 0; k < 64; k++) { const x = this.ring[(at + k) & (HritDecoder.RING - 1)]; c += x * ASM_SYMBOLS[k]; a += Math.abs(x); }
    return a ? c / a : 0;
  }
  pushSymbol(s: number): void {
    this.ring[this.n & (HritDecoder.RING - 1)] = s; this.n++;
    const FS = HritDecoder.FS, LOOK = HritDecoder.LOOK;
    if (this.start < 0) {
      // search from the cursor (after a false start it goes back to just past it: the ring still holds those symbols)
      for (; this.scan <= this.n - 64; this.scan++) {
        if (Math.abs(this.score(this.scan)) > 0.6) { this.start = this.scan; this.tentative = true; this.miss = 0; this.scan++; break; }
      }
      if (this.start < 0) return;
    }
    if (this.n < this.start + (this.tentative ? 2 : 1) * FS + LOOK) return;
    // the next marker where it should be (±2 symbols): keeps the frame grid, or after misses drops the lock
    let best = 0, bd = 0; for (let d = -2; d <= 2; d++) { const sc = Math.abs(this.score(this.start + FS + d)); if (sc > best) { best = sc; bd = d; } }
    // noise passes one such look now and then: a start needs two markers behind it, both as clear as the first
    if (this.tentative) { let b2 = 0; for (let d = -4; d <= 4; d++) b2 = Math.max(b2, Math.abs(this.score(this.start + 2 * FS + d))); best = Math.min(best, b2 > 0.6 ? 1 : 0); }
    if (this.tentative && best <= 0.6) { this.start = -1; this.tentative = false; return; }   // a false start: search on from just past it
    if (this.tentative) { this.tentative = false; this.st.lock = true; this.onLog('HRIT sync'); }
    this.frame(this.start);
    if (best > 0.4) { this.start += FS + bd; this.miss = 0; }
    else if (++this.miss > 4) { this.start = -1; this.scan = this.n - 64; this.st.lock = false; this.onLog('HRIT lost'); } else this.start += FS;
  }
  private frame(at: number): void {
    const N = CADU * 8 + HritDecoder.LOOK / 2;
    for (let k = 0; k < 2 * N; k++) this.soft[k] = this.ring[(at + k) & (HritDecoder.RING - 1)];
    let e0 = 0; for (let k = 0; k < 2 * N; k += 8) e0 += Math.abs(this.soft[k]);
    if (e0 < (2 * N / 8) * 8) return;   // no signal (the soft values sit near zero)
    this.st.ber = this.vit.decode(this.soft, this.out);
    // NRZ-M: d[n] = e[n] ^ e[n−1]
    const cadu = new Uint8Array(CADU); let prev = this.lastE;
    for (let i = 0; i < CADU * 8; i++) { const e = (this.out[i >> 3] >> (7 - (i & 7))) & 1, d = e ^ prev; prev = e; if (d) cadu[i >> 3] |= 0x80 >> (i & 7); }
    this.lastE = prev;
    this.st.frames++;
    descramble(cadu);
    const e = rsFixDual(cadu);
    if (e < 0) { this.st.rsBad++; return; }
    this.st.rsFixed += e;
    this.vcdu(cadu.subarray(4, 4 + 892));
  }
  /** One VCDU (892 bytes after RS). */
  vcdu(v: Uint8Array): void {
    const vcid = v[1] & 0x3f, counter = (v[2] << 16) | (v[3] << 8) | v[4];
    if (vcid === 63) return;
    this.st.vcids[vcid] = (this.st.vcids[vcid] ?? 0) + 1;
    let ch = this.vc.get(vcid); if (!ch) { ch = { buf: [], counter: -1, synced: false }; this.vc.set(vcid, ch); }
    if (ch.counter >= 0 && ((counter - ch.counter) & 0xffffff) !== 1) { ch.buf = []; ch.synced = false; }
    ch.counter = counter;
    const m = v.subarray(6), fhp = ((m[0] & 7) << 8) | m[1], zone = m.subarray(2);
    if (fhp === 2047) { if (ch.synced) for (const x of zone) ch.buf.push(x); this.drain(vcid, ch); return; }
    if (ch.synced) for (let i = 0; i < fhp && i < zone.length; i++) ch.buf.push(zone[i]);
    this.drain(vcid, ch);
    // packets start at the pointer
    ch.buf = Array.from(zone.subarray(fhp)); ch.synced = true;
    this.drain(vcid, ch);
  }
  private drain(vcid: number, ch: { buf: number[] }): void {
    while (ch.buf.length >= 6) {
      const b = ch.buf, apid = ((b[0] & 7) << 8) | b[1], flag = b[2] >> 6, len = ((b[4] << 8) | b[5]) + 1;
      if (b.length < 6 + len) return;
      const pkt = Uint8Array.from(b.splice(0, 6 + len));
      if (apid === 2047) continue;
      this.packet(vcid, apid, flag, pkt.subarray(6));
    }
  }
  private packet(vcid: number, apid: number, flag: number, d: Uint8Array): void {
    this.st.packets++;
    if (d.length < 2 || crc16(d, 0, d.length - 2) !== u16(d, d.length - 2)) { this.st.crcBad++; this.sessions.delete(`${vcid}:${apid}`); return; }
    const user = d.subarray(0, d.length - 2), key = `${vcid}:${apid}`;
    if (flag === 1 || flag === 3) { const s = new Session(vcid, apid); this.sessions.set(key, s); s.add(user.subarray(10)); }
    else { const s = this.sessions.get(key); if (!s) return; s.add(user); }
    if (flag === 2 || flag === 3) {
      const s = this.sessions.get(key); this.sessions.delete(key);
      const f = s?.finish(); if (f) { this.st.files++; this.onFile(f); }
    }
  }
}
