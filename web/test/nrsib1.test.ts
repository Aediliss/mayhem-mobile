// FORK: 5G NR SIB1 (dsp/nr/sib1, ldpc, sib1asn): LDPC base graph 2 round trips through noise; DCI 1_0 with SI-RNTI
// (and a wrong RNTI rejected); the 38.213 / 38.214 tables; SIB1 UPER; a 19.2 MS/s downlink with SSB, PDCCH and
// PDSCH at 30 kHz (k_SSB odd: the SSB half a subcarrier off the grid; SIB1 around the SSB) and at 15 kHz (16QAM,
// interleaved VRBs, 48 RBs) through noise and an offset gives the networks, TAC and NR cell identity; the processor in
// SIB1 mode; noise and a wrong PCI give nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ldpcBg2, ldpcEncode, ldpcDecode, rateMatch, rateRecover } from '../src/dsp/nr/ldpc.js';
import { Sib1Rx, sib1Tuning, coreset0, type0Occasion, tdra, tbs, mcs, vrbToPrb, dciBits, dciEncode, dciDecode, dciFields, dciSize, SIB1_FS, type Sib1Ctx } from '../src/dsp/nr/sib1.js';
import { parseSib1 } from '../src/dsp/nr/sib1asn.js';
import { NrProcessor } from '../src/dsp/nr/proc.js';
import { nrSib1Signal, sib1Bytes, type Sib1Sig } from './lib/nrsib1.js';
import { awgn, gauss, rng } from './lib/iq.js';

const SIB = { qRxLevMin: -64, plmns: [['310', '260'], ['310', '410']] as [string, string][], tac: 0x01a2b3, cellId: 0x123456789 };
const offset = (y: Float32Array, hz: number) => { for (let n = 0; n < y.length / 2; n++) { const a = 2 * Math.PI * hz * n / SIB1_FS, c = Math.cos(a), s = Math.sin(a), p = y[2 * n], q = y[2 * n + 1]; y[2 * n] = p * c - q * s; y[2 * n + 1] = p * s + q * c; } return y; };
const split = (y: Float32Array, skip: number) => { const n = y.length / 2 - skip, xr = new Float32Array(n), xi = new Float32Array(n); for (let i = 0; i < n; i++) { xr[i] = y[2 * (skip + i)]; xi[i] = y[2 * (skip + i) + 1]; } return [xr, xi] as const; };

test('LDPC base graph 2: every parity check holds; round trips through noise at each RV and Qm; noise does not decode', () => {
  const r = rng(4), g = gauss(r);
  for (const [Kp, E, qm, rv] of [[100, 600, 2, 0], [600, 4000, 2, 1], [1200, 6400, 4, 2], [2000, 7200, 6, 0], [3000, 17000, 2, 3]] as const) {   // RV 1–3 wrap the circular buffer (not self-decodable at low E)
    const p = ldpcBg2(Kp), c = new Uint8Array(p.K); for (let i = 0; i < Kp; i++) c[i] = r() < 0.5 ? 1 : 0;
    const x = ldpcEncode(c, p);
    for (const row of p.rows) for (let z = 0; z < p.Z; z++) { let s = 0; for (const { col, v } of row) s ^= x[col * p.Z + (z + v) % p.Z]; assert.equal(s, 0); }
    const f = rateMatch(x, p, E, rv, qm), sd = 0.6, llr = Array.from(f, b => 2 * ((b ? -1 : 1) + sd * g()) / (sd * sd));
    const d = ldpcDecode(rateRecover(llr, p, rv, qm), p); assert.ok(d, `K' ${Kp}`); assert.deepEqual([...d.subarray(0, Kp)], [...c.subarray(0, Kp)]);
  }
  const p = ldpcBg2(500); assert.equal(ldpcDecode(rateRecover(Array.from({ length: 2000 }, () => g()), p, 0, 2), p, 10), null);
});

