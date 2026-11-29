/*
 * FORK: ARDOP monitor (receive only). Listens to an ARDOP channel on the HAM receiver's USB audio and names every
 * frame it hears; the 1-carrier 4FSK frames are decoded in full: DataACK / DataNAK (quality), BREAK, IDLE, DISC,
 * END, ConRejBusy / BW, IDFrame (call and grid), ConReq and Ping (caller → target), ConAck (the leader timing),
 * PingAck (S:N and quality) and the 4FSK data frames (byte count, CRC-16, Reed-Solomon). The PSK / QAM and 600 baud
 * frames are named only.
 *
 * Frame layout from ardopcf (github.com/pflarue/ardop, MIT, Copyright (c) 2014-2024 Rick Muething, John Wiseman,
 * Peter LaRue): Modulate.c (SendLeaderAndSYNC, GetTwoToneLeaderWithSync, Mod4FSKDataAndPlay), ARDOPC.c (FrameInfo,
 * strFrameType, ComputeTypeParity, GenCRC16, EncodeFSKData, EncodeARQConRequest, EncodePing, Encode4FSKIDFrame,
 * EncodeConACKwTiming, EncodePingAck, EncodeDATAACK / NAK), CalcTemplates.c (the tone sets), Packed6.c,
 * StationId.c, Locator.c, and lib/rockliff/rrs.c's code (GF(256) x^8+x^4+x^3+x^2+1, roots alpha^1..). The receiver
 * itself is written here (no port of SoundInput.c): the two-tone leader is a 1500 Hz carrier reversing phase every
 * 20 ms; its last symbol does not reverse, which marks where the frame type starts.
 *
 * Audio at 12 kHz in. No DOM.
 */
import { ReedSolomon } from '../sonde/rs.js';

export const ARDOP_FS = 12_000;
const SYM50 = 240, SYM100 = 120;
export const TONES50 = [1425, 1475, 1525, 1575], TONES100 = [1350, 1450, 1550, 1650];

