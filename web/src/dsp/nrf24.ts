/**
 * FORK: Nordic nRF24L01+ packets at 2.4 GHz (wireless keyboards and mice, toy drones and their remotes, hobby sensors),
 * receive only. Written from the nRF24L01+ Product Specification v1.0 (sections 6.1, 7.3): GFSK at 250 kbit/s, 1 or
 * 2 Mbit/s on 2400 + RF_CH MHz; most significant bit first; a frame is a preamble byte (0xAA when the address begins
 * with a 1, else 0x55), a 3-5 byte address, in Enhanced ShockBurst a 9-bit packet control field (payload length 6 bits,
 * PID 2, NO_ACK 1), the payload (0-32 bytes) and a CRC of 1 byte (x^8 + x^2 + x + 1 from 0xFF) or 2 (x^16 + x^12 + x^5
 * + 1 from 0xFFFF) over everything after the preamble. Legacy ShockBurst has no control field (a fixed length the
 * receiver is told). The address is not known here, so frames are found as Travis Goodspeed's promiscuous sniffing
 * finds them: after any preamble, each address width and frame shape is tried and the CRC decides.
 * Receiver: the channel mixed to baseband (the radio sits off it, away from the DC spike), the FM discriminator, the
 * carrier offset taken out per burst; only bursts (energy well over the floor) are searched, at their start, which
 * keeps one preamble byte's 1-in-128 chance from finding frames in noise. One bit stream per sample phase.
 */
import type { Emit, IqProcessor } from './core.js';

export interface NrfFrame { esb: boolean; address: string; addrBytes: number; pid: number; noAck: boolean; payload: number[]; crcBytes: 1 | 2; rateBps: number; atS: number }

export function crc16Bits(bits: ArrayLike<number>, n: number): number {
  let crc = 0xFFFF;
  for (let i = 0; i < n; i++) { const fb = ((crc >> 15) & 1) ^ bits[i]; crc = (crc << 1) & 0xFFFF; if (fb) crc ^= 0x1021; }
  return crc;
}
export function crc8Bits(bits: ArrayLike<number>, n: number): number {
  let crc = 0xFF;
  for (let i = 0; i < n; i++) { const fb = ((crc >> 7) & 1) ^ bits[i]; crc = (crc << 1) & 0xFF; if (fb) crc ^= 0x07; }
  return crc;
}
const num = (b: ArrayLike<number>, at: number, n: number) => { let v = 0; for (let i = 0; i < n; i++) v = v * 2 + b[at + i]; return v; };

/** Try every address width and frame shape on the bits after a preamble (bits[0] = the address's first bit). */
export function nrfParse(bits: ArrayLike<number>, rateBps: number, atS: number, legacy = false): NrfFrame | null {
  const hex = (at: number, n: number) => Array.from({ length: n }, (_, i) => num(bits, at + 8 * i, 8).toString(16).padStart(2, '0')).join('').toUpperCase();
  for (const aw of [5, 4, 3]) {
    const A = aw * 8;
    // Enhanced ShockBurst: the control field gives the length
    const len = num(bits, A, 6);
    if (len <= 32) for (const cb of [2, 1] as const) {
      const n = A + 9 + 8 * len, C = 8 * cb; if (n + C > bits.length) continue;
      if ((cb === 2 ? crc16Bits(bits, n) : crc8Bits(bits, n)) !== num(bits, n, C)) continue;
      const payload = Array.from({ length: len }, (_, i) => num(bits, A + 9 + 8 * i, 8));
      return { esb: true, address: hex(0, aw), addrBytes: aw, pid: num(bits, A + 6, 2), noAck: bits[A + 8] === 1, payload, crcBytes: cb, rateBps, atS };
    }
    // legacy ShockBurst: any length with a 16-bit CRC (an 8-bit one would match noise too often)
    if (legacy) for (let len2 = 1; len2 <= 32; len2++) {
      const n = A + 8 * len2; if (n + 16 > bits.length) break;
      if (crc16Bits(bits, n) !== num(bits, n, 16)) continue;
      return { esb: false, address: hex(0, aw), addrBytes: aw, pid: 0, noAck: false, payload: Array.from({ length: len2 }, (_, i) => num(bits, A + 8 * i, 8)), crcBytes: 2, rateBps, atS };
    }
  }
  return null;
}

