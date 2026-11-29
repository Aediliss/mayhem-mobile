/*
 * FORK: HamDRM receiver (written here, not ported: QSSTV's receiver is under an unstated GPL version and leans on
 * Numerical Recipes code). Real 48 kHz audio → an analytic band filter and a mix that puts the DC carrier (350 Hz)
 * at 0 → 12 kHz complex baseband. Acquisition: the guard interval's correlation with the symbol's end picks the mode
 * (A, B, E), the timing and the fraction of a carrier. Frame sync: symbol 0's time references (pairs of adjacent
 * ones against their known phase steps), searched over whole-carrier shifts. Channel: every pilot, interpolated in
 * time along its carrier and then across carriers; the frequency pilots track the residual offset. Out: the FAC of
 * each frame and, per logical frame, the equalized MSC cells and their weights. No DOM.
 */
import { HAMDRM, HAM_MODES, HamMode, cellTable, CellTable, CM_MSC, CM_FAC, isPilot, DC_HZ, FS48, FRAMES_PER_SUPERFRAME } from './tables.js';
import { facDecode, parseFac, HamFac, interlTable } from './coding.js';

export const RX_FS = 12_000;
const DEC = FS48 / RX_FS;

/** Complex band filter for 48 kHz real audio: 0..2.9 kHz of the DC carrier's positive side, then ÷4. */
class FrontEnd {
  private readonly taps: number; private readonly hr: Float32Array; private readonly hi: Float32Array;
  private readonly buf: Float32Array; private p = 0; private phase = 0; private t = 0;
  private readonly w0: number;
  constructor() {
    // a low-pass (±1.45 kHz) moved to the band's centre (DC + 1.45 kHz): passes DC .. DC + 2.9 kHz, stops the image
    const N = 241, fc = 1500 / FS48, centre = DC_HZ + 1450; this.taps = N;
    this.hr = new Float32Array(N); this.hi = new Float32Array(N);
    for (let n = 0; n < N; n++) {
      const m = n - (N - 1) / 2, s = m === 0 ? 2 * fc : Math.sin(2 * Math.PI * fc * m) / (Math.PI * m);
      const w = 0.42 - 0.5 * Math.cos(2 * Math.PI * n / (N - 1)) + 0.08 * Math.cos(4 * Math.PI * n / (N - 1));
      const a = 2 * Math.PI * centre * m / FS48;
      this.hr[n] = s * w * Math.cos(a); this.hi[n] = s * w * Math.sin(a);
    }
    this.buf = new Float32Array(2 * N); this.w0 = 2 * Math.PI * DC_HZ / FS48;
  }
  reset(): void { this.buf.fill(0); this.p = 0; this.phase = 0; this.t = 0; }
  /** 48 kHz real in; 12 kHz complex out (interleaved) through [emit]. */
  push(x: ArrayLike<number>, n: number, emit: (re: number, im: number) => void): void {
    const N = this.taps;
    for (let i = 0; i < n; i++) {
      this.buf[this.p] = this.buf[this.p + N] = x[i]; this.p = (this.p + 1) % N;
      if (++this.t % DEC) continue;
      let r = 0, q = 0;
      for (let k = 0; k < N; k++) { const v = this.buf[this.p + k]; r += v * this.hr[N - 1 - k]; q += v * this.hi[N - 1 - k]; }
      // mix the DC carrier to 0 Hz (an oscillator on the 48 kHz clock)
      this.phase = (this.phase + DEC * this.w0) % (2 * Math.PI);
      const c = Math.cos(this.phase), s = Math.sin(this.phase);
      emit(r * c + q * s, q * c - r * s);
    }
  }
}

export interface HamFrame { fac: HamFac | null; mode: HamMode; so: number; cfoHz: number; snrDb: number }
export interface HamDrmStatus { mode: HamMode | null; so: number; frames: number; facOk: number; facBad: number; cfoHz: number; snrDb: number; label: string; fac: HamFac | null }

