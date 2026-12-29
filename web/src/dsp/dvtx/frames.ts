/**
 * FORK: digital voice transmissions as symbols: what a radio sends around the vocoder frames in P25 Phase 1, DMR on a
 * simplex channel, NXDN48 and NXDN96, System Fusion (V/D mode 1, DN, Voice FR), M17 and D-STAR. A [Framer] gives the
 * levels of the call's start, of each block of voice and of its end; modulator.ts makes them a signal.
 *
 * Conventional and simplex calls only: there is no registration, affiliation or channel request here, and nothing that
 * answers or drives a trunked system. Frame order follows the standards named in the app's receivers and the DM-32 radio
 * firmware (RadioFoundry, MIT, and lyra XE1POC, GPL-3.0-or-later: core/p25/p25_call.c, core/nxdn/nxdn_call.c,
 * core/dmr/call/dmr_call.c, core/ysf/ysf_tx.c, core/dstar/dv_stream.c). Written for this app.
 */
import { bptcEncode, golay208Encode, crcCcitt, DMR_SYNC } from '../fleet/codes.js';
import { lsdNameCheck } from '../fleet/p25lsd.js';
import { nxdnCrc12, nxdnCrc6, nxdnScrambler } from '../fleet/nxdn.js';
import { nidWord } from '../ham/p25.js';
import { H15113 } from '../ham/dmr.js';
import { convEncode, crc16Lsb, crc16Msb, DSTAR_G, DSTAR_K, golay24Encode, YSF_G, YSF_K } from '../hamid/fec.js';
import { DSTAR_DSYNC, DSTAR_END, DSTAR_FS, DSTAR_INTERLEAVE, dstarPn } from '../hamid/dstar.js';
import { M17_P1, M17_P2, M17_RANDOMIZER, M17_SYNC_LSF, M17_SYNC_STREAM, m17Crc, m17Encode, m17Interleave, syncSymbols } from '../hamid/m17.js';
import { YSF_SYNC, ysfWhitening } from '../hamid/ysf.js';
import { ambeFrame } from '../voicekey/ambe.js';
import { sbField } from '../voicekey/call.js';
import { imbeFrame } from '../voicekey/imbe.js';
import { DMR_BASIC } from '../voicekey/keyring.js';
import { basicMask, dmrMiNext, dmrStream, LATE_AT, lateNibbles, maskBits, miNext64, NXDN_AES, NXDN_SCRAMBLE, nxdnScrambleMask, nxdnStream, p25Mask, p25Stream } from '../voicekey/stream.js';
import { dstarVoiceBits } from './vocoder.js';

export type Vocoder = 'imbe' | 'ambe2' | 'dstar' | 'codec2';
/** Encryption of one transmission: the cipher and key of the listener's own key list, and a fresh random start. */
export interface TxCipher { alg: number; kid: number; key: Uint8Array; /** Eight random octets, new for every transmission. */ iv: Uint8Array }
/** Who calls whom. Numbers for P25, DMR and NXDN, callsigns for the amateur modes. */
export interface CallSetup {
  src: number; dst: number; group: boolean;
  /** P25 NAC, DMR color code, NXDN RAN, M17 CAN, Fusion DG-ID. */
  code: number;
  /** The talker's callsign or name, the called one ('' for all), D-STAR's repeaters (RPT1, RPT2, '' for simplex), a short text. */
  call: string; to: string; rpt1: string; rpt2: string; text: string;
  cipher: TxCipher | null;
}
/** A level: ±1 and ±3 (±3 only in the two-level mode), NaN with the carrier off. */
export type Levels = number[];
export interface Framer {
  /** 20 ms vocoder frames a block takes. */
  readonly per: number;
  start(): Levels; voice(frames: ArrayLike<number>[]): Levels; end(): Levels;
}

