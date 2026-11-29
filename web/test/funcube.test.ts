// FORK: AO-40 FEC and FUNcube telemetry (dsp/sat/ao40.ts, dsp/sat/funcube.ts). The real frame is gr-satellites' test
// vector (GPL-3.0: python/components/deframers/qa_ao40_fec_deframer_symbols.f32, an AO-73 packet); the modem is
// checked by a round trip through DBPSK audio with noise and a carrier offset; noise decodes nothing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ao40Decode, ao40Encode, ao40SyncErrors, AO40_SYMBOLS } from '../src/dsp/sat/ao40.js';
import { FuncubeDecoder, funcubeAudio, funcubeParse, type FuncubeTlm } from '../src/dsp/sat/funcube.js';

// the first bytes of gr-satellites' frame_reference
const REF = [137, 0, 0, 0, 0, 0, 0, 0, 0, 31, 204, 0, 206, 2, 209, 0, 0, 7, 8, 9, 9, 0, 0, 5, 1, 1, 0, 64, 19, 47, 200, 242, 92, 143, 52, 35, 243, 186, 11, 93];
const PV = [118, 72, 14, 192, 154, 13, 112, 188, 142, 51, 95, 173, 105, 181, 151, 206, 90, 144, 117, 197];

test('AO-73 frame from gr-satellites decodes as its test expects', () => {
  const b = readFileSync(new URL('../test/fixtures/gr-satellites-ao73-ao40fec-symbols.f32', import.meta.url));
  const f = new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length));
  let at = -1; for (let i = 0; i + AO40_SYMBOLS <= f.length; i++) if (ao40SyncErrors(f, i) <= 8) { at = i; break; }
  assert.ok(at >= 0, 'sync found');
  const r = ao40Decode(f.subarray(at, at + AO40_SYMBOLS));
  assert.ok(r, 'Reed-Solomon passes');
  assert.deepEqual(Array.from(r.viterbi.subarray(0, PV.length)), PV);
  assert.deepEqual(Array.from(r.data.subarray(0, REF.length)), REF);
  const t = funcubeParse(r.data);
  assert.equal(t.sat, 'AO-73 (FUNcube-1)'); assert.equal(t.frameType, 'WO10');
});

test('the encoder and decoder agree, and the Reed-Solomon repairs bursts the Viterbi cannot', () => {
  const d = Uint8Array.from({ length: 256 }, (_, i) => (i * 37 + 5) & 255);
  const e = ao40Encode(d), soft = Array.from(e, x => x ? 1 : -1);
  assert.deepEqual(Array.from(ao40Decode(soft)!.data), Array.from(d));
  // flip symbols in bursts the Viterbi cannot fix: about 12 bytes lost, the RS repairs them
  for (let k = 0; k < 6; k++) for (let j = 0; j < 40; j++) soft[300 + k * 800 + j] *= -1;
  const r = ao40Decode(soft); assert.ok(r); assert.deepEqual(Array.from(r.data), Array.from(d));
});

function frame(seq: number, type = 9, msg = ''): Uint8Array {
  const d = new Uint8Array(256); d[0] = (2 << 6) | type;
  const put = (at: number, n: number, v: number) => { for (let i = 0; i < n; i++) if ((v >> (n - 1 - i)) & 1) d[(at + i) >> 3] |= 0x80 >> ((at + i) & 7); };
  put(8 + 64, 16, 8150); put(8 + 48, 16, 420); put(8 + 392, 24, seq); put(8 + 435, 1, 1);
  for (let i = 0; i < msg.length; i++) d[56 + i] = msg.charCodeAt(i);
  return d;
}
function run(audio: Float32Array): { t: FuncubeTlm[]; text: string; dec: FuncubeDecoder } {
  const dec = new FuncubeDecoder(), t: FuncubeTlm[] = []; let text = '';
  dec.onFrame = x => t.push(x); dec.onText = s => { text += s; };
  for (let k = 0; k < audio.length; k += 4800) dec.push(audio.subarray(k, k + 4800), Math.min(4800, audio.length - k));
  return { t, text, dec };
}
function noise(a: Float32Array, sigma: number, seed: number): void {
  let s = seed; for (let k = 0; k < a.length; k++) { s = (s * 1664525 + 1013904223) >>> 0; const u = s / 2 ** 32; s = (s * 1664525 + 1013904223) >>> 0; a[k] += sigma * Math.sqrt(-2 * Math.log(u + 1e-12)) * Math.cos(2 * Math.PI * s / 2 ** 32); }
}

test('DBPSK 1200 audio: frames decode through noise, the carrier found where it was put', () => {
  const R = 48000, a = funcubeAudio([frame(1001), frame(1002, 13, 'HELLO FROM SPACE'), frame(1003)], 1537, R, 0.1);
  // SNR 3 dB in the 2.4 kHz of the SSB passband
  noise(a, Math.sqrt((0.1 * 0.1 / 2) / 10 ** (3 / 10) / (2400 / (R / 2))), 5);
  const { t, text, dec } = run(a);
  assert.deepEqual(t.map(x => x.seq), [1001, 1002, 1003], text);
  assert.equal(t[1].frameType, 'FM1'); assert.equal(t[1].message, 'HELLO FROM SPACE');
  assert.equal(t[0].batteryMv, 8150); assert.equal(t[0].photoMa, 420); assert.equal(t[0].eclipse, true);
  assert.ok(Math.abs(dec.carrierHz - 1537) < 3, String(dec.carrierHz));
  assert.match(text, /AO-73 \(FUNcube-1\) WO10 · seq 1001 · batt 8150 mV/);
});

test('noise alone decodes nothing', () => {
  const a = new Float32Array(48000 * 15); noise(a, 0.1, 11);
  assert.equal(run(a).t.length, 0);
});
