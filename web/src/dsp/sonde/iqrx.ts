/**
 * FORK: the weak-signal receiver for the two-tone sondes, working on a channel's I/Q instead of an FM discriminator.
 *
 * 1. Search: a pair of one-symbol tone correlators at a few carrier offsets, sampled several times a symbol, fills shift
 *    registers that are compared with every type's header at once.
 * 2. Fit: a header that is close enough is measured on the I/Q itself: when it began, how far off tune, how wide the tones
 *    are. Every frame is measured afresh, so there is no loop that could wander off between bursts or settle on a wrong line.
 * 3. Detect: once the whole frame is in the ring, a four-state trellis follows the phase through it. A sonde's phase never
 *    jumps, so each symbol is judged together with the ones around it; that is where the gain over a discriminator comes
 *    from. What the line code promises (Manchester, biphase mark, start and stop bits) is a rule of the trellis: a path that
 *    breaks it is never considered.
 * 4. Every symbol comes out with how sure it is, for the error correction behind it.
 * Written from the textbook methods (matched filter bank, per-survivor processing, SOVA); no code taken from elsewhere.
 */
export interface IqFit {
  /** Sample time of the header's first symbol; carrier offset and deviation, Hz; the header's 1 is the lower tone; quality 0..1. */
  t0: number; hz: number; dev: number; inv: boolean; q: number;
}
export interface IqType {
  readonly name: string;
  /** Channel symbols a second; more than one when a type comes at slightly different rates (every one is tried). */
  readonly baud: readonly number[];
  /** Deviation (Hz) that a long run of one symbol reaches, and the Gaussian pulse's BT. `wide`: the parts of it a header is
   *  tried at (the fit then finds the true one within a sixth or so of the nearest). */
  readonly dev: number; readonly bt: number; readonly wide?: readonly number[];
  readonly header: string;
  /** Symbols handed over after the header. */
  readonly syms: number;
  /** For the types that never stop sending: symbols from one header to the next. Once found, the next is looked for right there. */
  readonly period?: number;
  /** What the line code promises for each symbol after the header, repeating: '.' nothing, '!' unlike the one before, '0', '1'. */
  readonly rule: string;
  /** The search: header symbols that may be wrong, the least soft correlation, the least quality of the fit. */
  readonly maxErr: number; readonly minCorr: number; readonly minFit: number;
  /** Soft symbols, positive = the header's 1, about 1 strong when clean. True when the frame checked out. */
  frame(soft: Float32Array, fit: IqFit): boolean;
}

const G = 64, NO = -1e30, CHUNK = 4096;
function erf(x: number): number {
  const t = 1 / (1 + 0.3275911 * Math.abs(x)), y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return x < 0 ? -y : y;
}
/** How a 1 bends the phase, in G steps, for each pair of neighbors (before * 2 + after); a 0 is its mirror image. */
function shape(bt: number): Float64Array {
  const k = Math.PI * bt * Math.sqrt(2 / Math.LN2), g = (x: number) => 0.5 * (erf(k * (x + 0.5)) - erf(k * (x - 0.5))), out = new Float64Array(4 * G);
  for (let p = 0; p < 4; p++) for (let u = 0; u < G; u++) { const x = (u + 0.5) / G; out[p * G + u] = Math.PI * ((p & 2 ? 1 : -1) * g(x + 0.5) + g(x - 0.5) + (p & 1 ? 1 : -1) * g(x - 1.5)) / G; }
  return out;
}
/** The four phase tracks of a 1 at a modulation index, and where each leaves the phase. */
class Refs {
  readonly c: Float32Array[] = []; readonly s: Float32Array[] = []; readonly er = new Float64Array(4); readonly ei = new Float64Array(4);
  constructor(readonly h: number, pulse: Float64Array) {
    for (let p = 0; p < 4; p++) {
      const c = new Float32Array(G), s = new Float32Array(G); let ph = 0;
      for (let u = 0; u < G; u++) { const d = h * pulse[p * G + u]; c[u] = Math.cos(ph + d / 2); s[u] = Math.sin(ph + d / 2); ph += d; }
      this.c.push(c); this.s.push(s); this.er[p] = Math.cos(ph); this.ei[p] = Math.sin(ph);
    }
  }
}
function pop32(x: number): number {
  x = x - ((x >>> 1) & 0x55555555); x = (x & 0x33333333) + ((x >>> 2) & 0x33333333); x = (x + (x >>> 4)) & 0x0f0f0f0f;
  return Math.imul(x, 0x01010101) >>> 24;
}

