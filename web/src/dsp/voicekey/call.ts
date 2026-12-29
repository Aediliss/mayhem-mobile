/**
 * FORK: what one call's cipher remembers. A keystream is a superframe long and starts from an indicator the radio sends
 * ahead of it; these keep count of where in it the next voice frame sits, take the next indicator when it was heard and
 * work it out when it was not, and say in a few words why a call stays silent.
 *
 * A frame gets a mask to lift off its vocoder bits, null when it must not be played (encrypted, and no way to open it
 * now), or undefined when nothing says it is encrypted. Behavior follows OP25 (GPL-3.0-or-later) and Open25-DM32
 * (core/p25/p25_call.c, core/dmr/call/dmr_call.c, core/nxdn/nxdn_call.c, GPL-3.0-or-later, lyra XE1POC).
 */
import { ambeBits } from './ambe.js';
import { basicMask, DMR_KEY_LEN, dmrMiNext, dmrStream, LATE_AT, lateMi, maskBits, miNext64, NXDN_AES, NXDN_SCRAMBLE, nxdnScrambleMask, nxdnStream, P25_KEY_LEN, p25Mask, p25Stream, p2Mask } from './stream.js';
import { DMR_ANYTONE, DMR_BASIC } from './keyring.js';

export type Mask = Uint8Array | null | undefined;
export type FindKey = (alg: number, kid: number) => Uint8Array | null;
const WAIT = 'waiting for its next key sync';
const HEX = (s: string) => Uint8Array.from(s.match(/../g) ?? [], x => parseInt(x, 16));
/** Voice frames and the mask each needs, kept beside the frame while a call's frames wait. */
export const maskOf = new WeakMap<Uint8Array, Uint8Array>();

const P25_NAMES: Record<number, string> = { 0x81: 'DES', 0x83: '3DES', 0x84: 'AES-256', 0x85: 'AES-128', 0x88: 'AES-CBC', 0x89: 'AES-128', 0x9f: 'DES-XL', 0xaa: 'ADP' };
/** P25: the state both phases share. */
class P25Base {
  protected alg = -1; protected kid = -1;
  private mi: Uint8Array | null = null; private next: Uint8Array | null = null; protected ks: Uint8Array | null = null;
  why = '';
  constructor(protected readonly find: FindKey) {}
  /** Encrypted, with a cipher and a key for it. */
  get open(): boolean { return this.alg >= 0 && this.alg !== 0x80 && !!P25_KEY_LEN[this.alg] && !!this.find(this.alg, this.kid); }
  /** An encryption sync. [now]: it is for the superframe about to start (a header, a push to talk), else for the one after this. */
  sync(alg: number, kid: number, mi: string, now: boolean): void {
    if (now || alg !== this.alg || kid !== this.kid) { this.ks = null; this.mi = null; }
    this.alg = alg; this.kid = kid;
    const m = HEX(mi).subarray(0, 8); this.next = m.length === 8 && m.some(Boolean) ? m : null;
    this.say();
  }
  private say(): void {
    this.why = this.alg < 0 || this.alg === 0x80 ? '' : !P25_KEY_LEN[this.alg] ? `${P25_NAMES[this.alg] ?? `algorithm ${this.alg.toString(16).toUpperCase().padStart(2, '0')}`} can't be opened here`
      : !this.open ? `no ${P25_NAMES[this.alg]} key with ID ${this.kid.toString(16).toUpperCase()}` : this.ks || this.next ? '' : WAIT;
  }
  /** A superframe starts: on the indicator heard for it, else the last one stepped on. */
  protected turn(): void {
    this.mi = this.next ?? (this.mi ? miNext64(this.mi) : null); this.next = null;
    const key = this.mi && this.alg !== 0x80 ? this.find(this.alg, this.kid) : null;
    this.ks = key ? p25Stream(this.alg, key, this.mi!) : null;
    this.say();
  }
  /** The mask for frame [f], or why there is none. */
  protected at(f: number, make: (ks: Uint8Array, f: number) => Uint8Array): Mask {
    if (this.alg < 0 || this.alg === 0x80) return undefined;
    if (this.ks && f < 18) return make(this.ks, f);
    if (this.open) this.why = WAIT;
    return null;
  }
  reset(): void { this.alg = this.kid = -1; this.mi = this.next = this.ks = null; this.why = ''; }
}
/** Phase 1: LDU1 then LDU2, nine frames each; the LDU2 carries the next superframe's indicator. */
export class P25Cipher extends P25Base {
  private last = 0; private f = 0;
  /** An LDU starts. */
  ldu(duid: number): void {
    if (duid === 0x5 || this.last === 0xa) this.turn();     // two LDU2 in a row: an LDU1 went missing between them
    this.last = duid; this.f = duid === 0x5 ? 0 : 9;
  }
  frame(): Mask { return this.at(this.f++, p25Mask); }
  override reset(): void { super.reset(); this.last = 0; }
}
/** Phase 2: four bursts of four half rate frames and one of two, wherever in the TDMA superframe they start. */
export class P25HalfCipher extends P25Base {
  private first = -1; private b = 9; private f = 0;
  override sync(alg: number, kid: number, mi: string, now: boolean): void { super.sync(alg, kid, mi, now); if (now) { this.first = -1; this.b = 9; } }
  /** A voice burst in the channel's place [pos] (0 to 4) of the TDMA superframe; [four]: four frames, else the two that end it. */
  burst(pos: number, four: boolean): void {
    if (!four) this.first = (pos + 1) % 5; else if (this.first < 0) this.first = pos;
    const b = (pos - this.first + 5) % 5;
    if (b <= this.b) this.turn();
    this.b = b; this.f = 4 * b;
  }
  frame(): Mask { return this.at(this.f++, p2Mask); }
  override reset(): void { super.reset(); this.first = -1; this.b = 9; }
}

