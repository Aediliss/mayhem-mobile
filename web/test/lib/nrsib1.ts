// FORK: a 5G NR downlink with SIB1 for the tests (dsp/nr/sib1): at 19.2 MS/s, CORESET#0 centred, the SSB at its
// offset (any, a half subcarrier too), and for each beam in its Type0 monitoring slot a DCI 1_0 (SI-RNTI) on PDCCH and
// SIB1 on PDSCH; a SIB1 UPER encoder.
import { ssbGrid } from './nr.js';
import { idft } from '../../src/dsp/nr/dft.js';
import { gold } from '../../src/dsp/cell/common.js';
import {
  Numer, SSB_START, coreset0, type0Occasion, type0Candidates, pdcchRes, pdcchDmrs, dciBits, dciEncode, dciSize, tdra, pdschRes, pdschDmrs,
  pdschScrambling, modulate, dlschEncode, mcs, tbs, type Dci10,
} from '../../src/dsp/nr/sib1.js';
import type { Mib } from '../../src/dsp/nr/pbch.js';

/** UPER SIB1: cellSelectionInfo (q-RxLevMin), one PLMN-IdentityInfo (PLMNs, TAC, cell identity), si-SchedulingInfo flagged absent. */
export function sib1Bytes(o: { qRxLevMin: number; plmns: [string, string][]; tac: number; cellId: number }, len: number): Uint8Array {
  const b: number[] = [], put = (v: number, n: number) => { for (let i = n - 1; i >= 0; i--) b.push(Math.floor(v / 2 ** i) & 1); };
  put(0, 1); put(1, 1);                                     // c1, systemInformationBlockType1
  put(0b10000000000, 11);                                   // only cellSelectionInfo present
  put(0, 4); put(o.qRxLevMin + 70, 6);                      // cellSelectionInfo: no optionals, q-RxLevMin
  put(0, 1); put(0, 1); put(0, 4);                          // CellAccessRelatedInfo: no extension, no cellReservedForOtherUse, 1 PLMN-IdentityInfo
  put(0, 1); put(1, 1); put(0, 1); put(o.plmns.length - 1, 4);   // its extension bit, TAC present, no RANAC, the PLMNs
  o.plmns.forEach(([mcc, mnc], i) => { put(i === 0 ? 1 : 0, 1); if (i === 0) for (const d of mcc) put(+d, 4); put(mnc.length - 2, 1); for (const d of mnc) put(+d, 4); });
  put(o.tac, 24); put(o.cellId, 36); put(1, 1);             // TAC, cell identity, notReserved
  const out = new Uint8Array(len); b.forEach((v, i) => { out[i >> 3] |= v << (7 - (i & 7)); }); return out;
}

