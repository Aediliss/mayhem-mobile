// FORK: BLE LE Coded PHY (dsp/blecoded.ts): the K = 4 code round trip; ADV_EXT_IND PDUs sent at S = 8 and S = 2 as
// GFSK at 2 MS/s through noise and a frequency offset decode with their CRC; noise gives nothing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { BleCodedRx, codedSymbols, viterbiK4 } from '../src/dsp/blecoded.js';
import { nrfIq } from '../src/dsp/nrf24.js';

// ADV_EXT_IND: header (type 7, length), extended header: length 9, flags AdvA | ADI, AdvA, ADI
const PDU = [0x07, 10, 9 | (0 << 6), 0x01 | 0x08, 0x11, 0x22, 0x33, 0x44, 0x55, 0x66, 0x34, 0x12];
test('the K = 4 code: Viterbi recovers bits through errors', () => {
  const bits = Array.from({ length: 60 }, (_, i) => (i * 5 + (i >> 2)) & 1).concat([0, 0, 0]);
  const enc: number[] = []; let s = 0; const par = (x: number) => { x ^= x >> 2; x ^= x >> 1; return x & 1; };
  for (const b of bits) { const r = (b << 3) | s; enc.push(par(r & 15), par(r & 13)); s = r >> 1; }
  const soft = enc.map(x => x ? 1 : -1); soft[7] = -soft[7]; soft[40] = -soft[40];
  assert.deepEqual(viterbiK4(soft, bits.length), bits);
});
for (const S of [8, 2] as const) test(`ADV_EXT_IND at S = ${S} through noise and 30 kHz offset`, () => {
  const sym = codedSymbols(PDU, S), pad = Array<number>(200).fill(0).map((_, i) => i & 1);
  const iq = nrfIq([...pad, ...sym, ...pad], 1e6, 250_000, 2e6, 30_000, 60);
  let s = 3; for (let i = 0; i < iq.length; i++) { s = (s * 1664525 + 1013904223) >>> 0; iq[i] += (s / 2 ** 32 - 0.5) * 50; }
  const rx = new BleCodedRx(); rx.reset(2e6); const got: { pdu: number[]; s: number }[] = []; rx.onPdu = (pdu, s2) => got.push({ pdu, s: s2 });
  const q = Int8Array.from(iq, v => Math.max(-127, Math.min(127, Math.round(v))));
  for (let i = 0; i < q.length; i += 8192) rx.push(q.subarray(i, i + 8192));
  assert.equal(got.length, 1); assert.deepEqual(got[0].pdu, PDU); assert.equal(got[0].s, S);
});
test('noise gives nothing', () => {
  const rx = new BleCodedRx(); rx.reset(2e6); let n = 0; rx.onPdu = () => n++;
  const q = new Int8Array(2 * 2_000_000); let s = 1; for (let i = 0; i < q.length; i++) { s = (s * 1664525 + 1013904223) >>> 0; q[i] = (s >> 24) / 3; }
  rx.push(q); assert.equal(n, 0);
});
// FORK: out of noise or silence (no carrier before the preamble): the access address window follows the preamble's end
for (const [pre, nz] of [[0, 20], [2000, 20], [3000, 0]] as const) test(`ADV_EXT_IND out of ${nz ? 'noise' : 'silence'} (${pre} samples before)`, () => {
  const sig = nrfIq(codedSymbols(PDU, 8), 1e6, 250_000, 2e6, 30_000, 60), iq = new Float32Array(sig.length + 16000); iq.set(sig, 2 * pre);
  let s = 3; for (let i = 0; i < iq.length; i++) { s = (s * 1664525 + 1013904223) >>> 0; iq[i] += (s / 2 ** 32 - 0.5) * nz; }
  const rx = new BleCodedRx(); rx.reset(2e6); const got: number[][] = []; rx.onPdu = p => got.push(p);
  const q = Int8Array.from(iq, v => Math.max(-127, Math.min(127, Math.round(v))));
  for (let i = 0; i < q.length; i += 8192) rx.push(q.subarray(i, i + 8192));
  assert.deepEqual(got, [PDU]);
});