// ------------------------------------------------------------------------------------------------ DMR
const DMR_NAMES: Record<number, string> = { 0x21: 'ARC4', 0x22: 'DES', 0x24: 'AES-128', 0x25: 'AES-256' };
const MAKERS: Record<number, string> = { 0x68: 'Hytera', 0x08: 'Hytera', 0x0a: 'Kirisun' };
const PAR = [0b11110101100, 0b01111010110, 0b00111101011, 0b11101011001];   // Hamming (15,11,3), TS 102 361-1 B.3.4
const row16 = (info: number) => { let r = info << 4; for (let i = 0; i < 4; i++) { let x = info & PAR[i]; let p = 0; while (x) { p ^= x & 1; x >>= 1; } r |= p << (3 - i); } let p = 0; for (let x = r; x; x >>= 1) p ^= x & 1; return (r << 1) | p; };
/** The 32 bits in the middle of voice burst F: the key ID and the algorithm's low three bits, sent twice (B.2.2.2). */
export function sbField(kid: number, alg: number): number[] {
  const r = row16((kid << 3) | (alg & 7)), o = new Array<number>(32); for (let i = 0; i < 32; i++) o[(i * 17) % 32] = (r >> (15 - (i >> 1))) & 1; return o;
}
/** Read back; null when it is a reverse channel command (its second copy is inverted), an empty fragment or damage. */
export function sbInfo(f: ArrayLike<number>): { kid: number; alg: number } | null {
  let a = 0, b = 0; for (let i = 0; i < 32; i++) { const v = f[(i * 17) % 32]; if (i & 1) b |= v << (15 - (i >> 1)); else a |= v << (15 - (i >> 1)); }
  const dist = (x: number, y: number) => { let n = 0; for (let v = x ^ y; v; v &= v - 1) n++; return n; };
  for (const w of [a, b]) {
    const fixed = w === row16(w >> 5) ? w : Array.from({ length: 16 }, (_, i) => w ^ (1 << i)).find(x => x === row16(x >> 5));
    if (fixed !== undefined && dist(fixed, a) + dist(fixed, b) <= 3) { const i = fixed >> 5; return i >> 3 ? { kid: i >> 3, alg: i & 7 } : null; }
  }
  return null;
}
const SILENCE = [0xf8, 0x01, 0xa9, 0x9f, 0x8c, 0xe0, 0x80];

