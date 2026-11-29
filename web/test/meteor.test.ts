// FORK: Meteor-M HRPT (dsp/meteor): MSU-MR pixel packing; frames across CADU slices with a damaged sync; CADUs in either
// polarity; PM with Manchester data at 3 MS/s through noise and an offset gives the lines pixel for pixel; the
// processor on int8; noise gives nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CaduDeframer, MsuDeframer, msuLine, HrptRx, MSU_SLICES, CADU, MSU_W } from '../src/dsp/meteor/hrpt.js';
import { MeteorProcessor } from '../src/dsp/meteor/proc.js';
import { msuFrame, cadus, hrptIq } from './lib/meteor.js';
import { gauss, rng } from './lib/iq.js';

const px = (c: number, x: number, y: number) => (c * 150 + x + 7 * y) & 1023;
const frames = (n: number, y0 = 0) => Array.from({ length: n }, (_, y) => msuFrame((c, x) => px(c, x, y0 + y)));
const lineOk = (l: Uint16Array[], y: number) => l.every((ch, c) => ch.every((v, x) => v === px(c, x, y)));
/** Wrong pixels of a line (no FEC on HRPT: a bit error is a wrong pixel). */
const bad = (l: Uint16Array[], y: number) => l.reduce((a, ch, c) => a + ch.reduce((b, v, x) => b + (v === px(c, x, y) ? 0 : 1), 0), 0);

test('MSU-MR: 10-bit pixels packed four to five bytes, six channels, unpack exactly', () => {
  const l = msuLine(frames(1, 3)[0]); assert.equal(l.length, 6); assert.equal(l[0].length, MSU_W); assert.ok(lineOk(l, 3));
});

test('MSU-MR frames come back out of the CADU slices, a sync with 5 bit errors too; CADUs found in either polarity', () => {
  const fs = frames(4); fs[2][1] ^= 0x1f;   // five bits of the third frame's sync wrong
  const cs = cadus(fs), out: Uint8Array[] = [], m = new MsuDeframer(); m.onFrame = f => out.push(f);
  for (const c of cs) for (const [at, len] of MSU_SLICES) for (let k = 0; k < len; k++) m.byte(c[at + k]);
  assert.equal(out.length, 4); out.forEach((f, y) => assert.ok(lineOk(msuLine(f), y), `line ${y}`));
  for (const inv of [0, 1]) {
    const d = new CaduDeframer(), got: Uint8Array[] = []; d.onCadu = c => got.push(c);
    for (let i = 0; i < 37; i++) d.bit(i & 1);
    for (const c of cs) for (let i = 0; i < CADU * 8; i++) d.bit(((c[i >> 3] >> (7 - (i & 7))) & 1) ^ inv);
    assert.ok(got.length >= cs.length - 1, `${got.length} of ${cs.length}`);   // (the last one may run past the end)
    assert.deepEqual([...got[1]], [...cs[1]]);
  }
});

test('PM, Manchester, at 3 MS/s through noise and ±35 kHz: the lines pixel for pixel', () => {
  for (const [hz, sd, seed] of [[35_000, 0.15, 3], [-35_000, 0.3, 4]] as const) {
    const iq = hrptIq(cadus(frames(6)), 3e6, { hz }), g = gauss(rng(seed)); for (let i = 0; i < iq.length; i++) iq[i] += sd * g();
    const rx = new HrptRx(3e6), got: Uint16Array[][] = []; rx.onLine = l => got.push(l);
    for (let i = 0; i < iq.length; i += 65536) rx.push(iq.subarray(i, i + 65536));
    assert.ok(got.length >= 5, `${hz}: ${got.length} lines`);
    // each line's y from its channel 2 pixels (c 2, x 0: 300 + 7y), the most common value over a few
    got.forEach((l, i) => { const y = Math.round(((l[2][0] - 300 + 1024) % 1024) / 7), e = bad(l, y); assert.ok(e < 0.005 * 6 * MSU_W, `${hz}: line ${i} (y ${y}): ${e} wrong pixels`); });
    assert.equal(rx.stats().mode, 'Manchester'); assert.ok(Math.abs(rx.stats().freqHz - hz) < 500);
  }
});

test('the processor on int8: rows of six 8-bit channels posted', () => {
  const iq = hrptIq(cadus(frames(5)), 3e6, { hz: 12_000 }), g = gauss(rng(6)), q = Int8Array.from(iq, v => Math.max(-127, Math.min(127, Math.round((v + 0.1 * g()) * 80))));
  const msgs: Record<string, unknown>[] = [], p = new MeteorProcessor(m => msgs.push(m)); p.reset(3e6);
  for (let i = 0; i < q.length; i += 65536) p.onIq(q.subarray(i, i + 65536));
  p.flush();
  const rows = msgs.filter(m => m.type === 'meteorLines').reduce((a, m) => a + (m.n as number), 0);
  assert.ok(rows >= 4, String(rows));
  const m = msgs.find(x => x.type === 'meteorLines')!, r = m.rows as Uint8Array, y = Math.round((((r[0] << 2) - 0 + 1024) % 1024) / 7);
  assert.equal(r[1 * MSU_W + 10], px(1, 10, y) >> 2);
});

test('noise: no frame, no line', () => {
  const r = rng(2), n = 1_500_000, iq = new Float32Array(2 * n); for (let i = 0; i < 2 * n; i++) iq[i] = r() - 0.5;
  const rx = new HrptRx(3e6); let lines = 0; rx.onLine = () => lines++; rx.push(iq);
  assert.equal(lines, 0); assert.equal(rx.lines, 0);
});
