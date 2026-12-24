/**
 * FORK: FUNcube telemetry (AO-73 / FUNcube-1, UKube-1, EO-88 / Nayif-1 and the FUNcube-style JY1Sat), receive only,
 * from the HAM receiver's USB audio. The downlink is DBPSK at 1200 baud carrying AO-40 FEC frames (ao40.ts) of 256
 * bytes: a header byte (satellite 2 bits, frame type 6), the real-time telemetry, then 200 bytes of whole-orbit data,
 * high-resolution samples or a "fitter message" (text). Layouts from gr-satellites' telemetry/funcube.py
 * (GPL-3.0-or-later, Daniel Estevez).
 * Modem (our own): 9600 Hz; the carrier found from the line that squaring BPSK makes at twice it (an FFT of x² every
 * half second, 300-2700 Hz); mixed down, a one-symbol moving average; each of the 8 sample phases differentially
 * detected (the symbol against the one before) into its own 5200-symbol history, the distributed sync vector
 * looked for in each; a match (≤ 8 errors, either polarity) is decoded and the Reed-Solomon decides.
 */
import { fft } from '../../fft.js';
import { ftxShared } from '../ham/ft8.js';
import type { DigitalDecoder } from '../ham/digital.js';
import { AO40_COLS, AO40_ROWS, AO40_SYMBOLS, AO40_SYNC, ao40Decode, ao40Encode } from './ao40.js';

const FS = 9600, SPS = 8, BAUD = 1200, NFFT = 8192;
const SYNC = Array.from(AO40_SYNC, c => c === '1' ? 1 : 0);

export interface FuncubeTlm {
  sat: string; frameType: string; seq?: number; batteryMv?: number; photoMa?: number; eclipse?: boolean; safeMode?: boolean;
  rfTempC?: number; message?: string; fixed: number; raw: number[];
}

const FT_FC1 = ['WO1', 'WO2', 'WO3', 'WO4', 'WO5', 'WO6', 'WO7', 'WO8', 'WO9', 'WO10', 'WO11', 'WO12', 'HR1', 'FM1', 'FM2', 'FM3', 'HR2', 'FM4', 'FM5', 'FM6', 'HR3', 'FM7', 'FM8', 'FM9'];
const FT_EXT = ['WO1', 'WO2', 'WO3', 'WO4', 'WO5', 'WO6', 'WO7', 'WO8', 'WO9', 'WO10', 'WO11', 'WO12', 'HR1', 'HR2', 'HR3', 'HR4', 'HR5', 'FM1', 'FM2', 'FM3', 'FM4', 'FM5', 'FM6', 'FM7'];

/** 256 frame bytes → the fields shown. */
export function funcubeParse(d: Uint8Array, fixed = 0): FuncubeTlm {
  const bits = (at: number, n: number) => { let v = 0; for (let i = 0; i < n; i++) v = v * 2 + ((d[(at + i) >> 3] >> (7 - ((at + i) & 7))) & 1); return v; };
  const satid = d[0] >> 6, ft = d[0] & 63;
  const ext = satid === 3 ? d[1] : -1;
  const sat = satid === 0 ? 'FUNcube-1 EM' : satid === 1 ? 'UKube-1 (FUNcube-2)' : satid === 2 ? 'AO-73 (FUNcube-1)' : ext === 8 ? 'EO-88 (Nayif-1)' : `FUNcube-style ext ${ext}`;
  const frameType = (satid === 3 ? FT_EXT : FT_FC1)[ft] ?? `type ${ft}`;
  const t: FuncubeTlm = { sat, frameType, fixed, raw: Array.from(d) };
  if (satid === 0 || satid === 2) {   // FUNcube-1 real time: 55 bytes after the header
    const R = 8;
    t.photoMa = bits(R + 48, 16); t.batteryMv = bits(R + 64, 16);
    t.rfTempC = Math.round((-0.857 * bits(R + 308, 8) + 193.672) * 10) / 10;
    t.seq = bits(R + 392, 24); t.eclipse = bits(R + 435, 1) === 1; t.safeMode = bits(R + 436, 1) === 1;
  } else if (ext === 8) {             // Nayif-1: 54 bytes after the two header bytes
    const R = 16;
    t.batteryMv = bits(R + 42, 14);
    t.seq = bits(R + 384, 24); t.eclipse = bits(R + 384 + 43, 1) === 1; t.safeMode = bits(R + 384 + 44, 1) === 1;
  }   // UKube-1's real-time layout is longer: the header only
  if (frameType.startsWith('FM')) {
    const p = d.subarray(56, 256); let s = '';
    for (const c of p) { if (c === 0) break; s += c >= 32 && c < 127 ? String.fromCharCode(c) : c === 10 || c === 13 ? ' ' : ''; }
    t.message = s.trim();
  }
  return t;
}