const LEVEL = [1, 3, -1, -3];
const levels = (bits: ArrayLike<number>): Levels => { const o: Levels = []; for (let i = 0; i + 1 < bits.length; i += 2) o.push(LEVEL[2 * bits[i] + bits[i + 1]]); return o; };
const field = (v: number, n: number) => Array.from({ length: n }, (_, i) => Math.floor(v / 2 ** (n - 1 - i)) & 1);
const bitsOf = (b: ArrayLike<number>, n = 8 * b.length) => Array.from({ length: n }, (_, i) => (b[i >> 3] >> (7 - (i & 7))) & 1);
const hexBits = (h: string) => [...h].flatMap(c => field(parseInt(c, 16), 4));
const xor = (a: ArrayLike<number>, m: ArrayLike<number> | null) => Uint8Array.from({ length: a.length }, (_, i) => a[i] ^ (m ? m[i] : 0));
const pad = (s: string, n: number) => Array.from(s.toUpperCase().slice(0, n).padEnd(n), c => { const v = c.charCodeAt(0); return v >= 32 && v < 127 ? v : 32; });
const need = <T>(v: T | null, what: string): T => { if (v === null) throw new Error(`${what}: this key can't be used`); return v; };

// ------------------------------------------------------------------------------------------------ P25 Phase 1
const EXP = new Uint8Array(126), LOG = new Uint8Array(64);
{ let x = 1; for (let i = 0; i < 63; i++) { EXP[i] = EXP[i + 63] = x; LOG[x] = i; x <<= 1; if (x & 64) x ^= 0x43; } }
const mul = (a: number, b: number) => a && b ? EXP[LOG[a] + LOG[b]] : 0;
/** [data] with [roots] parity symbols of the Reed-Solomon code over GF(64). */
function rs64(data: number[], roots: number): number[] {
  let g = [1]; for (let r = 1; r <= roots; r++) { const n = new Array<number>(g.length + 1).fill(0); g.forEach((c, i) => { n[i] ^= c; n[i + 1] ^= mul(c, EXP[r]); }); g = n; }
  const rem = [...data, ...new Array<number>(roots).fill(0)];
  for (let i = 0; i < data.length; i++) { const c = rem[i]; if (c) g.forEach((x, k) => { rem[i + k] ^= mul(x, c); }); }
  return [...data, ...rem.slice(data.length)];
}
const sixes = (b: ArrayLike<number>) => { const x = bitsOf(b), o: number[] = []; for (let i = 0; i < x.length; i += 6) o.push(x.slice(i, i + 6).reduce((v, y) => 2 * v + y, 0)); return o; };
const HAM = [0x0e, 0x0d, 0x0b, 0x07, 0x03, 0x0c];
const ham10 = (d: number) => { let p = 0; for (let i = 0; i < 6; i++) if (d & (32 >> i)) p ^= HAM[i]; return field((d << 4) | p, 10); };
const lsdWord = (d: number) => { let r = d << 8; for (let i = 15; i >= 8; i--) if (r & (1 << i)) r ^= 0x139 << (i - 8); return field((d << 8) | r, 16); };

