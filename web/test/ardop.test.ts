import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ArdopRx, ArdopFrame, ARDOP_FS, crc16, rsAppend, rsCorrect, stationOf, stationBytes } from '../src/dsp/ardop/ardop.js';
import { ardopFrame, control, conReq, idFrame, fskData } from './lib/ardop.js';
import { rng, gauss } from './lib/iq.js';

/** Frames with gaps, moved by [hz] (single-sideband shift through the analytic signal), in noise at [snrDb] (3 kHz). */
function channel(frames: Float32Array[], hz: number, snrDb: number, seed: number): Float32Array {
  const gap = new Float32Array(ARDOP_FS * 0.4), parts = [gap, ...frames.flatMap(f => [f, gap])];
  const x = new Float32Array(parts.reduce((a, p) => a + p.length, 0)); let o = 0; for (const p of parts) { x.set(p, o); o += p.length; }
  if (hz) {   // shift: mix the tones (all near 1500 Hz) through a quadrature pair built per sample from a Hilbert FIR
    const N = 127, h = new Float32Array(N); for (let k = 0; k < N; k++) { const m = k - 63; h[k] = m % 2 ? (2 / (Math.PI * m)) * (0.54 - 0.46 * Math.cos(2 * Math.PI * k / (N - 1))) : 0; }
    const y = new Float32Array(x.length);
    for (let n = 0; n < x.length; n++) { let q = 0; for (let k = 0; k < N; k++) { const i = n - k; if (i >= 0) q += h[k] * x[i]; } const i0 = n - 63 >= 0 ? x[n - 63] : 0, w = 2 * Math.PI * hz * n / ARDOP_FS; y[n] = i0 * Math.cos(w) - q * Math.sin(w); }
    x.set(y);
  }
  let pw = 0, cnt = 0; for (const v of x) if (v) { pw += v * v; cnt++; } pw /= cnt;
  const sigma = Math.sqrt(pw / 10 ** (snrDb / 10) * 2), g = gauss(rng(seed));   // 6 kHz of noise, SNR in 3 kHz
  for (let i = 0; i < x.length; i++) x[i] += sigma * g();
  return x;
}
function run(x: Float32Array): ArdopFrame[] {
  const rx = new ArdopRx(), out: ArdopFrame[] = []; rx.onFrame = f => out.push(f);
  for (let i = 0; i < x.length; i += 1200) rx.push(x.subarray(i, i + 1200), Math.min(1200, x.length - i));
  return out;
}

test('ARDOP: CRC, RS and Packed6 helpers', () => {
  const b = new Uint8Array(20); for (let i = 0; i < 16; i++) b[i] = i * 7; rsAppend(b, 16, 4);
  b[3] ^= 0x55; b[17] ^= 1; assert.equal(rsCorrect(b, 16, 4), 2); assert.equal(b[3], 21);
  assert.equal(stationOf(stationBytes('K1ABC-12')), 'K1ABC-12'); assert.equal(stationOf(stationBytes('W2XYZ')), 'W2XYZ');
  assert.notEqual(crc16([1, 2, 3], 3), crc16([1, 2, 4], 3));
});

test('ARDOP: a session of 4FSK frames at 10 dB / +12 Hz and 3 dB / −20 Hz', () => {
  const frames = [conReq(0x32, 'K1ABC-1', 'W2XYZ'), [0x3a, 0x3a ^ 0x5c, 24, 24, 24], idFrame('K1ABC', 'FN42ab'),
    fskData(0x48, 0x5c, [...'Hello ARDOP'].map(c => c.charCodeAt(0))), control(0xf5, 0x5c), fskData(0x4c, 0x5c, Array.from({ length: 32 }, (_, i) => 0x80 + i)),
    fskData(0x4a, 0x5c, [...'The quick brown fox jumps over the lazy dog'].map(c => c.charCodeAt(0))), control(0x29, 0x5c), [0x3d, 0x3d ^ 0xff, 0x8d, 0x8d, 0x8d]];
  const want = (hz: number, snr: number, seed: number) => { const got = run(channel(frames.map(f => ardopFrame(f)), hz, snr, seed)); assert.ok(got.every(f => Math.abs(f.offsetHz - hz) <= 3), JSON.stringify(got.map(f => f.offsetHz))); return got.map(f => `${f.name} ${f.text}`); };
  const lines = want(12, 10, 4);
  assert.deepEqual(want(-20, 3, 9), lines);
  assert.deepEqual(lines, [
    'ConReq500M K1ABC-1 → W2XYZ', 'ConAck500 their leader 240 ms', 'IDFrame K1ABC  FN42ab',
    '4FSK.200.50S.E session 5C · 11 bytes "Hello ARDOP"', 'DataACK Q 80',
    `4FSK.500.100S.E session 5C · 32 bytes ${Array.from({ length: 32 }, (_, i) => (0x80 + i).toString(16)).join(' ')}`,
    '4FSK.500.100.E session 5C · 43 bytes "The quick brown fox jumps over the lazy dog"', 'DISC ', 'PingAck S:N 7 dB · Q 80']);
});

test('ARDOP: a PSK frame is named, a corrupted 4FSK frame fails its check', () => {
  const psk = ardopFrame([0x40, 0x40 ^ 0x11]);
  const bad = fskData(0x48, 0x11, [1, 2, 3]); for (let i = 3; i < 8; i++) bad[i] ^= 0xa5;
  const got = run(channel([psk, ardopFrame(bad)], 0, 15, 8));
  assert.equal(got.length, 2);
  assert.equal(got[0].name, '4PSK.200.100.E'); assert.match(got[0].text, /not decoded/);
  assert.equal(got[1].ok, false);
});

test('ARDOP: noise, a steady 1500 Hz tone and speech-like tones give nothing', () => {
  const g = gauss(rng(5)), x = new Float32Array(ARDOP_FS * 20);
  for (let i = 0; i < x.length; i++) x[i] = 0.3 * g() + (i < ARDOP_FS * 10 ? 0.5 * Math.sin(2 * Math.PI * 1500 * i / ARDOP_FS) : 0.4 * Math.sin(2 * Math.PI * (700 + 400 * Math.sin(i / 3000)) * i / ARDOP_FS));
  assert.equal(run(x).length, 0);
});

test('ARDOP DIGITAL decoder on 48 kHz audio', async () => {
  const { ArdopDecoder } = await import('../src/dsp/ardop/decoder.js');
  const { SincResampler } = await import('../src/dsp/audiorate.js');
  const x = channel([ardopFrame(conReq(0x31, 'VK5ABC', 'KH6XYZ-3')), ardopFrame(control(0x24, 0x33))], 0, 15, 3);
  const up = new SincResampler(ARDOP_FS, 48000), a = new Float32Array(x.length * 4 + 64), n = up.process(x, x.length, a);
  const d = new ArdopDecoder(); const lines: string[] = []; d.onText = t => lines.push(t);
  for (let i = 0; i < n; i += 4800) d.push(a.subarray(i, Math.min(n, i + 4800)), Math.min(4800, n - i));
  assert.deepEqual(lines, ['ConReq200M  VK5ABC → KH6XYZ-3\n', 'IDLE\n']);
  assert.ok(d.confidence > 0.5);
});