export class HamDrmRx {
  onFrame: (f: HamFrame) => void = () => undefined;
  /** One logical MSC frame: 2·nMux equalized values (re, im), their weights, its index in the super frame. */
  onMsc: (y: Float32Array, w: Float32Array, frame: number, t: CellTable, fac: HamFac) => void = () => undefined;
  readonly status: HamDrmStatus = { mode: null, so: 0, frames: 0, facOk: 0, facBad: 0, cfoHz: 0, snrDb: 0, label: '', fac: null };
  private readonly fe = new FrontEnd();
  private re = new Float32Array(8 * RX_FS); private im = new Float32Array(8 * RX_FS); private n = 0; private base = 0;
  private mode: HamMode | null = null; private nextAt = -1; private cfo = 0;   // cfo in carriers
  private syms: { r: Float32Array; i: Float32Array }[] = []; private symBase = 0;   // syms[0] is absolute symbol symBase
  private frameAt = -1;   // absolute symbol index of the current frame's symbol 0, once in sync
  private misses = 0; private labelParts = ['', '', ''];
  /** Whole carriers of offset (an index shift into the DFT), and a sync candidate waiting for its next frame. */
  private kOff = 0; private cand: { abs: number; shift: number } | null = null;
  private osc = { ph: 0, at: 0 };
  private tables = new Map<string, CellTable>();
  private sf: { y: Float32Array; w: Float32Array; have: boolean[]; fac: HamFac } | null = null;
  reset(): void {
    this.fe.reset(); this.n = 0; this.base = 0; this.mode = null; this.nextAt = -1; this.syms = []; this.symBase = 0; this.frameAt = -1; this.sf = null;
    Object.assign(this.status, { mode: null, frames: 0, facOk: 0, facBad: 0, fac: null });
  }
  table(mode: HamMode, so: number): CellTable { const k = mode + so; let t = this.tables.get(k); if (!t) { t = cellTable(mode, so); this.tables.set(k, t); } return t; }

  push(audio: ArrayLike<number>, nIn: number): void {
    this.fe.push(audio, nIn, (r, i) => {
      if (this.n - this.base === this.re.length) this.compact();
      this.re[this.n - this.base] = r; this.im[this.n - this.base] = i; this.n++;
      if (this.mode === null) { if (this.n - this.base >= 2 * RX_FS && (this.n % 1200) === 0) this.acquire(); }
      else { const d = HAMDRM[this.mode]; if (this.n >= this.nextAt + (d.N + d.Tg) / DEC + 4) this.symbol(); }
    });
  }
  private compact(): void {
    const keep = 3 * RX_FS, drop = this.n - this.base - keep;
    this.re.copyWithin(0, drop); this.im.copyWithin(0, drop); this.base += drop;
  }
  private x(i: number): number { return this.re[i - this.base]; }
  private y(i: number): number { return this.im[i - this.base]; }

  /** Guard correlation over the last 1.5 s for each mode. */
  private acquire(): void {
    let best: { mode: HamMode; metric: number; at: number; frac: number } | null = null;
    const end = this.n;
    for (const mode of HAM_MODES) {
      const d = HAMDRM[mode], tu = d.N / DEC, tg = d.Tg / DEC, ts = tu + tg, nsy = Math.floor(1.5 * RX_FS / ts), start = end - nsy * ts - tu;
      if (start < this.base) continue;
      const acc = new Float64Array(2 * ts), pw = new Float64Array(ts);
      for (let t = start; t + tu < end; t++) {
        const ph = (t - start) % ts, xr = this.x(t), xi = this.y(t), yr = this.x(t + tu), yi = this.y(t + tu);
        acc[2 * ph] += xr * yr + xi * yi; acc[2 * ph + 1] += xr * yi - xi * yr; pw[ph] += xr * xr + xi * xi + yr * yr + yi * yi;
      }
      let sr = 0, si = 0, sp = 0; for (let j = 0; j < tg; j++) { sr += acc[2 * j]; si += acc[2 * j + 1]; sp += pw[j]; }
      for (let ph = 0; ph < ts; ph++) {
        const metric = 2 * Math.hypot(sr, si) / (sp || 1);
        if (!best || metric > best.metric) best = { mode, metric, at: ph, frac: Math.atan2(si, sr) / (2 * Math.PI) };
        const a = (ph + tg) % ts; sr += acc[2 * a] - acc[2 * ph]; si += acc[2 * a + 1] - acc[2 * ph + 1]; sp += pw[a] - pw[ph];
      }
    }
    if (!best || best.metric < 0.3) return;
    const d = HAMDRM[best.mode], ts = (d.N + d.Tg) / DEC, nsy = Math.floor(1.5 * RX_FS / ts);
    this.mode = best.mode; this.cfo = best.frac; this.status.mode = best.mode;
    this.nextAt = end - nsy * ts - d.N / DEC + best.at; this.syms = []; this.symBase = 0; this.frameAt = -1; this.misses = 0; this.sf = null; this.kOff = 0; this.cand = null;
  }

