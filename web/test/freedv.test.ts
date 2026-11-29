import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FreeDv1600Rx, FreeDv1600Tx, FreeDvDecoder, frame1600, deframe1600, VaricodeRx, varicodeBits, C2_1300_BITS, packBits } from '../src/dsp/freedv/freedv1600.js';
import { Codec2Decoder } from '../src/dsp/hamid/codec2.js';
import { SincResampler } from '../src/dsp/audiorate.js';
import { rng, gauss } from './lib/iq.js';

const randomFrames = (n: number, seed: number) => { const r = rng(seed); return Array.from({ length: n }, () => Array.from({ length: C2_1300_BITS }, () => (r() < 0.5 ? 1 : 0))); };

function transmit(frames: number[][], text: string, offsetHz: number, snrDb: number, seed: number): Float32Array {
  const tx = new FreeDv1600Tx(offsetHz); tx.say(text);
  const parts = frames.map(f => tx.frame(f)), out = new Float32Array(parts.length * 320);
  parts.forEach((p, i) => out.set(p, i * 320));
  let pw = 0; for (const v of out) pw += v * v; pw /= out.length;
  // noise power in the 3 kHz SSB channel at the stated SNR: the full 4 kHz band carries 4/3 of it
  const sigma = Math.sqrt(pw / 10 ** (snrDb / 10) * 4 / 3), g = gauss(rng(seed));
  for (let i = 0; i < out.length; i++) out[i] += sigma * g();
  return out;
}

test('FreeDV 1600 framing: Golay corrects three errors in the protected bits', () => {
  for (const f of randomFrames(20, 3)) {
    const bits = frame1600(f);
    bits[0] ^= 1; bits[12] ^= 1; bits[55] ^= 1;
    const { bits: out, errors } = deframe1600(bits);
    assert.equal(errors, 3);
    assert.deepEqual(out, f);
  }
});

test('FreeDV varicode round trip', () => {
  const v = new VaricodeRx(); let s = '';
  for (const b of [0, 0, ...varicodeBits('CQ de VK5DGR 73\r')]) { const c = v.push(b); if (c) s += c; }
  assert.equal(s, 'CQ de VK5DGR 73\r');
});

test('FreeDV 1600 modem + framing: codec frames and text through noise and a 40 Hz offset', () => {
  const frames = randomFrames(400, 7), audio = transmit(frames, 'XXXX\rCQ CQ FREEDV TEST\r', 40, 8, 11);
  const rx = new FreeDv1600Rx(), got: number[][] = []; let text = '';
  rx.onCodec = b => got.push(b); rx.onChar = c => { text += c; };
  for (let i = 0; i < audio.length; i += 1000) rx.push(audio.subarray(i, i + 1000), Math.min(1000, audio.length - i));
  assert.ok(rx.sync);
  assert.ok(got.length > 100, `${got.length} frames`);
  // find the lag, then count bit errors (bit 2 is the text channel, rebuilt)
  const last = got[got.length - 1]; const strip = (b: number[]) => b.filter((_, i) => i !== 2).join('');
  const lag = frames.findIndex(f => strip(f) === strip(last)) - (got.length - 1);
  assert.ok(lag >= 0, 'lag found');
  let err = 0, tot = 0;
  for (let k = 20; k < got.length; k++) for (let i = 0; i < C2_1300_BITS; i++) if (i !== 2) { tot++; if (got[k][i] !== frames[k + lag][i]) err++; }
  assert.ok(err / tot < 0.02, `BER ${err / tot}`);
  assert.match(text, /CQ CQ FREEDV TEST/);
  assert.ok(rx.modem.snrDb() > 3, `snr ${rx.modem.snrDb()}`);
});

test('FreeDV DIGITAL decoder on 48 kHz audio: sync, text line and speech', () => {
  const audio8 = transmit(randomFrames(400, 5), 'XXXX\rHELLO FROM FREEDV\r', -25, 12, 2);
  const up = new SincResampler(8000, 48000), a48 = new Float32Array(audio8.length * 6 + 64), n48 = up.process(audio8, audio8.length, a48);
  for (let i = 0; i < n48; i++) a48[i] *= 0.05;   // any level: the decoder's AGC
  const d = new FreeDvDecoder(); const lines: string[] = []; let pcm = 0;
  d.onText = (t, meta) => { if (meta === 'TEXT') lines.push(t); }; d.onAudio = p => { pcm += p.length; };
  for (let i = 0; i < n48; i += 4800) d.push(a48.subarray(i, Math.min(n48, i + 4800)), Math.min(4800, n48 - i));
  assert.ok(d.sync && d.confidence > 0.4);
  assert.ok(lines.some(l => l.includes('HELLO FROM FREEDV')), JSON.stringify(lines));
  assert.ok(pcm > 48000 * 3, `${pcm} samples`);
});

test('FreeDV: noise alone gives no sync, text or speech', () => {
  const g = gauss(rng(99)), d = new FreeDvDecoder(); let out = 0, txt = 0;
  d.onAudio = p => { out += p.length; }; d.onText = (_t, meta) => { if (meta === 'TEXT') txt++; };
  const buf = new Float32Array(4800);
  for (let k = 0; k < 100; k++) { for (let i = 0; i < buf.length; i++) buf[i] = 0.1 * g(); d.push(buf, buf.length); }
  assert.equal(txt, 0);
  assert.equal(out, 0, `${out} samples of speech from noise`); assert.ok(!d.sync);
});

test('Codec 2 1300: a frame gives 320 finite samples', () => {
  const c = new Codec2Decoder(1300);
  for (const f of randomFrames(10, 1)) { const pcm = c.decode(packBits(f)); assert.equal(pcm.length, 320); assert.ok(pcm.every(Number.isFinite)); }
});