export interface FrameDef { name: string; mod: '4FSK' | '4PSK' | '8PSK' | '16QAM'; baud: number; car: number; data: number; rs: number }
/** ARDOPC.c FrameInfo + strFrameType. */
export function frameInfo(t: number): FrameDef | null {
  const f = (name: string, mod: FrameDef['mod'], baud: number, car: number, data: number, rs: number): FrameDef => ({ name, mod, baud, car, data, rs });
  if (t <= 0x1f) return f('DataNAK', '4FSK', 50, 1, 0, 0);
  if (t >= 0xe0) return f('DataACK', '4FSK', 50, 1, 0, 0);
  const ctl: Record<number, string> = { 0x23: 'BREAK', 0x24: 'IDLE', 0x29: 'DISC', 0x2c: 'END', 0x2d: 'ConRejBusy', 0x2e: 'ConRejBW' };
  if (ctl[t]) return f(ctl[t], '4FSK', 50, 1, 0, 0);
  const req = ['IDFrame', 'ConReq200M', 'ConReq500M', 'ConReq1000M', 'ConReq2000M', 'ConReq200F', 'ConReq500F', 'ConReq1000F', 'ConReq2000F'];
  if (t >= 0x30 && t <= 0x38) return f(req[t - 0x30], '4FSK', 50, 1, 12, 4);
  if (t === 0x3e) return f('Ping', '4FSK', 50, 1, 12, 4);
  const ack: Record<number, string> = { 0x39: 'ConAck200', 0x3a: 'ConAck500', 0x3b: 'ConAck1000', 0x3c: 'ConAck2000', 0x3d: 'PingAck' };
  if (ack[t]) return f(ack[t], '4FSK', 50, 1, 3, 0);
  const eo = t & 1 ? 'O' : 'E', base = t & 0xfe;
  const data: Record<number, [string, FrameDef['mod'], number, number, number, number]> = {
    0x40: ['4PSK.200.100', '4PSK', 100, 1, 64, 32], 0x42: ['4PSK.200.100S', '4PSK', 100, 1, 16, 8], 0x44: ['8PSK.200.100', '8PSK', 100, 1, 108, 36],
    0x46: ['16QAM.200.100', '16QAM', 100, 1, 128, 64], 0x48: ['4FSK.200.50S', '4FSK', 50, 1, 16, 4], 0x4a: ['4FSK.500.100', '4FSK', 100, 1, 64, 16],
    0x4c: ['4FSK.500.100S', '4FSK', 100, 1, 32, 8], 0x50: ['4PSK.500.100', '4PSK', 100, 2, 64, 32], 0x52: ['8PSK.500.100', '8PSK', 100, 2, 108, 36],
    0x54: ['16QAM.500.100', '16QAM', 100, 2, 128, 64], 0x60: ['4PSK.1000.100', '4PSK', 100, 4, 64, 32], 0x62: ['8PSK.1000.100', '8PSK', 100, 4, 108, 36],
    0x64: ['16QAM.1000.100', '16QAM', 100, 4, 128, 64], 0x70: ['4PSK.2000.100', '4PSK', 100, 8, 64, 32], 0x72: ['8PSK.2000.100', '8PSK', 100, 8, 108, 36],
    0x74: ['16QAM.2000.100', '16QAM', 100, 8, 128, 64], 0x7a: ['4FSK.2000.600', '4FSK', 600, 1, 600, 150], 0x7c: ['4FSK.2000.600S', '4FSK', 600, 1, 200, 50],
  };
  const d = data[base];
  return d ? f(`${d[0]}.${eo}`, d[1], d[2], d[3], d[4], d[5]) : null;
}
/** ComputeTypeParity: 1 XOR the four 2-bit symbols. */
export function typeParity(t: number): number { let p = 1; for (let k = 0; k < 4; k++) p ^= (t >> (2 * (3 - k))) & 3; return p & 3; }
/** GenCRC16 as written (register FFFF, data bits shifted in MSB first, 0x8810 folded in when the top bit was set). */
export function crc16(d: ArrayLike<number>, n: number): number {
  let r = 0xffff;
  for (let j = 0; j < n; j++) for (let m = 0x80; m; m >>= 1) {
    const top = r & 0x8000; r = ((r << 1) | (d[j] & m ? 1 : 0)) & 0xffff; if (top) r ^= 0x8810;
  }
  return r;
}
const rsCodes = new Map<number, ReedSolomon>();
function rs(n: number): ReedSolomon { let c = rsCodes.get(n); if (!c) { c = new ReedSolomon(0x11d, 1, 1, n); rsCodes.set(n, c); } return c; }
/** rs_append: [n] parity bytes after the first [len] bytes of [b]. */
export function rsAppend(b: Uint8Array, len: number, n: number): void {
  const cw = new Uint8Array(255); for (let i = 0; i < len; i++) cw[255 - len + i] = b[i];
  rs(n).encode(cw); for (let i = 0; i < n; i++) b[len + i] = cw[i];
}
/** Correct [len] + [n] bytes in place; the symbols fixed, or -1. */
export function rsCorrect(b: Uint8Array, len: number, n: number): number {
  const cw = new Uint8Array(255); for (let i = 0; i < len; i++) cw[255 - len + i] = b[i]; for (let i = 0; i < n; i++) cw[i] = b[len + i];
  const r = rs(n).decode(cw); if (r < 0) return -1;
  for (let i = 0; i < len; i++) b[i] = cw[255 - len + i]; for (let i = 0; i < n; i++) b[len + i] = cw[i];
  return r;
}
/** Packed6: 8 characters of 6 bits (space .. underscore) in 6 bytes. */
export function unpack6(b: ArrayLike<number>, at = 0): string {
  let s = '';
  for (let g = 0; g < 2; g++) { const v = (b[at + 3 * g] << 16) | (b[at + 3 * g + 1] << 8) | b[at + 3 * g + 2]; for (let k = 3; k >= 0; k--) s += String.fromCharCode(((v >> (6 * k)) & 63) + 32); }
  return s;
}
export function pack6(s: string): number[] {
  const w = s.toUpperCase().padEnd(8).slice(0, 8), out: number[] = [];
  for (let g = 0; g < 2; g++) { let v = 0; for (let k = 0; k < 4; k++) v = (v << 6) | ((w.charCodeAt(4 * g + k) - 32) & 63); out.push((v >> 16) & 255, (v >> 8) & 255, v & 255); }
  return out;
}
/** StationId: 7 characters of call, then the SSID character ('0' none, 1-9, A-Z = 10-35). */
export function stationOf(b: ArrayLike<number>, at = 0): string | null {
  const s = unpack6(b, at), call = s.slice(0, 7).trim(), x = s[7];
  if (!/^[A-Z0-9]{3,7}$/.test(call)) return null;
  const ssid = x === '0' ? 0 : x >= '1' && x <= '9' ? x.charCodeAt(0) - 48 : x >= 'A' && x <= 'Z' ? x.charCodeAt(0) - 55 : -1;
  return ssid < 0 ? null : ssid ? `${call}-${ssid}` : call;
}
export function stationBytes(id: string): number[] {
  const [call, ssid] = id.split('-'), n = ssid ? Number(ssid) : 0;
  return pack6(call.padEnd(7).slice(0, 7) + (n < 10 ? String(n) : String.fromCharCode(55 + n)));
}
function gridOf(b: ArrayLike<number>, at: number): string {
  const s = unpack6(b, at).slice(0, 6).trim();
  const g = s.length > 4 ? s.slice(0, 4) + s.slice(4).toLowerCase() : s;
  return /^[A-R]{2}[0-9]{2}([a-x]{2})?$/.test(g) ? g : '';
}