interface Head {
  type: IqType; n: number; hi: number; lo: number; mh: number; ml: number; bits: Uint8Array; pulse: Float64Array; refs: Refs[]; on: boolean;
  best: number; bestAt: number; bestHz: number; bestInv: boolean;
  /** The frame being collected (one at a time), how well the search liked it, and when it is complete; headers missed in a
   *  row while following (-1 = not following). */
  cur: IqFit | null; like: number; end: number; missed: number;
}

/** One symbol rate's search. */
class Search {
  readonly heads: Head[] = [];
  /** The next sample to look at, and how far behind the newest that stays: measuring a header takes a symbol or two after it. */
  at = 0; readonly lag: number;
  /** Which of the carrier offsets are being listened at. */
  private use: number[] = [];
  private readonly phases: number; private readonly len: number; private readonly step: number; private acc = 0; private ph = 0; private pos = 0;
  private readonly wr: Float64Array; private readonly wi: Float64Array; private readonly lr: Float64Array; private readonly li: Float64Array;
  private readonly tr: Float64Array; private readonly ti: Float64Array;
  private readonly hi: Uint32Array; private readonly lo: Uint32Array; private readonly soft: Float32Array;
  constructor(rate: number, readonly baud: number, dev: number, private readonly offs: readonly number[]) {
    this.near(null); this.len = Math.max(2, Math.round(rate / baud)); this.lag = 2 * this.len;
    this.phases = Math.max(1, Math.min(5, Math.floor(rate / baud))); this.step = this.phases * baud / rate;
    const n = 2 * offs.length;
    this.wr = new Float64Array(n); this.wi = new Float64Array(n); this.lr = new Float64Array(n); this.li = new Float64Array(n); this.tr = new Float64Array(n); this.ti = new Float64Array(n);
    offs.forEach((o, k) => [o + dev, o - dev].forEach((f, j) => {
      const w = 2 * Math.PI * f / rate, i = 2 * k + j;
      this.wr[i] = Math.cos(w); this.wi[i] = Math.sin(w); this.lr[i] = Math.cos(w * this.len); this.li[i] = Math.sin(w * this.len);
    }));
    this.hi = new Uint32Array(this.phases * offs.length); this.lo = new Uint32Array(this.phases * offs.length); this.soft = new Float32Array(this.phases * offs.length * 64);
  }
  /** Listen at every offset (null), at the three around `hz`, or not at all (NaN). */
  near(hz: number | null): void {
    const all = this.offs.map((_, k) => k);
    this.use = hz === null ? all : hz !== hz ? [] : all.sort((a, b) => Math.abs(this.offs[a] - hz) - Math.abs(this.offs[b] - hz)).slice(0, 3);
  }
  /** Fresh sums from what is in the ring (its samples were turned, or offsets come back into use). */
  prime(I: Float32Array, Q: Float32Array, mask: number): void {
    const at = this.at;
    for (let k = 0; k < this.tr.length; k++) {
      let a = 0, b = 0; const c = this.wr[k], s = this.wi[k];
      for (let n = at - this.len; n < at; n++) { const x = n < 0 ? 0 : I[n & mask], y = n < 0 ? 0 : Q[n & mask], q = a * c - b * s + x; b = a * s + b * c + y; a = q; }
      this.tr[k] = a; this.ti[k] = b;
    }
  }
  /** What came in since, up to `total`; `found` hears of the best place of each header once it is passed. */
  run(I: Float32Array, Q: Float32Array, mask: number, total: number, found: (h: Head) => void): void {
    const { wr, wi, lr, li, tr, ti, len, offs, phases, heads, use } = this, no = use.length, from = this.at, to = Math.max(from, total - this.lag);
    this.at = to;
    if (!no) return;
    const tone = use.flatMap(o => [2 * o, 2 * o + 1]), nt = tone.length;
    for (let n = from; n < to; n++) {
      const x = I[n & mask], y = Q[n & mask], u = I[(n - len) & mask], v = Q[(n - len) & mask];
      for (let j = 0; j < nt; j++) {
        const k = tone[j], a = tr[k], b = ti[k];
        tr[k] = x + a * wr[k] - b * wi[k] - u * lr[k] + v * li[k];
        ti[k] = y + a * wi[k] + b * wr[k] - u * li[k] - v * lr[k];
      }
      this.acc += this.step;
      if (this.acc < 1) continue;
      this.acc -= 1;
      const ph = this.ph; this.ph = ph + 1 === phases ? 0 : ph + 1; if (ph === 0) this.pos = (this.pos + 1) & 63;
      for (let j = 0; j < no; j++) {
        const o = use[j], a = tr[2 * o], b = ti[2 * o], c = tr[2 * o + 1], d = ti[2 * o + 1], m = Math.sqrt(a * a + b * b) - Math.sqrt(c * c + d * d), r = o * phases + ph;
        this.soft[r * 64 + this.pos] = m;
        const hi = this.hi[r] = ((this.hi[r] << 1) | (this.lo[r] >>> 31)) >>> 0, lo = this.lo[r] = ((this.lo[r] << 1) | (m > 0 ? 1 : 0)) >>> 0;
        for (let i = 0; i < heads.length; i++) {
          const h = heads[i]; if (!h.on) continue;
          const e = pop32(((lo ^ h.lo) & h.ml) >>> 0) + (h.mh ? pop32(((hi ^ h.hi) & h.mh) >>> 0) : 0);
          if (e > h.type.maxErr && e < h.n - h.type.maxErr) continue;
          const q = this.corr(h, r), w = q < 0 ? -q : q;
          if (w > h.best && w > h.type.minCorr) { h.best = w; h.bestAt = n + 1; h.bestHz = offs[o]; h.bestInv = q < 0; }
        }
      }
      for (let i = 0; i < heads.length; i++) { const h = heads[i]; if (h.best > 0 && n + 1 - h.bestAt > len * 1.2) { found(h); h.best = 0; } }
    }
  }
  /** The soft symbols against a header, -1 to 1. */
  private corr(h: Head, r: number): number {
    let s = 0, e = 0; const at = r * 64, n = h.n;
    for (let k = 0; k < n; k++) { const v = this.soft[at + ((this.pos - k) & 63)]; e += v * v; s += h.bits[n - 1 - k] ? v : -v; }
    return e > 0 ? s / Math.sqrt(e * n) : 0;
  }
}