/** IQ (interleaved, any scale) at [rate] → frames, the channel at [offsetHz] from the centre. */
export class NrfReceiver {
  rateBps = 2_000_000; offsetHz = 0; legacy = false;
  onFrame: (f: NrfFrame) => void = () => {};
  private rate = 0; private sps = 4;
  private cr = 1; private ci = 0; private dr = 1; private di = 0; private n = 0;
  private pi = 0; private pq = 0; private li = 0; private lq = 0;
  // energy gate
  private pwr = 0; private floor = 0; private inBurst = false; private burstLen = 0;
  // the burst's discriminator samples (searched when it ends, or when it is long enough)
  private disc: number[] = [];
  private samples = 0;
  /** Seconds received since the last reset. */ get seconds(): number { return this.rate ? this.samples / this.rate : 0; }
  reset(rate: number): void {
    this.rate = rate; this.sps = Math.max(2, Math.round(rate / this.rateBps));
    const w = -2 * Math.PI * this.offsetHz / rate; this.dr = Math.cos(w); this.di = Math.sin(w); this.cr = 1; this.ci = 0;
    this.floor = 0; this.inBurst = false; this.disc = []; this.samples = 0;
  }
  push(iq: ArrayLike<number>, nIq = iq.length >> 1): void {
    const a = 2 / (this.sps + 1);   // the low-pass: about one bit
    for (let k = 0; k < nIq; k++) {
      this.samples++;
      const x = iq[2 * k], y = iq[2 * k + 1], i = x * this.cr - y * this.ci, q = x * this.ci + y * this.cr;
      const nr = this.cr * this.dr - this.ci * this.di; this.ci = this.cr * this.di + this.ci * this.dr; this.cr = nr;
      if (++this.n >= 4096) { this.n = 0; const g = 1.5 - (this.cr * this.cr + this.ci * this.ci) / 2; this.cr *= g; this.ci *= g; }
      this.li += a * (i - this.li); this.lq += a * (q - this.lq);
      const p = this.li * this.li + this.lq * this.lq;
      this.pwr += 0.05 * (p - this.pwr);
      // the floor: the first 1000 samples' mean, then following the quiet level (quickly down, slowly up)
      if (this.samples <= 1000) { this.floor += (this.pwr - this.floor) / this.samples; this.pi = this.li; this.pq = this.lq; continue; }
      const on = this.pwr > 10 * this.floor;
      if (!this.inBurst) this.floor += (this.pwr < this.floor ? 0.01 : 0.0005) * (Math.min(this.pwr, 3 * this.floor) - this.floor);
      if (on) {
        if (!this.inBurst) { this.inBurst = true; this.disc = []; this.burstLen = 0; }
        this.disc.push(Math.atan2(this.lq * this.pi - this.li * this.pq, this.li * this.pi + this.lq * this.pq));
        this.burstLen = 0;
      } else if (this.inBurst && ++this.burstLen > 4 * this.sps) { this.inBurst = false; this.search(); }
      this.pi = this.li; this.pq = this.lq;
      // a frame is at most 1 + 5 + 2 + 32 + 2 bytes: search once a burst holds that much
      if (this.inBurst && this.disc.length > (42 * 8 + 24) * this.sps) { this.search(); this.inBurst = false; }
    }
  }
  private search(): void {
    const d = this.disc, sps = this.sps; this.disc = [];
    if (d.length < 50 * sps) return;
    // the carrier offset: the mean of the burst's first 8 bits (the preamble alternates evenly)
    const atS = this.samples / this.rate;
    for (let ph = 0; ph < sps; ph++) {
      const bits: number[] = [];
      for (let s = ph; s + sps <= d.length; s += sps) { let v = 0; for (let j = 0; j < sps; j++) v += d[s + j]; bits.push(v); }
      let mean = 0; const m = Math.min(bits.length, 8); for (let i = 0; i < m; i++) mean += bits[i]; mean /= m || 1;
      const b = bits.map(v => v > mean ? 1 : 0);
      // a preamble within the burst's first 16 bits
      for (let st = 0; st + 8 < Math.min(b.length, 24); st++) {
        const pre = num(b, st, 8); if (pre !== 0xAA && pre !== 0x55) continue;
        if (b[st + 8] !== (pre === 0xAA ? 1 : 0)) continue;   // the address's first bit matches the preamble
        const f = nrfParse(b.slice(st + 8), this.rateBps, atS, this.legacy);
        if (f) { this.onFrame(f); return; }
      }
    }
  }
}

