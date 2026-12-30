import test from 'node:test';
import assert from 'node:assert/strict';
import { dtRange } from '../src/dsp/js8/decoder.js';
import { DeepDecoder } from '../src/dsp/js8/deep.js';
import { frameTones } from '../src/dsp/js8/codec.js';
import { js8Audio } from '../src/dsp/js8/synth.js';
import { frameSeconds, js8Mode, type Js8Speed } from '../src/dsp/js8/modes.js';

// made-up signals in white noise, the same every run; SNR in 2500 Hz as JS8Call gives it
function slots(seed: number, speed: Js8Speed = 'normal') {
  let s = seed;
  const rnd = () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const m = js8Mode(speed), fs = m.fs, [early, late] = dtRange(m), dec = new DeepDecoder(m);
  const len = Math.round((frameSeconds(m) + late - early) * fs) + dec.nfft, sigma = Math.sqrt(fs / 2 / 2500);
  return (count: number, snr: number) => {
    const buf = new Float32Array(len), sent: string[] = [];
    for (let i = 0; i < len; i++) buf[i] = sigma * Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
    for (let q = 0; q < count; q++) {
      const payload = Uint8Array.from({ length: 72 }, () => rnd() < 0.5 ? 1 : 0); payload[0] = 0;
      const a = js8Audio(frameTones({ payload, flags: 1 }, m.costas), m, 550 + q * 220 + rnd() * 60, fs, Math.sqrt(2 * 10 ** (snr / 10)));
      const at = Math.round((rnd() * 0.8 - 0.2 - early) * fs);
      for (let i = 0; i < a.length; i++) if (at + i < len) buf[at + i] += a[i];
      let raw = ''; for (let i = 0; i < 12; i++) { let v = 0; for (let b = 0; b < 6; b++) v = v << 1 | payload[i * 6 + b]; raw += '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-+'[v]; }
      sent.push(raw);
    }
    const got = dec.decode(buf, m.delay + early, 0).map(r => r.raw);
    return { ok: sent.filter(r => got.includes(r)).length, wrong: got.filter(r => !sent.includes(r)).length };
  };
}

test('JS8 at the edge of hearing: signals between the grid steps are read, and nothing is made up', () => {
  const slot = slots(12345); let ok = 0, wrong = 0;
  for (let i = 0; i < 4; i++) { const r = slot(10, -19); ok += r.ok; wrong += r.wrong; }
  assert.ok(ok >= 34, `${ok} of 40 at -19 dB`);
  assert.equal(wrong, 0);
});
test('JS8: noise alone decodes to nothing', () => {
  const slot = slots(7); for (let i = 0; i < 4; i++) assert.equal(slot(0, 0).wrong, 0);
});
test('JS8 at the edge of hearing, the other speeds', () => {
  for (const [speed, snr, least] of [['slow', -22, 16], ['fast', -17, 17], ['turbo', -14, 14]] as const) {
    const slot = slots(99, speed); let ok = 0;
    for (let i = 0; i < 2; i++) { const r = slot(10, snr); ok += r.ok; assert.equal(r.wrong, 0, speed); }
    assert.ok(ok >= least, `${speed}: ${ok} of 20 at ${snr} dB`);
    assert.equal(slot(0, 0).wrong, 0, `${speed}: noise`);
  }
});
