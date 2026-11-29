/**
 * FORK: a GSM downlink broadcast carrier (C0, timeslot 0), receive only: the cell's identity and network. Written from
 * 3GPP TS 45.002 (bursts, the 51-multiframe), 45.004 (GMSK, BT 0.3, differential encoding: after taking out j^k the
 * signal is the data bits as ±1 with some intersymbol interference) and 45.003 (coding, in coding.ts). At four
 * samples a symbol a timeslot is 625 samples and a TDMA frame 5000: the FCCH (a pure tone, the phase stepping π/8 a
 * sample for 148 symbols) gives the timing and the frequency offset; the SCH, one frame later, the BSIC and the frame
 * number; from then on every burst's place is known. Each burst: its training sequence finds the sample phase and the
 * channel (five taps), a 16-state Viterbi (MLSE) gives the bits. BCCH blocks (frames 2–5 of each 51-multiframe) give
 * System Information; each SCH after the first keeps the timing and frequency. No DOM.
 */
import { SYNC_BITS, TSC, schDecode, xcchDecode, type Sch } from './coding.js';
import { parseSi, type GsmSi } from './si.js';
import type { Emit, IqProcessor } from '../core.js';

export const GSM_SYMBOL_RATE = 1_625_000 / 6, SPS = 4;
const FRAME = 5000, M = 1 << 20;

type C = [number, number];
/** One burst's detected bits (±1 soft) given its start sample, the known training (bits and first symbol), a search of ±[win] samples. */
export function burstBits(x: (i: number) => C, start: number, train: number[], at: number, win: number): { bits: number[]; quality: number; shift: number } {
  // reference symbols s_k = j^k (1 − 2 b_k) over the training
  const ref = (k: number): C => { const v = 1 - 2 * train[k - at], q = k & 3; return q === 0 ? [v, 0] : q === 1 ? [0, v] : q === 2 ? [-v, 0] : [0, -v]; };
  let best = -1, bt = 0;
  for (let d = -win; d <= win; d++) {
    let cr = 0, ci = 0, e = 0;
    for (let k = at + 5; k < at + train.length - 5; k++) { const [yr, yi] = x(start + d + SPS * k), [sr, si] = ref(k); cr += yr * sr + yi * si; ci += yi * sr - yr * si; e += yr * yr + yi * yi; }
    const m = (cr * cr + ci * ci) / (e || 1); if (m > best) { best = m; bt = d; }
  }
  const s0 = start + bt;
  // the channel: five taps h[−2..2] by correlation over the training's middle (its autocorrelation is flat there)
  const h: C[] = [];
  const mid0 = at + 5, mid1 = at + train.length - 5;
  for (let m = -2; m <= 2; m++) {
    let hr = 0, hi = 0, n = 0;
    for (let k = mid0; k < mid1; k++) { const j = k - m; if (j < at || j >= at + train.length) continue; const [yr, yi] = x(s0 + SPS * k), [sr, si] = ref(j); hr += yr * sr + yi * si; hi += yi * sr - yr * si; n++; }
    h.push([hr / (n || 1), hi / (n || 1)]);
  }
  // quality: the training's fit with this channel
  let fit = 0, tot = 0;
  for (let k = at + 2; k < at + train.length - 2; k++) {
    let pr = 0, pi = 0; for (let m = -2; m <= 2; m++) { const [sr, si] = ref(k - m), [a, b] = h[m + 2]; pr += a * sr - b * si; pi += a * si + b * sr; }
    const [yr, yi] = x(s0 + SPS * k); fit += (yr - pr) ** 2 + (yi - pi) ** 2; tot += yr * yr + yi * yi;
  }
  const quality = 1 - fit / (tot || 1);
  // MLSE over 148 symbols: state = the last four bits; y_k is predicted from bits k−2..k+2
  const NS = 16, N = 148, prev = new Uint8Array((N + 2) * NS);
  let cur = new Float64Array(NS).fill(1e30), nxt = new Float64Array(NS); cur[0] = 0;   // tail bits: zeros
  const sym = (b: number, k: number): C => { const v = 1 - 2 * b, q = k & 3; return q === 0 ? [v, 0] : q === 1 ? [0, v] : q === 2 ? [-v, 0] : [0, -v]; };
  // at step t the new bit is b_t (t = 0..N+1, the last two past the end are tail zeros); y_{t−2} is then complete
  for (let t = 0; t < N + 2; t++) {
    nxt.fill(1e30);
    const k = t - 2, [yr, yi] = k >= 0 ? x(s0 + SPS * k) : [0, 0];
    for (let s = 0; s < NS; s++) {
      if (cur[s] >= 1e29) continue;
      for (let b = 0; b < 2; b++) {
        if (b === 1 && (t < 3 || t >= N - 3)) continue;   // tail bits (and past the end): zeros
        let m = cur[s];
        if (k >= 0) {
          // bits b_{k+2} (= new), b_{k+1}, b_k, b_{k−1}, b_{k−2} from the state (newest at bit 0)
          let pr = 0, pi = 0;
          for (let mm = -2; mm <= 2; mm++) { const idx = k - mm, bit = mm === -2 ? b : (s >> (mm + 1)) & 1; const [sr, si] = sym(bit, idx); const [a, c] = h[mm + 2]; pr += a * sr - c * si; pi += a * si + c * sr; }
          m += (yr - pr) ** 2 + (yi - pi) ** 2;
        }
        const ns = ((s << 1) | b) & 15;
        if (m < nxt[ns]) { nxt[ns] = m; prev[t * NS + ns] = s; }
      }
    }
    [cur, nxt] = [nxt, cur];
  }
  const bitsOut = new Array<number>(N + 2); let s = 0, bm = Infinity; for (let i = 0; i < NS; i++) if (cur[i] < bm) { bm = cur[i]; s = i; }
  for (let t = N + 1; t >= 0; t--) { bitsOut[t] = s & 1; s = prev[t * NS + s]; }
  return { bits: bitsOut.slice(0, N).map(b => (b ? 1 : -1)), quality, shift: bt };
}

