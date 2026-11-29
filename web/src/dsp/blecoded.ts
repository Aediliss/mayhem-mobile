/**
 * FORK: Bluetooth LE Coded PHY (125 / 500 kbit/s, "long range") advertising receiver, receive only, beside the 1M
 * receiver (btle.ts) on the same channel. The packet (Bluetooth Core 5, Vol 6 Part B 2.2 and 3.3, as described in the
 * Core specification's public summaries; the numbers below should be checked against the specification itself): an
 * uncoded preamble of 80 symbols (00111100 ten times); FEC block 1 = access address (32 bits), coding indicator CI
 * (2 bits: 0 → S = 8, 1 → S = 2) and TERM1 (3 zeros), always S = 8; FEC block 2 = PDU, CRC and TERM2 (3 zeros) at the
 * CI's S. Each FEC block: a rate-1/2 K = 4 convolutional code (G0 = 1 + x + x² + x³, G1 = 1 + x² + x³, a0 sent
 * first), then the pattern mapper: S = 8 sends each code bit as 4 symbols (0 → 0011, 1 → 1100), S = 2 as itself. The
 * PDU and CRC are whitened and checked as on 1M; all at 1 Msym/s GFSK.
 * Receiver: the FM discriminator integrated over each symbol for every sample phase; the coded preamble found by a
 * running correlation against its period-8 pattern, the coded access address confirmed, then each FEC block
 * de-spread and Viterbi decoded. If the CRC fails at the CI's S, the other S is tried.
 */
import type { Emit } from './core.js';
import { extLine, parseExtHeader } from './ble-ext.js';

const AA = 0x8E89BED6;
const PRE = [0, 0, 1, 1, 1, 1, 0, 0].map(b => 2 * b - 1);
const conv = (bits: number[]): number[] => { const out: number[] = []; let s = 0; for (const b of bits) { const r = (b << 3) | s; out.push(par(r & 0b1111), par(r & 0b1101)); s = r >> 1; } return out; };
function par(x: number): number { x ^= x >> 2; x ^= x >> 1; return x & 1; }
const S8 = (code: number[]) => code.flatMap(c => c ? [1, 1, 0, 0] : [0, 0, 1, 1]);
const AA_BITS = Array.from({ length: 32 }, (_, i) => (AA >>> i) & 1);
/** The coded access address as ±1 symbols (the encoder starts at zero, so these are known). */
const AA_SYMS = S8(conv(AA_BITS)).slice(0, 256).map(b => 2 * b - 1);

/** K = 4 Viterbi over [n] data bits from soft code bits (positive = 1), terminated (3 zeros at the end). */
export function viterbiK4(soft: ArrayLike<number>, n: number): number[] {
  const NS = 8, prev: Uint8Array[] = []; let m = new Float64Array(NS).fill(-1e30), nm = new Float64Array(NS); m[0] = 0;
  for (let t = 0; t < n; t++) {
    const a = soft[2 * t], b = soft[2 * t + 1], pv = new Uint8Array(NS); nm.fill(-1e30);
    for (let s = 0; s < NS; s++) { if (m[s] < -1e29) continue; for (let u = 0; u < 2; u++) { const r = (u << 3) | s, o0 = par(r & 0b1111), o1 = par(r & 0b1101), ns = r >> 1, v = m[s] + (o0 ? a : -a) + (o1 ? b : -b); if (v > nm[ns]) { nm[ns] = v; pv[ns] = s; } } }
    prev.push(pv); [m, nm] = [nm, m];
  }
  let s = 0, best = -1e300; for (let i = 0; i < NS; i++) if (m[i] > best) { best = m[i]; s = i; }
  const out = new Array<number>(n);
  for (let t = n - 1; t >= 0; t--) { out[t] = (s >> 2) & 1; s = prev[t][s]; }
  return out;
}
function crcStep(c: number, bit: number): number { const fb = ((c >> 23) & 1) ^ bit; let r = (c << 1) & 0xFFFFFF; if (fb) r ^= 0x00065B; return r; }
function whiten(ch: number): () => number { let l = 0x40 | ch; return () => { const o = l & 1; l = (l >>> 1) | (o << 6); if (o) l ^= 0x04; return o; }; }

