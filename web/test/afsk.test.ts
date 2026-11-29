// FORK: AFSK RX (dsp/ham/afsk.ts): text sent as async 8N1 serial over each preset's tones decodes, through noise and
// a few Hz off; noise alone prints nothing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { AFSK_PRESETS, AfskDecoder, afskSerialAudio, type AfskPreset } from '../src/dsp/ham/afsk.js';

function run(p: AfskPreset, text: string, snr: number, offHz = 0, seed = 1): string {
  const R = 48000, q = { ...p, mark: p.mark + offHz, space: p.space + offHz };
  const sig = afskSerialAudio(text, q, R, 0.1), a = new Float32Array(sig.length + R / 4); a.set(sig, R / 8);
  const sigma = Math.sqrt((0.1 * 0.1 / 2) / 10 ** (snr / 10) / (2500 / (R / 2)));
  let s = seed; for (let k = 0; k < a.length; k++) { s = (s * 1664525 + 1013904223) >>> 0; const u = s / 2 ** 32; s = (s * 1664525 + 1013904223) >>> 0; a[k] += sigma * Math.sqrt(-2 * Math.log(u + 1e-12)) * Math.cos(2 * Math.PI * s / 2 ** 32); }
  const d = new AfskDecoder(p); let out = ''; d.onText = t => { out += t; };
  for (let k = 0; k < a.length; k += 4800) d.push(a.subarray(k, k + 4800), Math.min(4800, a.length - k));
  return out;
}
const TEXT = 'THE QUICK BROWN FOX 0123456789 jumps over the lazy dog.\r\n';

for (const p of AFSK_PRESETS) {
  test(`${p.label} (${p.baud} Bd ${p.mark}/${p.space} Hz): clean, and through noise 10 Hz off`, () => {
    const clean = run(p, TEXT, 30);
    assert.ok(clean.includes('THE QUICK BROWN FOX 0123456789 jumps over the lazy dog.'), JSON.stringify(clean));
    const noisy = run(p, TEXT, p.baud >= 1200 ? 12 : 6, 10, 3);
    assert.ok(noisy.includes('BROWN FOX'), JSON.stringify(noisy));
  });
}
test('noise alone prints nothing', () => {
  for (const p of [AFSK_PRESETS[0], AFSK_PRESETS[1]]) {
    const d = new AfskDecoder(p); let out = ''; d.onText = t => { out += t; };
    const a = new Float32Array(48000 * 10); let s = 9; for (let k = 0; k < a.length; k++) { s = (s * 1664525 + 1013904223) >>> 0; a[k] = (s / 2 ** 32 - 0.5) * 0.2; }
    for (let k = 0; k < a.length; k += 4800) d.push(a.subarray(k, k + 4800), 4800);
    assert.ok(out.replace(/\s/g, '').length < 3, `${p.label}: ${JSON.stringify(out)}`);
  }
});