export class P25Framer implements Framer {
  readonly per = 9;
  private one = true; private mi: Uint8Array; private ks: Uint8Array | null = null; private lsd: number[]; private at = 0;
  constructor(private readonly c: CallSetup) {
    this.mi = c.cipher ? c.cipher.iv.slice(0, 8) : new Uint8Array(8);
    const n = pad(c.text || c.call, 8); this.lsd = !c.cipher && (c.text || c.call) ? [2, 8, ...n, ...lsdNameCheck(n)] : [0, 0];
  }
  private unit(duid: number, body: ArrayLike<number>): Levels {
    const w = nidWord(this.c.code & 0xfff, duid), info = levels([...hexBits('5575F5FF77FF'), ...field(w.hi, 32), ...field(w.lo, 32), ...Array.from(body)]), o: Levels = [];
    // a status symbol after every 35: "unknown", as a radio talking directly sends
    for (const x of info) { if (o.length % 36 === 35) o.push(-1); o.push(x); }
    while (o.length % 36) o.push(o.length % 36 === 35 ? -1 : 1);
    return o;
  }
  private sync(mi: Uint8Array): number[] { const k = this.c.cipher; return k ? [...mi, 0, k.alg, k.kid >> 8, k.kid & 255] : [...new Array<number>(9).fill(0), 0x80, 0, 0]; }
  start(): Levels {
    const s = this.sync(this.mi), tg = this.c.group ? this.c.dst : 0, hdr = [...s.slice(0, 9), 0, ...s.slice(9), tg >> 8, tg & 255];
    // 40 ms of the outer levels in turn first, for a receiver to settle on
    const lead: Levels = []; for (let i = 0; i < 48; i++) lead.push(3, 3, -3, -3);
    return [...lead, ...this.unit(0, rs64(sixes(hdr), 16).flatMap(h => field(golay24Encode(h), 24).slice(6)))];
  }
  voice(frames: ArrayLike<number>[]): Levels {
    const c = this.c, k = c.cipher, one = this.one;
    if (one && k) this.ks = need(p25Stream(k.alg, k.key, this.mi), 'P25');
    const next = miNext64(this.mi), id = (v: number) => [(v >> 16) & 255, (v >> 8) & 255, v & 255];
    const lc = c.group ? [0, 0, k ? 0x40 : 0, 0, c.dst >> 8, c.dst & 255, ...id(c.src)] : [3, 0, k ? 0x40 : 0, ...id(c.dst), ...id(c.src)];
    const words = one ? rs64(sixes(lc), 12) : rs64(sixes(this.sync(next)), 8), side = words.flatMap(ham10);
    // the last bit of an IMBE frame is a sync bit that alternates
    const v = frames.map((f, i) => { const b = Uint8Array.from(f); b[87] = (i + Number(!one)) & 1; return imbeFrame(xor(b, this.ks && p25Mask(this.ks, i + (one ? 0 : 9)))); });
    const body = [...v[0], ...v[1]]; for (let i = 0; i < 6; i++) body.push(...side.slice(40 * i, 40 * i + 40), ...v[2 + i]);
    for (let i = 0; i < 2; i++) body.push(...lsdWord(this.lsd[this.at++ % this.lsd.length]));
    body.push(...v[8]);
    if (!one) this.mi = next;
    this.one = !one;
    return this.unit(one ? 5 : 10, body);
  }
  end(): Levels { return this.unit(3, new Uint8Array(28)); }
}

// ------------------------------------------------------------------------------------------------ DMR, simplex
const GE = new Uint8Array(512), GL = new Uint8Array(256);
{ let x = 1; for (let i = 0; i < 255; i++) { GE[i] = GE[i + 255] = x; GL[x] = i; x <<= 1; if (x & 256) x ^= 0x11d; } }
const g8 = (a: number, b: number) => a && b ? GE[GL[a] + GL[b]] : 0;
/** A link control's three check octets, Reed-Solomon (12,9), masked by the kind of burst it goes in. */
function rs129(lc: number[], mask: number): number[] {
  const p = [0, 0, 0];
  for (const b of lc) { const d = b ^ p[2]; p[2] = p[1] ^ g8(14, d); p[1] = p[0] ^ g8(56, d); p[0] = g8(64, d); }
  return [p[2] ^ mask, p[1] ^ mask, p[0] ^ mask];
}
const H16 = [...H15113, [0, 2, 5, 6, 8, 9, 10].reduce((m, i) => m | (1 << i), 0)];
/** The 128 bits of a link control spread over voice bursts B to E. */
function embedded(lc: number[]): Uint8Array {
  const d = new Uint8Array(128), b = bitsOf(lc), crc = lc.reduce((s, x) => s + x, 0) % 31; let p = 0;
  for (let r = 0; r < 7; r++) {
    for (let i = 0; i < (r < 2 ? 11 : 10); i++) d[16 * r + i] = b[p++];
    if (r >= 2) d[16 * r + 10] = (crc >> (6 - r)) & 1;
    for (let q = 0; q < 5; q++) for (let i = 0; i < 11; i++) if (H16[q] & (1 << i)) d[16 * r + 11 + q] ^= d[16 * r + i];
  }
  for (let c = 0; c < 16; c++) for (let r = 0; r < 7; r++) d[112 + c] ^= d[16 * r + c];
  const o = new Uint8Array(128); for (let a = 0, k = 0; a < 128; a++) { o[a] = d[k]; k += 16; if (k > 127) k -= 127; } return o;
}
/** The 16 bits that go with each embedded piece: color code, privacy, where in the message the piece is. */
function emb(cc: number, pi: number, lcss: number): number[] {
  let r = ((cc << 3) | (pi << 2) | lcss) << 8; const d = r; for (let i = 14; i >= 8; i--) if (r & (1 << i)) r ^= 0x139 << (i - 8);
  const w = field(d | r, 15); return [...w, w.reduce((a, b) => a ^ b, 0)];
}
/** AMBE+2's silence, for frames nothing was said in. */
export const AMBE_SILENCE = Uint8Array.from(bitsOf([0xf8, 0x01, 0xa9, 0x9f, 0x8c, 0xe0, 0x80], 49));
/** Between a simplex radio's bursts: the other slot and the guard times, 32.5 ms of no carrier. */
const OFF: Levels = new Array<number>(156).fill(NaN);

