// FORK: WWV / WWVH time code (dsp/ham/wwv.ts), from NIST SP 432 Appendix B: synthetic AM audio (100 Hz code, ticks, a
// tone) decodes each minute through noise; the frame reader checks fields; noise decodes nothing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { WwvDecoder, wwvAudio, wwvFrame, type WwvTime } from '../src/dsp/ham/wwv.js';

function run(a: Float32Array): WwvTime[] {
  const d = new WwvDecoder(), out: WwvTime[] = []; d.onTime = t => out.push(t);
  for (let k = 0; k < a.length; k += 4800) d.push(a.subarray(k, k + 4800), Math.min(4800, a.length - k));
  return out;
}
function noise(a: Float32Array, sigma: number, seed: number): void {
  let s = seed; for (let k = 0; k < a.length; k++) { s = (s * 1664525 + 1013904223) >>> 0; const u = s / 2 ** 32; s = (s * 1664525 + 1013904223) >>> 0; a[k] += sigma * Math.sqrt(-2 * Math.log(u + 1e-12)) * Math.cos(2 * Math.PI * s / 2 ** 32); }
}

test('three minutes decode, each the time at its start, through noise', () => {
  const start = Date.UTC(2026, 10, 29, 23, 58);   // across midnight: day 333 → 334
  const a = wwvAudio(start, 3, 48000, 0.2, 7, { dst: [0, 0], ut1: -0.1 });
  noise(a, 0.2, 3);   // the noise in 24 kHz is as strong as the code itself
  const t = run(a);
  assert.deepEqual(t.map(x => `${x.doy} ${x.hour}:${x.minute}`), ['333 23:58', '333 23:59', '334 0:0']);
  assert.equal(t[0].year, 2026); assert.equal(t[0].month, 11); assert.equal(t[0].day, 29); assert.equal(t[2].day, 30);
  assert.equal(t[0].dst, 'standard'); assert.equal(t[0].ut1, -0.1); assert.equal(t[0].leapWarning, false);
});

test('DST, the leap-second warning and UT1 are read', () => {
  const t = run(wwvAudio(Date.UTC(2027, 5, 30, 12, 5), 1, 48000, 0.2, 7, { dst: [1, 0], leap: 1, ut1: 0.3 }));
  assert.equal(t.length, 1);
  assert.equal(t[0].dst, 'DST begins today'); assert.equal(t[0].leapWarning, true); assert.equal(t[0].ut1, 0.3);
  assert.equal(t[0].doy, 181);
});

test('a frame with a field out of range or a missing identifier is refused', () => {
  const s = new Array(60).fill(0); s[0] = -1; for (let k = 9; k < 60; k += 10) s[k] = 2;
  s[30] = 1;   // day 1
  assert.ok(wwvFrame(s));
  const bad = s.slice(); bad[10] = 0; bad[11] = 1; bad[12] = 0; bad[13] = 1; assert.equal(wwvFrame(bad), null);   // minute units 10
  const nop = s.slice(); nop[39] = 0; assert.equal(wwvFrame(nop), null);
  const hole = s.slice(); hole[0] = 0; assert.equal(wwvFrame(hole), null);
});

test('noise and a plain tone decode nothing', () => {
  const a = new Float32Array(48000 * 150); noise(a, 0.2, 9);
  for (let i = 0; i < a.length; i++) a[i] += 0.05 * Math.sin(2 * Math.PI * 100 * i / 48000) * (Math.floor(i / 24000) % 2);
  assert.equal(run(a).length, 0);
});
