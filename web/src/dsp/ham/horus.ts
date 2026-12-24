/**
 * FORK: Horus Binary (amateur high-altitude balloon telemetry, v1, v2 and v3) on the HAM receiver's USB audio, receive only.
 * Layer 2 after horusdemodlib's horus_l2.c (David Rowe; LGPL-2.1) and golay23.c, packet layouts after its decoder.py:
 *  - the unique word "$$", then the payload bytes, then the (23,12) Golay parity of each 12 payload bits (11 bits each,
 *    MSB first; a last, partial group too, as horus_l2_encode_tx_packet makes it), all after the unique word interleaved
 *    (bit i to bit b·i mod n, bits LSB first in each byte; b = 337 for v1's 43 bytes, 389 for v2's 63) and scrambled
 *    (the 16-bit DVB additive scrambler from 0x4a80, again LSB first);
 *  - v1: 22 bytes <BH3sffHBBbBH (payload ID, counter, hh mm ss, lat, lon, alt, speed, sats, temperature, battery,
 *    CRC-16); v2: 32 bytes <HH3sffHBBbB9sH (a 16-bit ID and 9 custom bytes); CRC-16 CCITT from 0xFFFF, little-endian.
 *  - v3: 32, 48, 64, 96 or 128 bytes, the CRC-16 first, then the fields the tracker chose (horus-v3.ts).
 * The full Golay words are corrected (up to 3 errors each); the bits of the last, partial word are taken as sent (the
 * code is systematic), and the CRC decides. Modem (written here): 4FSK at 100 baud (the usual 270 Hz spacing, but any):
 * audio at 8 kHz; the four tones found as the strongest peaks of the last 4 s of spectrum (evenly spaced, as 4FSK's
 * are); one-symbol DFTs at them; ten
 * symbol phases demodulated side by side (2 bits a symbol, the lowest tone 00), each searched for the unique word.
 */
import { fft } from '../../fft.js';
import { ftxShared } from './ft8.js';
import type { DigitalDecoder } from './digital.js';
import { parseV3, v3Text, V3_SIZES, type HorusV3 } from './horus-v3.js';

const FS = 8000, BAUD = 100, SPS = FS / BAUD, PHASES = 10;

// ---- Golay (23,12) as golay23.c: the polynomial bit-reversed (0xC75), message in the top 12 bits ------------------------
export function golaySyndrome(c: number): number { for (let x = 11; x >= 0; x--) if (c & ((1 << 11) << x)) c ^= 0xC75 << x; return c; }
const GOLAY_DEC = (() => {
  const t = new Int32Array(2048); t.fill(-1); t[0] = 0;
  const put = (d: number) => { const s = golaySyndrome(d); if (t[s] < 0) t[s] = d; };
  for (let x = 0; x < 23; x++) put(1 << x);
  for (let x = 0; x < 22; x++) for (let y = x + 1; y < 23; y++) put((1 << x) | (1 << y));
  for (let x = 0; x < 21; x++) for (let y = x + 1; y < 22; y++) for (let z = y + 1; z < 23; z++) put((1 << x) | (1 << y) | (1 << z));
  return t;
})();
/** A 23-bit word → its 12 data bits (corrected). */
export function golayDecode23(c: number): number { const e = GOLAY_DEC[golaySyndrome(c)]; return ((c ^ (e < 0 ? 0 : e)) >>> 11) & 0xFFF; }