export class DmrFramer implements Framer {
  readonly per = 3;
  private n = 0; private mi: number; private ks: Uint8Array | null = null; private late: number[] = []; private readonly mask: Uint8Array | null; private readonly pi: number; private readonly lc: number[]; private frag: Uint8Array;
  constructor(private readonly c: CallSetup) {
    const k = c.cipher, id = (v: number) => [(v >> 16) & 255, (v >> 8) & 255, v & 255];
    this.mask = k?.alg === DMR_BASIC ? need(basicMask((k.key[0] << 8) | k.key[1]), 'DMR') : null; this.pi = Number(!!k);
    this.mi = k && !this.mask ? (((k.iv[0] << 24) | (k.iv[1] << 16) | (k.iv[2] << 8) | k.iv[3]) >>> 0) || 1 : 0;
    this.lc = [c.group ? 0 : 3, 0, k ? 0x40 : 0, ...id(c.dst), ...id(c.src)]; this.frag = embedded(this.lc);
  }
  /** One data burst: its type and twelve octets. */
  data(dt: number, bytes: number[]): Levels {
    const p = Array.from(bptcEncode(bytes)), st = field(golay208Encode(((this.c.code & 15) << 4) | dt), 20);
    return [...levels([...p.slice(0, 98), ...st.slice(0, 10), ...hexBits(DMR_SYNC.msData), ...st.slice(10), ...p.slice(98)]), ...OFF];
  }
  start(): Levels {
    const h = this.data(1, [...this.lc, ...rs129(this.lc, 0x96)]), o = [...h, ...h];
    if (this.mi) {
      const k = this.c.cipher!, d = this.c.dst, p = [k.alg, 0x10, k.kid, this.mi >>> 24, (this.mi >>> 16) & 255, (this.mi >>> 8) & 255, this.mi & 255, (d >> 16) & 255, (d >> 8) & 255, d & 255], crc = crcCcitt(p, 10) ^ 0x6969;
      o.push(...this.data(0, [...p, crc >> 8, crc & 255]));
    }
    return o;
  }
  voice(frames: ArrayLike<number>[]): Levels {
    const n = this.n, k = this.c.cipher;
    if (n === 0 && this.mi) { this.ks = need(dmrStream(k!.alg, k!.key, this.mi), 'DMR'); this.mi = dmrMiNext(k!.alg, this.mi); this.late = lateNibbles(this.mi); }
    const v = frames.flatMap((f, i) => {
      const at = 3 * n + i, w = Array.from(ambeFrame(xor(f, this.mask ?? (this.ks && maskBits(this.ks, 56 * at, 49)))));
      if (this.ks) LATE_AT.forEach((p, b) => { w[p] = (this.late[at] >> (3 - b)) & 1; });   // the next indicator, for a radio that joins late
      return w;
    });
    const piece = n < 5 ? Array.from(this.frag.subarray(32 * (n - 1), 32 * n)) : this.mi ? sbField(k!.kid, k!.alg) : new Array<number>(32).fill(0);
    const e = emb(this.c.code & 15, this.pi, [0, 1, 3, 3, 2, 0][n]), mid = n ? [...e.slice(0, 8), ...piece, ...e.slice(8)] : hexBits(DMR_SYNC.msVoice);
    this.n = (n + 1) % 6;
    return [...levels([...v.slice(0, 108), ...mid, ...v.slice(108)]), ...OFF];
  }
  end(): Levels {
    const o: Levels = []; while (this.n) o.push(...this.voice([AMBE_SILENCE, AMBE_SILENCE, AMBE_SILENCE]));
    return [...o, ...this.data(2, [...this.lc, ...rs129(this.lc, 0x99)])];
  }
}