export class BleCodedRx {
  channel = 37;
  onPdu: (pdu: number[], s: 2 | 8, db: number) => void = () => {};
  private sps = 2;
  private pi = 0; private pq = 0;
  /** per sample phase: the last symbols (±soft), a ring; and the running preamble correlations (8 alignments). */
  private hist: Float32Array[] = []; private hpos: number[] = []; private acc: number[] = []; private cnt = 0;
  private busy = -1; private need = 0; private got: number[] = []; private mag = 0;
  reset(rate: number): void {
    this.sps = Math.max(1, Math.round(rate / 1e6));
    this.hist = Array.from({ length: this.sps }, () => new Float32Array(4096)); this.hpos = new Array(this.sps).fill(0); this.acc = new Array(this.sps).fill(0); this.cnt = 0; this.busy = -1;
  }
  push(iq: ArrayLike<number>): void {
    if (!this.hist.length) this.reset(2e6);
    for (let i = 0; i < iq.length; i += 2) {
      const x = iq[i], y = iq[i + 1], d = y * this.pi - x * this.pq; this.pi = x; this.pq = y;
      const a = Math.abs(x) + Math.abs(y); if (a > this.mag) this.mag = a;
      // each sample phase k integrates its own symbol: the symbol ending now belongs to phase (cnt mod sps)
      const k = this.cnt % this.sps; this.cnt++;
      this.acc[k] += d;
      for (let j = 0; j < this.sps; j++) if (j !== k) this.acc[j] += d;
      const sym = this.acc[k]; this.acc[k] = 0;
      this.symbol(k, sym);
    }
  }
  /** per phase: the running period-8 correlation of the last 72 symbols (the preamble's signature) and its energy. */
  private R: number[] = []; private E: number[] = []; private until: number[] = []; private nsym: number[] = [];
  private symbol(k: number, v: number): void {
    if (this.R.length !== this.sps) { this.R = new Array(this.sps).fill(0); this.E = new Array(this.sps).fill(0); this.until = new Array(this.sps).fill(-1); this.nsym = new Array(this.sps).fill(0); }
    const h = this.hist[k], p = this.hpos[k] = (this.hpos[k] + 1) & 4095; h[p] = v; const n = ++this.nsym[k];
    if (this.busy === k) { this.got.push(v - this.bias); if (this.got.length >= this.need) this.decode(); return; }
    if (this.busy >= 0) return;
    const at = (o: number) => h[(p - o + 4096) & 4095];
    this.R[k] += v * at(8) - at(72) * at(80); this.E[k] += Math.abs(v * at(8)) - Math.abs(at(72) * at(80));
    // a preamble is going by: the coded access address ends 256 symbols after it. The correlation passes its threshold
    // well before the preamble's end (out of noise, a few products in) and stays past it into the address, so the
    // window follows the last symbol that passed: the address ends 236 to 256 symbols after it
    if (this.R[k] > 0.7 * this.E[k] && this.E[k] > 0) this.until[k] = n + 270;
    if (this.until[k] < n || n < this.until[k] - 64) return;
    let ca = 0, ea = 0;
    for (let i = 0; i < 256; i++) { const sv = h[(p - 255 + i + 4096) & 4095]; ca += sv * AA_SYMS[i]; ea += Math.abs(sv); }
    if (ca < 0.6 * ea) return;
    // the sample phase that fits best: the one centred on the symbols integrates the most energy (a phase across the
    // edges loses it at every change), then where on it the coded access address ends (now, one symbol ago, or next)
    const energy = (j: number) => { const hj = this.hist[j], pj = this.hpos[j]; let e2 = 0; for (let i = 0; i < 256; i++) e2 += Math.abs(hj[(pj - i + 4096) & 4095]); return e2; };
    let bk = k, be = energy(k); for (let j = 0; j < this.sps; j++) if (j !== k) { const v2 = energy(j); if (v2 > be) { be = v2; bk = j; } }
    const corrAt = (j: number, lag: number) => { const hj = this.hist[j], pj = this.hpos[j] - lag; let c2 = 0, e2 = 0; for (let i = 0; i < 256; i++) { const sv = hj[(pj - 255 + i + 4096) & 4095]; c2 += sv * AA_SYMS[i]; e2 += Math.abs(sv); } return c2 / (e2 || 1); };
    if (bk !== k) {
      const c0 = corrAt(bk, 0), c1 = corrAt(bk, 1);
      if (Math.max(c0, c1) < 0.6) { this.until[k] = -1; this.until[bk] = this.nsym[bk] + 1; return; }   // it ends on that phase's next symbol
      this.lag = c1 > c0 ? 1 : 0;
    } else this.lag = 0;
    // decode on the best phase, from its own history (its last symbol ends within half a symbol of this one's)
    const hb = this.hist[bk], pb = this.hpos[bk] - this.lag;
    this.until.fill(-1); this.busy = bk; this.got = []; this.need = 40 + 16 * 2 * 4;
    // a carrier offset biases the discriminator: the preamble is balanced, so its mean is the bias
    let b = 0; for (let i = 0; i < 80; i++) b += hb[(pb - 335 + i + 4096) & 4095]; this.bias = b / 80;
    this.aaSoft = Array.from({ length: 256 }, (_, i) => hb[(pb - 255 + i + 4096) & 4095] - this.bias);
    for (let i = this.lag; i > 0; i--) this.got.push(hb[(pb + i + 4096) & 4095] - this.bias);   // already past the address on that phase
  }
  private bias = 0; private aaSoft: number[] = []; private lag = 0; private stage = 0; private s: 2 | 8 = 8;
  private despread(sym: number[], s: 2 | 8): number[] {
    if (s === 2) return sym.slice();
    const out: number[] = []; for (let i = 0; i + 3 < sym.length; i += 4) out.push((sym[i] + sym[i + 1] - sym[i + 2] - sym[i + 3]) / 4); return out;
  }
  private decode(): void {
    if (this.stage === 0) {
      // block 1 whole: AA + CI + TERM1
      const code = [...this.despread(this.aaSoft, 8), ...this.despread(this.got.slice(0, 40), 8)];
      const b1 = viterbiK4(code, 37), ci = b1[32] | (b1[33] << 1);
      this.s = ci === 1 ? 2 : 8; this.stage = 1; this.alt = false;
      this.need = 40 + (16 + 8) * 2 * (this.s === 8 ? 4 : 1);   // enough for the header
      return;
    }
    this.finish();
  }
  /** Trying the other S (when the CI's fails). */
  private alt = false;
  private finish(): void {
    const s = this.s, sym = this.got.slice(40), spb = 2 * (s === 8 ? 4 : 1), avail = Math.floor(sym.length / spb);
    const fail = () => { if (!this.alt) { this.alt = true; this.s = s === 8 ? 2 : 8; this.need = 40 + (16 + 8) * 2 * (this.s === 8 ? 4 : 1); if (this.got.length >= this.need) this.finish(); } else this.done(); };
    // the header first: its length says how many symbols to wait for
    const w = whiten(this.channel), hb = viterbiK4(this.despread(sym.slice(0, 24 * spb), s), 24).slice(0, 16).map(b => b ^ w());
    const len = hb.slice(8).reduce((a, b, i) => a | (b << i), 0), type = hb.slice(0, 4).reduce((a, b, i) => a | (b << i), 0);
    if (type !== 7 || len < 1) { fail(); return; }
    const n = (2 + len + 3) * 8, total = n + 3;
    if (avail < total) { this.need = 40 + total * spb; return; }
    const bits = viterbiK4(this.despread(sym.slice(0, total * spb), s), total);
    const ww = whiten(this.channel), data = bits.slice(0, n).map(b => b ^ ww());
    let c = 0x555555; for (const b of data) c = crcStep(c, b);
    if (c !== 0) { fail(); return; }
    const pdu = Array.from({ length: 2 + len }, (_, i) => data.slice(8 * i, 8 * i + 8).reduce((a, b, j2) => a | (b << j2), 0));
    this.onPdu(pdu, s, 20 * Math.log10(this.mag / 256 + 1e-6)); this.done();
  }
  private done(): void { this.busy = -1; this.stage = 0; this.got = []; this.mag = 0; }
}