// ---- interleaver, scrambler (horus_l2.c) ------------------------------------------------------------------------------
const isPrime = (x: number) => { for (let i = 2; i < x; i++) if (x % i === 0) return false; return true; };
function interleaverB(nbytes: number): number { if (nbytes === 43) return 337; if (nbytes === 63) return 389; let b = Math.floor(nbytes * 8 / 1.62) + 1; while (!isPrime(b)) b++; return b; }
export function interleave(a: Uint8Array, dir: 0 | 1): Uint8Array {
  const nbits = a.length * 8, b = interleaverB(a.length), out = new Uint8Array(a.length);
  for (let n = 0; n < nbits; n++) {
    let i = n, j = (b * i) % nbits; if (dir) { const t = j; j = i; i = t; }
    out[j >> 3] |= ((a[i >> 3] >> (i & 7)) & 1) << (j & 7);
  }
  return out;
}
export function scramble(a: Uint8Array): Uint8Array {
  const out = a.slice(); let s = 0x4a80;
  for (let i = 0; i < a.length * 8; i++) { const o = ((s & 2) >> 1) ^ (s & 1); out[i >> 3] ^= o << (i & 7); s >>= 1; s |= o << 14; }
  return out;
}
export function crc16(d: ArrayLike<number>, n = d.length): number {
  let crc = 0xFFFF;
  for (let i = 0; i < n; i++) { let x = ((crc >> 8) ^ d[i]) & 0xFF; x ^= x >> 4; crc = ((crc << 8) ^ (x << 12) ^ (x << 5) ^ x) & 0xFFFF; }
  return crc;
}
const txBytes = (n: number) => { const bits = n * 8, words = Math.ceil(bits / 12); return Math.ceil((16 + bits + words * 11) / 8); };

/** horus_l2_encode_tx_packet with the interleaver and scrambler (tests, and the format's definition here). */
export function horusEncode(payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(txBytes(payload.length)); out[0] = 0x24; out[1] = 0x24; out.set(payload, 2);
  let p = 2 + payload.length, ing = 0, ning = 0, pb = 0, npb = 0;
  const parity = (g: number) => { for (let i = 0; i < 11; i++) { pb |= (g >> (10 - i)) & 1; npb++; if (npb % 8) pb <<= 1; else { out[p++] = pb & 0xFF; pb = 0; } } };
  for (let k = 0; k < payload.length * 8; k++) {
    ing |= (payload[k >> 3] >> (7 - (k & 7))) & 1; ning++;
    if (ning % 12) ing <<= 1; else { parity(golaySyndrome(ing << 11)); ing = 0; }
  }
  if (ning % 12) { ing >>= 1; parity(golaySyndrome(ing << 12)); }
  if (npb % 8) { pb <<= 7 - (npb % 8); out[p++] = pb & 0xFF; }
  const body = scramble(interleave(out.subarray(2), 0)); out.set(body, 2);
  return out;
}
/** The bytes after the unique word → the payload of [n] bytes if its CRC holds, else null. v3's CRC is at the front. */
export function horusDecode(after: Uint8Array, n: number, v3 = false): Uint8Array | null {
  const p = horusLayer2(after, n), crc = v3 ? crc16(p.subarray(2)) : crc16(p, n - 2), at = v3 ? 0 : n - 2;
  return crc === (p[at] | (p[at + 1] << 8)) ? p : null;
}
function horusLayer2(after: Uint8Array, n: number): Uint8Array {
  const d = interleave(scramble(after), 1), payload = d.slice(0, n), bit = (i: number) => (d[n + (i >> 3)] >> (7 - (i & 7))) & 1;
  const words = Math.floor(n * 8 / 12);
  for (let w = 0; w < words; w++) {
    let data = 0; for (let k = 0; k < 12; k++) data = (data << 1) | ((payload[(w * 12 + k) >> 3] >> (7 - ((w * 12 + k) & 7))) & 1);
    let par = 0; for (let k = 0; k < 11; k++) par = (par << 1) | bit(w * 11 + k);
    const fixed = golayDecode23((data << 11) | par);
    for (let k = 0; k < 12; k++) { const i = w * 12 + k, m = 0x80 >> (i & 7); if ((fixed >> (11 - k)) & 1) payload[i >> 3] |= m; else payload[i >> 3] &= ~m; }
  }
  return payload;
}