test('DCI 1_0 with SI-RNTI: fields → polar → back; a C-RNTI CRC is rejected', () => {
  for (const nbwp of [24, 48, 96]) {
    const d = { rbStart: 3, nrb: nbwp - 5, tdra: 11, vrbInterleaved: true, mcs: 9, rv: 2, sii: 0 }, a = dciBits(d, nbwp);
    assert.equal(a.length, dciSize(nbwp));
    const e = dciEncode(a, 432), llr = Array.from(e, b => (b ? -4 : 4));
    const back = dciDecode(llr, a.length); assert.ok(back); assert.deepEqual(dciFields(back, nbwp), d);
    assert.equal(dciDecode(Array.from(dciEncode(a, 432, 0x4601), b => (b ? -4 : 4)), a.length), null);
  }
});

test('tables: CORESET#0, Type0 occasions, time domain allocation, TBS, VRB interleaving', () => {
  assert.deepEqual(coreset0(30, 2), { nrb: 24, nsym: 2, offset: 2 }); assert.deepEqual(coreset0(30, 15), { nrb: 48, nsym: 2, offset: 16 });
  assert.deepEqual(coreset0(15, 12), { nrb: 96, nsym: 1, offset: 38 }); assert.equal(coreset0(15, 15), null);
  assert.deepEqual(type0Occasion(4, 3, 1, 2), { n0: 13, parity: 0, first: 0 }); assert.deepEqual(type0Occasion(1, 3, 1, 2), { n0: 1, parity: 0, first: 2 });
  assert.deepEqual(tdra(0, 3), { typeA: true, S: 3, L: 11 }); assert.deepEqual(tdra(7, 2), { typeA: false, S: 5, L: 7 });
  assert.equal(tbs(12, 3, 24, mcs(4)), 1608);
  const perm = Array.from({ length: 48 }, (_, v) => vrbToPrb(v, 48, true)); assert.deepEqual([...perm].sort((a, b) => a - b), Array.from({ length: 48 }, (_, i) => i)); assert.notDeepEqual(perm, Array.from({ length: 48 }, (_, i) => i));
});

test('SIB1 UPER: networks, TAC, NR cell identity, q-RxLevMin; a SystemInformation message is not SIB1', () => {
  const s = parseSib1(sib1Bytes(SIB, 40)); assert.ok(s);
  assert.equal(s.qRxLevMinDbm, -128); assert.deepEqual(s.plmn[0].plmns.map(p => `${p.mcc}-${p.mnc} ${p.operator}`), ['310-260 T-Mobile', '310-410 AT&T']);
  assert.equal(s.plmn[0].tac, 0x01a2b3); assert.equal(s.plmn[0].cellId, 0x123456789);
  assert.equal(parseSib1(Uint8Array.of(0x00, 0x12, 0x34)), null);
});

const sig30: Sib1Sig = { scs: 30, pci: 222, lmax: 8, beams: [0, 2], sfn0: 100, ms: 25, mib: { scsCommon: 30, kSsb: 3, dmrsTypeAPos: 2, coreset0: 2, ss0: 0, cellBarred: false, intraFreqReselection: true }, ssbShiftHz: 0, dci: { rbStart: 0, nrb: 24, tdra: 0, vrbInterleaved: false, mcs: 4, rv: 0, sii: 0 }, al: 4, cand: 1, sib1: SIB };
const ctxOf = (s: Sib1Sig, cfoHz = 0): Sib1Ctx => ({ scs: s.scs, pci: s.pci, lmax: s.lmax, kSsb: s.mib.kSsb, coreset0: s.mib.coreset0, ss0: s.mib.ss0, dmrsTypeAPos: s.mib.dmrsTypeAPos, ssbShiftHz: s.ssbShiftHz, cfoHz });