/** One frame heard. */
export interface ArdopFrame { type: number; name: string; session: number; text: string; ok: boolean; offsetHz: number }

/** The bytes after the frame type for a 4FSK frame (null: not a 4FSK 50 / 100 baud frame). */
export function payloadBytes(d: FrameDef): number | null {
  if (d.mod !== '4FSK' || d.baud === 600) return null;
  if (d.data === 0) return 0;
  if (d.rs === 4 && d.data === 12) return 16;   // ID, ConReq, Ping: no count or CRC
  if (d.data === 3) return 3;
  return d.data + 3 + d.rs;
}

/** Decode a frame's payload ([b], corrected in place). */
export function describe(type: number, session: number, d: FrameDef, b: Uint8Array): { text: string; ok: boolean } {
  if (type <= 0x1f || type >= 0xe0) return { text: `Q ${38 + 2 * (type & 0x1f)}`, ok: true };
  if (d.data === 0) return { text: '', ok: true };
  if (d.data === 3) {
    const v = b[0] === b[1] || b[0] === b[2] ? b[0] : b[1] === b[2] ? b[1] : b[0];
    if (type === 0x3d) return { text: `S:N ${(v >> 3) - 10} dB · Q ${(v & 7) * 10 + 30}`, ok: true };
    return { text: v ? `their leader ${v * 10} ms` : '', ok: true };
  }
  if (d.data === 12) {
    const fixed = rsCorrect(b, 12, 4), a = stationOf(b, 0);
    if (fixed < 0 || !a) return { text: 'RS failed', ok: false };
    if (type === 0x30) { const g = gridOf(b, 6); return { text: `${a}${g ? `  ${g}` : ''}`, ok: true }; }
    const t = stationOf(b, 6);
    return t ? { text: `${a} → ${t}`, ok: true } : { text: 'RS failed', ok: false };
  }
  const n = d.data + 3;
  if (rsCorrect(b, n, d.rs) < 0) return { text: 'RS failed', ok: false };
  const c = crc16(b, d.data + 1);
  if ((c >> 8) !== b[d.data + 1] || ((c & 0xff) ^ type) !== b[d.data + 2]) return { text: 'CRC failed', ok: false };
  const cnt = Math.min(b[0], d.data), data = b.subarray(1, 1 + cnt);
  const printable = data.every(x => x === 9 || x === 10 || x === 13 || (x >= 32 && x < 127));
  const body = printable ? JSON.stringify(String.fromCharCode(...data)) : Array.from(data, x => x.toString(16).padStart(2, '0')).join(' ');
  return { text: `session ${session.toString(16).toUpperCase().padStart(2, '0')} · ${cnt} bytes ${body}`, ok: true };
}