export interface HorusPacket { hex?: string; /** v3: the tracker's callsign and the rest (the numbers beside it are 0 where it sent none). */ v3?: HorusV3; version: 1 | 2 | 3; id: number; counter: number; time: string; lat: number; lon: number; alt: number; speed: number; sats: number; temp: number; batt: number }
export function horusParse(p: Uint8Array): HorusPacket {
  const v = new DataView(p.buffer, p.byteOffset, p.byteLength), v2 = p.length === 32, o = v2 ? 1 : 0;
  const two = (x: number) => String(x).padStart(2, '0');
  return { version: v2 ? 2 : 1, id: v2 ? v.getUint16(0, true) : p[0], counter: v.getUint16(1 + o, true), time: `${two(p[3 + o])}:${two(p[4 + o])}:${two(p[5 + o])}`,
    lat: Math.round(v.getFloat32(6 + o, true) * 1e5) / 1e5, lon: Math.round(v.getFloat32(10 + o, true) * 1e5) / 1e5, alt: v.getUint16(14 + o, true), speed: p[16 + o], sats: p[17 + o], temp: v.getInt8(18 + o), batt: p[19 + o] };
}
export function horusPack(h: Omit<HorusPacket, 'time'> & { hh: number; mm: number; ss: number }): Uint8Array {
  const v2 = h.version === 2, p = new Uint8Array(v2 ? 32 : 22), v = new DataView(p.buffer), o = v2 ? 1 : 0;
  if (v2) v.setUint16(0, h.id, true); else p[0] = h.id;
  v.setUint16(1 + o, h.counter, true); p[3 + o] = h.hh; p[4 + o] = h.mm; p[5 + o] = h.ss;
  v.setFloat32(6 + o, h.lat, true); v.setFloat32(10 + o, h.lon, true); v.setUint16(14 + o, h.alt, true);
  p[16 + o] = h.speed; p[17 + o] = h.sats; v.setInt8(18 + o, h.temp); p[19 + o] = h.batt;
  v.setUint16(p.length - 2, crc16(p, p.length - 2), true);
  return p;
}

// ---- the modem ----------------------------------------------------------------------------------------------------------
/** The lengths a packet can have: the bytes after the unique word, and the payload in them. */
const TRIES = [22, ...V3_SIZES].map(size => ({ size, after: txBytes(size) - 2, bits: (txBytes(size) - 2) * 8 }));
/** One symbol phase: its last 16 bits, and a collector for every unique word heard (a false match in the preamble must
 *  not hide the real one that follows). */
class PhaseStream { reg = 0; open: { bits: number[]; tried: number }[] = []; }

export class HorusDecoder implements DigitalDecoder {
  readonly name = 'HORUS';
  confidence = 0;
  onText: (t: string, meta?: string) => void = () => {};
  onPacket: (h: HorusPacket) => void = () => {};
  private readonly rs = new ftxShared.SincResampler(48_000, FS, 32);
  private readonly hist = new Float32Array(FS * 4); private hp = 0; private n = 0;
  tones: number[] = []; private misses = 0;
  private readonly ring = new Float32Array(SPS); private ri = 0;
  private streams: PhaseStream[] = []; private recent: string[] = []; private readonly names = new Map<string, string[]>();   // v3 trackers name their sensors only now and then
  constructor() { this.reset(); }
  reset(): void { this.rs.reset(); this.n = 0; this.tones = []; this.streams = Array.from({ length: PHASES }, () => new PhaseStream()); this.confidence = 0; }

  push(a: Float32Array, n: number): void {
    this.rs.process(a, n, v => {
      this.hist[this.hp] = v; this.hp = (this.hp + 1) % this.hist.length; this.ring[this.ri] = v; this.ri = (this.ri + 1) % SPS;
      if (++this.n % (FS / 2) === 0) { const had = this.tones.length === 4; this.findTones(); if (!had && this.tones.length === 4) this.replay(); }
      if (this.tones.length === 4 && this.n % (SPS / PHASES) === 0) this.symbol((this.n / (SPS / PHASES)) % PHASES);
    });
    this.confidence = Math.max(0, this.confidence - n / 48_000 / 60);
  }

