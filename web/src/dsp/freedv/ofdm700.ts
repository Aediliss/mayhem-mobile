/**
 * FORK: FreeDV 700D and 700E: codec2's OFDM modem (700D: 17 carriers, 18 ms symbols, 2 ms cyclic prefix, a pilot row
 * every 8; 700E: 21 carriers, 14 + 6 ms, every 4), the HRA LDPC codes (hra.ts), the Golden prime interleaver, Codec 2
 * 700C (codec2_700c.ts) and the varicode text. Ported from Codec 2 by David Rowe and Steve Sampson
 * (github.com/drowe67/codec2): ofdm.c (ofdm_create's derived constants, idft / dft, est_timing,
 * est_freq_offset_pilot_corr, ofdm_txframe, ofdm_sync_search_stream, ofdm_demod_core, ofdm_sync_state_machine_voice1 /
 * voice2, ofdm_extract_uw, ofdm_disassemble_qpsk_modem_packet_with_text_amps, qpsk_mod / qpsk_demod), ofdm_mode.c
 * (700D / 700E), interldpc.c (ofdm_ldpc_interleave_tx), freedv_700.c (freedv_comp_short_rx_ofdm), wval.h (±40 Hz).
 * LGPL-2.1. No DOM.
 */
import { HRA_112_112, HRA_56_56, hraEncode, hraDecode, gpInterleave, gpDeinterleave, type HraCode } from './hra.js';
import { Codec2Decoder700C } from './codec2_700c.js';

const TAU = 2 * Math.PI;
const PILOTS = [-1, -1, 1, 1, -1, -1, -1, 1, -1, 1, -1, 1, 1, 1, 1, 1, 1, 1, 1, -1, -1, 1, -1, 1, -1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, -1, 1, 1, 1, 1, 1, -1, -1, -1, -1, -1, -1, 1, -1, 1, -1, 1, -1, -1, 1, -1, 1, 1, 1, 1, -1, 1, -1, 1];
type C = [number, number];

export interface OfdmMode { name: '700D' | '700E'; nc: number; ns: number; ts: number; tcp: number; nuwbits: number; ntxtbits: number; edgePilots: boolean; ftw: number; badUw: number; sm: 'voice1' | 'voice2'; code: HraCode; foffLimiter: boolean }
export const MODE_700D: OfdmMode = { name: '700D', nc: 17, ns: 8, ts: 0.018, tcp: 0.002, nuwbits: 10, ntxtbits: 4, edgePilots: true, ftw: 32, badUw: 3, sm: 'voice1', code: HRA_112_112, foffLimiter: false };
export const MODE_700E: OfdmMode = { name: '700E', nc: 21, ns: 4, ts: 0.014, tcp: 0.006, nuwbits: 12, ntxtbits: 2, edgePilots: false, ftw: 80, badUw: 3, sm: 'voice2', code: HRA_56_56, foffLimiter: true };

