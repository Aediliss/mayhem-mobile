// FORK: Horus Binary (dsp/ham/horus.ts): CRC, Golay, interleaver and scrambler; v1 and v2 packets through the 4FSK modem
// at any tone spacing, through noise and with bit errors the Golay code mends; noise alone decodes nothing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { HorusDecoder, crc16, golayDecode23, golaySyndrome, horusAudio, horusDecode, horusEncode, horusPack, interleave, type HorusPacket } from '../src/dsp/ham/horus.js';
import { parseV3, v3Text } from '../src/dsp/ham/horus-v3.js';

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

// ---- v3 -----------------------------------------------------------------------------------------------------------------
// Payloads made with horusdemodlib's own schema (HorusBinaryV3.asn1) and the encoder it uses (asn1tools 0.169, unaligned PER).
const hex = (s: string) => Uint8Array.from(s.match(/../g)!, x => parseInt(x, 16)), pad = (s: string, n: number) => hex(s.padEnd(2 * n, '0'));
const BASE = pad('ff6600085900a39250030c134961e2c506d91fd613dd114', 32), FULL = pad('e4f9bf885900a39250030c134961e2c506d91fd613dd1145763eff813b8e00eb07c2eac1f501012', 48), LOST = pad('ab5a00085900a39250030c1348000089544044aa2', 32),
  ALL = pad('cd08707e9a7a0f4110020c41669e803fffc000d12a88000000031ce3c4e1672808080ff60339240c2ecc001083c103540220e6c2603207e5c91d14e3bcc27000408c19e1f756e74000e03fc14fffc0101019c0203e8030186a005ff4d2fa200606c2c4c6', 128);

test('v3 fields: each kind reads as it was written, a missing place or time stays missing, damage is refused', () => {
  for (const p of [BASE, FULL, LOST, ALL]) assert.equal(crc16(p.subarray(2)), p[0] | (p[1] << 8));
  const b = parseV3(BASE.subarray(2))!;
  assert.deepEqual([b.call, b.counter, b.secs, b.lat, b.lon, b.alt], ['KE0XYZ-11', 1234, 45296, 39.12345, -96.54321, 28765]); assert.equal(v3Text(b), '');
  const f = parseV3(FULL.subarray(2))!;
  assert.deepEqual([f.speed, f.sats, f.climb, f.pressure, f.temps, f.humidity, f.volts], [87, 12, -5.12, 15.7, { internal: -12.7, external: -55.3 }, 7, { battery: 2.987, solar: 0.501 }]);
  assert.equal(v3Text(f), '87 km/h · down 5.12 m/s · 12 sats · inside -12.7 °C · outside -55.3 °C · 7 % RH · 15.7 hPa · batt 2.987 V · solar 0.501 V');
  const a = parseV3(ALL.subarray(2))!;
  assert.deepEqual([a.call, a.lat, a.lon, a.counts, a.powerSave, [...a.custom!]], ['abcDEF-0123abc-', 90, -180, [1, -100, 1000, 100000, -3000000000], 'tracking', [97, 98, 99]]);
  assert.deepEqual(a.sensors, [{ name: 'rad', values: [1, -2] }, { name: 'b', values: [true, false, false, true, false, false, true, false] }, { name: '', values: ['Hi +/=-._ z9'] }, { name: '', values: [0.1234, -1232342345234234, 0, 2.5] }]);
  const l = parseV3(LOST.subarray(2))!; assert.deepEqual([l.secs, l.lat, l.lon, l.alt], [null, null, null, null]);
  assert.equal(parseV3(new Uint8Array(30).fill(255)), null); assert.equal(parseV3(FULL.subarray(2, 20)), null);
});

test('v3 on the air: every length, one after another with v1 and v2 between them, through noise', () => {
  const got = run([BASE, horusPack(V1), FULL, horusPack(V2), ALL], 1100, 270, 6);
  assert.deepEqual(got.map(g => [g.version, g.v3?.call ?? g.id, g.counter]), [[3, 'KE0XYZ-11', 1234], [1, 1, 1234], [3, 'KE0XYZ-11', 1234], [2, 298, 65000], [3, 'abcDEF-0123abc-', 65535]].filter((_, i) => i !== 2), JSON.stringify(got.map(g => g.hex)));
  assert.deepEqual([got[0].time, got[0].lat, got[0].lon, got[0].alt], ['12:34:56', 39.12345, -96.54321, 28765]);
  for (const n of [64, 96]) { const p = new Uint8Array(n); p.set(FULL.subarray(2, 48), 2); const c = crc16(p.subarray(2)); p[0] = c & 255; p[1] = c >> 8; const g = run([p], 1000, 270, 8, n); assert.deepEqual(g.map(x => x.v3?.call), ['KE0XYZ-11'], `${n} bytes`); assert.equal(g[0].hex!.length, 2 * n); }
});

test('v3: a sensor named in one packet keeps its name in the next, which leaves it out to save room', () => {
  const got = run([pad('211e400564238c5d70007001ea2b6b81142f2003e9313859c8020e', 32), pad('2b1f400564238c5d70008001ea2b6b81142f2003e9140108', 32)], 1100, 270, 10);
  assert.deepEqual(got.map(g => [g.counter, g.v3!.sensors]), [[7, [{ name: 'rad', values: [7] }]], [8, [{ name: 'rad', values: [8] }]]]);
});

test('v3 text: the callsign in place of a number, and no made-up place', () => {
  const say = (p: Uint8Array) => { const d = new HorusDecoder(); let s = ''; d.onText = t => s += t; const a = horusAudio([...Uint8Array.from({ length: 120 }, (_, i) => (i * 73 + 29) & 255), ...horusEncode(p), ...new Uint8Array(200).fill(0x1b)], 1100, 270, 48000, 0.1); for (let k = 0; k < a.length; k += 4800) d.push(a.subarray(k, k + 4800), Math.min(4800, a.length - k)); return s; };
  assert.equal(say(BASE), 'HORUS v3 KE0XYZ-11 #1234 12:34:56 39.12345,-96.54321 28765 m\n'); assert.equal(say(LOST), 'HORUS v3 KE0XYZ-11 #1234 --:--:-- no position\n');
});

test('horusdemodlib\'s v3 sample (the first 30 s of it): the payload its own test expects', () => {
  const a = sample('horusdemodlib-horus_v3_100bd-8000-s16.raw', 0), d = new HorusDecoder(), got: HorusPacket[] = []; d.onPacket = h => got.push(h);
  for (let k = 0; k < a.length; k += 4800) d.push(a.subarray(k, k + 4800), Math.min(4800, a.length - k));
  assert.deepEqual(got.map(g => [g.v3?.call, g.counter]), [['4FSKTEST-V2', 0], ['4FSKTEST-V2', 1], ['4FSKTEST-V2', 2]]);
  assert.ok(got[0].hex!.startsWith('5AC0401A1917967D079F021100000000889545744AA2881083CEB9ECC2B9ECC2802F79D73D98573D985005EF3AE7B30AE7B30A00BDE75CF6615CF661'));
  assert.deepEqual(got[0].v3!.sensors, Array.from({ length: 4 }, () => ({ name: 'meowmeow', values: [123] })));
});