/** The processor-side wrapper: posts what btle.ts posts, marked with the PHY. */
export function codedReport(emit: Emit, ch: number): (pdu: number[], s: 2 | 8, db: number) => void {
  return (pdu, s, db) => {
    const h = parseExtHeader(pdu);
    emit({ type: 'packet', line: `${'ADV_EXT_IND'.padEnd(15)} ${h ? extLine(h) : 'header does not fit'} ${db.toFixed(0).padStart(4)}dB · Coded S${s}` });
    emit({ type: 'ble', pdu, db, ch, phy: `Coded S${s}` });
  };
}

// ---- transmit side, for tests -----------------------------------------------------------------------------------------
/** An ADV_EXT_IND PDU → the Coded PHY symbol stream (0 / 1), at S = 8 or 2. */
export function codedSymbols(pdu: number[], s: 2 | 8, channel = 37): number[] {
  const w = whiten(channel), bits: number[] = [];
  for (const byte of pdu) for (let i = 0; i < 8; i++) bits.push((byte >> i) & 1);
  let c = 0x555555; for (const b of bits) c = crcStep(c, b);
  for (let i = 23; i >= 0; i--) bits.push((c >> i) & 1);
  const wb = bits.map(b => b ^ w());
  const b1 = conv([...AA_BITS, s === 2 ? 1 : 0, 0, 0, 0, 0]), b2 = conv([...wb, 0, 0, 0]);
  return [...Array.from({ length: 80 }, (_, i) => (PRE[i & 7] + 1) / 2), ...S8(b1), ...(s === 8 ? S8(b2) : b2)];
}