export interface Sib1Sig {
  scs: 15 | 30; pci: number; lmax: number; beams: number[]; sfn0: number; ms: number; mib: Omit<Mib, 'sfn' | 'hrf' | 'ssbIndexMsb'>;
  ssbShiftHz: number; dci: Dci10; al: number; cand?: number; sib1: Parameters<typeof sib1Bytes>[0];
}
export function nrSib1Signal(o: Sib1Sig): { x: Float32Array; tbs: number } {
  const num = new Numer(o.scs), { N, mu, fs } = num, cs = coreset0(o.scs, o.mib.coreset0)!, nsc = 12 * cs.nrb, slots = 10 << mu, half = 5 << mu;
  const t = tdra(o.dci.tdra, o.mib.dmrsTypeAPos), m = mcs(o.dci.mcs);
  const slotGrids = new Map<number, Map<number, [Float32Array, Float32Array]>>();   // global slot → symbol → CORESET-grid bins
  const ssbSyms = new Map<number, [Float32Array, Float32Array]>();                // global symbol → SSB grid bins
  const nslot = Math.ceil(o.ms * (1 << mu)), binC = (k: number) => (k - 6 * cs.nrb + N) % N, binS = (k: number) => (k - 120 + N) % N;
  const ssbLo = (o.ssbShiftHz - 120 * o.scs * 1e3) / (o.scs * 1e3) + 6 * cs.nrb, ssbRb0 = Math.floor(ssbLo / 12), ssbRb1 = Math.ceil((ssbLo + 240) / 12);
  let T = 0;
  for (let g = 0; g < nslot; g++) {
    const frame = o.sfn0 + Math.floor(g / slots), ns = g % slots, hfIdx = Math.floor(ns / half), kIn = ns % half, sfn = frame % 1024;
    // SSBs: the first half frame of every second frame
    if (hfIdx === 0 && frame % 2 === 0) for (const i of o.beams) {
      const s = SSB_START[i]; if (Math.floor(s / 14) !== kIn) continue;
      const grid = ssbGrid(o.pci, i, 0, sfn, o.lmax, o.mib);
      for (let l = 0; l < 4; l++) { const re = new Float32Array(N), im = new Float32Array(N); for (let k = 0; k < 240; k++) { re[binS(k)] = grid[l][0][k]; im[binS(k)] = grid[l][1][k]; } ssbSyms.set(g * 14 + (s % 14) + l, [re, im]); }
    }
    for (const i of o.beams) {
      const occ = type0Occasion(o.mib.ss0, i, mu, cs.nsym);
      if (ns !== occ.n0 || frame % 2 !== occ.parity) continue;
      const sym = (l: number) => { let sg = slotGrids.get(g); if (!sg) { sg = new Map(); slotGrids.set(g, sg); } let q = sg.get(l); if (!q) { q = [new Float32Array(N), new Float32Array(N)]; sg.set(l, q); } return q; };
      // PDCCH
      const [L, cce0] = type0Candidates(cs).filter(c => c[0] === o.al)[o.cand ?? 0], { data, dm } = pdcchRes(L, cce0, cs, o.pci);
      const e = dciEncode(dciBits(o.dci, cs.nrb), L * 108), sc = gold(o.pci, e.length), [dr, di] = modulate(Array.from(e, (b, j) => b ^ sc[j]), 2);
      data.forEach(([l, k], j) => { const q = sym(occ.first + l); q[0][binC(k)] = dr[j]; q[1][binC(k)] = di[j]; });
      for (const [l, k] of dm) { const li = occ.first + l, [rr, ri] = pdcchDmrs(ns, li, o.pci, nsc), q = sym(li), j = (k - 1) / 4; q[0][binC(k)] = rr[j]; q[1][binC(k)] = ri[j]; }
      // PDSCH (around this beam's SSB if it is in this slot)
      const ssbHere = hfIdx === 0 && frame % 2 === 0 && Math.floor(SSB_START[i] / 14) === kIn ? SSB_START[i] % 14 : -99;
      const res = pdschRes(o.dci, t, o.mib.dmrsTypeAPos, cs.nrb, (l, prb) => l >= ssbHere && l < ssbHere + 4 && prb >= ssbRb0 && prb < ssbRb1);
      T = tbs(t.L, res.ndmrs, o.dci.nrb, m)!;
      const G = res.data.length * m.qm, cw = dlschEncode(sib1Bytes(o.sib1, T / 8), G, o.dci.rv, m.qm), ps = pdschScrambling(o.pci, G), [xr, xi] = modulate(Array.from(cw, (b, j) => b ^ ps[j]), m.qm);
      res.data.forEach(([l, k], j) => { const q = sym(l); q[0][binC(k)] = xr[j]; q[1][binC(k)] = xi[j]; });
      for (const [l, k] of res.dm) { const [rr, ri] = pdschDmrs(ns, l, o.pci, nsc), q = sym(l); q[0][binC(k)] = Math.SQRT2 * rr[k / 2]; q[1][binC(k)] = Math.SQRT2 * ri[k / 2]; }
    }
  }
  // OFDM: symbol by symbol, the SSB's grid turned by its shift on the absolute sample index
  const out: number[] = [], w = 2 * Math.PI * o.ssbShiftHz / fs, sc = 1 / Math.sqrt(12 * cs.nrb);
  let t0 = 0;
  for (let j = 0; j < nslot * 14; j++) {
    const cp = num.cp + (j % num.per === 0 ? num.ext : 0), g = Math.floor(j / 14), l = j % 14, re = new Float32Array(N), im = new Float32Array(N);
    const c = slotGrids.get(g)?.get(l); if (c) { re.set(c[0]); im.set(c[1]); }
    idft(re, im);
    const s = ssbSyms.get(j), sr = new Float32Array(N), si = new Float32Array(N);
    if (s) { sr.set(s[0]); si.set(s[1]); idft(sr, si); }
    for (let n = -cp; n < N; n++) {
      const q = (n + N) % N, tt = t0 + cp + n, a = Math.cos(w * tt), b = Math.sin(w * tt);
      out.push((re[q] + sr[q] * a - si[q] * b) * sc, (im[q] + sr[q] * b + si[q] * a) * sc);
    }
    t0 += N + cp;
  }
  void dciSize;
  return { x: Float32Array.from(out), tbs: T };
}
