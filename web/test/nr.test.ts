// FORK: 5G NR SSB / MIB (dsp/nr): the BCH encoder against a known-answer vector; polar round trips (repetition,
// puncturing, shortening) through noise; SS/PBCH blocks (case C at 30 kHz with L 8, case A at 15 kHz with L 4) OFDM
// modulated with traffic around them, through noise and frequency offsets, give the PCI, the beams and the MIB; the
// processor on int8 samples; noise and traffic without an SSB give nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { polarCode, polarEncode, polarDecode, crc24c } from '../src/dsp/nr/polar.js';
import { bchEncode, bchDecode, mibBits } from '../src/dsp/nr/pbch.js';
import { SsbRx, gscnHz, hzGscn, bandGscns, NR_BANDS, lmaxFor } from '../src/dsp/nr/ssb.js';
import { NrProcessor } from '../src/dsp/nr/proc.js';
import { nrSignal } from './lib/nr.js';
import { awgn, gauss, rng } from './lib/iq.js';

const MIB = { scsCommon: 30 as const, kSsb: 13, dmrsTypeAPos: 2 as const, coreset0: 6, ss0: 1, cellBarred: false, intraFreqReselection: true };
const capture = (y: Float32Array, skip: number, n: number) => { const xr = new Float32Array(n), xi = new Float32Array(n); for (let i = 0; i < n; i++) { xr[i] = y[2 * (skip + i)]; xi[i] = y[2 * (skip + i) + 1]; } return [xr, xi] as const; };
const hyps = (scs: number) => { const o: number[] = []; for (let f = -60_000; f <= 60_000; f += scs * 500) o.push(f); return o; };

test('BCH: the coded bits for an all-zero MIB, SFN 0, PCI 0, L 8 match the known answer', () => {
  // the 864 bits py3gpp (AGPL-3.0) checks its nrBCH against, a MATLAB nrBCH output; as hex
  const kat = '1502ad10a2e0ae461af2165419a4a1b6bfa8150207baad10084aa2e0b0581af204ecae46bcfe1654b30e19a40b1ca1b6bfa807ba084a04ecb058bcfeb30e0b1c1502ad10a2e0ae461af2165419a4a1b6bfa8150207baad10084aa2e0b0581af204ecae46bcfe1654b30e19a4';
  const want = Array.from(kat, c => parseInt(c, 16).toString(2).padStart(4, '0')).join('');
  assert.equal(bchEncode(new Array(24).fill(0), 0, 0, 8, 0, 0).join(''), want);
});

test('polar: repetition, puncturing and shortening round trip through noise; noise alone fails the CRC', () => {
  const r = rng(9), g = gauss(r);
  for (const [K, E] of [[56, 864], [64, 108], [43, 216], [80, 100], [100, 512]] as const) {
    const p = polarCode(K, E), a = Array.from({ length: K - 24 }, () => (r() < 0.5 ? 1 : 0)), c = [...a, ...crc24c(a)];
    const e = polarEncode(c, p), llr = Array.from(e, b => 2 * ((b ? -1 : 1) + 0.5 * g()) / 0.25);
    const d = polarDecode(llr, p); assert.ok(d, `K ${K} E ${E}`); assert.deepEqual([...d], c);
    assert.equal(polarDecode(Array.from({ length: E }, () => g()), p), null);
  }
});

test('MIB: encode → 864 bits with 70 errors → decode, both L', () => {
  for (const lmax of [4, 8]) {
    const e = bchEncode(mibBits({ ...MIB, sfn: 777, kSsb: 21 }), 777, 1, lmax, (21 >> 4) << 2, 1001), r = rng(2);
    const llr = Array.from(e, b => (b ? -1 : 1) * (1 + r())); for (let i = 0; i < 70; i++) llr[(i * 53 + 7) % 864] *= -1;
    const m = bchDecode(llr, lmax, 1001); assert.ok(m);
    assert.equal(m.sfn, 777); assert.equal(m.hrf, 1); assert.equal(m.kSsb, 21); assert.equal(m.coreset0, 6); assert.equal(m.ss0, 1); assert.equal(m.cellBarred, false); assert.equal(m.intraFreqReselection, true);
  }
});

