// FORK: Bluetooth Classic LAPs (dsp/btbr.ts): sync words from libbtbb's generator; packets with three LAPs as 1 Mbit/s
// GFSK through noise and an offset at 2 MS/s give the LAPs; noise and BLE advertising give none.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BrProcessor, syncWord, lapName } from '../src/dsp/btbr.js';
import { nrfIq } from '../src/dsp/nrf24.js';

const bitsOf = (h: number, l: number) => Array.from({ length: 64 }, (_, i) => (i < 32 ? (l >>> i) & 1 : (h >>> (i - 32)) & 1));
function packet(lap: number, seed: number): number[] {
  const [h, l] = syncWord(lap), sw = bitsOf(h, l), pre = sw[0] ? [1, 0, 1, 0] : [0, 1, 0, 1], tr = sw[63] ? [0, 1, 0, 1] : [1, 0, 1, 0];
  let s = seed; const payload = Array.from({ length: 300 }, () => { s = (s * 1664525 + 1013904223) >>> 0; return s >>> 31; });
  return [...pre, ...sw, ...tr, ...payload];
}

test('sync words: the generator gives libbtbb\'s default access code for LAP 0, and the GIAC', () => {
  const [h, l] = syncWord(0); assert.equal(((BigInt(h) << 32n) | BigInt(l)).toString(16), 'b0000002c7820e7e');
  assert.equal(lapName(0x9e8b33), 'GIAC (inquiry)');
  // the LAP sits in bits 34–57 of its own sync word
  for (const lap of [0x123456, 0x9e8b33, 0xabcdef]) { const [h2] = syncWord(lap); assert.equal((h2 >>> 2) & 0xffffff, lap); }
});

test('three piconets\' packets through noise and a 40 kHz offset at 2 MS/s', () => {
  const laps = [0x123456, 0x9e8b33, 0xabcdef], gap = Array<number>(200).fill(0).map((_, i) => (i * 7 >> 2) & 1);
  const bits = laps.flatMap((lap, i) => [...gap, ...packet(lap, i + 1)]).concat(gap);
  const iq = nrfIq(bits, 1e6, 160_000, 2e6, 40_000, 60);
  let s = 3; for (let i = 0; i < iq.length; i++) { s = (s * 1664525 + 1013904223) >>> 0; iq[i] += (s / 2 ** 32 - 0.5) * 40; }
  const q = Int8Array.from(iq, v => Math.max(-127, Math.min(127, Math.round(v))));
  const lines: string[] = [], p = new BrProcessor(m => { if (m.type === 'packet') lines.push(String(m.line)); }); p.reset(2e6);
  for (let i = 0; i < q.length; i += 4096) p.onIq(q.subarray(i, i + 4096));
  assert.deepEqual(lines.map(l => l.slice(4, 10)), ['123456', '9E8B33', 'ABCDEF']);
  assert.match(lines[1], /GIAC/);
});

test('noise and random bits give no LAP', () => {
  let s = 7; const bits = Array.from({ length: 200_000 }, () => { s = (s * 1664525 + 1013904223) >>> 0; return s >>> 31; });
  const iq = nrfIq(bits, 1e6, 160_000, 2e6, 0, 60), q = Int8Array.from(iq, v => Math.round(v));
  const g = new Int8Array(2 * 1_000_000); for (let i = 0; i < g.length; i++) { s = (s * 1664525 + 1013904223) >>> 0; g[i] = (s >> 24) / 4; }
  let n = 0; const p = new BrProcessor(m => { if (m.type === 'packet') n++; }); p.reset(2e6); p.onIq(q); p.onIq(g);
  assert.equal(n, 0);
});
