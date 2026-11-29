// FORK: classic DAB audio (dsp/dab/mp2.ts: kjmp2 port; msc.ts: UEP, Mp2Framer). The fixture is ffmpeg's MP2 encoding of
// two sine waves made here (1 kHz left, 440 Hz right, 48 kHz, 128 kbit/s): decoded, each channel is its tone. UEP
// profiles all have their table 8 sizes; an MP2 stream through a UEP sub-channel comes back frame for frame.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Mp2Decoder } from '../src/dsp/dab/mp2.js';
import { CIF_BITS, Mp2Framer, SubChannelRx, SubChannelTx, uepPlan } from '../src/dsp/dab/msc.js';

const FILE = new Uint8Array(readFileSync(new URL('../test/fixtures/mp2-1000l-440r-48k-128k.mp2', import.meta.url)));
function tone(x: Float32Array, hz: number, rate: number): number {
  let r = 0, i = 0; for (let k = 0; k < x.length; k++) { r += x[k] * Math.cos(2 * Math.PI * hz * k / rate); i += x[k] * Math.sin(2 * Math.PI * hz * k / rate); }
  return Math.hypot(r, i) / x.length;
}
function frames(): Uint8Array[] { const out: Uint8Array[] = [], f = new Mp2Framer(); f.onFrame = x => out.push(x); f.push(FILE); return out; }

test('the MP2 fixture decodes: 1 kHz on the left, 440 Hz on the right (ffmpeg sines are 1/8 of full scale)', () => {
  const fr = frames(); assert.equal(fr.length, 21); assert.equal(fr[0].length, 384);
  const d = new Mp2Decoder(), L: number[] = [], R: number[] = [];
  for (const f of fr) { const p = d.decode(f)!; assert.equal(p.rate, 48000); assert.equal(p.kbps, 128); L.push(...p.left); R.push(...p.right); }
  const l = Float32Array.from(L.slice(4800)), r = Float32Array.from(R.slice(4800));
  assert.ok(tone(l, 1000, 48000) > 0.04 && tone(l, 440, 48000) < 0.01, `left ${tone(l, 1000, 48000)} / ${tone(l, 440, 48000)}`);
  assert.ok(tone(r, 440, 48000) > 0.04 && tone(r, 1000, 48000) < 0.01, `right ${tone(r, 440, 48000)} / ${tone(r, 1000, 48000)}`);
  assert.equal(d.decode(new Uint8Array([0xff, 0xfd, 0, 0])), null);   // Layer I: not this decoder
});

test('UEP profiles: every one punctures to its table 8 sub-channel size', () => {
  const T8: [number, number, number][] = [[16, 5, 32], [21, 4, 32], [24, 3, 32], [29, 2, 32], [35, 1, 32], [24, 5, 48], [29, 4, 48], [35, 3, 48], [42, 2, 48], [52, 1, 48], [29, 5, 56], [35, 4, 56], [42, 3, 56], [52, 2, 56], [32, 5, 64], [42, 4, 64], [48, 3, 64], [58, 2, 64], [70, 1, 64], [40, 5, 80], [52, 4, 80], [58, 3, 80], [70, 2, 80], [84, 1, 80], [48, 5, 96], [58, 4, 96], [70, 3, 96], [84, 2, 96], [104, 1, 96], [58, 5, 112], [70, 4, 112], [84, 3, 112], [104, 2, 112], [64, 5, 128], [84, 4, 128], [96, 3, 128], [116, 2, 128], [140, 1, 128], [80, 5, 160], [104, 4, 160], [116, 3, 160], [140, 2, 160], [168, 1, 160], [96, 5, 192], [116, 4, 192], [140, 3, 192], [168, 2, 192], [208, 1, 192], [116, 5, 224], [140, 4, 224], [168, 3, 224], [208, 2, 224], [232, 1, 224], [128, 5, 256], [168, 4, 256], [192, 3, 256], [232, 2, 256], [280, 1, 256], [160, 5, 320], [208, 4, 320], [280, 2, 320], [192, 5, 384], [280, 3, 384], [416, 1, 384]];
  for (const [cu, lvl, kbps] of T8) {
    const p = uepPlan(kbps, lvl); assert.ok(p, `${kbps}/${lvl}`);
    assert.equal(p.plan.reduce((a, b) => a + b, 0) + p.padding, cu * 64, `${kbps} kbit/s level ${lvl}`);
  }
});

test('MP2 through a UEP 3 sub-channel (128 kbit/s, 96 CU) and time interleaving comes back', () => {
  const plan = uepPlan(128, 3)!, tx = new SubChannelTx({ sizeCu: 96, plan }), rx = new SubChannelRx(10, { sizeCu: 96, plan });
  const fr = frames(), got: Uint8Array[] = [], fm = new Mp2Framer(); fm.onFrame = f => got.push(f); rx.onFrame = b => fm.push(b);
  for (let k = 0; k < fr.length; k++) {
    const slice = tx.next(fr[k]), cif = new Float32Array(CIF_BITS);
    for (let i = 0; i < slice.length; i++) cif[640 + i] = slice[i] ? 1 : -1;
    for (let i = 0; i < cif.length; i += 37) cif[i] = -cif[i];
    rx.pushCif(cif);
  }
  assert.equal(got.length, fr.length - 15);   // the interleaver holds 15 CIFs
  got.forEach((g, i) => assert.deepEqual(Array.from(g), Array.from(fr[i])));
});