// ------------------------------------------------------------------------------------------------ NXDN
const NX_SCR = nxdnScrambler(182), NX_SYNC = levels(hexBits('CDF59'));
/** The coded channels of NXDN: K = 5 convolutional code, bits left out by [keep], [rows] by [cols] interleaver. */
function nxCode(bits: number[], keep: number[], rows: number, cols: number): number[] {
  const y = Array.from(convEncode([...bits, 0, 0, 0, 0], YSF_K, YSF_G)).filter((_, i) => keep[i % keep.length]), o: number[] = [];
  for (let c = 0; c < cols; c++) for (let r = 0; r < rows; r++) o.push(y[r * cols + c]);
  return o;
}
const nxSacch = (sr: number, m: number[]) => { const b = [...field(sr, 8), ...m]; return nxCode([...b, ...field(nxdnCrc6(b, 26), 6)], [1, 1, 1, 1, 1, 0, 1, 1, 1, 1, 1, 0], 5, 12); };
const nxFacch = (o: number[]) => { const b = bitsOf([...o, ...new Array<number>(10 - o.length).fill(0)]); return nxCode([...b, ...field(nxdnCrc12(b, 80), 12)], [1, 0, 1, 1], 9, 16); };

export class NxdnFramer implements Framer {
  readonly per = 4;
  private at = 0; private base = 0; private iv: Uint8Array | null; private ks: Uint8Array | null = null;
  constructor(private readonly c: CallSetup, private readonly wide: boolean) { this.iv = c.cipher?.alg === NXDN_AES ? c.cipher.iv.slice(0, 8) : null; }
  private msg(type: number): number[] {
    const c = this.c, k = c.cipher;
    return [type, 0, ((c.group ? 1 : 4) << 5) | (this.wide ? 2 : 0), c.src >> 8, c.src & 255, c.dst >> 8, c.dst & 255, type === 1 && k ? (k.alg << 6) | (k.alg === NXDN_SCRAMBLE ? 0 : k.kid & 63) : 0, 0];
  }
  /** A frame: what the LICH says of it (superframe or not, the voice taken by messages or not), the SACCH, 288 bits. */
  private frame(sf: boolean, steal: boolean, sacch: number[], rest: ArrayLike<number>): Levels {
    const l = (2 << 5) | (Number(sf) << 4) | (steal ? 0 : 6), lich = field((l << 1) | (((l >> 6) ^ (l >> 5) ^ (l >> 4) ^ (l >> 3)) & 1), 8).map(b => b ? -3 : 3);
    return [...NX_SYNC, ...[...lich, ...levels([...sacch, ...Array.from(rest)])].map((x, i) => NX_SCR[i] ? -x : x)];
  }
  private alone(a: number[], b: number[]): Levels { return this.frame(false, true, nxSacch(this.c.code & 63, bitsOf([0x10, 0, 0], 18)), [...nxFacch(a), ...nxFacch(b)]); }
  start(): Levels { const v = this.msg(1); return [...levels(hexBits('5F5F5F5775FD')), ...this.alone(v, this.iv ? [3, ...this.iv] : v)]; }
  private sacch(): number[] {
    const m = this.iv && this.base >= 16 ? [3, ...miNext64(this.iv)] : this.msg(1), q = this.at;
    return nxSacch(((3 - q) << 6) | (this.c.code & 63), bitsOf(m).slice(18 * q, 18 * q + 18));
  }
  private step(): void { this.at = (this.at + 1) & 3; this.base += 4; if (this.base === 32) { this.base = 0; if (this.iv) this.iv = miNext64(this.iv); this.ks = null; } }
  voice(frames: ArrayLike<number>[]): Levels {
    const k = this.c.cipher; if (this.iv) this.ks ??= need(nxdnStream(k!.key, this.iv), 'NXDN');
    const v = frames.flatMap((f, i) => Array.from(ambeFrame(xor(f, this.ks ? maskBits(this.ks, 49 * (this.base + i), 49) : k ? nxdnScrambleMask((k.key[0] << 8) | k.key[1], 4 * this.at + i) : null))));
    const o = this.frame(true, false, this.sacch(), v); this.step();
    // at 9600 bit/s the voice fills every other frame, and the call's message the rest
    if (this.wide) { const m = this.msg(1); o.push(...this.frame(true, true, this.sacch(), [...nxFacch(m), ...nxFacch(this.iv ? [3, ...miNext64(this.iv)] : m)])); this.step(); }
    return o;
  }
  end(): Levels { const r = this.msg(8); return this.alone(r, r); }
}

