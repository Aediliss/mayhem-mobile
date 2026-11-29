// FORK: GSM BCCH (dsp/gsm): the SCH and xCCH codes round trip; a C0 carrier (FCCH, SCH, BCCH with SI3 and SI4, random
// bursts on the other timeslots) GMSK modulated through noise and a frequency offset gives the BSIC, the frame number,
// the network, the location area and the cell identity; noise gives nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { schDecode, schEncode, xcchDecode, xcchEncode } from '../src/dsp/gsm/coding.js';
import { parseSi } from '../src/dsp/gsm/si.js';
import { GsmRx, GsmProcessor, gsmArfcnHz } from '../src/dsp/gsm/rx.js';
import { gsmBits, gmsk, si3, si4 } from './lib/gsm.js';
import { awgn, rng } from './lib/iq.js';

const soft = (bits: number[]) => bits.map(b => (b ? 1 : -1));

test('SCH: encode → decode, one bit error corrected, a CRC failure rejected', () => {
  for (const fn of [0, 1, 51 * 26 * 3 + 41, 2715647 - 51 + 1]) {
    const c = soft(schEncode(5, 3, fn - (fn % 51) + 1));
    c[10] = -c[10];
    const s = schDecode(c);
    assert.ok(s); assert.equal(s.ncc, 5); assert.equal(s.bcc, 3); assert.equal(s.fn, fn - (fn % 51) + 1);
  }
  const bad = soft(schEncode(1, 2, 52)); for (let i = 0; i < 20; i++) bad[i * 3] = -bad[i * 3];
  assert.equal(schDecode(bad), null);
});

test('xCCH: SI3 encode → decode → parse, a few errors corrected; noise is rejected by the Fire code', () => {
  const b = si3(0x1234, '310', '260', 0x5a5a), c = xcchEncode(b).map(soft);
  for (let i = 0; i < 4; i++) c[i][17 + 9 * i] *= -1;
  const d = xcchDecode(c); assert.ok(d); assert.deepEqual([...d], [...b]);
  const si = parseSi(d); assert.ok(si);
  assert.equal(si.type, 'SI3'); assert.equal(si.mcc, '310'); assert.equal(si.mnc, '260'); assert.equal(si.operator, 'T-Mobile'); assert.equal(si.lac, 0x5a5a); assert.equal(si.cellId, 0x1234);
  const r = rng(3); assert.equal(xcchDecode([0, 1, 2, 3].map(() => Array.from({ length: 114 }, () => r() - 0.5))), null);
});

function run(iq: Float32Array): { rx: GsmRx; si: string[] } {
  const rx = new GsmRx(), si: string[] = []; rx.onSi = s => si.push(s.type);
  for (let i = 0; i < iq.length; i += 8192) rx.push(iq.subarray(i, Math.min(iq.length, i + 8192)));
  return { rx, si };
}

test('a C0 carrier through noise and a 12 kHz offset: BSIC, frame number, network, LAC, cell ID', () => {
  const bits = gsmBits({ ncc: 2, bcc: 5, fn0: 51 * 100 + 30, frames: 51 * 3 + 10, si: [si3(4711, '234', '15', 0x2a), si4('234', '15', 0x2a)] });
  const { rx, si } = run(awgn(gmsk(bits, 4, 12_000), 12, 4));
  const c = rx.cell; assert.ok(c, 'no cell');
  assert.equal(c.bsic, (2 << 3) | 5); assert.equal(c.mcc, '234'); assert.equal(c.mnc, '15'); assert.equal(c.operator, 'Vodafone UK');
  assert.equal(c.lac, 0x2a); assert.equal(c.cellId, 4711);
  assert.ok(si.includes('SI3') && si.includes('SI4'), si.join());
  assert.ok(Math.abs(c.cfoHz - 12_000) < 500, String(c.cfoHz));
  assert.ok(c.fn > 51 * 100);
});

test('the processor at 2.1667 MS/s with the carrier 400 kHz off centre (int8)', () => {
  const bits = gsmBits({ ncc: 7, bcc: 0, fn0: 51 * 7, frames: 51 * 2 + 5, si: [si3(99, '310', '260', 1000)] });
  const base = awgn(gmsk(bits, 8, 400_000 - 3_000), 15, 9), iq = Int8Array.from(base, v => Math.max(-127, Math.min(127, Math.round(v * 60))));
  const msgs: Record<string, unknown>[] = [], p = new GsmProcessor(m => msgs.push(m)); p.arfcn = 10; p.reset(2_166_667);
  for (let i = 0; i < iq.length; i += 65536) p.onIq(iq.subarray(i, i + 65536));
  (p as unknown as { postAt: number }).postAt = 0; p.onIq(new Int8Array(2));
  const cells = msgs.filter(m => m.type === 'gsm').pop()?.cells as { bsic: number; cellId?: number; mnc?: string; arfcn: number }[];
  assert.equal(cells.length, 1); assert.equal(cells[0].bsic, 56); assert.equal(cells[0].cellId, 99); assert.equal(cells[0].mnc, '260'); assert.equal(cells[0].arfcn, 10);
  assert.ok(msgs.some(m => m.type === 'packet' && /310-260/.test(String(m.line))));
  assert.equal(gsmArfcnHz('GSM900', 1), 935_200_000);
});

test('weaker and further off (5 dB, −30 kHz): still the cell ID', () => {
  const bits = gsmBits({ ncc: 1, bcc: 1, fn0: 51 * 9 + 49, frames: 51 * 2 + 4, si: [si3(321, '310', '260', 7)], seed: 3 });
  const c = run(awgn(gmsk(bits, 4, -30_000), 5, 8)).rx.cell;
  assert.ok(c); assert.equal(c.bsic, 9); assert.equal(c.cellId, 321); assert.ok(Math.abs(c.cfoHz + 30_000) < 500, String(c.cfoHz));
});

test('GMSK data without an FCCH (traffic, another system): no cell', () => {
  const r = rng(5), bits = Array.from({ length: 1250 * 120 }, () => (r() < 0.5 ? 1 : 0));
  assert.equal(run(awgn(gmsk(bits, 4, 8_000), 15, 2)).rx.cell, null);
});

test('noise alone: no cell', () => {
  const r = rng(11), n = 400_000, iq = new Float32Array(2 * n); for (let i = 0; i < 2 * n; i++) iq[i] = r() - 0.5;
  assert.equal(run(iq).rx.cell, null);
});
