// FORK: Horus Binary (dsp/ham/horus.ts): CRC, Golay, interleaver and scrambler; v1 and v2 packets through the 4FSK modem
// at any tone spacing, through noise and with bit errors the Golay code mends; noise alone decodes nothing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { HorusDecoder, crc16, golayDecode23, golaySyndrome, horusAudio, horusDecode, horusEncode, horusPack, interleave, type HorusPacket } from '../src/dsp/ham/horus.js';

const V1 = { version: 1 as const, id: 1, counter: 1234, hh: 12, mm: 34, ss: 56, lat: -34.91234, lon: 138.58765, alt: 23456, speed: 45, sats: 9, temp: -32, batt: 180 };
const V2 = { ...V1, version: 2 as const, id: 256 + 42, counter: 65000 };

test('CRC-16 (CCITT from 0xFFFF), Golay corrects three errors, the interleaver undoes itself, sizes', () => {
  assert.equal(crc16(Array.from('123456789', c => c.charCodeAt(0))), 0x29B1);
  const w = (0xA5C << 11) | golaySyndrome(0xA5C << 11);
  assert.equal(golayDecode23(w), 0xA5C); assert.equal(golayDecode23(w ^ 0x400101), 0xA5C);
  const a = Uint8Array.from({ length: 43 }, (_, i) => (i * 37 + 11) & 255);
  assert.deepEqual(interleave(interleave(a, 0), 1), a);
  assert.equal(horusEncode(horusPack(V1)).length, 45); assert.equal(horusEncode(horusPack(V2)).length, 65);
});

test('layer 2: v1 and v2 encode and decode, with up to 3 bit errors in each Golay word mended', () => {
  for (const h of [V1, V2]) {
    const p = horusPack(h), tx = horusEncode(p), n = p.length, after = tx.slice(2);
    assert.deepEqual(horusDecode(after, n), p);
    // flip 20 scattered bits in the parity-protected data (the decoder sees them after descrambling and deinterleaving)
    const bad = after.slice(); for (let k = 0; k < 20; k++) { const i = (k * 97 + 5) % (n * 8 - 16); const j = (interleaveIndex(after.length, i)); bad[j >> 3] ^= 1 << (j & 7); }
    assert.deepEqual(horusDecode(bad, n), p, `v${h.version}`);
  }
});
/** Where payload bit i (MSB-first numbering) lands on air (LSB-first numbering) after the interleaver. */
function interleaveIndex(nbytes: number, i: number): number {
  const lsb = (i & ~7) | (7 - (i & 7)), b = nbytes === 43 ? 337 : nbytes === 63 ? 389 : 0;
  return (b * lsb) % (nbytes * 8);
}

function run(packets: Uint8Array[], f0: number, spacing: number, snr: number, seed = 1): HorusPacket[] {
  const R = 48000, pre = Uint8Array.from({ length: 120 }, (_, i) => (i * 73 + 29) & 255);   // ~5 s of preamble-ish symbols
  const parts = [horusAudio(pre, f0, spacing, R, 0.1)];
  for (const p of packets) { parts.push(horusAudio(horusEncode(p), f0, spacing, R, 0.1)); parts.push(horusAudio(pre.subarray(0, 30), f0, spacing, R, 0.1)); }
  const n = parts.reduce((a, p) => a + p.length, 0), a = new Float32Array(n + R); let o = 0; for (const p of parts) { a.set(p, o); o += p.length; }
  const sigma = Math.sqrt((0.1 * 0.1 / 2) / 10 ** (snr / 10) / (2500 / (R / 2)));
  let s = seed; for (let k = 0; k < a.length; k++) { s = (s * 1664525 + 1013904223) >>> 0; const u = s / 2 ** 32; s = (s * 1664525 + 1013904223) >>> 0; a[k] += sigma * Math.sqrt(-2 * Math.log(u + 1e-12)) * Math.cos(2 * Math.PI * s / 2 ** 32); }
  const d = new HorusDecoder(), got: HorusPacket[] = []; d.onPacket = h => got.push(h);
  for (let k = 0; k < a.length; k += 4800) d.push(a.subarray(k, k + 4800), Math.min(4800, a.length - k));
  return got;
}

test('the modem: a v1 and a v2 packet at 270 Hz spacing through noise (6 dB in 2500 Hz); another spacing and place', () => {
  const got = run([horusPack(V1), horusPack(V2)], 1100, 270, 6);
  assert.deepEqual(got.map(g => [g.version, g.id, g.counter]), [[1, 1, 1234], [2, 298, 65000]], JSON.stringify(got));
  assert.deepEqual([got[0].time, got[0].lat, got[0].lon, got[0].alt, got[0].temp, got[0].sats], ['12:34:56', -34.91234, 138.58765, 23456, -32, 9]);
  assert.equal(run([horusPack(V1)], 1800, 200, 15, 3).length, 1);
});

test('noise alone decodes nothing', () => {
  const d = new HorusDecoder(); let n = 0; d.onPacket = () => n++;
  const a = new Float32Array(48000 * 20); let s = 9; for (let k = 0; k < a.length; k++) { s = (s * 1664525 + 1013904223) >>> 0; a[k] = (s / 2 ** 32 - 0.5) * 0.2; }
  for (let k = 0; k < a.length; k += 4800) d.push(a.subarray(k, k + 4800), 4800);
  assert.equal(n, 0);
});

// fixtures/horusdemodlib-*: horusdemodlib's own samples (projecthorus/horusdemodlib, LGPL-2.1): a v1 packet at Eb/No 4.5 dB
// (8 kHz WAV, tones 1100-1700 Hz), and eight v2 packets (8 kHz raw s16, 270 Hz spacing). Its CMake tests expect the
// payloads ending 1C9A9545 and ...0102030405060708091DBB.
import { readFileSync } from 'node:fs';
function sample(name: string, header: number): Float32Array {
  const b = readFileSync(new URL(`../test/fixtures/${name}`, import.meta.url)), x = new Float32Array((b.length - header) >> 1);
  for (let i = 0; i < x.length; i++) x[i] = b.readInt16LE(header + 2 * i) / 32768;
  const y = new Float32Array(x.length * 6);   // 8 kHz → 48 kHz, windowed sinc
  for (let k = 0; k < y.length; k++) { const t = k / 6, i0 = Math.floor(t); let v = 0; for (let j = i0 - 15; j <= i0 + 16; j++) { if (j < 0 || j >= x.length) continue; const u = t - j, w = 0.5 + 0.5 * Math.cos(Math.PI * u / 16); v += x[j] * (u === 0 ? 1 : Math.sin(Math.PI * u) / (Math.PI * u)) * w; } y[k] = v; }
  return y;
}
test('horusdemodlib\'s samples: the v1 packet at Eb/No 4.5 dB, all eight v2 packets (as its own tests expect)', () => {
  for (const [name, header, want] of [['horusdemodlib-horus_binary_ebno_4.5db.wav', 44, ['1C9A9545']], ['horusdemodlib-horus_v2_100bd-8000-s16.raw', 0, ['9C8F', '08AB', '20E2', 'CC1D', '5839', 'E454', '7070', '0102030405060708091DBB']]] as const) {
    const a = sample(name, header), d = new HorusDecoder(), got: string[] = []; d.onPacket = h => got.push(h.hex!);
    for (let k = 0; k < a.length; k += 4800) d.push(a.subarray(k, k + 4800), Math.min(4800, a.length - k));
    assert.equal(got.length, want.length, `${name}: ${got.join(' ')}`);
    want.forEach((w, i) => assert.ok(got[i].endsWith(w), `${name} #${i}: ${got[i]}`));
  }
});