export interface GsmCell { arfcn: number; bsic: number; ncc: number; bcc: number; fn: number; cfoHz: number; si: Record<string, GsmSi>; mcc?: string; mnc?: string; operator?: string; lac?: number; cellId?: number; blocks: number; bad: number }

/** Complex samples at 4 samples a symbol (1.0833 MS/s). */
export class GsmRx {
  onCell: (c: GsmCell) => void = () => undefined;
  onSi: (si: GsmSi, fn: number) => void = () => undefined;
  arfcn = 0;
  private re = new Float32Array(M); private im = new Float32Array(M); private n = 0;
  private pr = 0; private pi = 0;
  private run = 0;
  /** rad / sample removed from the samples as they come in (a running oscillator). */
  private cfo = 0; private ph = 0;
  private state: 'search' | 'sch' | 'track' = 'search';
  private schAt = 0;   // sample where the expected SCH burst starts (state 'sch'), or the last SCH's (track)
  private next: { kind: 'sch' | 'bcch'; fn: number; at: number }[] = [];
  private bcch: number[][] = []; private misses = 0;
  cell: GsmCell | null = null;
  get locked(): boolean { return this.state === 'track'; }
  reset(): void { this.n = 0; this.cfo = 0; this.ph = 0; this.cell = null; this.bcch = []; this.misses = 0; this.toSearch(); }
  private x = (i: number): C => [this.re[i & (M - 1)], this.im[i & (M - 1)]];
  push(iq: ArrayLike<number>, m = iq.length >> 1): void {
    for (let k = 0; k < m; k++) {
      // the frequency offset out (oscillator on the sample count)
      this.ph -= this.cfo; if (this.ph < -Math.PI) this.ph += 2 * Math.PI;
      const c = Math.cos(this.ph), s = Math.sin(this.ph), a0 = iq[2 * k], b0 = iq[2 * k + 1], a = a0 * c - b0 * s, b = a0 * s + b0 * c;
      const n = this.n++; this.re[n & (M - 1)] = a; this.im[n & (M - 1)] = b;
      if (this.state === 'search') this.searchStep(n, a, b);
      else if (this.next.length && n >= this.next[0].at + 160 * SPS) this.burst(this.next.shift()!);
    }
  }
  /**
   * FCCH: x[n]·x*[n−1] summed over 480 samples. A tone keeps it coherent (|Σ| near Σ|·|) at an angle of π/8 plus the
   * offset; GMSK data turns it about zero, noise not at all. Offsets up to ±0.25 rad/sample (±43 kHz) are taken.
   */
  private searchStep(n: number, a: number, b: number): void {
    const pr = a * this.pr + b * this.pi, pi = b * this.pr - a * this.pi; this.pr = a; this.pi = b;
    // one symbol back (4 samples): a tone turns by a constant there too, GMSK data by ±π/2, so this sum is what tells them apart
    const h = n & 3, qr = a * this.lagR[h] + b * this.lagI[h], qi = b * this.lagR[h] - a * this.lagI[h]; this.lagR[h] = a; this.lagI[h] = b;
    const W = 480, j = n % W, mg = Math.hypot(pr, pi), mq = Math.hypot(qr, qi);
    this.sr += pr - this.ringR[j]; this.si += pi - this.ringI[j]; this.sm += mg - this.ringM[j];
    this.s4r += qr - this.r4R[j]; this.s4i += qi - this.r4I[j]; this.s4m += mq - this.r4M[j];
    this.ringR[j] = pr; this.ringI[j] = pi; this.ringM[j] = mg; this.r4R[j] = qr; this.r4I[j] = qi; this.r4M[j] = mq;
    if (n % 4096 === 0) {
      this.sr = this.si = this.sm = this.s4r = this.s4i = this.s4m = 0;
      for (let i = 0; i < W; i++) { this.sr += this.ringR[i]; this.si += this.ringI[i]; this.sm += this.ringM[i]; this.s4r += this.r4R[i]; this.s4i += this.r4I[i]; this.s4m += this.r4M[i]; }
    }
    if (n < W) return;
    const ang = Math.atan2(this.si, this.sr), coh = Math.hypot(this.s4r, this.s4i) / (this.s4m || 1);
    if (coh > 0.6 && Math.abs(ang - Math.PI / 8) < 0.25) { if (coh > this.bestCoh) { this.bestCoh = coh; this.bestAng = Math.atan2(this.s4i, this.s4r) / 4; this.bestAng1 = ang; } if (!this.run++) this.runStart = n; return; }
    if (this.run > 40) {
      // the windows that held the tone are centred on it (a window's end is half a window past its middle); the SCH
      // starts one frame after the FCCH began. The offset: the one-symbol turn (finer), its π/2 ambiguity settled by the one-sample angle
      const fcchStart = Math.round((this.runStart + n) / 2 - W / 2 - 74 * SPS);
      let d = this.bestAng - Math.PI / 8; const step = Math.PI / 2; d -= step * Math.round((d - (this.bestAng1 - Math.PI / 8)) / step);
      this.cfo0 = this.cfo; this.cfo += d;
      this.state = 'sch'; this.schAt = fcchStart + FRAME;
      this.next = [{ kind: 'sch', fn: -1, at: this.schAt }];
    }
    this.run = 0; this.bestCoh = 0;
  }
  private lagR = new Float32Array(4); private lagI = new Float32Array(4);
  private r4R = new Float32Array(480); private r4I = new Float32Array(480); private r4M = new Float32Array(480);
  private s4r = 0; private s4i = 0; private s4m = 0; private bestAng1 = 0;
  private ringR = new Float32Array(480); private ringI = new Float32Array(480); private ringM = new Float32Array(480);
  private sr = 0; private si = 0; private sm = 0; private bestCoh = 0; private bestAng = 0; private runStart = 0; private cfo0 = 0;
  private toSearch(): void { this.state = 'search'; this.next = []; this.run = 0; this.bestCoh = 0; this.sr = this.si = this.sm = this.s4r = this.s4i = this.s4m = 0; this.ringR.fill(0); this.ringI.fill(0); this.ringM.fill(0); this.r4R.fill(0); this.r4I.fill(0); this.r4M.fill(0); }
  private burst(j: { kind: 'sch' | 'bcch'; fn: number; at: number }): void {
    if (j.kind === 'sch') {
      const r = burstBits(this.x, j.at, SYNC_BITS, 42, this.state === 'sch' ? 48 : 6);
      const sch = r.quality > 0.3 ? schDecode([...r.bits.slice(3, 42), ...r.bits.slice(106, 145)]) : null;
      if (!sch) { if (this.state === 'sch') { this.cfo = this.cfo0; this.toSearch(); } else if (++this.misses > 4) this.toSearch(); else this.plan(j.at + r.shift, j.fn); return; }
      this.misses = 0;
      // the residual offset: the training's first and second halves turn apart by it
      this.refineCfo(j.at + r.shift);
      this.state = 'track'; this.schAt = j.at + r.shift;
      this.cell ??= { arfcn: this.arfcn, bsic: sch.bsic, ncc: sch.ncc, bcc: sch.bcc, fn: sch.fn, cfoHz: 0, si: {}, blocks: 0, bad: 0 };
      Object.assign(this.cell, { bsic: sch.bsic, ncc: sch.ncc, bcc: sch.bcc, fn: sch.fn, cfoHz: Math.round(this.cfo * GSM_SYMBOL_RATE * SPS / (2 * Math.PI)) });
      this.onCell(this.cell);
      this.plan(this.schAt, sch.fn);
      return;
    }
    // a BCCH burst: collect four, then decode
    const r = burstBits(this.x, j.at, TSC[this.cell!.bcc], 61, 6);
    this.bcch.push([...r.bits.slice(3, 60), ...r.bits.slice(88, 145)]);
    if (this.bcch.length === 4) {
      const block = xcchDecode(this.bcch); this.bcch = [];
      const c = this.cell!;
      if (!block) { c.bad++; return; }
      c.blocks++;
      const si = parseSi(block);
      if (si) {
        c.si[si.type] = si;
        if (si.mcc) Object.assign(c, { mcc: si.mcc, mnc: si.mnc, operator: si.operator, lac: si.lac });
        if (si.cellId !== undefined) c.cellId = si.cellId;
        this.onSi(si, j.fn); this.onCell(c);
      }
    }
  }
  /** From an SCH at [at] with frame number [fn]: the coming BCCH block (frames 2–5 of the multiframe) and the next SCH. */
  private plan(at: number, fn: number): void {
    const t3 = fn % 51, toNext = (f: number) => at + (f - fn) * FRAME;
    const next: { kind: 'sch' | 'bcch'; fn: number; at: number }[] = [];
    if (t3 === 1) { this.bcch = []; for (let f = fn + 1; f <= fn + 4; f++) next.push({ kind: 'bcch', fn: f, at: toNext(f) }); }
    const nextSch = fn + (t3 === 41 ? 11 : 10);
    next.push({ kind: 'sch', fn: nextSch, at: toNext(nextSch) });
    this.next = next;
  }
  private refineCfo(at: number): void {
    const half = (from: number, to: number): C => {
      let cr = 0, ci = 0;
      for (let k = from; k < to; k++) { const v = 1 - 2 * SYNC_BITS[k - 42], q = k & 3, s: C = q === 0 ? [v, 0] : q === 1 ? [0, v] : q === 2 ? [-v, 0] : [0, -v]; const [yr, yi] = this.x(at + SPS * k); cr += yr * s[0] + yi * s[1]; ci += yi * s[0] - yr * s[1]; }
      return [cr, ci];
    };
    const a = half(44, 74), b = half(76, 104), d = Math.atan2(b[1] * a[0] - b[0] * a[1], b[0] * a[0] + b[1] * a[1]);
    this.cfo += 0.5 * d / (32 * SPS);
  }
}
export type { Sch };