/** One leader detector: the sliding 20 ms sum at [hz] and, per sample phase, its averages. */
class LeaderBank {
  private c = 1; private s = 0; private readonly wr: number; private readonly wi: number;
  private readonly bbr = new Float32Array(SYM50); private readonly bbi = new Float32Array(SYM50);
  yr = 0; yi = 0; e = 0; cr = 0; ci = 0;
  readonly hr = new Float32Array(SYM50); readonly hi = new Float32Array(SYM50);   // y one symbol back, per phase
  readonly se = new Float32Array(SYM50); readonly scr = new Float32Array(SYM50); readonly sci = new Float32Array(SYM50);
  private seSum = 0; hits = 0;
  constructor(readonly hz: number) { this.wr = Math.cos(2 * Math.PI * hz / ARDOP_FS); this.wi = -Math.sin(2 * Math.PI * hz / ARDOP_FS); }
  step(v: number, n: number, p: number): void {
    const br = v * this.c, bi = v * this.s;
    { const c = this.c * this.wr - this.s * this.wi; this.s = this.c * this.wi + this.s * this.wr; this.c = c; }
    if ((n & 1023) === 0) { const g = 1 / Math.hypot(this.c, this.s); this.c *= g; this.s *= g; }
    this.yr += br - this.bbr[p]; this.yi += bi - this.bbi[p]; this.bbr[p] = br; this.bbi[p] = bi;
    if ((n % 12000) === 0) { this.yr = 0; this.yi = 0; for (let k = 0; k < SYM50; k++) { this.yr += this.bbr[k]; this.yi += this.bbi[k]; } }
    const yr = this.yr, yi = this.yi;
    this.e = yr * yr + yi * yi;
    this.cr = yr * this.hr[p] + yi * this.hi[p]; this.ci = yi * this.hr[p] - yr * this.hi[p];
    this.hr[p] = yr; this.hi[p] = yi;
  }
  /** Search: update phase [p]; true once a leader has held for about three symbols. */
  search(p: number): boolean {
    const a = 0.35;
    this.seSum -= this.se[p]; this.se[p] += a * (this.e - this.se[p]); this.seSum += this.se[p];
    this.scr[p] += a * (this.cr - this.scr[p]); this.sci[p] += a * (this.ci - this.sci[p]);
    const mean = this.seSum / SYM50, sc = Math.hypot(this.scr[p], this.sci[p]);
    // reversing (−c within ±135°: within about ±18 Hz of this bank), coherent, and far above the phase half a symbol away
    const good = this.se[p] > 1.3 * mean && this.se[p] > 2.5 * this.se[(p + SYM50 / 2) % SYM50] && sc > 0.6 * this.se[p] && -this.scr[p] > -0.7 * sc;
    if (good) this.hits++; else if (p === 0) this.hits = Math.max(0, this.hits - 40);
    return this.hits > 3 * 40;
  }
  best(): number { let b = 0, bp = 0; for (let k = 0; k < SYM50; k++) { const q = Math.hypot(this.scr[k], this.sci[k]); if (q > b) { b = q; bp = k; } } return bp; }
  clear(): void { this.se.fill(0); this.scr.fill(0); this.sci.fill(0); this.seSum = 0; this.hits = 0; }
}

/**
 * The receiver. Leader search: three banks (1484, 1500, 1516 Hz) of a sliding 20 ms sum; per sample phase (mod 240)
 * the average of its energy and of its product with the sum one symbol back. A leader shows as one phase with a
 * strong, steadily reversing sum (the straddling phases cancel). Once found, the rotation between symbols gives the
 * frequency offset, and the first symbol that does not reverse is the sync: the 10 frame type symbols follow it,
 * then the payload. Offsets within about ±30 Hz.
 */
