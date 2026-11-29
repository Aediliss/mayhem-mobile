// FORK: analog broadcast TV (dsp/atv.ts): negatively modulated AM vision with a sound carrier beside it: the standard
// (NTSC, PAL), and a field with the bars from black to white across it; noise is not video; the channel plans.
import test from 'node:test';
import assert from 'node:assert/strict';
import { AtvProcessor, atvChannels, compositeAm } from '../src/dsp/atv.js';

function look(std: 'NTSC' | 'PAL', withVideo = true) {
  const fs = 20e6, off = -2e6, x = withVideo ? compositeAm(std, fs, 0.04, off) : new Float32Array(2 * fs * 0.04);
  // the sound carrier (4.5 / 5.5 MHz above vision, FM with a tone), and noise
  const snd = std === 'NTSC' ? 4.5e6 : 5.5e6; let s = 7;
  for (let i = 0; i < x.length / 2; i++) {
    const ph = 2 * Math.PI * ((off + snd) * i / fs) + 3 * Math.sin(2 * Math.PI * 1000 * i / fs);
    s = (s * 1664525 + 1013904223) >>> 0; const nI = (s / 2 ** 32 - 0.5) * 0.1; s = (s * 1664525 + 1013904223) >>> 0; const nQ = (s / 2 ** 32 - 0.5) * 0.1;
    if (withVideo) { x[2 * i] += 0.1 * Math.cos(ph); x[2 * i + 1] += 0.1 * Math.sin(ph); }
    x[2 * i] += nI; x[2 * i + 1] += nQ;
  }
  const msgs: Record<string, unknown>[] = [], p = new AtvProcessor(m => msgs.push(m)); p.offsetHz = off;
  const l = p.look(fs, x);
  return { l, field: msgs.find(m => m.type === 'atvField') as { width: number; lines: number; pixels: Uint8ClampedArray } | undefined };
}

for (const std of ['NTSC', 'PAL'] as const) {
  test(`${std}: the standard, and a field whose bars go from black to white`, () => {
    const { l, field } = look(std);
    assert.equal(l.standard, std, JSON.stringify(l));
    assert.ok(field && field.lines > 100, JSON.stringify(field && { w: field.width, l: field.lines }));
    // the middle line's eight bars: each brighter than the one before
    const row = Math.floor(field!.lines / 2), bars = Array.from({ length: 8 }, (_, b) => field!.pixels[row * field!.width + Math.floor((b + 0.5) * field!.width / 8)]);
    for (let b = 1; b < 8; b++) assert.ok(bars[b] > bars[b - 1], `bars ${bars.join(',')}`);
    assert.ok(bars[0] < 40 && bars[7] > 200, `bars ${bars.join(',')}`);
  });
}

test('noise is not video; the channel plans', () => {
  assert.equal(look('NTSC', false).l.standard, null);
  const us = atvChannels('US'), eu = atvChannels('EU');
  assert.deepEqual([us[0], us.find(c => c.name === '7'), us.find(c => c.name === '14')].map(c => c!.hz / 1e6), [55.25, 175.25, 471.25]);
  assert.deepEqual([eu.find(c => c.name === 'E5'), eu.find(c => c.name === '21'), eu.find(c => c.name === '69')].map(c => c!.hz / 1e6), [175.25, 471.25, 855.25]);
});