  /** One symbol: derotate by the offset (absolute time), DFT at carriers −12 .. kmax + 12. */
  private symbol(): void {
    const mode = this.mode!, d = HAMDRM[mode], tu = d.N / DEC, tg = d.Tg / DEC, at = this.nextAt + tg;
    const k0 = -12, nk = d.kmax[1] + 25, r = new Float32Array(nk), q = new Float32Array(nk);
    const w = 2 * Math.PI * this.cfo / tu;
    const br = new Float32Array(tu), bi = new Float32Array(tu);
    // a running oscillator: a new offset estimate turns later samples only, with no jump in phase
    const ph0 = this.osc.ph + w * (at - this.osc.at); this.osc = { ph: ph0 % (2 * Math.PI), at };
    for (let n = 0; n < tu; n++) { const t = at + n, c = Math.cos(ph0 + w * n), s = Math.sin(ph0 + w * n), a = this.x(t), b = this.y(t); br[n] = a * c + b * s; bi[n] = b * c - a * s; }
    for (let j = 0; j < nk; j++) {
      const k = k0 + j, wk = -2 * Math.PI * k / tu; let sr = 0, si = 0;
      for (let n = 0; n < tu; n++) { const c = Math.cos(wk * n), s = Math.sin(wk * n); sr += br[n] * c - bi[n] * s; si += br[n] * s + bi[n] * c; }
      r[j] = sr / tu; q[j] = si / tu;
    }
    this.syms.push({ r, i: q }); this.nextAt += tu + tg;
    if (this.syms.length > 4 * d.ns) { this.syms.shift(); this.symBase++; }
    const last = this.symBase + this.syms.length - 1;
    if (this.frameAt < 0) this.findFrame(last);
    else if (last >= this.frameAt + d.ns + d.timeInt) this.frame();
  }
  private sym(abs: number) { return this.syms[abs - this.symBase]; }

  /** The time references of [abs] as symbol 0 (adjacent pairs against their known phase steps): the best whole-carrier
   *  shift and how well it fits (0..1). */
  private timeFit(abs: number): { shift: number; fit: number } {
    const d = HAMDRM[this.mode!], y = this.sym(abs), tp = d.timePil; let best = { shift: 0, fit: 0 };
    for (let sh = -10; sh <= 10; sh++) {
      let cr = 0, ci = 0, e = 0;
      for (let j = 0; j + 1 < tp.length; j++) {
        const [k1, p1] = tp[j], [k2, p2] = tp[j + 1], a = k1 + sh + 12, b = k2 + sh + 12;
        const xr = y.r[a] * y.r[b] + y.i[a] * y.i[b], xi = y.i[a] * y.r[b] - y.r[a] * y.i[b], ph = 2 * Math.PI * (p1 - p2) / 1024;
        cr += xr * Math.cos(ph) + xi * Math.sin(ph); ci += xi * Math.cos(ph) - xr * Math.sin(ph); e += Math.hypot(xr, xi);
      }
      const fit = cr / (e || 1); if (fit > best.fit) best = { shift: sh, fit };
    }
    return best;
  }
  /**
   * Frame sync: over a frame's worth of symbols the one whose time references fit best, clearly above the rest (mode E
   * has only eight time references: a chance fit is not rare), then the same symbol a frame later at the same shift.
   */
  private findFrame(abs: number): void {
    const d = HAMDRM[this.mode!];
    if (this.cand) {
      if (abs < this.cand.abs + d.ns) return;
      const f = this.timeFit(abs), c = this.cand; this.cand = null;
      if (f.fit >= 0.6 && f.shift === c.shift) { this.kOff = c.shift; this.frameAt = abs; }
      return;
    }
    if (this.syms.length < d.ns) return;
    const fits: { abs: number; shift: number; fit: number }[] = [];
    for (let a = abs - d.ns + 1; a <= abs; a++) fits.push({ abs: a, ...this.timeFit(a) });
    fits.sort((p, q) => q.fit - p.fit);
    if (fits[0].fit >= 0.7 && fits[0].fit - fits[1].fit >= 0.2) this.cand = { abs: fits[0].abs, shift: fits[0].shift };
    else if (this.syms.length >= 4 * d.ns) { this.mode = null; this.status.mode = null; }
  }