// ------------------------------------------------------------------------------------------------ System Fusion
const WHITE = ysfWhitening(160), WHITE104 = ysfWhitening(104);
/** Coded bits written across [cols] columns of 20 dibits and sent down them. */
const ysfInter = (b: ArrayLike<number>, cols: number) => { const o = new Array<number>(40 * cols); for (let i = 0; i < 20 * cols; i++) { const at = (i % cols) * 20 + Math.floor(i / cols); o[2 * at] = b[2 * i]; o[2 * at + 1] = b[2 * i + 1]; } return o; };
/** A data unit of 20 octets (or 10): whitened, checked, coded. */
function ysfUnit(b: number[]): number[] {
  const w = bitsOf(b).map((x, i) => x ^ WHITE[i]), o = new Uint8Array(b.length); w.forEach((x, i) => { o[i >> 3] |= x << (7 - (i & 7)); });
  return ysfInter(convEncode([...w, ...field(crc16Msb(o, o.length), 16), 0, 0, 0, 0], YSF_K, YSF_G), b.length === 20 ? 9 : 5);
}
export type YsfKind = 'dn' | 'vd1' | 'vw';
export class YsfFramer implements Framer {
  readonly per = 5;
  private n = 0;
  constructor(private readonly c: CallSetup, private readonly kind: YsfKind) {}
  private frame(fi: number, fn: number, ft: number, body: ArrayLike<number>): Levels {
    const dt = { vd1: 0, dn: 2, vw: 3 }[this.kind], w = [(fi << 6) | (2 << 4), (fn << 3) | ft, dt, this.c.code & 127];
    const crc = crc16Msb(w, 4), b = [...w, crc >> 8, crc & 255], g = [(b[0] << 4) | (b[1] >> 4), ((b[1] & 15) << 8) | b[2], (b[3] << 4) | (b[4] >> 4), ((b[4] & 15) << 8) | b[5]];
    return [...Array.from(YSF_SYNC), ...levels(ysfInter(convEncode([...g.flatMap(x => field(golay24Encode(x), 24)), 0, 0, 0, 0], YSF_K, YSF_G), 5)), ...levels(body)];
  }
  private csd(k: number): number[] { return k === 0 ? [...(this.c.to ? pad(this.c.to, 10) : new Array<number>(10).fill(42)), ...pad(this.c.call, 10)] : new Array<number>(20).fill(32); }
  private ends(fi: number): Levels {
    const a = ysfUnit(this.csd(0)), b = ysfUnit(this.csd(1)), o: number[] = []; for (let j = 0; j < 5; j++) o.push(...a.slice(72 * j, 72 * j + 72), ...b.slice(72 * j, 72 * j + 72));
    return this.frame(fi, 0, this.kind === 'dn' ? 5 : this.kind === 'vd1' ? 2 : 0, o);
  }
  start(): Levels { return this.ends(0); }
  voice(frames: ArrayLike<number>[]): Levels {
    if (this.kind === 'vw') return this.frame(1, 0, 0, frames.flatMap(f => Array.from(imbeFrame(f))));
    const dn = this.kind === 'dn', cycle = dn ? 6 : 3, fn = this.n++ % cycle, u = ysfUnit(dn ? this.csd(fn >> 1).slice(fn & 1 ? 10 : 0).slice(0, 10) : this.csd(fn)), o: number[] = [];
    frames.forEach((f, j) => {
      if (!dn) { o.push(...u.slice(72 * j, 72 * j + 72), ...ambeFrame(f)); return; }
      // the 27 bits that matter most three times each, whitened, 26 by 4
      const s: number[] = []; for (let i = 0; i < 49; i++) for (let k = 0; k < (i < 27 ? 3 : 1); k++) s.push(f[i]); s.push(0);
      o.push(...u.slice(40 * j, 40 * j + 40)); for (let k = 0; k < 104; k++) { const at = 26 * (k % 4) + (k >> 2); o.push(s[at] ^ WHITE104[at]); }
    });
    return this.frame(1, fn, cycle - 1, o);
  }
  end(): Levels { return this.ends(2); }
}