/** Addresses Nordic says not to use, and what a bare tone or an idle carrier gives: every byte the same, or only 55s and AAs. */
const blank = (hex: string) => /^(..)\1+$/.test(hex) && /^(00|FF|55|AA)/.test(hex) || /^(55|AA)+$/.test(hex);
/**
 * Which addresses are real. No address is known beforehand, so on a busy channel (Wi-Fi, Bluetooth) dozens of address
 * widths, preamble places and sample phases are tried on every burst, and an 8-bit CRC lets one try in 256 through:
 * 40 made-up devices in 6 s of a real recording, never the same address twice. So an address counts from its second
 * frame on. Real devices send several a second.
 */
export class NrfConfirm {
  private seen = new Map<string, number>(); private good = new Set<string>();
  /** How long a first frame waits for its second (s). */ static readonly WAIT_S = 60;
  /** True when the frame's address has been heard before. */
  add(f: NrfFrame): boolean {
    if (blank(f.address)) return false;
    if (this.good.has(f.address)) return true;
    const at = this.seen.get(f.address);
    if (at !== undefined && f.atS - at <= NrfConfirm.WAIT_S) { this.good.add(f.address); this.seen.delete(f.address); return true; }
    this.seen.delete(f.address); this.seen.set(f.address, f.atS);
    if (this.seen.size > 2000) this.seen.delete(this.seen.keys().next().value!);
    return false;
  }
}

export class NrfProcessor implements IqProcessor {
  readonly rx = new NrfReceiver();
  private readonly confirm = new NrfConfirm(); private clock = 0;
  constructor(private readonly emit: Emit) {
    this.rx.onFrame = f => {
      f = { ...f, atS: this.clock + f.atS };   // the receiver's own clock restarts with every retune
      if (!this.confirm.add(f)) { this.emit({ type: 'nrfMaybe' }); return; }
      this.emit({ type: 'nrf', f });
      this.emit({ type: 'packet', line: `NRF24 ${f.esb ? 'ESB' : 'SB'} ${f.address} ${f.esb ? `PID ${f.pid}${f.noAck ? ' no-ack' : ''} ` : ''}${f.payload.length} B${f.payload.length ? ' ' + f.payload.map(x => x.toString(16).padStart(2, '0')).join('') : ''} · CRC-${f.crcBytes * 8} · ${f.rateBps / 1e6} Mbit/s` });
    };
  }
  reset(rate: number): void { this.clock += this.rx.seconds; this.rx.reset(rate); }
  onIq(iq: Int8Array): void { this.rx.push(iq, iq.length >> 1); }
}

// ---- test signal ------------------------------------------------------------------------------------------------------
/** A frame's bits (preamble first): Enhanced ShockBurst when [pcf] is given, else legacy; [crcBytes] 1 or 2. */
export function nrfBits(address: number[], payload: number[], crcBytes: 1 | 2, pcf?: { pid: number; noAck: boolean }): number[] {
  const bytes = (v: number[]) => v.flatMap(x => Array.from({ length: 8 }, (_, i) => (x >> (7 - i)) & 1));
  const body = [...bytes(address)];
  if (pcf) { for (let i = 5; i >= 0; i--) body.push((payload.length >> i) & 1); body.push((pcf.pid >> 1) & 1, pcf.pid & 1, pcf.noAck ? 1 : 0); }
  body.push(...bytes(payload));
  const c = crcBytes === 2 ? crc16Bits(body, body.length) : crc8Bits(body, body.length);
  for (let i = 8 * crcBytes - 1; i >= 0; i--) body.push((c >> i) & 1);
  return [...bytes([address[0] & 0x80 ? 0xAA : 0x55]), ...body];
}
/** Bits → GFSK IQ (Gaussian BT 0.5) at [rate], [devHz] deviation, [offHz] off the centre. */
export function nrfIq(bits: number[], rateBps: number, devHz: number, rate: number, offHz = 0, amp = 1): Float32Array {
  const sps = rate / rateBps, n = Math.round(bits.length * sps), out = new Float32Array(2 * n);
  const taps: number[] = []; const bt = 0.5, span = 2; for (let k = -span * sps; k <= span * sps; k++) { const t = k / sps; taps.push(Math.exp(-2 * (Math.PI * bt * t) ** 2 / Math.log(2))); }
  const ts = taps.reduce((a, b) => a + b, 0); let ph = 0;
  for (let k = 0; k < n; k++) {
    let f = 0; for (let j = 0; j < taps.length; j++) { const idx = Math.floor((k - (j - span * sps)) / sps); const b = idx >= 0 && idx < bits.length ? (bits[idx] ? 1 : -1) : 0; f += taps[j] * b; }
    ph += 2 * Math.PI * (offHz + devHz * f / ts) / rate;
    out[2 * k] = amp * Math.cos(ph); out[2 * k + 1] = amp * Math.sin(ph);
  }
  return out;
}
