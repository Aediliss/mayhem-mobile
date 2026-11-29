// FORK: DECT RFPI (dsp/dect.ts): fixed-part bursts with an identity tail (and one with system information) as GFSK at
// 1.152 Mbit/s through noise and an offset give each base station's RFPI; a spectrum-inverted one too; a bad R-CRC
// and noise give nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DectProcessor, rcrc } from '../src/dsp/dect.js';
import { nrfIq } from '../src/dsp/nrf24.js';

const msb = (v: number, n: number) => Array.from({ length: n }, (_, i) => (v >>> (n - 1 - i)) & 1);
function burst(ta: number, tail: number[], seed: number, breakCrc = false): number[] {
  const a = [(ta << 5) | 0x02, ...tail], c = rcrc(a) ^ (breakCrc ? 0x100 : 0);
  let s = seed; const b = Array.from({ length: 324 }, () => { s = (s * 1664525 + 1013904223) >>> 0; return s >>> 31; });
  return [...msb(0xaaaae98a, 32), ...[...a, c >> 8, c & 255].flatMap(x => msb(x, 8)), ...b];
}
function air(bits: number[], invert = false): Int8Array {
  const iq = nrfIq(bits.map(b => (invert ? 1 - b : b)), 1.152e6, 288_000, 2.304e6, 50_000, 60);
  let s = 5; for (let i = 0; i < iq.length; i++) { s = (s * 1664525 + 1013904223) >>> 0; iq[i] += (s / 2 ** 32 - 0.5) * 40; }
  return Int8Array.from(iq, v => Math.max(-127, Math.min(127, Math.round(v))));
}
const gap = Array<number>(300).fill(0).map((_, i) => (i * 5 >> 2) & 1);
function run(iq: Int8Array) {
  const msgs: Record<string, unknown>[] = [], p = new DectProcessor(m => msgs.push(m)); p.reset(2.304e6);
  for (let i = 0; i < iq.length; i += 8192) p.onIq(iq.subarray(i, i + 8192));
  (p as unknown as { postAt: number }).postAt = 0; p.onIq(new Int8Array(2));
  return { p, lines: msgs.filter(m => m.type === 'packet').map(m => String(m.line)), st: (msgs.filter(m => m.type === 'dect').pop()?.stations ?? []) as { rfpi: string; count: number; qt: number }[] };
}

test('three base stations by their RFPI, one with system information too', () => {
  const ids = [[0x00, 0x12, 0x34, 0x56, 0x78], [0x01, 0xab, 0xcd, 0xef, 0x01], [0x10, 0x20, 0x30, 0x40, 0x50]];
  const bits = [...gap, ...burst(3, ids[0], 1), ...gap, ...burst(4, [1, 2, 3, 4, 5], 2), ...gap, ...burst(3, ids[1], 3), ...gap, ...burst(3, ids[2], 4), ...gap, ...burst(3, ids[0], 5), ...gap];
  const r = run(air(bits));
  assert.deepEqual(r.st.map(s => s.rfpi).sort(), ['0012345678', '01ABCDEF01', '1020304050']);
  assert.equal(r.st.find(s => s.rfpi === '0012345678')!.count, 2);
  assert.equal(r.st.find(s => s.rfpi === '0012345678')!.qt, 1);
});
test('a spectrum-inverted station is read too', () => {
  const r = run(air([...gap, ...burst(3, [0x0a, 0x0b, 0x0c, 0x0d, 0x0e], 9), ...gap], true));
  assert.deepEqual(r.st.map(s => s.rfpi), ['0A0B0C0D0E']); assert.match(r.lines[0], /spectrum inverted/);
});
test('a bad R-CRC and noise give nothing', () => {
  const r = run(air([...gap, ...burst(3, [1, 2, 3, 4, 5], 1, true), ...gap]));
  assert.equal(r.st.length, 0); assert.equal(r.p.rx.bad, 1);
  const g = new Int8Array(2 * 1_000_000); let s = 3; for (let i = 0; i < g.length; i++) { s = (s * 1664525 + 1013904223) >>> 0; g[i] = (s >> 24) / 4; }
  const r2 = run(g); assert.equal(r2.p.rx.bursts, 0);
});