// ------------------------------------------------------------------------------------------------ M17
const M17_EOT = 0x555d;
const m17Payload = (b: ArrayLike<number>) => { const o = new Array<number>(368); for (let i = 0; i < 368; i++) o[m17Interleave(i)] = b[i]; return levels(o.map((x, i) => x ^ ((M17_RANDOMIZER[i >> 3] >> (7 - (i & 7))) & 1))); };
const punct = (b: ArrayLike<number>, p: number[]) => Array.from(b).filter((_, i) => p[i % p.length]);
export class M17Framer implements Framer {
  readonly per = 2;
  private n = 0; private readonly lsf: Uint8Array; private held: Levels = []; private last: ArrayLike<number>[] = [];
  constructor(c: CallSetup) {
    const b = new Uint8Array(30), addr = (v: number, at: number) => { for (let i = 5; i >= 0; i--) { b[at + i] = v % 256; v = Math.floor(v / 256); } };
    addr(c.to && c.to !== '@ALL' ? m17Encode(c.to) : 0xffffffffffff, 0); addr(m17Encode(c.call), 6);
    const type = 1 | (2 << 1) | ((c.code & 15) << 7); b[12] = type >> 8; b[13] = type & 255;
    // the text goes in the first block of the message field: 13 characters
    if (c.text) { b[14] = 0x11; Array.from(c.text.slice(0, 13).padEnd(13)).forEach((x, i) => { b[15 + i] = x.charCodeAt(0) & 127; }); }
    const crc = m17Crc(b, 28); b[28] = crc >> 8; b[29] = crc & 255; this.lsf = b;
  }
  start(): Levels {
    const pre: Levels = []; for (let i = 0; i < 96; i++) pre.push(3, -3);
    return [...pre, ...syncSymbols(M17_SYNC_LSF), ...m17Payload(punct(convEncode([...bitsOf(this.lsf), 0, 0, 0, 0], YSF_K, YSF_G), M17_P1))];
  }
  private stream(v: ArrayLike<number>[], last: boolean): Levels {
    const k = this.n % 6, l = [...this.lsf.subarray(5 * k, 5 * k + 5), k << 5], g = [(l[0] << 4) | (l[1] >> 4), ((l[1] & 15) << 8) | l[2], (l[3] << 4) | (l[4] >> 4), ((l[4] & 15) << 8) | l[5]];
    const fn = (this.n & 0x7fff) | (last ? 0x8000 : 0); this.n++;
    return [...syncSymbols(M17_SYNC_STREAM), ...m17Payload([...g.flatMap(x => field(golay24Encode(x), 24)), ...punct(convEncode([...field(fn, 16), ...bitsOf(v[0]), ...bitsOf(v[1]), 0, 0, 0, 0], YSF_K, YSF_G), M17_P2)])];
  }
  // a frame is held back so that the last one can say it is
  voice(frames: ArrayLike<number>[]): Levels { this.held = this.last.length ? this.stream(this.last, false) : []; this.last = frames; return this.held; }
  end(): Levels { const o = this.last.length ? this.stream(this.last, true) : []; this.last = []; for (let i = 0; i < 24; i++) o.push(...syncSymbols(M17_EOT)); return o; }
}