// ---- bands, the processor ----------------------------------------------------------------------------------------------------
export type GsmBand = 'GSM850' | 'GSM900' | 'DCS1800' | 'PCS1900';
/** The downlink frequency of ARFCN [n] in [band] (TS 45.005 2: GSM 900 with its E-GSM extension 975–1023 and 0). */
export function gsmArfcnHz(band: GsmBand, n: number): number {
  const k = band === 'GSM850' ? 869.2 + 0.2 * (n - 128) : band === 'DCS1800' ? 1805.2 + 0.2 * (n - 512) : band === 'PCS1900' ? 1930.2 + 0.2 * (n - 512)
    : n >= 975 ? 925.2 + 0.2 * (n - 975) : 935 + 0.2 * n;
  return Math.round(k * 1e6);
}
export const GSM_BANDS: Record<GsmBand, [number, number][]> = { GSM850: [[128, 251]], GSM900: [[975, 1023], [0, 124]], DCS1800: [[512, 885]], PCS1900: [[512, 810]] };
/** The radio runs at 8 samples a symbol, its centre [GSM_OFFSET] below the carrier (away from the DC spike). */
export const GSM_RATE = 2_166_667, GSM_OFFSET = 400_000;

export class GsmProcessor implements IqProcessor {
  readonly rx = new GsmRx();
  arfcn = 0; band: GsmBand = 'GSM900';
  private cells = new Map<string, GsmCell>();
  private postAt = 0;
  private readonly taps: Float32Array; private hr = new Float32Array(64); private hi = new Float32Array(64); private hp = 0;
  private osc = 0; private readonly cr: Float32Array; private readonly ci: Float32Array;
  private out = new Float32Array(2 * 65536);
  constructor(private readonly emit: Emit) {
    // 31 taps, a Hamming window, the cutoff at 150 kHz
    const N = 31, fc = 150_000 / GSM_RATE; this.taps = new Float32Array(N); let s = 0;
    for (let i = 0; i < N; i++) { const t = i - (N - 1) / 2, v = (t === 0 ? 2 * fc : Math.sin(2 * Math.PI * fc * t) / (Math.PI * t)) * (0.54 - 0.46 * Math.cos(2 * Math.PI * i / (N - 1))); this.taps[i] = v; s += v; }
    for (let i = 0; i < N; i++) this.taps[i] /= s;
    // −400 kHz at 2.1667 MS/s is exactly −12/65 of a turn a sample
    this.cr = Float32Array.from({ length: 65 }, (_, i) => Math.cos(-2 * Math.PI * 12 * i / 65)); this.ci = Float32Array.from({ length: 65 }, (_, i) => Math.sin(-2 * Math.PI * 12 * i / 65));
    this.rx.onCell = c => {
      const key = `${this.arfcn}:${c.bsic}`, known = this.cells.get(key);
      if (!known) this.emit({ type: 'packet', line: `ARFCN ${this.arfcn} (${(gsmArfcnHz(this.band, this.arfcn) / 1e6).toFixed(1)} MHz) · BSIC ${c.ncc}${c.bcc} · FN ${c.fn} · offset ${c.cfoHz} Hz` });
      const cell = { ...c, arfcn: this.arfcn, si: { ...c.si }, last: Date.now() } as GsmCell & { last: number };
      if (known && !known.cellId && cell.cellId !== undefined) this.emit({ type: 'packet', line: `ARFCN ${this.arfcn} · ${cell.mcc}-${cell.mnc}${cell.operator ? ` ${cell.operator}` : ''} · LAC ${cell.lac} · CELL ID ${cell.cellId}` });
      this.cells.set(key, cell);
    };
  }
  reset(_rate: number): void { this.rx.reset(); this.rx.arfcn = this.arfcn; this.hp = 0; this.hr.fill(0); this.hi.fill(0); this.osc = 0; }
  tuned(): void { this.reset(GSM_RATE); }
  clear(): void { this.cells.clear(); }
  onIq(iq: Int8Array): void {
    const n = iq.length >> 1, T = this.taps, N = T.length;
    if (this.out.length < n) this.out = new Float32Array(n + 2);
    let m = 0;
    for (let i = 0; i < n; i++) {
      const a = iq[2 * i], b = iq[2 * i + 1], c = this.cr[this.osc], s = this.ci[this.osc]; if (++this.osc === 65) this.osc = 0;
      const p = this.hp = (this.hp + 1) & 63; this.hr[p] = a * c - b * s; this.hi[p] = a * s + b * c;
      if (p & 1) continue;
      let yr = 0, yi = 0; for (let t = 0; t < N; t++) { const q = (p - t) & 63; yr += T[t] * this.hr[q]; yi += T[t] * this.hi[q]; }
      this.out[m++] = yr / 64; this.out[m++] = yi / 64;
    }
    this.rx.push(this.out, m >> 1);
    const now = Date.now(); if (now - this.postAt < 700) return; this.postAt = now;
    this.emit({ type: 'gsm', arfcn: this.arfcn, cells: [...this.cells.values()], locked: this.rx.locked });
  }
}