test('30 kHz, L 8: three beams through 10 dB and +23 kHz with traffic around them', () => {
  const y = awgn(nrSignal({ pci: 437, scs: 30, lmax: 8, beams: [0, 3, 5], sfn0: 100, ms: 26, mib: MIB, traffic: 1 }, 23_000), 10, 2);
  const rx = new SsbRx(30, 8); rx.cfoHyp = hyps(30);
  const h = rx.search(...capture(y, 12345, Math.round(7.68e6 * 0.021)));
  assert.deepEqual(h.map(x => x.ssbIndex).sort(), [0, 3, 5]);
  for (const x of h) { assert.equal(x.pci, 437); assert.equal(x.mib.sfn, 102); assert.equal(x.mib.kSsb, 13); assert.equal(x.mib.coreset0, 6); assert.ok(Math.abs(x.cfoHz - 23_000) < 1500, String(x.cfoHz)); }
});

test('15 kHz, L 4: four beams through 5 dB and −17 kHz; one at 0 dB, +41 kHz', () => {
  let y = awgn(nrSignal({ pci: 12, scs: 15, lmax: 4, beams: [0, 1, 2, 3], sfn0: 500, ms: 26, mib: { ...MIB, scsCommon: 15 as never, cellBarred: true }, traffic: 1 }, -17_000), 5, 4);
  let rx = new SsbRx(15, 4); rx.cfoHyp = hyps(15);
  let h = rx.search(...capture(y, 5000, Math.round(3.84e6 * 0.021)));
  assert.deepEqual([...new Set(h.map(x => x.ssbIndex))].sort(), [0, 1, 2, 3]);   // beam 3 of the burst before too
  assert.ok(h.every(x => x.pci === 12 && x.mib.cellBarred && x.mib.scsCommon === 15 && x.hrf === 0));
  y = awgn(nrSignal({ pci: 1007, scs: 30, lmax: 4, beams: [1], sfn0: 100, ms: 26, mib: MIB, traffic: 1 }, 41_000), 0, 2);
  rx = new SsbRx(30, 4); rx.cfoHyp = hyps(30);
  h = rx.search(...capture(y, 12345, Math.round(7.68e6 * 0.021)));
  assert.equal(h.length, 1); assert.equal(h[0].pci, 1007); assert.equal(h[0].ssbIndex, 1);
});

test('the processor on int8 samples: the cell, its beams and a log line', () => {
  const y = awgn(nrSignal({ pci: 300, scs: 30, lmax: 8, beams: [2, 6], sfn0: 40, ms: 30, mib: MIB, traffic: 0.7 }, -9_000), 12, 6);
  const iq = Int8Array.from(y.subarray(2 * 3000), v => Math.max(-127, Math.min(127, Math.round(v * 30))));
  const msgs: Record<string, unknown>[] = [], p = new NrProcessor(m => msgs.push(m));
  p.gscn = 7711; p.freqHz = gscnHz(7711); p.scs = 30; p.lmax = 8; p.reset(7.68e6);
  for (let i = 0; i < iq.length; i += 32768) p.onIq(iq.subarray(i, i + 32768));
  const nr = msgs.filter(m => m.type === 'nr').pop() as { cells: { pci: number; beams: number[]; mib: { sfn: number } }[]; found: number };
  assert.ok(nr, 'no capture processed'); assert.equal(nr.cells.length, 1);
  assert.equal(nr.cells[0].pci, 300); assert.deepEqual(nr.cells[0].beams, [2, 6]);
  assert.ok(msgs.some(m => m.type === 'packet' && /PCI 300 · GSCN 7711/.test(String(m.line))));
});

test('noise, and traffic without an SSB: no cell', () => {
  const r = rng(1), n = Math.round(7.68e6 * 0.021), xr = new Float32Array(n), xi = new Float32Array(n);
  for (let i = 0; i < n; i++) { xr[i] = r() - 0.5; xi[i] = r() - 0.5; }
  const rx = new SsbRx(30, 8); rx.cfoHyp = hyps(30);
  assert.equal(rx.search(xr, xi).length, 0);
  const y = awgn(nrSignal({ pci: 5, scs: 30, lmax: 8, beams: [], sfn0: 0, ms: 22, mib: MIB, traffic: 1 }), 20, 3);
  assert.equal(rx.search(...capture(y, 0, n)).length, 0);
});

test('the sync raster: GSCN ↔ frequency, band lists, L_max', () => {
  assert.equal(gscnHz(7711), 3_305_280_000);
  for (const g of [1500, 1501, 1502, 5000, 6252, 7499, 8000]) assert.equal(hzGscn(gscnHz(g)), g);
  const n41 = bandGscns(NR_BANDS.find(b => b.id === 'n41')!); assert.ok(n41.length > 400 && n41.every(g => gscnHz(g) - 3.6e6 >= 2496e6));
  assert.equal(lmaxFor(2.5e9, true), 8); assert.equal(lmaxFor(1.95e9, false), 4); assert.equal(lmaxFor(3.5e9, true), 8);
});