/** ofdm_create's derived constants. */
export class OfdmCfg {
  readonly fs = 8000; readonly rs: number; readonly m: number; readonly ncp: number; readonly sps: number; readonly spf: number; readonly bpf: number; readonly rows: number;
  readonly nrxbuf: number; readonly pilots: number[]; readonly doc: number; readonly nlower: number; readonly pilotRe: Float64Array; readonly pilotIm: Float64Array;
  readonly timingNorm: number; readonly uwSym: number[]; readonly nuwframes: number; readonly txUw: number[];
  constructor(readonly mode: OfdmMode) {
    const o = mode; this.rs = 1 / o.ts; this.m = Math.trunc(this.fs / this.rs); this.ncp = Math.trunc(o.tcp * this.fs);
    this.sps = this.m + this.ncp; this.spf = o.ns * this.sps; this.bpf = (o.ns - 1) * o.nc * 2; this.rows = o.ns - 1;
    this.nrxbuf = 3 * this.spf + 3 * this.sps;
    this.pilots = PILOTS.slice(0, o.nc + 2); if (!o.edgePilots) { this.pilots[0] = 0; this.pilots[o.nc + 1] = 0; }
    this.doc = TAU / (this.fs / this.rs); this.nlower = Math.round(1500 / this.rs - o.nc / 2) - 1;
    const t = this.idft(this.pilots.map(p => [p, 0] as C));
    this.pilotRe = new Float64Array(this.sps); this.pilotIm = new Float64Array(this.sps);
    for (let j = 0; j < this.m; j++) { this.pilotRe[this.ncp + j] = t[j][0]; this.pilotIm[this.ncp + j] = t[j][1]; }
    let acc = 0; for (let i = 0; i < this.sps; i++) acc += this.pilotRe[i] ** 2 + this.pilotIm[i] ** 2;
    this.timingNorm = this.sps * acc;
    // the unique word's symbols
    const nuwsyms = o.nuwbits / 2, nd = (o.ns - 1) * o.nc; let step = o.nc + 1;
    if (Math.floor(nuwsyms * step / 2) >= nd) step = o.nc - 1;
    this.uwSym = Array.from({ length: nuwsyms }, (_, i) => Math.floor((i + 1) * step / 2));
    this.nuwframes = Math.ceil((this.uwSym[nuwsyms - 1] + 1) / (this.bpf / 2));
    this.txUw = new Array(o.nuwbits).fill(0);
  }
  /** One symbol's time samples (m) from nc + 2 carrier values (ofdm.c idft, 1/m scaled). */
  idft(v: C[]): C[] {
    const out: C[] = [];
    for (let r = 0; r < this.m; r++) {
      let a = 0, b = 0;
      for (let c = 0; c < v.length; c++) { const ph = (this.nlower + c) * this.doc * r, cr = Math.cos(ph), ci = Math.sin(ph); a += v[c][0] * cr - v[c][1] * ci; b += v[c][0] * ci + v[c][1] * cr; }
      out.push([a / this.m, b / this.m]);
    }
    return out;
  }
}
/** Gray QPSK as qpsk_mod: (b0, b1) → qpsk[(b0 << 1) | b1]. */
const QPSK: C[] = [[1, 0], [0, 1], [0, -1], [-1, 0]];
const qpskMod = (b0: number, b1: number): C => QPSK[(b0 << 1) | b1];

// ---- the transmitter (for the tests) -------------------------------------------------------------------------------------------
/** One modem frame of real audio (amplitude about ±1) from the data bits (112 or 56) and the text bits. */
export function ofdmTx(cfg: OfdmCfg, data: ArrayLike<number>, txt: ArrayLike<number> = [], hz = 0, n0 = 0): Float32Array {
  const o = cfg.mode, cw = hraEncode(o.code, data), n = cw.length / 2;
  const pay: C[] = []; for (let i = 0; i < n; i++) pay.push(qpskMod(cw[2 * i], cw[2 * i + 1]));
  const inter = gpInterleave(pay);
  const nsyms = cfg.bpf / 2, ntxt = o.ntxtbits / 2, syms: C[] = []; let p = 0, u = 0;
  for (let s = 0; s < nsyms - ntxt; s++) { if (u < cfg.uwSym.length && s === cfg.uwSym[u]) { syms.push(qpskMod(cfg.txUw[2 * u], cfg.txUw[2 * u + 1])); u++; } else syms.push(inter[p++]); }
  for (let t = 0; t < ntxt; t++) syms.push(qpskMod(txt[2 * t] ?? 0, txt[2 * t + 1] ?? 0));
  const out = new Float32Array(cfg.spf); let si = 0;
  for (let r = 0; r < o.ns; r++) {
    const row: C[] = Array.from({ length: o.nc + 2 }, () => [0, 0] as C);
    if (r === 0) cfg.pilots.forEach((v, i) => { row[i] = [v, 0]; }); else for (let j = 1; j <= o.nc; j++) row[j] = syms[si++];
    const t = cfg.idft(row);
    for (let k = 0; k < cfg.sps; k++) {   // the real part (after an offset of [hz]); cyclic prefix first
      const [x, y] = t[(k - cfg.ncp + cfg.m) % cfg.m], ph = TAU * hz * (n0 + r * cfg.sps + k) / cfg.fs;
      out[r * cfg.sps + k] = 30 * (x * Math.cos(ph) - y * Math.sin(ph));
    }
  }
  return out;
}

