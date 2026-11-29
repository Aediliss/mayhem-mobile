/**
 * FORK: the 5G NR cell search processor: the radio at 256 × the subcarrier spacing on an SSB's sync raster frequency;
 * 21 ms captured (an SSB burst repeats every 20 ms for initial access), searched, the blocks decoded, the cells
 * posted; again every second while it stays. The first cell found sets the radio's frequency error (ppm), and later
 * searches only look around it. No DOM.
 */
import type { Emit, IqProcessor } from '../core.js';
import { SsbRx, type SsbHit } from './ssb.js';
import { Sib1Rx, SIB1_FS, type Sib1Ctx, type Sib1Result } from './sib1.js';

export interface NrCell { gscn: number; pci: number; beams: number[]; mib: SsbHit['mib']; snrDb: number; cfoHz: number; lmax: number; first: number; last: number; count: number; sib1?: Omit<Sib1Result, 'ssb' | 'bytes'> & { hex: string } }
export class NrProcessor implements IqProcessor {
  gscn = 0; freqHz = 0; scs: 15 | 30 = 30; lmax = 4;
  /** SIB1 mode: the radio on CORESET#0 at 19.2 MS/s, this cell's context. */
  sib1: Sib1Ctx | null = null; private tries = 0;
  private rx = new SsbRx(30, 4);
  private xr = new Float32Array(0); private xi = new Float32Array(0); private n = 0; private skip = 0;
  private cells = new Map<string, NrCell>(); private ppm: number | null = null; pass = 0;
  constructor(private readonly emit: Emit) {}
  reset(_rate: number): void {
    this.rx = new SsbRx(this.scs, this.lmax); this.tries = 0;
    const fs = this.sib1 ? SIB1_FS : this.rx.fs, len = Math.round(fs * (this.sib1 ? 0.025 : 0.021)); this.xr = new Float32Array(len); this.xi = new Float32Array(len);
    this.n = 0; this.skip = Math.round(fs * 0.004); this.pass = 0;
    const step = this.scs * 500, span = this.ppm === null ? (this.scs === 30 ? 60_000 : 45_000) : step, c = this.ppm === null ? 0 : Math.round(this.ppm * this.freqHz / 1e6 / step) * step;
    this.rx.cfoHyp = []; for (let f = c - span; f <= c + span; f += step) this.rx.cfoHyp.push(f);
  }
  tuned(): void { this.reset(this.rx.fs); }
  clear(): void { this.cells.clear(); }
  onIq(iq: Int8Array): void {
    let i = 0;
    if (this.skip > 0) { const d = Math.min(this.skip, iq.length >> 1); this.skip -= d; i = d; }
    for (; i < iq.length >> 1 && this.n < this.xr.length; i++) { this.xr[this.n] = iq[2 * i]; this.xi[this.n++] = iq[2 * i + 1]; }
    if (this.n < this.xr.length) return;
    if (this.sib1) { this.readSib1(); this.n = 0; this.skip = Math.round(SIB1_FS * 0.5); return; }
    this.process(this.rx.search(this.xr, this.xi));
    this.n = 0; this.skip = Math.round(this.rx.fs * 1.0);
  }
  /** One SIB1 capture: decoded, or one more try (four in all) before giving up. */
  readSib1(): void {
    const c = this.sib1!, r = new Sib1Rx(c).decode(this.xr, this.xi), key = `${this.gscn}:${c.pci}`, cell = this.cells.get(key);
    this.tries++;
    if (r) {
      const { ssb: _s, bytes, ...rest } = r;
      if (cell) cell.sib1 = { ...rest, hex: Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('') };
      const p = r.sib1.plmn.map(x => `${x.plmns.map(q => `${q.mcc}-${q.mnc}${q.operator ? ` ${q.operator}` : ''}`).join(', ')}${x.tac !== undefined ? ` · TAC ${x.tac}` : ''} · NCI ${x.cellId.toString(16).padStart(9, '0').toUpperCase()}`).join(' | ');
      this.emit({ type: 'packet', line: `SIB1 · PCI ${c.pci} · ${p} · SSB ${r.ssb.ssbIndex} · slot ${r.slot} of frame ${r.frame} · AL ${r.al} · MCS ${r.dci.mcs} (${r.qm === 2 ? 'QPSK' : r.qm === 4 ? '16QAM' : '64QAM'}) · ${r.dci.nrb} RB · TBS ${r.tbs}` });
    }
    this.emit({ type: 'nrSib1', gscn: this.gscn, pci: c.pci, ok: !!r, tries: this.tries, done: !!r || this.tries >= 4, cells: [...this.cells.values()] });
  }
  /** For tests and the worker: one capture's hits → the cell list and the messages. */
  process(hits: SsbHit[]): void {
    this.pass++;
    const now = Date.now();
    for (const h of hits) {
      const key = `${this.gscn}:${h.pci}`, c = this.cells.get(key);
      if (!c) this.emit({ type: 'packet', line: `PCI ${h.pci} · GSCN ${this.gscn} (${(this.freqHz / 1e6).toFixed(3)} MHz) · SSB ${h.ssbIndex} · SFN ${h.mib.sfn} · SCS common ${h.mib.scsCommon} kHz · k_SSB ${h.mib.kSsb} · CORESET#0 ${h.mib.coreset0} / SS#0 ${h.mib.ss0}${h.mib.cellBarred ? ' · BARRED' : ''} · ${h.snrDb} dB · offset ${h.cfoHz} Hz` });
      const cell: NrCell = c ?? { gscn: this.gscn, pci: h.pci, beams: [], mib: h.mib, snrDb: h.snrDb, cfoHz: h.cfoHz, lmax: h.lmax, first: now, last: now, count: 0 };
      if (!cell.beams.includes(h.ssbIndex)) cell.beams.push(h.ssbIndex);
      cell.beams.sort((a, b) => a - b);
      Object.assign(cell, { mib: h.mib, snrDb: Math.max(c && c.last === now ? c.snrDb : -99, h.snrDb), cfoHz: h.cfoHz, last: now, count: cell.count + 1 });
      this.cells.set(key, cell);
      if (this.freqHz) this.ppm = h.cfoHz / (this.freqHz / 1e6);
    }
    this.emit({ type: 'nr', gscn: this.gscn, pass: this.pass, found: hits.length, cells: [...this.cells.values()] });
  }
}