  /** The four tones: the strongest peaks of the last 4 s of spectrum (300-3500 Hz), at least 80 Hz apart. */
  private findTones(): void {
    if (this.n < this.hist.length) return;
    const N = 4096, P = new Float32Array(N / 2), re = new Float32Array(N), im = new Float32Array(N);
    for (let off = 0; off + N <= this.hist.length; off += N / 2) {
      for (let i = 0; i < N; i++) { re[i] = this.hist[(this.hp + off + i) % this.hist.length] * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / N)); im[i] = 0; }
      fft(re, im); for (let k = 0; k < N / 2; k++) P[k] += re[k] * re[k] + im[k] * im[k];
    }
    const bin = FS / N, lo = Math.round(300 / bin), hi = Math.round(3500 / bin), cand: [number, number][] = [];
    for (let k = lo + 1; k < hi - 1; k++) if (P[k] > P[k - 1] && P[k] >= P[k + 1]) cand.push([k, P[k]]);
    cand.sort((x, y) => y[1] - x[1]);
    const pick: number[] = [];
    for (const [k] of cand) { if (pick.every(p => Math.abs(p - k) * bin >= 80)) pick.push(k); if (pick.length === 4) break; }
    const med = Float32Array.from(P.subarray(lo, hi)).sort()[(hi - lo) >> 1] || 1e-20;
    const lose = () => { if (++this.misses >= 4) this.tones = []; };
    if (pick.length < 4 || pick.some(k => P[k] < 6 * med)) { lose(); return; }
    // refine each to a fraction of a bin (the peak's centroid); a 4FSK signal's tones are evenly spaced, so fit a line
    // (found while testing on horusdemodlib's samples: at 270 Hz spacing each tone's peak is smeared by ±30 Hz, and the
    // fit over 4 s, smoothed over time, decodes all eight packets where the raw peaks decoded one)
    const t = pick.sort((x, y) => x - y).map(k => (k + (P[k + 1] - P[k - 1]) / (P[k - 1] + P[k] + P[k + 1])) * bin);
    const sp = [t[1] - t[0], t[2] - t[1], t[3] - t[2]], m = (t[3] - t[0]) / 3;
    if (!sp.every(x => Math.abs(x - m) < 0.25 * m)) { lose(); return; }
    const slope = (-1.5 * t[0] - 0.5 * t[1] + 0.5 * t[2] + 1.5 * t[3]) / 5, mid = (t[0] + t[1] + t[2] + t[3]) / 4;
    const fit = [0, 1, 2, 3].map(k => mid + (k - 1.5) * slope);
    this.misses = 0;
    this.tones = this.tones.length === 4 && Math.abs(this.tones[0] - fit[0]) < slope / 2 ? this.tones.map((v, k) => v + 0.15 * (fit[k] - v)) : fit;
  }

  /** The tones just locked: run the last 4 s through the demodulator too (a packet that began before is not lost). */
  private replay(): void {
    const H = this.hist.length, saved = this.ring.slice(), ri = this.ri;
    this.streams = Array.from({ length: PHASES }, () => new PhaseStream());
    for (let i = 0; i < H; i++) {
      const k = this.n - H + 1 + i;
      this.ring[this.ri] = this.hist[(this.hp + i) % H]; this.ri = (this.ri + 1) % SPS;
      if (k % (SPS / PHASES) === 0) this.symbol((k / (SPS / PHASES)) % PHASES);
    }
    this.ring.set(saved); this.ri = ri;
  }

  private symbol(ph: number): void {
    // the last symbol's energy at each tone
    const e = this.tones.map(f => { let r = 0, i = 0; for (let j = 0; j < SPS; j++) { const v = this.ring[(this.ri + j) % SPS], w = 2 * Math.PI * f * j / FS; r += v * Math.cos(w); i -= v * Math.sin(w); } return r * r + i * i; });
    let s = 0; for (let t = 1; t < 4; t++) if (e[t] > e[s]) s = t;
    const st = this.streams[ph];
    for (const b of [(s >> 1) & 1, s & 1]) this.bit(st, b);
  }

  private bit(st: PhaseStream, b: number): void {
    // each length is tried as soon as it is all here: 43 bytes v1, 63 v2 and the shortest v3, then the longer v3
    for (const c of st.open) { c.bits.push(b); if (c.tried < TRIES.length && c.bits.length >= TRIES[c.tried].bits) { if (this.packet(c.bits, TRIES[c.tried])) c.tried = TRIES.length; else c.tried++; } }
    while (st.open.length && st.open[0].tried >= TRIES.length) st.open.shift();
    st.reg = ((st.reg << 1) | b) & 0xFFFF;
    // "$$" with at most two bits wrong
    let x = st.reg ^ 0x2424, d = 0; while (x) { d += x & 1; x >>= 1; }
    if (d <= 2 && st.open.length < 24) st.open.push({ bits: [], tried: 0 });
  }

  private packet(bits: number[], t: { after: number; size: number }): boolean {
    const raw = new Uint8Array(t.after); for (let i = 0; i < t.after * 8; i++) raw[i >> 3] |= bits[i] << (7 - (i & 7));
    let h: HorusPacket | null = null, p = t.size === 22 || t.size === 32 ? horusDecode(raw, t.size) : null;
    if (p) h = horusParse(p);
    else if (t.size !== 22 && (p = horusDecode(raw, t.size, true))) {
      const v = parseV3(p.subarray(2)), two = (x: number) => String(Math.floor(x)).padStart(2, '0');
      if (v) h = { v3: v, version: 3, id: 0, counter: v.counter, time: v.secs === null ? '--:--:--' : `${two(v.secs / 3600)}:${two(v.secs / 60 % 60)}:${two(v.secs % 60)}`, lat: v.lat ?? 0, lon: v.lon ?? 0, alt: v.alt ?? 0,
        speed: v.speed ?? 0, sats: v.sats ?? 0, temp: v.temps.internal ?? 0, batt: v.volts.battery ?? 0 };
    }
    if (!p || !h) return false;
    const who = h.v3?.call ?? `ID ${h.id}`, key = `${h.version}:${who}:${h.counter}`;
    h.hex = Array.from(p, x => x.toString(16).padStart(2, '0')).join('').toUpperCase();
    if (this.recent.includes(key)) return true;
    this.recent.push(key); if (this.recent.length > 20) this.recent.shift();
    if (h.v3) { const known = this.names.get(who) ?? []; h.v3.sensors.forEach((s, i) => { if (s.name) known[i] = s.name; else s.name = known[i] ?? ''; }); if (known.length) this.names.set(who, known); }
    this.confidence = 1;
    this.onPacket(h);
    const rest = h.v3 ? v3Text(h.v3) : `${h.speed} km/h ${h.sats} sats ${h.temp} °C batt ${h.batt}`, place = h.v3 && h.v3.lat === null ? 'no position' : `${h.lat.toFixed(5)},${h.lon.toFixed(5)}`;
    this.onText(`HORUS v${h.version} ${who} #${h.counter} ${h.time} ${place}${h.v3 && h.v3.alt === null ? '' : ` ${h.alt} m`} ${rest}`.trimEnd() + "\n",
      `Horus Binary 4FSK ${this.tones.length === 4 ? Math.round(this.tones[1] - this.tones[0]) : '?'} Hz`);
    return true;
  }
}
/** Tx bytes → 4FSK audio at [rate]: [f0] the lowest tone, [spacing] Hz between tones, 2 bits a symbol MSB first. */
export function horusAudio(bytes: ArrayLike<number>, f0: number, spacing: number, rate: number, amp = 1): Float32Array {
  const syms: number[] = []; for (let i = 0; i < bytes.length; i++) for (let k = 6; k >= 0; k -= 2) syms.push((bytes[i] >> k) & 3);
  const ns = rate / BAUD, out = new Float32Array(Math.round(syms.length * ns)); let ph = 0;
  for (let k = 0; k < out.length; k++) { out[k] = amp * Math.cos(ph); ph += 2 * Math.PI * (f0 + spacing * syms[Math.min(syms.length - 1, Math.floor(k / ns))]) / rate; }
  return out;
}
