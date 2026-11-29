// FORK: FreeDV 700D / 700E (dsp/freedv: codec2_700c, hra, ofdm700, freedv700): Codec 2 700C pitch and level; the HRA
// LDPC codes and the Golden prime interleaver; the OFDM modem's frames through noise and frequency offsets (both modes);
// text and speech through the DIGITAL decoder at 48 kHz; noise gives no sync.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Codec2Decoder700C, pack700c, encodeLogWo, decodeLogWo } from '../src/dsp/freedv/codec2_700c.js';
import { HRA_112_112, HRA_56_56, hraEncode, hraDecode, gpInterleave, gpDeinterleave, gpB } from '../src/dsp/freedv/hra.js';
import { FreeDv700Rx, ofdmTx, OfdmCfg, MODE_700D, MODE_700E, type OfdmMode } from '../src/dsp/freedv/ofdm700.js';
import { FreeDv700Decoder } from '../src/dsp/freedv/freedv700.js';
import { varicodeBits } from '../src/dsp/freedv/freedv1600.js';
import { SincResampler } from '../src/dsp/audiorate.js';
import { gauss, rng } from './lib/iq.js';

test('Codec 2 700C: a voiced frame at the pitch its index says, louder for a higher energy index; unvoiced is noise', () => {
  const run = (energy: number, wo: number) => { const d = new Codec2Decoder700C(), pcm: number[] = []; for (let f = 0; f < 20; f++) pcm.push(...d.decode(pack700c({ vq1: 17, vq2: 230, energy, wo }))); return pcm.slice(800); };
  const w = encodeLogWo(2 * Math.PI / (8000 / 150)), x = run(10, w), f0 = decodeLogWo(w) * 8000 / (2 * Math.PI);
  let best = 0, bl = 0; for (let lag = 20; lag < 160; lag++) { let c = 0; for (let i = 0; i < x.length - lag; i++) c += x[i] * x[i + lag]; if (c > best) { best = c; bl = lag; } }
  assert.ok(Math.abs(8000 / bl - f0) < 3, `${8000 / bl} vs ${f0}`);
  const rms = (a: number[]) => Math.sqrt(a.reduce((s, v) => s + v * v, 0) / a.length);
  assert.ok(rms(run(14, w)) > 2 * rms(run(6, w)));
  assert.ok(rms(run(4, 0)) > 0);
});

test('HRA LDPC: every check holds; both codes decode through noise; noise alone does not', () => {
  const r = rng(3), g = gauss(rng(4));
  for (const code of [HRA_112_112, HRA_56_56]) {
    for (let t = 0; t < 5; t++) {
      const d = Array.from({ length: code.k }, () => (r() < 0.5 ? 1 : 0)), cw = hraEncode(code, d);
      const llr = Array.from(cw, b => 2 * ((b ? -1 : 1) + 0.55 * g()) / 0.3);
      const out = hraDecode(code, llr); assert.ok(out.ok, code.name); assert.deepEqual([...out.bits], d);
    }
    assert.equal(hraDecode(code, Array.from({ length: 2 * code.k }, () => g()), 30).ok, false);
  }
  assert.equal(gpB(112), 71);
  const x = Array.from({ length: 112 }, (_, i) => i); assert.deepEqual(gpDeinterleave(gpInterleave(x)), x); assert.notDeepEqual(gpInterleave(x), x);
});

function channel(mode: OfdmMode, n: number, hz: number, sd: number, seed: number) {
  const cfg = new OfdmCfg(mode), r = rng(seed), g = gauss(rng(seed + 1)), frames: number[][] = [], audio: number[] = new Array(2500).fill(0);
  for (let f = 0; f < n; f++) { const d = Array.from({ length: mode.code.k }, () => (r() < 0.5 ? 1 : 0)); frames.push(d); audio.push(...ofdmTx(cfg, d, [], hz, audio.length)); }
  return { frames, x: Float32Array.from(audio, v => v + sd * g()) };
}
for (const [mode, hz, sd] of [[MODE_700D, 0, 0], [MODE_700D, 27, 0.3], [MODE_700D, -45, 0.3], [MODE_700E, 0, 0], [MODE_700E, -31, 0.3]] as const) {
  test(`${mode.name} modem: frames through the LDPC at ${hz} Hz, noise ${sd}`, () => {
    const { frames, x } = channel(mode, 16, hz, sd, 5), rx = new FreeDv700Rx(mode); let good = 0;
    rx.onBits = (b, ok) => { if (ok && frames.some(d => d.every((v, i) => v === b[i]))) good++; };
    for (let i = 0; i < x.length; i += 160) rx.push(x.subarray(i, i + 160));
    assert.equal(rx.state, 'synced'); assert.ok(Math.abs(rx.foffEst - hz) < 2, String(rx.foffEst));
    assert.ok(good >= (sd ? 10 : 14), `${good} of ${frames.length} · ${JSON.stringify(rx.st)}`);
  });
}

test('the DIGITAL decoder at 48 kHz: 700D speech while synced, and the text', () => {
  const mode = MODE_700D, cfg = new OfdmCfg(mode), txt = varicodeBits('CQ CQ DE N0CALL\r'), r = rng(8), audio: number[] = new Array(4000).fill(0);
  let ti = 0;
  for (let f = 0; f < 60; f++) {
    const d = Array.from({ length: 112 }, () => (r() < 0.5 ? 1 : 0)), t = [0, 1, 2, 3].map(() => txt[ti++ % txt.length]);
    audio.push(...ofdmTx(cfg, d, t, 0, audio.length));
  }
  const up = new SincResampler(8000, 48000), x8 = Float32Array.from(audio, v => v / 30), x48 = new Float32Array(x8.length * 6 + 64), n = up.process(x8, x8.length, x48);
  const dec = new FreeDv700Decoder('700D'), texts: string[] = []; let samples = 0;
  dec.onText = (t, meta) => { if (meta === 'TEXT') texts.push(t); }; dec.onAudio = p => { samples += p.length; };
  for (let i = 0; i < n; i += 4800) dec.push(x48.subarray(i, Math.min(n, i + 4800)), Math.min(4800, n - i));
  assert.ok(texts.some(t => t.includes('CQ CQ DE N0CALL')), texts.join('|'));
  assert.ok(samples > 48000 * 3, String(samples));
  assert.ok(dec.confidence > 0.5);
});

test('noise: no frame decodes', () => {
  const g = gauss(rng(2)), x = Float32Array.from({ length: 8000 * 6 }, () => g()), rx = new FreeDv700Rx(MODE_700D);
  rx.push(x); assert.equal(rx.st.ok, 0);
});