  /** Channel, equalized cells, weights and the FAC soft bits of the frame at [fa], with table [t]. */
  private estimate(t: CellTable, fa: number) {
    const d = HAMDRM[t.mode], T = d.timeInt, nCar = t.nCar, off = t.kmin + 12 + this.kOff;   // DFT index of carrier kmin
    // raw H at every pilot of frame symbols −T .. ns+T−1 (pilot positions repeat every frame)
    const rows: { hr: Float32Array; hi: Float32Array }[] = [];
    for (let s = -T; s < d.ns + T; s++) {
      const fs = ((s % d.ns) + d.ns) % d.ns, y = this.sym(fa + s), m = t.map[fs];
      const hr = new Float32Array(nCar).fill(NaN), hi = new Float32Array(nCar).fill(NaN);
      if (y) for (let c = 0; c < nCar; c++) if (isPilot(m[c])) {
        const pr = t.pr[fs][c], pi = t.pi[fs][c], dn = pr * pr + pi * pi, a = y.r[off + c], b = y.i[off + c];
        hr[c] = (a * pr + b * pi) / dn; hi[c] = (b * pr - a * pi) / dn;
      }
      rows.push({ hr, hi });
    }
    const H: { r: Float32Array; i: Float32Array }[] = [];
    for (let s = 0; s < d.ns; s++) {
      const r0 = s + T, tr = new Float32Array(nCar).fill(NaN), ti = new Float32Array(nCar);
      for (let c = 0; c < nCar; c++) {   // along time
        let lo = -1, hi = -1;
        for (let q = r0; q >= 0; q--) if (Number.isFinite(rows[q].hr[c])) { lo = q; break; }
        for (let q = r0; q < rows.length; q++) if (Number.isFinite(rows[q].hr[c])) { hi = q; break; }
        if (lo < 0 && hi < 0) continue;
        if (lo < 0 || hi < 0 || lo === hi) { const q = lo < 0 ? hi : lo; tr[c] = rows[q].hr[c]; ti[c] = rows[q].hi[c]; continue; }
        const f = (r0 - lo) / (hi - lo);
        tr[c] = rows[lo].hr[c] + f * (rows[hi].hr[c] - rows[lo].hr[c]); ti[c] = rows[lo].hi[c] + f * (rows[hi].hi[c] - rows[lo].hi[c]);
      }
      const known: number[] = []; for (let c = 0; c < nCar; c++) if (Number.isFinite(tr[c])) known.push(c);
      // a light [1 2 1] smoothing over neighbouring estimates (each raw pilot carries its full noise)
      if (known.length > 2) {
        const sr = known.map(c => tr[c]), si = known.map(c => ti[c]);
        for (let q = 1; q + 1 < known.length; q++) { tr[known[q]] = (sr[q - 1] + 2 * sr[q] + sr[q + 1]) / 4; ti[known[q]] = (si[q - 1] + 2 * si[q] + si[q + 1]) / 4; }
      }
      const hr = new Float32Array(nCar), hi = new Float32Array(nCar);
      for (let c = 0, j = 0; c < nCar; c++) {   // across carriers
        while (j + 1 < known.length && known[j + 1] <= c) j++;
        const lo = known[j], up = known[Math.min(j + 1, known.length - 1)];
        if (c <= lo || up === lo) { hr[c] = tr[lo]; hi[c] = ti[lo]; continue; }
        if (c >= up) { hr[c] = tr[up]; hi[c] = ti[up]; continue; }
        const f = (c - lo) / (up - lo); hr[c] = tr[lo] + f * (tr[up] - tr[lo]); hi[c] = ti[lo] + f * (ti[up] - ti[lo]);
      }
      H.push({ r: hr, i: hi });
    }
    // noise from the pilots against the estimate (a raw pilot H carries half a cell's noise: |P|² = 2)
    let ep = 0, en = 0, cnt = 0;
    for (let s = 0; s < d.ns; s++) { const row = rows[s + T]; for (let c = 0; c < nCar; c++) if (Number.isFinite(row.hr[c])) { ep += H[s].r[c] ** 2 + H[s].i[c] ** 2; en += (row.hr[c] - H[s].r[c]) ** 2 + (row.hi[c] - H[s].i[c]) ** 2; cnt++; } }
    const noise = Math.max(1e-12, 2 * en / Math.max(1, cnt)), snrDb = 10 * Math.log10(ep / Math.max(1, cnt) / noise);
    const llr: number[] = [], eqR: Float32Array[] = [], eqI: Float32Array[] = [], wt: Float32Array[] = [];
    for (let s = 0; s < d.ns; s++) {
      const y = this.sym(fa + s), m = t.map[s], er = new Float32Array(nCar), ei = new Float32Array(nCar), ww = new Float32Array(nCar);
      for (let c = 0; c < nCar; c++) {
        const hr = H[s].r[c], hi = H[s].i[c], dn = hr * hr + hi * hi || 1e-12, a = y.r[off + c], b = y.i[off + c];
        er[c] = (a * hr + b * hi) / dn; ei[c] = (b * hr - a * hi) / dn; ww[c] = dn / noise;
        if (m[c] === CM_FAC) llr.push(-er[c] * ww[c], -ei[c] * ww[c]);
      }
      eqR.push(er); eqI.push(ei); wt.push(ww);
    }
    return { rows, eqR, eqI, wt, llr, snrDb };
  }