/** DMR in the Motorola layout: a privacy header before the voice, or the same facts read out of the voice itself. */
export class DmrCipher {
  private alg = -1; private kid = -1; private mi = 0; private next = 0; private now = false; private ks: Uint8Array | null = null;
  private n = 9; private readonly nib: number[] = []; private maker = -1;
  private priv = false; private basic = false; private plain = 0;
  why = '';
  constructor(private readonly find: FindKey) {}
  reset(): void { this.alg = this.kid = this.maker = -1; this.mi = this.next = 0; this.now = this.priv = this.basic = false; this.ks = null; this.n = 9; this.nib.length = 0; this.plain = 0; this.why = ''; }
  get open(): boolean { return this.basic || (this.alg >= 0 && this.maker < 0 && !!this.find(this.alg, this.kid) && !!(this.ks || this.next)); }
  /** The cipher and key ID of a call that is open, for the call's row. */
  get name(): string { return this.basic ? (this.find(DMR_BASIC, 0) ? 'basic privacy' : 'Anytone basic') : this.alg >= 0 ? `${DMR_NAMES[this.alg] ?? ''} · KEY ${this.kid}` : ''; }
  /** The call's link control or a voice burst marks it private. [head]: this is the call's own header, so a privacy header would follow at once. */
  private(on: boolean, head = false): void {
    if (!on) return;
    this.priv = true;
    if (head && this.alg < 0 && this.maker < 0) this.basic = this.basicKey();
    this.say();
  }
  private basicKey(): boolean { return !!this.find(DMR_BASIC, 0) || !!this.find(DMR_ANYTONE, 0); }
  /** A privacy header. */
  header(alg: number, fid: number, kid: number, mi: number): void {
    this.basic = false; this.priv = true;
    if (fid !== 0x10) { this.maker = fid; this.ks = null; this.say(); return; }
    this.maker = -1; this.alg = DMR_NAMES[alg | 0x20] ? alg | 0x20 : alg; this.kid = kid; this.mi = 0; this.ks = null; this.next = mi >>> 0; this.now = true;
    this.say();
  }
  private say(): void {
    const n = DMR_NAMES[this.alg] ?? `algorithm ${Math.max(0, this.alg).toString(16).toUpperCase().padStart(2, '0')}`;
    this.why = !this.priv || this.basic ? '' : this.maker >= 0 ? `${MAKERS[this.maker] ?? `maker ${this.maker.toString(16).toUpperCase()}`}'s own encryption can't be opened here`
      : this.alg < 0 ? 'its privacy header was missed' : !DMR_KEY_LEN[this.alg] ? `${n} can't be opened here` : !this.find(this.alg, this.kid) ? `no ${n} key with ID ${this.kid}` : this.ks || this.next ? '' : WAIT;
  }
  /** Voice burst [n] (0 to 5 for A to F): its three frames of 72 bits as sent, and burst F's embedded 32 bits. */
  burst(n: number, fr: ArrayLike<number>[], emb: ArrayLike<number> | null = null): Mask[] | undefined {
    const wrapped = n <= this.n;
    if (wrapped || this.now) {
      if (this.next) this.mi = this.next; else if (this.mi) this.mi = dmrMiNext(this.alg, this.mi);
      this.next = 0; this.now = false;
      const key = this.mi ? this.find(this.alg, this.kid) : null; this.ks = key ? dmrStream(this.alg, key, this.mi) : null;
    }
    if (n === 0 || wrapped) this.nib.length = 0;
    this.n = n;
    const out = !this.priv ? undefined : fr.map((b, i) => this.basic ? this.basicAt(b, 3 * n + i) : this.ks ? maskBits(this.ks, 56 * (3 * n + i), 49) : null);
    if (this.nib.length === 3 * n) for (const b of fr) this.nib.push(LATE_AT.reduce((v, at) => (v << 1) | b[at], 0));
    if (n === 5 && this.priv) this.late(emb);
    if (this.priv) this.say();
    return out;
  }
  /** The end of a superframe: what its voice bits and burst F say of the next one. */
  private late(emb: ArrayLike<number> | null): void {
    const sb = emb && this.alg < 0 ? sbInfo(emb) : null, mi = this.nib.length === 18 ? lateMi(this.nib) : null;
    if (sb && DMR_NAMES[0x20 | sb.alg]) { this.alg = 0x20 | sb.alg; this.kid = sb.kid; this.basic = false; }
    if (mi !== null && this.alg >= 0 && this.maker < 0 && DMR_KEY_LEN[this.alg]) this.next = mi;
    // basic privacy sends nothing of itself: a whole superframe that names no other cipher, and a key typed for it
    if (this.alg < 0 && this.maker < 0 && this.nib.length === 18 && mi === null && ++this.plain >= 1) this.basic = this.basicKey();
  }
  private basicAt(raw: ArrayLike<number>, f: number): Mask {
    const m = this.find(DMR_BASIC, 0); if (m) return basicMask((m[0] << 8) | m[1]);
    const a = this.find(DMR_ANYTONE, 0), v = a && ambeBits(raw); if (!a || !v) return null;
    // Anytone leaves silence, and a frame with its middle bits zero, as they are
    if (v.every((x, i) => x === ((SILENCE[i >> 3] >> (7 - (i & 7))) & 1)) || v.subarray(24, 44).every(x => !x)) return new Uint8Array(49);
    const k = (~a[0] & 0xf0) << 8 | ((a[0] + 8) & 15) << 8 | (~a[1] & 0xf0) | ((a[1] + 8) & 15);
    return Uint8Array.from({ length: 49 }, (_, i) => (k >> (15 - ((49 * f + i) & 15))) & 1);
  }
}