export function funcubeLine(t: FuncubeTlm): string {
  const parts = [`${t.sat} ${t.frameType}`];
  if (t.seq !== undefined) parts.push(`seq ${t.seq}`);
  if (t.batteryMv !== undefined) parts.push(`batt ${t.batteryMv} mV`);
  if (t.photoMa !== undefined) parts.push(`solar ${t.photoMa} mA`);
  if (t.rfTempC !== undefined) parts.push(`RF ${t.rfTempC} °C`);
  if (t.eclipse !== undefined) parts.push(t.eclipse ? 'eclipse' : 'sunlit');
  if (t.safeMode) parts.push('SAFE MODE');
  parts.push(`RS fixed ${t.fixed}`);
  return parts.join(' · ') + (t.message ? `\n  “${t.message}”` : '');
}

export class FuncubeDecoder implements DigitalDecoder {
  readonly name = 'FUNCUBE';
  confidence = 0;
  onText: (t: string, meta?: string) => void = () => {};
  onFrame: (t: FuncubeTlm) => void = () => {};
  /** The carrier (Hz in the audio), as found. */
  carrierHz = 0;
  private readonly rs = new ftxShared.SincResampler(48_000, FS, 32);
  private readonly sq = new Float32Array(NFFT); private sqN = 0;
  private ph = 0; private n = 0;
  private readonly mr = new Float32Array(SPS); private readonly mi = new Float32Array(SPS); private ar = 0; private ai = 0;
  private readonly pr = new Float32Array(SPS); private readonly pi = new Float32Array(SPS);
  private readonly hist = Array.from({ length: SPS }, () => new Float32Array(AO40_SYMBOLS));
  private readonly head = new Int32Array(SPS); private readonly count = new Int32Array(SPS);
  private hold = 0;
  private early: number[] = [];
  push(a: Float32Array, n: number): void { this.rs.process(a, n, v => this.sample(v)); }
  reset(): void {
    this.rs.reset(); this.sqN = 0; this.carrierHz = 0; this.ph = 0; this.n = 0; this.ar = 0; this.ai = 0; this.mr.fill(0); this.mi.fill(0);
    this.head.fill(0); this.count.fill(0); this.hold = 0; this.confidence = 0; this.early = [];
  }