  private frame(): void {
    const mode = this.mode!, d = HAMDRM[mode], fa = this.frameAt;
    // the spectrum occupancy is in the FAC: until one decodes, try both
    let est = null as ReturnType<HamDrmRx['estimate']> | null, fac: HamFac | null = null, so = this.status.fac?.so ?? 0;
    for (const s of this.status.fac ? [so] : [0, 1]) {
      const e = this.estimate(this.table(mode, s), fa), bits = facDecode(e.llr);
      if (!est) est = e;
      if (bits) { est = e; fac = parseFac(bits); so = s; break; }
    }
    const e = est!;
    // the residual offset from the frequency pilots' phase step between symbols
    const t = this.table(mode, so); let dr = 0, di = 0;
    for (let s = 1; s < e.rows.length; s++) for (const [k] of d.freqPil) {
      const c = k - t.kmin, a = e.rows[s], b = e.rows[s - 1];
      if (!Number.isFinite(a.hr[c]) || !Number.isFinite(b.hr[c])) continue;
      dr += a.hr[c] * b.hr[c] + a.hi[c] * b.hi[c]; di += a.hi[c] * b.hr[c] - a.hr[c] * b.hi[c];
    }
    this.cfo += 0.5 * Math.atan2(di, dr) / (2 * Math.PI * (d.N + d.Tg) / d.N);
    this.status.frames++; this.status.snrDb = Math.round(e.snrDb * 10) / 10;
    this.status.cfoHz = Math.round((this.cfo + this.kOff) * FS48 / d.N * 10) / 10;
    if (fac) {
      this.status.facOk++; this.status.fac = fac; this.status.so = fac.so;
      this.labelParts[fac.identity] = fac.label;
      if (fac.identity === 2) { const l = this.labelParts.join('').replace(/\0/g, '').trim(); if (l) this.status.label = l; }
    } else this.status.facBad++;
    this.onFrame({ fac, mode, so, cfoHz: this.status.cfoHz, snrDb: this.status.snrDb });
    if (fac && fac.so === so) this.collectMsc(fac, mode, e.eqR, e.eqI, e.wt);   // (decoded with the other table: MSC from the next frame)
    // the next frame's symbol 0 must still fit
    this.frameAt = fa + d.ns;
    const fit = this.sym(this.frameAt) ? this.timeFit(this.frameAt) : { shift: 0, fit: 1 };
    if (fit.fit < 0.4 || fit.shift !== this.kOff) { if (++this.misses > 2) { this.mode = null; this.status.mode = null; } } else this.misses = 0;
  }