// ------------------------------------------------------------------------------------------------ NXDN
/** NXDN half rate voice: the scrambler by its place in a SACCH superframe, AES by sessions of two of them. */
export class NxdnCipher {
  private type = -1; private kid = 0; private cur: Uint8Array | null = null; private next: Uint8Array | null = null; private syncNext = false;
  /** Frames into the session, -1 while that is not known. */
  private at = -1; private ks: Uint8Array | null = null; private part = -1;
  why = '';
  constructor(private readonly find: FindKey) {}
  reset(): void { this.type = -1; this.cur = this.next = this.ks = null; this.syncNext = false; this.at = this.part = -1; this.why = ''; }
  get open(): boolean { return (this.type === NXDN_SCRAMBLE || this.type === NXDN_AES) && !!this.find(this.type, this.kid); }
  get name(): string { return this.type === NXDN_AES ? `AES-256 · KEY ${this.kid}` : 'scrambler'; }
  /** The call's cipher type and key ID. */
  vcall(type: number, kid: number): void {
    if (type !== this.type || kid !== this.kid) { this.reset(); this.type = type; this.kid = kid; }
    this.say();
  }
  private say(): void {
    this.why = this.type <= 0 ? '' : this.type === 2 ? 'DES can\'t be opened here' : !this.open ? (this.type === NXDN_AES ? `no AES-256 key with ID ${this.kid}` : 'no NXDN scrambler key') : this.type === NXDN_AES && !this.cur && !this.next ? WAIT : '';
  }
  /** An initial vector: the first session's in the call's header; after it the next session's, whose place only a SACCH shows. */
  iv(v: ArrayLike<number>, from: 'head' | 'sacch' | 'facch'): void {
    const iv = Uint8Array.from({ length: 8 }, (_, i) => v[i]); if (!iv.some(Boolean)) return;
    if (from === 'head') { this.start(iv); this.next = null; this.syncNext = false; }
    else if (this.at >= 0 || from === 'sacch') { this.next = iv; this.syncNext = from === 'sacch'; }
    this.say();
  }
  private start(iv: Uint8Array): void { this.cur = iv; this.at = 0; const key = this.type === NXDN_AES ? this.find(NXDN_AES, this.kid) : null; this.ks = key ? nxdnStream(key, iv) : null; }
  /** A voice frame, [part] (0 to 3) its place in the SACCH superframe or -1 when that was not read: the masks of its four half rate frames. */
  frame(part: number): Mask[] | undefined {
    if (this.type <= 0) return undefined;
    const none = [null, null, null, null];
    if (this.type === NXDN_SCRAMBLE) {
      const p = part >= 0 ? part : this.part >= 0 ? (this.part + 1) & 3 : -1; this.part = part;
      const k = this.find(NXDN_SCRAMBLE, 0); if (!k || p < 0) return none;
      return [0, 1, 2, 3].map(v => nxdnScrambleMask((k[0] << 8) | k[1], 4 * p + v));
    }
    // frames that never came: the SACCH's place says how many
    if (this.at >= 0 && part >= 0) for (let miss = (part - this.at) & 3; miss > 0; miss--) this.step();
    const a = this.at, ks = this.ks, out = ks && a >= 0 ? [0, 1, 2, 3].map(v => maskBits(ks, 49 * (4 * a + v), 49)) : none;
    this.step();
    this.say(); if (this.open && !ks) this.why = WAIT;
    return out;
  }
  /** One frame on; after the eighth, or the one a SACCH closed, the next session. */
  private step(): void {
    if (this.at >= 0) this.at++;
    if (this.at !== 8 && !(this.syncNext && this.next)) return;
    const iv = this.next ?? (this.cur ? miNext64(this.cur) : null); this.next = null; this.syncNext = false;
    if (iv) this.start(iv);
  }
}