/** Carrier offsets the search tries (Hz): all of them until a sonde is heard, then those around it. */
function offsets(baud: number): number[] {
  const d = baud > 6000 ? 1200 : baud > 3000 ? 700 : 500, out = [0]; for (let k = 1; k * d < 3000; k++) out.push(-k * d, k * d);
  return out;
}

export class IqReceiver {
  private readonly size: number; private readonly mask: number; private readonly I: Float32Array; private readonly Q: Float32Array; private total = 0;
  private readonly searches: Search[] = []; private readonly heads: Head[] = [];
  /** Frames that checked out; the last one's type, and its carrier's offset from the channel's middle, Hz. */
  frames = 0; lastType = ''; lastHz = 0;
  /** How much of the phase's history the trellis keeps from one symbol to the next: 0.88 = about eight symbols. */
  memory = 0.88;
  constructor(readonly rate: number, types: readonly IqType[]) {
    this.size = 1; while (this.size < 1.25 * rate + CHUNK) this.size *= 2;     // the longest frame and its next header: one second
    this.mask = this.size - 1; this.I = new Float32Array(this.size); this.Q = new Float32Array(this.size);
    for (const t of types) {
      const n = t.header.length, bits = Uint8Array.from(t.header, c => (c === '1' ? 1 : 0)), pulse = shape(t.bt); let hi = 0, lo = 0;
      for (const b of bits) { hi = ((hi << 1) | (lo >>> 31)) >>> 0; lo = ((lo << 1) | b) >>> 0; }
      const head: Head = { type: t, n, hi, lo, ml: n >= 32 ? 0xffffffff : ((1 << n) >>> 0) - 1, mh: n >= 64 ? 0xffffffff : n > 32 ? ((1 << (n - 32)) >>> 0) - 1 : 0, bits, pulse, on: true,
        refs: (t.wide ?? [1, 0.8, 1.2]).map(k => new Refs(2 * t.dev * k / t.baud[0], pulse)), best: 0, bestAt: 0, bestHz: 0, bestInv: false, cur: null, like: 0, end: 0, missed: -1 };
      this.heads.push(head);
      let s = this.searches.find(x => Math.abs(x.baud - t.baud[0]) < 0.002 * x.baud);
      if (!s) { s = new Search(rate, t.baud[0], t.dev, offsets(t.baud[0])); this.searches.push(s); }
      s.heads.push(head);
    }
  }
  /** Listen for one type only, around where it was last heard ('' = for all of them, as far off tune as they may be). */
  only(name: string): void {
    for (const h of this.heads) { h.on = !name || h.type.name === name; if (!h.on) { h.cur = null; h.missed = -1; h.best = 0; } }
    for (const s of this.searches) { s.near(!name ? null : s.heads.some(h => h.on) ? this.lastHz : NaN); s.prime(this.I, this.Q, this.mask); }
    this.one = name !== '';
  }
  private one = false;
  push(xi: Float32Array, xq: Float32Array, n: number): void {
    for (let a = 0; a < n; a += CHUNK) {
      const e = Math.min(n, a + CHUNK), from = this.total;
      for (let k = a; k < e; k++) { const p = (from + k - a) & this.mask; this.I[p] = xi[k]; this.Q[p] = xq[k]; }
      this.total += e - a;
      for (const s of this.searches) s.run(this.I, this.Q, this.mask, this.total, h => this.found(h));
      for (const h of this.heads) while (h.cur && h.end <= this.total) this.frame(h);
    }
  }
  /** The channel was moved up by `hz`: what is in the ring turns with it, so that a frame half in is not lost. */
  moved(hz: number): void {
    const w = 2 * Math.PI * hz / this.rate, c = Math.cos(w), s = Math.sin(w), { I, Q, mask } = this; let r = 1, j = 0;
    for (let k = this.total - 1, e = Math.max(0, this.total - this.size); k >= e; k--) {
      const q = r * c - j * s; j = r * s + j * c; r = q;
      const p = k & mask, x = I[p], y = Q[p]; I[p] = x * r - y * j; Q[p] = x * j + y * r;
    }
    for (const h of this.heads) { if (h.cur) h.cur.hz -= hz; h.bestHz -= hz; }
    this.lastHz -= hz;
    for (const s of this.searches) { if (this.one && s.heads.some(h => h.on)) s.near(this.lastHz); s.prime(I, Q, mask); }
  }