// ------------------------------------------------------------------------------------------------ D-STAR
const DS_SCR = [0x70, 0x4f, 0x93];
export class DstarFramer implements Framer {
  readonly per = 1;
  private n = 0; private readonly hdr: Uint8Array; private readonly slow: number[] = [];
  constructor(c: CallSetup) {
    const rpt = (s: string) => s ? pad(s, 8) : pad('DIRECT', 8), b = [c.rpt1 ? 0x40 : 0, 0, 0, ...rpt(c.rpt2), ...rpt(c.rpt1), ...pad(c.to || 'CQCQCQ', 8), ...pad(c.call, 8), ...pad('', 4)];
    const crc = crc16Lsb(b, 39); this.hdr = Uint8Array.from([...b, crc & 255, crc >> 8]);
    // one superframe with the text, the next with the header again for a radio that missed it
    const t = Array.from(c.text.slice(0, 20).padEnd(20), x => { const v = x.charCodeAt(0); return v >= 32 && v < 127 ? v : 32; });
    for (let i = 0; i < 10; i++) this.slow.push(...(i < 4 && c.text ? [0x40 | i, ...t.slice(5 * i, 5 * i + 5)] : [0x66, 0x66, 0x66, 0x66, 0x66, 0x66]));
    for (let i = 0; i < 10; i++) { const d = Array.from(this.hdr.subarray(5 * i, 5 * i + 5)); this.slow.push(...(d.length ? [0x50 | d.length, ...d, ...new Array<number>(5 - d.length).fill(0x66)] : [0x66, 0x66, 0x66, 0x66, 0x66, 0x66])); }
  }
  private static two(b: ArrayLike<number>): Levels { return Array.from(b, x => x ? -3 : 3); }
  start(): Levels {
    const bits: number[] = []; for (const v of this.hdr) for (let i = 0; i < 8; i++) bits.push((v >> i) & 1);
    const coded = convEncode([...bits, 0, 0], DSTAR_K, DSTAR_G), pn = dstarPn(660);
    return DstarFramer.two([...new Array<number>(128).fill(0).map((_, i) => 1 - (i & 1)), ...[...DSTAR_FS].map(Number), ...Array.from({ length: 660 }, (_, k) => coded[DSTAR_INTERLEAVE[k]] ^ pn[k])]);
  }
  voice(frames: ArrayLike<number>[]): Levels {
    const q = this.n % 21, sf = Math.floor(this.n / 21) % 2; this.n++;
    const data = q ? [0, 1, 2].flatMap(i => { const v = this.slow[60 * sf + 3 * (q - 1) + i] ^ DS_SCR[i]; return Array.from({ length: 8 }, (_, k) => (v >> k) & 1); }) : [...DSTAR_DSYNC].map(Number);
    return DstarFramer.two([...dstarVoiceBits(frames[0]), ...data]);
  }
  /** The end pattern stands where the last frame's data would. */
  end(): Levels { return DstarFramer.two([...new Array<number>(32).fill(0).map((_, i) => 1 - (i & 1)), ...[...DSTAR_END].map(Number), 0]); }
}