// ---- the receiver ----------------------------------------------------------------------------------------------------------------
export interface OfdmStats { state: 'search' | 'trial' | 'synced'; foffHz: number; snrDb: number; uwErrors: number; frames: number; ldpcOk: number; ldpcBad: number }
export class FreeDv700Rx {
  onBits: (data: Uint8Array, ok: boolean) => void = () => undefined;
  onAudio: (pcm: Int16Array) => void = () => undefined;
  onTxtBits: (bits: number[]) => void = () => undefined;
  readonly cfg: OfdmCfg; readonly codec = new Codec2Decoder700C();
  private br: Float64Array; private bi: Float64Array; private q: number[] = [];
  nin: number; private timingEst = 0; private samplePoint = 0; foffEst = 0; private timingValid = false; timingMx = 0; meanAmp = 0;
  state: 'search' | 'trial' | 'synced' = 'search'; private lowBw = false; private frameCount = 0; private syncCounter = 0; uwErrors = 0;
  private rxSym: C[][]; private rxNp: C[] = []; private rxAmp: number[] = [];
  readonly st = { frames: 0, ok: 0, bad: 0 };
  private wPlus: C[]; private wMinus: C[];
  constructor(mode: OfdmMode = MODE_700D) {
    this.cfg = new OfdmCfg(mode); this.br = new Float64Array(this.cfg.nrxbuf); this.bi = new Float64Array(this.cfg.nrxbuf); this.nin = this.cfg.spf;
    this.rxSym = Array.from({ length: mode.ns + 3 }, () => Array.from({ length: mode.nc + 2 }, () => [0, 0] as C));
    const w = TAU * 40 / 8000; this.wPlus = Array.from({ length: this.cfg.sps }, (_, i) => [Math.cos(w * i), -Math.sin(w * i)]); this.wMinus = this.wPlus.map(([a, b]) => [a, -b] as C);
  }
  stats(): OfdmStats { return { state: this.state, foffHz: this.foffEst, snrDb: 0, uwErrors: this.uwErrors, frames: this.st.frames, ldpcOk: this.st.ok, ldpcBad: this.st.bad }; }
  /** 8 kHz real audio, any length. */
  push(x: ArrayLike<number>): void {
    for (let i = 0; i < x.length; i++) this.q.push(x[i]);
    while (this.q.length >= this.nin) {
      const blk = this.q.splice(0, this.nin), n = this.nin, N = this.cfg.nrxbuf;
      this.br.copyWithin(0, n); this.bi.copyWithin(0, n);
      for (let i = 0; i < n; i++) { this.br[N - n + i] = blk[i]; this.bi[N - n + i] = 0; }
      this.step();
    }
  }
  /** est_timing over rx[at .. at+len): the best start and its normalised correlation. */
  private estTiming(at: number, len: number, wvec: C[], stepN: number, work?: { re: Float64Array; im: Float64Array }): number {
    const c = this.cfg, re = work?.re ?? this.br, im = work?.im ?? this.bi, base = work ? 0 : at, ncorr = len - (c.spf + c.sps);
    let acc = 0; for (let i = 0; i < len; i++) acc += re[base + i] ** 2 + im[base + i] ** 2;
    const av = 1 / (2 * Math.sqrt(c.timingNorm * acc / len) + 1e-12);
    let best = -1, bt = 0;
    for (let i = 0; i < ncorr; i += stepN) {
      let a1 = 0, b1 = 0, a2 = 0, b2 = 0;
      for (let j = 0; j < c.sps; j++) {
        const [wr, wi] = wvec[j], x = base + i + j, y = x + c.spf;
        a1 += re[x] * wr - im[x] * wi; b1 += re[x] * wi + im[x] * wr; a2 += re[y] * wr - im[y] * wi; b2 += re[y] * wi + im[y] * wr;
      }
      const v = (Math.hypot(a1, b1) + Math.hypot(a2, b2)) * av;
      if (v > best) { best = v; bt = i; }
    }
    this.timingMx = best; this.timingValid = Math.hypot(re[base + bt], im[base + bt]) > 0 && best > 0.3;
    return bt;
  }
  private wvec(fcoarse: number): C[] {
    const c = this.cfg; return Array.from({ length: c.sps }, (_, j) => {
      const pr = c.pilotRe[j], pi = -c.pilotIm[j];   // conj(pilot)
      if (fcoarse === 0) return [pr, pi] as C;
      const [a, b] = fcoarse > 0 ? this.wPlus[j] : this.wMinus[j];   // +40: wval·conj(p); −40: conj(wval·p) = conj(wval)·conj(p)
      return [a * pr - b * pi, a * pi + b * pr] as C;
    });
  }
  private step(): void {
    const c = this.cfg;
    if (this.state === 'search') {
      // ofdm_sync_search_stream
      const st = c.spf + c.sps, en = st + 2 * c.spf + c.sps;
      let best = -1, ct = 0, fc = 0, valid = false;
      for (const f of [-40, 0, 40]) { const t = this.estTiming(st, en - st, this.wvec(f), 2); if (this.timingMx > best) { best = this.timingMx; ct = t; fc = f; valid = this.timingValid; } }
      this.foffEst = this.pilotCorr(st, ct, fc) + fc; this.timingValid = valid; this.timingMx = best;
      if (valid) { this.nin = ct; this.samplePoint = this.timingEst = 0; } else this.nin = c.spf;
      this.machine(null);
      return;
    }
    this.demod();
    // the packet is one frame (np = 1): UW, then the payload when it is complete
    const rxUw: number[] = [];
    for (let u = 0; u < c.uwSym.length; u++) { const [b0, b1] = this.qpskDemod(this.rxNp[c.uwSym[u]]); rxUw.push(b0, b1); }
    this.packet();
    this.machine(rxUw);
  }
  private pilotCorr(st: number, t: number, fc: number): number {
    const c = this.cfg, w = this.wvec(fc); let best = 0, fe = 0;
    for (let f = -20; f < 20; f++) {
      const d = -TAU * f / c.fs; let a1 = 0, b1 = 0, a2 = 0, b2 = 0;
      for (let i = 0; i < c.sps; i++) {
        const cr = Math.cos(d * i), ci = Math.sin(d * i), [wr, wi] = w[i], sr = wr * cr - wi * ci, si = wr * ci + wi * cr, x = st + t + i, y = x + c.spf;
        a1 += this.br[x] * sr - this.bi[x] * si; b1 += this.br[x] * si + this.bi[x] * sr; a2 += this.br[y] * sr - this.bi[y] * si; b2 += this.br[y] * si + this.bi[y] * sr;
      }
      const v = Math.hypot(a1, b1) + Math.hypot(a2, b2); if (v > best) { best = v; fe = f; }
    }
    return fe;
  }
  /** One symbol's carriers (dft) from m samples at [st], the offset taken out. */
  private dft(st: number, woff: number, out: C[]): void {
    const c = this.cfg;
    for (let col = 0; col < c.mode.nc + 2; col++) {
      const t = (c.nlower + col) * c.doc; let a = 0, b = 0;
      for (let r = 0; r < c.m; r++) {
        const j = st + r, ph = -woff * j, xr = this.br[j] * Math.cos(ph) - this.bi[j] * Math.sin(ph), xi = this.br[j] * Math.sin(ph) + this.bi[j] * Math.cos(ph);
        const cr = Math.cos(-t * r), ci = Math.sin(-t * r); a += xr * cr - xi * ci; b += xr * ci + xi * cr;
      }
      out[col] = [a, b];
    }
  }
  private demod(): void {
    const c = this.cfg, o = c.mode, woff = TAU * this.foffEst / c.fs, prevT = this.timingEst;
    // fine timing on the pilots either side
    {
      const st = c.sps + c.spf - Math.floor(o.ftw / 2) + this.timingEst, en = st + c.spf - 1 + c.sps + o.ftw, n = en - st;
      const re = new Float64Array(n), im = new Float64Array(n);
      for (let j = 0, i = st; i < en; j++, i++) { const ph = -woff * i; re[j] = this.br[i] * Math.cos(ph) - this.bi[i] * Math.sin(ph); im[j] = this.br[i] * Math.sin(ph) + this.bi[i] * Math.cos(ph); }
      const ft = this.estTiming(0, n, this.wvec(0), 1, { re, im });
      this.timingEst += ft - Math.ceil(o.ftw / 2) + 1;
      this.samplePoint = Math.max(this.timingEst + 4, this.samplePoint); this.samplePoint = Math.min(this.timingEst + c.ncp - 4, this.samplePoint);
    }
    const S = this.rxSym;
    this.dft(c.sps + 1 + this.samplePoint, woff, S[0]);
    for (let rr = 0; rr < o.ns + 1; rr++) this.dft(c.sps + c.spf + rr * c.sps + 1 + this.samplePoint, woff, S[rr + 1]);
    this.dft(c.sps + 3 * c.spf + 1 + this.samplePoint, woff, S[o.ns + 2]);
    // frequency tracking from the two pilot rows a frame apart
    {
      let a1 = 0, b1 = 0, a2 = 0, b2 = 0; for (const [x, y] of S[1]) { a1 += x; b1 += y; } for (const [x, y] of S[o.ns + 1]) { a2 += x; b2 += y; }
      let fe = Math.atan2(a1 * b2 - b1 * a2 + 0, a1 * a2 + b1 * b2 + 1e-6) * c.rs / (TAU * o.ns);
      if (o.foffLimiter) fe = Math.max(-1, Math.min(1, fe));
      this.foffEst += 0.1 * fe;
    }
    // phase (and amplitude) per carrier from the pilots: two rows, or 3 carriers × four rows once locked
    const ph = new Float64Array(o.nc + 2), amp = new Float64Array(o.nc + 2), P = c.pilots;
    for (let i = 1; i <= o.nc; i++) {
      let a = 0, b = 0;
      const add = (row: C[], j: number) => { a += row[j][0] * P[j]; b += row[j][1] * P[j]; };
      if (this.lowBw) { for (let j = i - 1; j <= i + 1; j++) { add(S[1], j); add(S[o.ns + 1], j); add(S[0], j); add(S[o.ns + 2], j); } a /= 12; b /= 12; }
      else { add(S[1], i); add(S[o.ns + 1], i); a /= 2; b /= 2; }
      ph[i] = Math.atan2(b, a); amp[i] = Math.hypot(a, b);
    }
    this.rxNp = []; this.rxAmp = []; let sum = 0;
    for (let rr = 0; rr < c.rows; rr++) for (let i = 1; i <= o.nc; i++) {
      const [x, y] = S[rr + 2][i], cr = Math.cos(-ph[i]), ci = Math.sin(-ph[i]);
      this.rxNp.push([x * cr - y * ci, x * ci + y * cr]); this.rxAmp.push(amp[i]); sum += amp[i];
    }
    this.meanAmp = 0.9 * this.meanAmp + 0.1 * sum / (c.rows * o.nc);
    // the timing drifts: a quarter symbol more or less next time
    this.nin = c.spf;
    const thresh = c.sps / 8, tshift = c.sps / 4;
    if (this.timingEst > thresh) { this.nin = c.spf + tshift; this.timingEst -= tshift; this.samplePoint -= tshift; }
    else if (this.timingEst < -thresh) { this.nin = c.spf - tshift; this.timingEst += tshift; this.samplePoint += tshift; }
    void prevT;
    this.st.frames++;
  }
  private qpskDemod([x, y]: C): [number, number] { const r = Math.SQRT1_2, a = x * r - y * r, b = x * r + y * r; return [b <= 0 ? 1 : 0, a <= 0 ? 1 : 0]; }
  private packet(): void {
    const c = this.cfg, o = c.mode, nsyms = c.bpf / 2, ntxt = o.ntxtbits / 2, pay: C[] = [], amps: number[] = [];
    for (let s = 0, u = 0; s < nsyms - ntxt; s++) { if (u < c.uwSym.length && s === c.uwSym[u]) { u++; continue; } pay.push(this.rxNp[s]); amps.push(this.rxAmp[s]); }
    const txt: number[] = []; for (let s = nsyms - ntxt; s < nsyms; s++) txt.push(...this.qpskDemod(this.rxNp[s]));
    const de = gpDeinterleave(pay), deA = gpDeinterleave(amps);
    // LLRs (positive = 0): the rotated components against the amplitude, EsNo 3 as freedv uses
    const llr = new Float64Array(2 * de.length), m = this.meanAmp || 1, k = 2 * Math.SQRT2 * 3;
    de.forEach(([x, y], i) => { const r = Math.SQRT1_2, a = (x * r - y * r) / m, b = (x * r + y * r) / m, g = (deA[i] ?? m) / m; llr[2 * i] = k * b * g; llr[2 * i + 1] = k * a * g; });
    const d = hraDecode(o.code, llr);
    if (d.ok) this.st.ok++; else this.st.bad++;
    this.onBits(d.bits, d.ok);
    if (this.state !== 'search') {
      for (let f = 0; f < d.bits.length / 28; f++) {
        const b = new Uint8Array(4); for (let i = 0; i < 28; i++) if (d.bits[f * 28 + i]) b[i >> 3] |= 0x80 >> (i & 7);
        this.onAudio(this.codec.decode(b));
      }
      this.onTxtBits(txt);
    }
  }
  private machine(rxUw: number[] | null): void {
    const c = this.cfg, o = c.mode; let next = this.state;
    if (this.state === 'search' && this.timingValid) { this.frameCount = 0; this.syncCounter = 0; next = 'trial'; }
    if (rxUw && (this.state === 'synced' || this.state === 'trial')) {
      this.frameCount++; this.uwErrors = rxUw.reduce((a, v, i) => a + (v ^ c.txUw[i]), 0);
      if (o.sm === 'voice1') {
        if (this.state === 'trial') {
          if (this.uwErrors > 2) { this.syncCounter++; this.frameCount = 0; }
          if (this.syncCounter === 2) { next = 'search'; this.lowBw = false; }
          if (this.frameCount === 4) { next = 'synced'; this.lowBw = true; }
        } else { if (this.uwErrors > 2) this.syncCounter++; else this.syncCounter = 0; if (this.syncCounter > 6) { next = 'search'; this.lowBw = false; } }
      } else {
        if (this.state === 'trial') next = this.uwErrors <= o.badUw ? 'synced' : 'search';
        else { if (this.uwErrors > o.badUw) this.syncCounter++; else this.syncCounter = 0; if (this.syncCounter === 6) next = 'search'; }
      }
    }
    if (next === 'search' && this.state !== 'search') this.nin = c.spf;
    this.state = next;
  }
}