  private found(h: Head): void {
    // one frame at a time: a header inside the one being collected counts only when it fits better. A look-alike in every
    // few symbols (the run-in of an M10 has them) is not worth measuring once a better one is known
    if (h.cur && h.best < 0.97 * h.like) return;
    const fit = this.fit(h, h.bestAt, h.bestHz, h.bestInv, 1);
    if (!fit || (h.cur && fit.q <= h.cur.q * (h.missed >= 0 ? 1.5 : 1))) return;
    h.missed = -1; h.like = h.best; this.collect(h, fit);
  }
  private collect(h: Head, fit: IqFit): void {
    const t = h.type; h.cur = fit; h.end = Math.ceil(fit.t0 + (h.n + (t.period ? t.period + 3 : t.syms + 2)) * this.rate / Math.min(...t.baud));
  }

  private bx = new Float32Array(0); private by = new Float32Array(0);
  /** A stretch of the ring brought to the middle, the lower tone on top when `inv`. */
  private load(from: number, n: number, hz: number, inv: boolean): void {
    if (this.bx.length < n) { this.bx = new Float32Array(n); this.by = new Float32Array(n); }
    const w = -2 * Math.PI * hz / this.rate, dr = Math.cos(w), di = Math.sin(w), sg = inv ? -1 : 1, { I, Q, mask, bx, by } = this; let r = 1, s = 0;
    for (let k = 0; k < n; k++) { const p = (from + k) & mask, x = I[p], y = Q[p]; bx[k] = x * r - y * s; by[k] = sg * (x * s + y * r); const q = r * dr - s * di; s = r * di + s * dr; r = q; }
  }
  private readonly zr = new Float64Array(64); private readonly zi = new Float64Array(64); private pw = new Float64Array(64); private ns = new Float64Array(64);
  /** Each header symbol against its own phase track, all turned back to the header's start: zr, zi (power and samples: pw, ns). */
  private match(h: Head, r: Refs, t0: number, base: number, T: number): void {
    const { bx, by, zr, zi, pw, ns } = this, n = h.n; let rr = 1, ri = 0;
    for (let k = 0; k < n; k++) {
      const b = h.bits[k], a = k ? h.bits[k - 1] : b, d = k + 1 < n ? h.bits[k + 1] : b, p = b ? a * 2 + d : (1 - a) * 2 + (1 - d), C = r.c[p], S = r.s[p], sg = b ? 1 : -1;
      const s0 = t0 + k * T, i0 = Math.ceil(s0), i1 = Math.ceil(s0 + T); let x = 0, y = 0, w = 0;
      for (let i = i0; i < i1; i++) { const u = ((i - s0) / T * G) | 0, c = C[u], s = sg * S[u], X = bx[i - base], Y = by[i - base]; x += X * c + Y * s; y += Y * c - X * s; w += X * X + Y * Y; }
      zr[k] = x * rr + y * ri; zi[k] = y * rr - x * ri; pw[k] = w; ns[k] = i1 - i0;
      const er = r.er[p], ei = sg * r.ei[p], q = rr * er - ri * ei; ri = rr * ei + ri * er; rr = q;
    }
  }
  private turnRe = 0; private turnIm = 0;
  /** The part of the energy that is the header's, four symbols at a time (0..1); turnRe, turnIm: how the phase turns between them. */
  private quality(h: Head, r: Refs, t0: number, base: number, T: number): number {
    this.match(h, r, t0, base, T);
    const { zr, zi, pw, ns } = this; let e = 0, tot = 0, lr = 0, li = 0; this.turnRe = 0; this.turnIm = 0;
    for (let k = 0; k < h.n; k += 4) {
      let x = 0, y = 0, w = 0, c = 0; for (let j = k; j < k + 4 && j < h.n; j++) { x += zr[j]; y += zi[j]; w += pw[j]; c += ns[j]; }
      e += x * x + y * y; tot += w * c; this.turnRe += x * lr + y * li; this.turnIm += y * lr - x * li; lr = x; li = y;
    }
    return tot > 0 ? e / tot : 0;
  }
  /** Measure a header that ended about `at`: null when what is there does not look like it. */
  private fit(h: Head, at: number, hz: number, inv: boolean, ease: number): IqFit | null {
    const ty = h.type, T = this.rate / ty.baud[0], start = at - h.n * T, base = Math.floor(start - T), n = Math.ceil((h.n + 2.5) * T);
    if (base < 0 || base + n > this.total || this.total - base > this.size) return null;
    let out: IqFit | null = null, bt = 0, best = -1;
    this.load(base, n, hz, inv);
    for (let t = -4; t <= 4; t++) { const e = this.quality(h, h.refs[0], start + t * 0.1 * T, base, T); if (e > best) { best = e; bt = start + t * 0.1 * T; } }
    if (best < ty.minFit * ease * 0.6) return null;
    // each deviation finds its own carrier offset and time; the best match wins
    for (const r of h.refs) {
      let f = hz, t = bt, e = 0;
      for (let pass = 0; pass < 3; pass++) {
        this.load(base, n, f, inv); this.quality(h, r, t, base, T);
        f += (inv ? -1 : 1) * Math.atan2(this.turnIm, this.turnRe) / (2 * Math.PI * 4 * T) * this.rate;
        this.load(base, n, f, inv);
        const d = 0.08 * T, e0 = this.quality(h, r, t - d, base, T), e1 = this.quality(h, r, t, base, T), e2 = this.quality(h, r, t + d, base, T), den = e0 - 2 * e1 + e2;
        if (den < 0) t += Math.max(-1, Math.min(1, 0.5 * (e0 - e2) / den)) * d;
        e = Math.max(e0, e1, e2);
      }
      if (e >= ty.minFit * ease && (!out || e > out.q)) out = { t0: t, hz: f, dev: r.h * ty.baud[0] / 2, inv, q: e };
    }
    return out && this.polish(h, out, base, n, T);
  }
  /**
   * The whole header as one coherent stretch: phase, carrier offset, deviation and time together by least squares, a few
   * rounds. Good to a few Hz and about 1 % of the deviation, which the trellis needs: an error in the deviation adds up
   * over a run of like symbols.
   */
  private polish(h: Head, fit: IqFit, base: number, n: number, T: number): IqFit {
    const H = h.n, baud = h.type.baud[0], { zr, zi } = this; let { t0, hz, dev } = fit;
    for (let round = 0; round < 3; round++) {
      this.load(base, n, hz, fit.inv); this.match(h, new Refs(2 * dev / baud, h.pulse), t0, base, T);
      let sr = 0, si = 0; for (let k = 0; k < H; k++) { sr += zr[k]; si += zi[k]; }
      // unknowns: phase, carrier (radians a symbol), deviation (pi times the change of h), time (symbols)
      const P = [Math.atan2(si, sr), 0, 0, 0], J = [1, 0, 0, 0];
      for (let it = 0; it < 4; it++) {
        const A = [0, 1, 2, 3].map(() => [0, 0, 0, 0, 0]); let run = 0, amp = 0;
        for (let k = 0; k < H; k++) {
          const s = h.bits[k] ? 1 : -1; J[0] = 1; J[1] = k - (H - 1) / 2; J[2] = run + s / 2; J[3] = -Math.PI * 2 * dev / baud * s; run += s;
          const th = P[0] + P[1] * J[1] + P[2] * J[2] + P[3] * J[3], c = Math.cos(th), q = Math.sin(th), im = zi[k] * c - zr[k] * q; amp += zr[k] * c + zi[k] * q;
          for (let u = 0; u < 4; u++) { A[u][4] += im * J[u]; for (let v = 0; v < 4; v++) A[u][v] += J[u] * J[v]; }
        }
        if (amp <= 0) return fit;
        amp /= H; A[2][2] += 4; A[3][3] += 2; A[2][4] -= 4 * amp * P[2]; A[3][4] -= 2 * amp * P[3];   // the nominal values count for something
        for (const row of A) row[4] /= amp;
        for (let u = 0; u < 4; u++) for (let v = u + 1; v < 4; v++) { const m = A[v][u] / A[u][u]; for (let w = u; w < 5; w++) A[v][w] -= m * A[u][w]; }
        for (let u = 3; u >= 0; u--) { let v = A[u][4]; for (let w = u + 1; w < 4; w++) v -= A[u][w] * J[w]; J[u] = v / A[u][u]; }
        for (let u = 0; u < 4; u++) P[u] += J[u];
      }
      hz += (fit.inv ? -1 : 1) * P[1] * baud / (2 * Math.PI); t0 += P[3] * T; dev += P[2] / Math.PI * baud / 2;
      if (Math.abs(hz - fit.hz) > 0.1 * baud || Math.abs(t0 - fit.t0) > 0.3 * T || Math.abs(dev - fit.dev) > 0.2 * h.type.dev) return fit;
    }
    return { ...fit, t0, hz, dev };
  }