  /**
   * The symbol deinterleaver: the sender's frame g cell T[i] went out in frame g + (i mod D) at position i (D = 5 long,
   * 1 short; T the t0 = 5 block interleaver over N_MUX). The last D logical frames are kept; each arrival completes
   * the one D − 1 back. A gap (or a change of mode) starts over.
   */
  private dil: { key: string; last: number; frames: { y: Float32Array; w: Float32Array }[] } | null = null;
  private deinterleave(y: Float32Array, w: Float32Array, j: number, t: CellTable, fac: HamFac): void {
    const D = fac.longInterleave ? 5 : 1, key = `${t.mode}${t.so}${D}`, P = interlTable(t.nMux, 5);
    const seq = this.status.frames;   // physical frames count up by one; logical frames ride with them
    if (!this.dil || this.dil.key !== key || seq - this.dil.last > 2) this.dil = { key, last: seq, frames: [] };
    this.dil.last = seq; this.dil.frames.push({ y, w }); if (this.dil.frames.length > D) this.dil.frames.shift();
    if (this.dil.frames.length < D) return;
    const oy = new Float32Array(2 * t.nMux), ow = new Float32Array(2 * t.nMux);
    for (let i = 0; i < t.nMux; i++) {
      const src = this.dil.frames[i % D], q = P[i];
      oy[2 * q] = src.y[2 * i]; oy[2 * q + 1] = src.y[2 * i + 1]; ow[2 * q] = src.w[2 * i]; ow[2 * q + 1] = src.w[2 * i + 1];
    }
    this.onMsc(oy, ow, (j - (D - 1) + 30) % 3, t, fac);
  }

  /** The frame's MSC cells into the super frame's stream; each logical frame (N_MUX cells) once it is whole. */
  private collectMsc(fac: HamFac, mode: HamMode, eqR: Float32Array[], eqI: Float32Array[], wt: Float32Array[]): void {
    const t = this.table(mode, fac.so), total = t.nMux * FRAMES_PER_SUPERFRAME;
    if (fac.identity === 0 || !this.sf) this.sf = { y: new Float32Array(2 * total), w: new Float32Array(2 * total), have: [false, false, false], fac };
    const sf = this.sf;
    if (fac.identity === 0) sf.fac = fac;
    let off = 0; for (let s = 0; s < fac.identity * t.ns; s++) off += t.nMsc[s];
    for (let s = 0; s < t.ns; s++) {
      const ss = fac.identity * t.ns + s, m = t.map[ss]; let used = 0;
      for (let c = 0; c < t.nCar && used < t.nMsc[ss]; c++) if (m[c] === CM_MSC) {
        sf.y[2 * off] = eqR[s][c]; sf.y[2 * off + 1] = eqI[s][c]; sf.w[2 * off] = sf.w[2 * off + 1] = wt[s][c]; off++; used++;
      }
    }
    sf.have[fac.identity] = true;
    // logical frame j spans cells [j·N_MUX, (j+1)·N_MUX): whole once the physical frames under it are in
    const cum = (f: number) => { let o = 0; for (let s = 0; s < (f + 1) * t.ns; s++) o += t.nMsc[s]; return o; };
    for (let j = 0; j < FRAMES_PER_SUPERFRAME; j++) {
      const endCell = (j + 1) * t.nMux; let need = 0; while (cum(need) < endCell) need++;
      if (need !== fac.identity) continue;
      let ok = true; for (let f = 0; f <= need; f++) if (!sf.have[f] && (j * t.nMux) < cum(f)) ok = false;
      if (!ok) continue;
      this.deinterleave(sf.y.slice(2 * j * t.nMux, 2 * endCell), sf.w.slice(2 * j * t.nMux, 2 * endCell), j, t, sf.fac);
    }
  }
}
