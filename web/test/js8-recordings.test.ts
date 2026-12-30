// FORK: real JS8 off the air. The recordings are JS8Call's own test files (GPL-3.0, github.com/js8call/js8call), by way of
// QSO Studio (GPL-3.0-or-later), brought from 12,000 to 6,000 samples a second.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { decodeSlotAudio } from '../src/dsp/js8/decoder.js';

/** The file at the receiver's 48 kHz. */
function audio(name: string): Float32Array {
  const b = readFileSync(`test/fixtures/js8call-${name}-6000sps.wav`), n = (b.length - 44) >> 1, o = new Float32Array(n * 8), T = 12;
  for (let i = 0; i < o.length; i++) {
    const c = i / 8, k0 = Math.floor(c); let y = 0;
    if (c === k0) { o[i] = b.readInt16LE(44 + 2 * k0) / 32768; continue; }
    for (let k = Math.max(0, k0 - T + 1); k <= Math.min(n - 1, k0 + T); k++) { const d = c - k; y += b.readInt16LE(44 + 2 * k) / 32768 * Math.sin(Math.PI * d) / (Math.PI * d) * (0.5 + 0.5 * Math.cos(Math.PI * d / T)); }
    o[i] = y;
  }
  return o;
}
const raws = (name: string) => decodeSlotAudio(audio(name), 'normal').map(d => d.raw);

test('JS8 recording A_2_9: all eight messages JS8Call lists, one at the edge more, and nothing else', () => {
  const got = raws('A_2_9'), listed = ['SIUT1UuGBfqb', 'SJff7UuGBfqY', 'SKgyQ-uGBfqU', 'SQu8IUuGBfqL', 'Uw2nt-uGBfqS', 'VkDSPUuGBfqa', 'VkNoM-uGBfqK', 'VlPJy-uGBfqI'];
  for (const r of listed) assert.ok(got.includes(r), r);
  assert.deepEqual(got.filter(r => !listed.includes(r) && r !== 'QB+p3UuGBfqK'), []);
});
test('JS8 recording A_2_6: the four listed, and both of two stations answering on one pitch 0.1 s apart', () => {
  assert.deepEqual(raws('A_2_6').sort(), ['SIUT18l+CDqE', 'SJff78l+CDqP', 'SQu8I8l+CDqR', 'VkB4eel+CDqS', 'VlKXp8l+CDqI', 'u3ipItc4eML+'].sort());
});