test('30 kHz, k_SSB 3 (the SSB half a subcarrier off), SIB1 around the SSB: through 10 dB and 3 kHz', () => {
  const s = { ...sig30, ssbShiftHz: sib1Tuning(3.5e9, 30, 3, coreset0(30, 2)!).ssbShiftHz };
  assert.equal(s.ssbShiftHz, 45_000);
  const y = offset(awgn(nrSib1Signal(s).x, 10, 3), 3000), r = new Sib1Rx(ctxOf(s, 3000)).decode(...split(y, 30000));
  assert.ok(r, 'no SIB1');
  assert.deepEqual(r.sib1.plmn[0].plmns.map(p => p.mnc), ['260', '410']); assert.equal(r.sib1.plmn[0].tac, 0x01a2b3); assert.equal(r.sib1.plmn[0].cellId, 0x123456789);
  assert.equal(r.tbs, 1608); assert.equal(r.al, 4); assert.equal(r.frame % 2, 0);
});

test('15 kHz, CORESET#0 48 RB, 16QAM, interleaved VRBs, beam 1, search space 4 (slot 6): through 14 dB', () => {
  const mib = { scsCommon: 15 as const, kSsb: 6, dmrsTypeAPos: 3 as const, coreset0: 8, ss0: 4, cellBarred: false, intraFreqReselection: false };
  const s: Sib1Sig = { ...sig30, scs: 15, lmax: 4, pci: 1001, beams: [1, 3], mib, ssbShiftHz: sib1Tuning(1.95e9, 15, 6, coreset0(15, 8)!).ssbShiftHz, dci: { rbStart: 6, nrb: 30, tdra: 1, vrbInterleaved: true, mcs: 12, rv: 0, sii: 0 }, al: 8, cand: 0, ms: 25 };
  const y = awgn(nrSib1Signal(s).x, 14, 5), r = new Sib1Rx(ctxOf(s)).decode(...split(y, 1000));
  assert.ok(r, 'no SIB1'); assert.equal(r.qm, 4); assert.equal(r.al, 8); assert.ok([5, 6, 7, 8].includes(r.slot), String(r.slot));
  assert.equal(r.sib1.plmn[0].cellId, 0x123456789);
});

test('the processor in SIB1 mode (int8): the cell gets its SIB1 and a log line', () => {
  const s = { ...sig30, ssbShiftHz: sib1Tuning(3.5e9, 30, 3, coreset0(30, 2)!).ssbShiftHz, ms: 30 };
  const iq = Int8Array.from(awgn(nrSib1Signal(s).x, 15, 7).subarray(2 * 2000), v => Math.max(-127, Math.min(127, Math.round(v * 25))));
  const msgs: Record<string, unknown>[] = [], p = new NrProcessor(m => msgs.push(m));
  p.gscn = 7836; p.freqHz = 3.5e9; p.scs = 30; p.lmax = 8;
  p.process([{ pci: 222, ssbIndex: 0, hrf: 0, mib: { ...s.mib, sfn: 100, hrf: 0, ssbIndexMsb: 0 }, pos: 0, cfoHz: 0, snrDb: 20, pssScore: 1, lmax: 8 }]);
  p.sib1 = ctxOf(s); p.reset(SIB1_FS);
  for (let i = 0; i < iq.length; i += 65536) p.onIq(iq.subarray(i, i + 65536));
  const done = msgs.filter(m => m.type === 'nrSib1').pop() as { ok: boolean; cells: { sib1?: { sib1: { plmn: { tac: number }[] } } }[] };
  assert.ok(done?.ok); assert.equal(done.cells[0].sib1?.sib1.plmn[0].tac, 0x01a2b3);
  assert.ok(msgs.some(m => m.type === 'packet' && /^SIB1 · PCI 222 · 310-260 T-Mobile, 310-410 AT&T · TAC 107187 · NCI 123456789/.test(String(m.line))));
});

test('noise, and the right signal with a wrong PCI: no SIB1', () => {
  const r = rng(2), n = 300_000, xr = new Float32Array(n), xi = new Float32Array(n); for (let i = 0; i < n; i++) { xr[i] = r() - 0.5; xi[i] = r() - 0.5; }
  const s = { ...sig30, ssbShiftHz: 45_000 };
  assert.equal(new Sib1Rx(ctxOf(s)).decode(xr, xi), null);
  const y = awgn(nrSib1Signal(s).x, 20, 3);
  assert.equal(new Sib1Rx({ ...ctxOf(s), pci: 223 }).decode(...split(y, 0)), null);
});