  private sample(x: number): void {
    // the carrier: twice it is a line in x²
    this.sq[this.sqN++] = x * x;
    if (this.sqN === NFFT) { this.findCarrier(); this.sq.copyWithin(0, NFFT / 2); this.sqN = NFFT / 2; }
    // what came before the first carrier estimate waits for it, so a recording that starts on a frame gives that frame
    if (!this.carrierHz) { this.early.push(x); if (this.early.length > NFFT) this.early.shift(); return; }
    if (this.early.length) { const e = this.early; this.early = []; for (const v of e) this.symbol(v); }
    this.symbol(x);
  }
  private symbol(x: number): void {
    const r = x * Math.cos(this.ph), q = -x * Math.sin(this.ph);
    this.ph += 2 * Math.PI * this.carrierHz / FS; if (this.ph > 2 * Math.PI) this.ph -= 2 * Math.PI;
    const k = this.n % SPS;
    this.ar += r - this.mr[k]; this.ai += q - this.mi[k]; this.mr[k] = r; this.mi[k] = q;
    // phase k's symbol: this one against the one a symbol ago (the same k); a change of phase is a 1
    const soft = -(this.ar * this.pr[k] + this.ai * this.pi[k]); this.pr[k] = this.ar; this.pi[k] = this.ai;
    const h = this.hist[k]; h[this.head[k]] = soft; this.head[k] = (this.head[k] + 1) % AO40_SYMBOLS; this.count[k]++;
    this.n++;
    if (this.hold > 0) { this.hold--; return; }
    if (this.count[k] >= AO40_SYMBOLS) this.look(k);
  }
  private findCarrier(): void {
    const re = Float32Array.from(this.sq), im = new Float32Array(NFFT);
    let mean = 0; for (const v of re) mean += v; mean /= NFFT; for (let i = 0; i < NFFT; i++) re[i] -= mean;
    fft(re, im);
    const lo = Math.round(600 / FS * NFFT), hi = Math.round(5400 / FS * NFFT); let best = lo, bp = 0; const p: number[] = [];
    // a second line in x² sits at the symbol rate whatever the carrier is: it is not one
    const baudBin = Math.round(BAUD / FS * NFFT);
    for (let i = lo; i <= hi; i++) { if (Math.abs(i - baudBin) <= 3) continue; const v = re[i] * re[i] + im[i] * im[i]; p.push(v); if (v > bp) { bp = v; best = i; } }
    p.sort((a, b) => a - b); const med = p[p.length >> 1] || 1e-30;
    if (bp < 30 * med) return;   // no line: keep the last carrier
    // a parabola through the peak's bins
    const v = (i: number) => Math.sqrt(re[i] * re[i] + im[i] * im[i]), a = v(best - 1), b = v(best), c = v(best + 1);
    const off = (a - c) / (2 * (a - 2 * b + c) || 1);
    this.carrierHz = (best + (Math.abs(off) < 1 ? off : 0)) * FS / NFFT / 2;
  }
  private look(k: number): void {
    const h = this.hist[k], start = this.head[k];   // the oldest symbol
    let e = 0; for (let j = 0; j < AO40_ROWS; j++) e += (h[(start + j * AO40_COLS) % AO40_SYMBOLS] > 0 ? 1 : 0) ^ SYNC[j];
    if (e > 8 && e < AO40_ROWS - 8) return;
    const sgn = e <= 8 ? 1 : -1, frame = new Float32Array(AO40_SYMBOLS);
    let norm = 0; for (let i = 0; i < AO40_SYMBOLS; i++) { frame[i] = sgn * h[(start + i) % AO40_SYMBOLS]; norm += Math.abs(frame[i]); }
    norm = AO40_SYMBOLS / (norm || 1); for (let i = 0; i < AO40_SYMBOLS; i++) frame[i] *= norm;
    const r = ao40Decode(frame);
    if (!r) { this.confidence *= 0.9; return; }
    this.hold = (AO40_SYMBOLS - 200) * SPS;   // the next frame starts a frame later
    this.confidence = 1;
    const t = funcubeParse(r.data, r.fixed);
    this.onFrame(t);
    this.onText(funcubeLine(t) + '\n', `FUNcube DBPSK 1200 Bd · carrier ${Math.round(this.carrierHz)} Hz`);
  }
}

/** Test signal: frames → DBPSK audio at [carrierHz], [rate] (raised-cosine edges over a quarter symbol). */
export function funcubeAudio(frames: Uint8Array[], carrierHz: number, rate: number, amp = 0.5, leadS = 1): Float32Array {
  const bits: number[] = []; for (const f of frames) bits.push(...ao40Encode(f));
  const spb = rate / BAUD, lead = Math.round(leadS * rate), n = lead * 2 + Math.round(bits.length * spb), out = new Float32Array(n);
  const phase: number[] = [0]; for (const b of bits) phase.push(phase[phase.length - 1] ^ b);
  for (let i = 0; i < n; i++) {
    const t = (i - lead) / spb, k = Math.floor(t);
    let s: number;
    if (t < 0) s = 1; else if (k >= bits.length) s = phase[bits.length] ? -1 : 1;
    else {
      const cur = phase[k + 1] ? -1 : 1, prev = phase[k] ? -1 : 1, f = t - k;
      s = f < 0.25 ? prev + (cur - prev) * 0.5 * (1 - Math.cos(Math.PI * f / 0.25)) : cur;
    }
    out[i] = amp * s * Math.cos(2 * Math.PI * carrierHz * i / rate);
  }
  return out;
}