  private frame(h: Head): void {
    const fit = h.cur!, t = h.type, T = this.rate / t.baud[0]; h.cur = null;
    let best = -1, soft: Float32Array | null = null;
    for (const b of t.baud) { const r = this.detect(h, fit, b); if (r.metric > best) { best = r.metric; soft = r.soft; } }
    if (soft && t.frame(soft, fit)) { this.frames++; this.lastHz = fit.hz; this.lastType = t.name; }
    if (!t.period || !h.on) return;
    // the next header follows at once: look right there, and carry on over a few that noise has eaten
    const at = fit.t0 + (t.period + h.n) * T, next = this.total >= at + 3 * T ? this.fit(h, at, fit.hz, fit.inv, 0.6) : null;
    if (next && Math.abs(next.t0 - fit.t0 - t.period * T) < T) { h.missed = Math.max(0, h.missed - 1); this.collect(h, next); }
    else if (h.missed >= 0 && h.missed < 4) { h.missed++; this.collect(h, { ...fit, t0: fit.t0 + t.period * T }); }
    else h.missed = -1;
  }

  private pred = new Uint8Array(0); private delta = new Float32Array(0);
  /** The trellis: state = (this symbol, the next one); each state carries the phase of its own best path. */
  private detect(h: Head, fit: IqFit, baud: number): { soft: Float32Array; metric: number } {
    const T = this.rate / baud, H = h.n, N = h.type.syms, K0 = H - Math.min(24, H - 2), steps = H + N - K0, ref = new Refs(2 * fit.dev / h.type.baud[0], h.pulse);
    if (this.pred.length < 4 * steps) { this.pred = new Uint8Array(4 * steps); this.delta = new Float32Array(4 * steps); }
    const { pred, delta, I, Q, mask } = this, lam = this.memory, rule = h.type.rule, code = Uint8Array.from(rule, c => '.!01'.indexOf(c)), RL = rule.length;
    let M = new Float64Array(4).fill(NO), Rr = new Float64Array(4), Ri = new Float64Array(4), Ra = new Float64Array(4), M2 = new Float64Array(4), Rr2 = new Float64Array(4), Ri2 = new Float64Array(4), Ra2 = new Float64Array(4);
    M[h.bits[K0 - 1] * 2 + h.bits[K0]] = 0;
    const [c0, c1, c2, c3] = ref.c, [s0, s1, s2, s3] = ref.s, sgn = fit.inv ? -1 : 1, zr = new Float64Array(8), zi = new Float64Array(8);
    const w = -2 * Math.PI * fit.hz / this.rate, dr = Math.cos(w), di = Math.sin(w); let or = 1, oi = 0;
    // fit.t0 is the header's start at the first rate; its end is what holds, the data follow it
    const t0 = fit.t0 + H * this.rate / h.type.baud[0] - H * T;
    let i = Math.ceil(t0 + K0 * T);
    for (let k = K0; k < H + N; k++) {
      const st = t0 + k * T, e = Math.ceil(st + T), g = G / T;
      let A0 = 0, B0 = 0, C0 = 0, D0 = 0, A1 = 0, B1 = 0, C1 = 0, D1 = 0, A2 = 0, B2 = 0, C2 = 0, D2 = 0, A3 = 0, B3 = 0, C3 = 0, D3 = 0;
      for (; i < e; i++) {
        const a = I[i & mask], b = Q[i & mask], x = a * or - b * oi, y = sgn * (a * oi + b * or), u = ((i - st) * g) | 0;
        const q = or * dr - oi * di; oi = or * di + oi * dr; or = q;
        let c = c0[u], s = s0[u]; A0 += x * c; B0 += y * s; C0 += y * c; D0 += x * s;
        c = c1[u]; s = s1[u]; A1 += x * c; B1 += y * s; C1 += y * c; D1 += x * s;
        c = c2[u]; s = s2[u]; A2 += x * c; B2 += y * s; C2 += y * c; D2 += x * s;
        c = c3[u]; s = s3[u]; A3 += x * c; B3 += y * s; C3 += y * c; D3 += x * s;
      }
      // z[before * 4 + this * 2 + after]: a 0 is the mirror image of a 1 between mirrored neighbors
      zr[2] = A0 + B0; zi[2] = C0 - D0; zr[3] = A1 + B1; zi[3] = C1 - D1; zr[6] = A2 + B2; zi[6] = C2 - D2; zr[7] = A3 + B3; zi[7] = C3 - D3;
      zr[5] = A0 - B0; zi[5] = C0 + D0; zr[4] = A1 - B1; zi[4] = C1 + D1; zr[1] = A2 - B2; zi[1] = C2 + D2; zr[0] = A3 - B3; zi[0] = C3 + D3;
      const d = k + 1 - H, want = d < 0 ? 2 + h.bits[k + 1] : d < N ? code[d % RL] : 0, at = 4 * (k - K0);
      for (let b = 0; b < 2; b++) for (let c = 0; c < 2; c++) {
        const ns = b * 2 + c;
        if ((want === 1 && c === b) || (want === 2 && c === 1) || (want === 3 && c === 0)) { M2[ns] = NO; pred[at + ns] = 0; delta[at + ns] = 0; Rr2[ns] = Ri2[ns] = Ra2[ns] = 0; continue; }
        const o0 = b, o1 = 2 + b, z0 = b * 2 + c, z1 = 4 + z0;
        const xr0 = Rr[o0] + zr[z0], xi0 = Ri[o0] + zi[z0], a0 = Math.sqrt(xr0 * xr0 + xi0 * xi0), m0 = M[o0] + a0 - Ra[o0];
        const xr1 = Rr[o1] + zr[z1], xi1 = Ri[o1] + zi[z1], a1 = Math.sqrt(xr1 * xr1 + xi1 * xi1), m1 = M[o1] + a1 - Ra[o1];
        const one = m1 > m0; pred[at + ns] = one ? 1 : 0; delta[at + ns] = one ? m1 - m0 : m0 - m1; M2[ns] = one ? m1 : m0;
        // turn the memory to where the phase is at the end of this symbol
        const bf = one ? 1 : 0, p = b ? bf * 2 + c : (1 - bf) * 2 + (1 - c), er = ref.er[p], ei = b ? ref.ei[p] : -ref.ei[p], X = one ? xr1 : xr0, Y = one ? xi1 : xi0;
        Rr2[ns] = lam * (X * er - Y * ei); Ri2[ns] = lam * (X * ei + Y * er); Ra2[ns] = lam * (one ? a1 : a0);
      }
      let t = M; M = M2; M2 = t; t = Rr; Rr = Rr2; Rr2 = t; t = Ri; Ri = Ri2; Ri2 = t; t = Ra; Ra = Ra2; Ra2 = t;
    }
    // back along the best path; each merge it won says how sure the symbols are that the loser had different
    let s = 0; for (let k = 1; k < 4; k++) if (M[k] > M[s]) s = k;
    const metric = M[s], S = new Uint8Array(steps + 1), L = new Float32Array(steps + 1).fill(1e9), out = new Float32Array(N);
    S[steps] = s; L[steps] = metric - Math.max(M[s ^ 2], M[s ^ 3]);
    for (let j = steps - 1; j >= 0; j--) S[j] = pred[4 * j + S[j + 1]] * 2 + (S[j + 1] >> 1);
    for (let j = 1; j < steps; j++) {
      const win = S[j + 1], D = delta[4 * j + win]; if (D > 1e8) continue;
      let c = (1 - pred[4 * j + win]) * 2 + (win >> 1), v = j;                 // the losing path's state before step j
      for (let g = 0; g < 30 && v >= 0; g++) {
        if ((c >> 1) !== (S[v] >> 1) && D < L[v]) L[v] = D;
        if (c === S[v] || v === 0) break;
        v--; c = pred[4 * v + c] * 2 + (c >> 1);
      }
    }
    // S[j] = (symbol K0 - 1 + j, symbol K0 + j): the data start at symbol H
    const amp = Math.max(1e-12, metric / steps);
    for (let k = 0; k < N; k++) { const j = H + k - K0 + 1, v = Math.min(8, L[j] / amp); out[k] = S[j] >> 1 ? v : -v; }
    return { soft: out, metric };
  }
}