export class ArdopRx {
  onFrame: (f: ArdopFrame) => void = () => undefined;
  frames = 0; bad = 0;
  private buf = new Float32Array(ARDOP_FS * 8); private base = 0; private len = 0;   // samples [base, base+len)
  private n = 0;   // absolute sample index of the next sample
  private readonly banks = [new LeaderBank(1500), new LeaderBank(1484), new LeaderBank(1516)];
  private bank: LeaderBank = this.banks[0];
  private state: 'search' | 'leader' | 'frame' = 'search';
  private phase = 0; private rotR = 0; private rotI = 0; private eAvg = 0; private leaderSyms = 0; private weak = 0;
  private frameAt = 0; private offset = 0;
  reset(): void { const o = this.onFrame; Object.assign(this, new ArdopRx()); this.onFrame = o; }
  push(x: ArrayLike<number>, m: number): void {
    for (let i = 0; i < m; i++) { this.sample(x[i]); if (this.pending && this.n >= this.pending.end) this.poll(); }
  }
  private store(v: number): void {
    if (this.len === this.buf.length) { const drop = this.buf.length >> 1; this.buf.copyWithin(0, drop); this.base += drop; this.len -= drop; }
    this.buf[this.len++] = v;
  }
  private at(i: number): number { return this.buf[i - this.base]; }
  private sample(v: number): void {
    this.store(v);
    const n = this.n++, p = n % SYM50;
    for (const b of this.banks) b.step(v, n, p);
    if (this.state === 'search') {
      if (this.pending) return;   // a decoded frame's payload is still arriving: no leader inside it
      for (const b of this.banks) if (b.search(p)) { this.lockLeader(b); return; }
    } else if (this.state === 'leader') {
      if (p !== this.phase) return;
      const bk = this.bank, e = bk.e, dr = bk.cr, di = bk.ci;   // z·conj(zprev)
      const rm = Math.hypot(this.rotR, this.rotI) || 1, ur = this.rotR / rm, ui = this.rotI / rm;
      const along = dr * ur + di * ui;   // Re(d·conj(u)): leader −|z|², sync +|z|²
      if (e < 0.15 * this.eAvg) { if (++this.weak > 2) this.toSearch(); return; }
      this.weak = 0;
      if (along > 0.3 * this.eAvg && this.leaderSyms >= 3) {
        this.offset = bk.hz - 1500 + Math.atan2(this.rotI, this.rotR) / (2 * Math.PI * SYM50 / ARDOP_FS);
        this.frameAt = n + 1; this.state = 'frame'; return;
      }
      this.rotR += 0.3 * (-dr - this.rotR); this.rotI += 0.3 * (-di - this.rotI); this.eAvg += 0.3 * (e - this.eAvg);
      if (++this.leaderSyms > 160) this.toSearch();
    } else if (this.state === 'frame') {
      if (n === this.frameAt + 10 * SYM50) this.readFrame();
    }
  }
  private lockLeader(b: LeaderBank): void {
    const bp = b.best();
    this.bank = b; this.phase = bp; this.rotR = -b.scr[bp]; this.rotI = -b.sci[bp]; this.eAvg = b.se[bp];
    this.leaderSyms = 3; this.weak = 0; this.state = 'leader';
    for (const k of this.banks) k.clear();
  }
  private toSearch(): void { this.state = 'search'; for (const k of this.banks) k.clear(); }
  /** The tone (0..3) of the [len]-sample symbol at absolute sample [s]; [margin] gets the best over the runner-up. */
  private tone(s: number, len: number, tones: number[], margin?: number[]): number {
    let best = -1, second = 0, bi = 0;
    for (let t = 0; t < 4; t++) {
      const w = 2 * Math.PI * (tones[t] + this.offset) / ARDOP_FS; let r = 0, q = 0;
      for (let k = 0; k < len; k++) { const v = this.at(s + k); r += v * Math.cos(w * k); q += v * Math.sin(w * k); }
      const e = r * r + q * q; if (e > best) { second = best; best = e; bi = t; } else if (e > second) second = e;
    }
    margin?.push(best / (second + 1e-12));
    return bi;
  }
  private readFrame(): void {
    const s0 = this.frameAt, margin: number[] = [], sym = Array.from({ length: 10 }, (_, k) => this.tone(s0 + k * SYM50, SYM50, TONES50, margin));
    const t = (sym[0] << 6) | (sym[1] << 4) | (sym[2] << 2) | sym[3], t2 = (sym[5] << 6) | (sym[6] << 4) | (sym[7] << 2) | sym[8];
    const d = frameInfo(t);
    this.toSearch();
    // a sync called inside the leader reads leader symbols here: 1475 and 1525 Hz at once, no clear tone
    const clear = margin.reduce((a, m) => a + Math.log(m), 0) / margin.length > Math.log(4);
    if (!d || !clear || sym[4] !== typeParity(t) || sym[9] !== typeParity(t)) { this.bad++; return; }
    const session = t ^ t2, nb = payloadBytes(d);
    const emit = (text: string, ok: boolean) => { this.frames++; this.onFrame({ type: t, name: d.name, session, text, ok, offsetHz: Math.round(this.offset) }); };
    if (nb === null) { emit(`session ${session.toString(16).toUpperCase().padStart(2, '0')} · ${d.mod} ${d.car} carrier${d.car > 1 ? 's' : ''}, not decoded`, true); return; }
    if (nb === 0) { emit(describe(t, session, d, new Uint8Array(0)).text, true); return; }
    // wait for the payload, then decode it (the samples are kept in the buffer)
    const L = d.baud === 50 ? SYM50 : SYM100, tones = d.baud === 50 ? TONES50 : TONES100, start = s0 + 10 * SYM50, end = start + nb * 4 * L;
    const finish = () => {
      const b = new Uint8Array(nb + 8);
      for (let i = 0; i < nb; i++) { let v = 0; for (let k = 0; k < 4; k++) v = (v << 2) | this.tone(start + (4 * i + k) * L, L, tones); b[i] = v; }
      const r = describe(t, session, d, b); emit(r.text, r.ok);
      if (!r.ok) this.bad++;
    };
    this.pending = { end, finish };
  }
  private pending: { end: number; finish: () => void } | null = null;
  /** Called after each push: a frame whose payload has fully arrived is decoded. */
  poll(): void { if (this.pending && this.n >= this.pending.end) { const p = this.pending; this.pending = null; p.finish(); } }
}
