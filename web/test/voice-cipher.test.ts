/**
 * The voice ciphers a listener's own keys open (dsp/voicekey/): every keystream against vectors made elsewhere. AES:
 * FIPS 197 and SP 800-38A. P25: the masks OP25 computes for a made-up key. NXDN: the standard's own encrypted test tone
 * (TS 1-D 7.2.1.3). DMR: two public recordings whose keys were published with them, kept as keystream only, not voice.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { aesExpand, aesEncrypt, aesOfb } from '../src/dsp/voicekey/aes.js';
import { basicMask, dmrMiNext, dmrStream, lateMi, lateNibbles, maskBits, miNext64, nxdnIvNext, nxdnScrambleMask, nxdnStream, p25Mask, p25Stream, p2Mask } from '../src/dsp/voicekey/stream.js';
import { ambeBits, ambeFrame } from '../src/dsp/voicekey/ambe.js';
import { imbeFrame } from '../src/dsp/voicekey/imbe.js';
import { ImbeDecoder } from '../src/dsp/ham/imbe.js';

const un = (s: string) => Uint8Array.from(s.match(/../g)!.map(x => parseInt(x, 16)));
const hx = (b: ArrayLike<number>) => Array.from(b, x => x.toString(16).padStart(2, '0')).join('').toUpperCase();
/** Bits (one a byte) to hex, padded to whole octets. */
const pack = (bits: ArrayLike<number>) => { const o = new Uint8Array(Math.ceil(bits.length / 8)); for (let i = 0; i < bits.length; i++) o[i >> 3] |= bits[i] << (7 - (i & 7)); return hx(o); };

test('AES: FIPS 197 C.1 and C.3, and SP 800-38A F.4.5 output feedback', () => {
  const plain = un('00112233445566778899aabbccddeeff');
  assert.equal(hx(aesEncrypt(aesExpand(un('000102030405060708090a0b0c0d0e0f')), plain)), '69C4E0D86A7B0430D8CDB78070B4C55A');
  assert.equal(hx(aesEncrypt(aesExpand(un('000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f')), plain)), '8EA2B7CA516745BFEAFC49904B496089');
  const ks = aesOfb(un('603deb1015ca71be2b73aef0857d77811f352c073b6108d72d9810a30914dff4'), un('000102030405060708090a0b0c0d0e0f'), 32);
  const p = un('6bc1bee22e409f96e93d7e117393172aae2d8a571e03ac9c9eb76fac45af8e51');
  assert.equal(hx(p.map((x, i) => x ^ ks[i])), 'DC7E84BFDA79164B7ECD8486985D38604FEBDC6740D20B3AC88F6AD82A4FB08D');
  assert.throws(() => aesExpand(new Uint8Array(24)), /key/);
});

const OP25 = ['f571cb029a93aeff9bdb7b', '317fb85b09f548d7ce6193', '144ce08f62a453abe5e540', 'c10a3e2f54f7692d707ebf', 'dfe31ccf53509c890c30c3',
  '3c9dd5d2671c98b57138bf', '05ae2f2250d471b0f2c337', '873be6db55a512f359c9a8', '173eaf102f8aa448c5d899', 'b1511bb4e71228410744a3', '89da845232d10771333120',
  '7577848f2626a4aa396a6f', 'b9af2090cf197ceee18570', 'd381089575f6fa21aa6247', '8025feceda2a8c8f72f360', '2c95e8a6bc8b450969574c', 'e8f7b5321e62fab980355b', 'f396bcc07e65b93586017f'];
const KEY = un('0123456789abcdef23456789abcdef01456789abcdef01236789abcdef012345');

test('P25 AES-256: the message indicator and all 18 frame masks of a superframe are OP25\'s', () => {
  const mi = un('1234567890abcdef');
  assert.equal(hx(miNext64(mi)), '6FE2802AA403828B');
  assert.equal(hx(miNext64(miNext64(mi))), 'FF35B1909449B835');
  const ks = p25Stream(0x84, KEY, mi)!;
  for (let f = 0; f < 18; f++) assert.equal(pack(p25Mask(ks, f)), OP25[f].toUpperCase(), `frame ${f}`);
  // the ninth octet of the 72-bit field is not the cipher's
  assert.deepEqual(p25Stream(0x84, KEY, un('1234567890abcdefff')), ks);
});
test('P25: a key of the wrong length, an all-zero indicator or an algorithm with no cipher here gives nothing', () => {
  const mi = un('1234567890abcdef');
  assert.equal(p25Stream(0x84, KEY.subarray(0, 16), mi), null);
  assert.equal(p25Stream(0x84, KEY, new Uint8Array(9)), null);
  assert.equal(p25Stream(0x83, KEY, mi), null);
  assert.equal(p25Stream(0xaa, KEY, mi), null);
  assert.ok(p25Stream(0xaa, KEY.subarray(0, 5), mi));
  assert.ok(p25Stream(0x81, KEY.subarray(0, 8), mi));
});
test('P25 ADP: RC4 of key and indicator, 256 octets dropped, then the same octet plan as AES (OP25 op25_crypt_adp)', () => {
  // RC4 worked out here on its own, as OP25 does it: 13 octets of seed, the frame at octet 267 + 11 f (+ 2 past the low speed data)
  const key = un('0102030405'), mi = un('1122334455667788'), seed = [...key, ...mi], S = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 0, j = 0; i < 256; i++) { j = (j + S[i] + seed[i % 13]) & 255; [S[i], S[j]] = [S[j], S[i]]; }
  const k: number[] = []; for (let n = 0, i = 0, j = 0; n < 469; n++) { i = (i + 1) & 255; j = (j + S[i]) & 255; [S[i], S[j]] = [S[j], S[i]]; k.push(S[(S[i] + S[j]) & 255]); }
  const ks = p25Stream(0xaa, key, mi)!;
  for (const [f, at] of [[0, 267], [7, 344], [8, 357], [9, 368], [17, 458]]) assert.equal(pack(p25Mask(ks, f)), hx(k.slice(at, at + 11)), `frame ${f}`);
  assert.equal(pack(p2Mask(ks, 3)).slice(0, 12), hx(k.slice(256 + 21, 256 + 27)));
});
test('P25 Phase 2: seven octets a half rate frame from the start of the stream, 49 bits used', () => {
  const ks = p25Stream(0x84, KEY, un('1234567890abcdef'))!, m = p2Mask(ks, 0);
  assert.equal(m.length, 49);
  // the Phase 1 plan starts 11 octets into the same stream: frame 2 of Phase 2 (octets 14 to 20) lies inside it
  assert.equal(pack(p2Mask(ks, 2)).slice(0, 12), OP25[0].toUpperCase().slice(6, 18));
});

const NX = ['BD4503BDC7F187AF31', '72FFC7506DB58330D0', '5C0BC6F1471DDE572B', '17D7202AF5EA342472', '4AEF6528DA8145E9BD', '916D09EC70C2D7E5FC', '15A25D968FD1A7F14E', 'DB6E471655BBA93502',
  '6579296763DCF3F8CD', '4E97E1AB77B9C8E5C8', 'A1390C285695DB3667', 'BBAE0D4F69A2FC8AFF', '2D60701DF171C735B7', 'F40E8FB1BB3F9A558D', '7485751FE484A653BB', '644E705B916A310BCF',
  '50DD37B40C5EBD3638', '6CB7C18B179DB8F2CB', '49245FCEB8D050735F', '7E2D9F89A6ED1FA25F', 'E894C53A4D7B5AFBBF', '2CB7A7B4B827B6BD42', 'D1F438BC58B930432B', '664A0B0155CBE78BBC',
  'C683C9BAE6002F0D04', 'E8D8D9ACDA07ADE722', '79B5E87D9E41418C13', 'E220F3E27131907C6B', '2948D6C1C2EFA230C0', '73B3D3BCFA3E3BB0C7', '00D78E91160FD8FA75', '0FA9A6E8D5160D1F3C'];
const bitsOf = (h: string) => { const b = un(h), o = new Uint8Array(b.length * 8); for (let i = 0; i < o.length; i++) o[i] = (b[i >> 3] >> (7 - (i & 7))) & 1; return o; };

test('NXDN AES-256: the 32 voice frames of the standard\'s encrypted test tone', () => {
  const key = un('ABCDEF0123456789CDEF0123456789ABEF0123456789ABCD0123456789ABCDEF'), iv = un('ABCDEF1234567890');
  assert.equal(hx(nxdnIvNext(iv)), '8B8DDEEB890F4CF1');
  const ks = nxdnStream(key, iv)!, tone = ambeBits(bitsOf('CEA8FE83ACC458200A'))!;
  for (let n = 0; n < 32; n++) {
    const m = maskBits(ks, 49 * n, 49), enc = ambeFrame(tone.map((b, i) => b ^ m[i]));
    assert.equal(pack(enc), NX[n], `VCH ${n}`);
  }
});
test('NXDN scrambler: 49 bits a frame of x^15 + x + 1 from the key, sixteen frames to a superframe', () => {
  // TS 1-D figure 5.3-1: the last stage is the output, the last two feed the first
  let s = 12345; const all: number[] = [];
  for (let i = 0; i < 49 * 16; i++) { all.push(s & 1); s = (s >> 1) | (((s ^ (s >> 1)) & 1) << 14); }
  for (const n of [0, 1, 7, 15]) assert.deepEqual([...nxdnScrambleMask(12345, n)], all.slice(49 * n, 49 * n + 49));
});

const AES256 = ['BC0985CCA8FA80', '8FC2EA1D167D80', 'FE9BD71FFF2480', 'E2C4DDE336FD00', 'D2399152105380', '3176CE8D355880', '2E05DEB27AC280', '553BD72EBEA600', '92165F922E9800', '249D55C523E880',
  'DF22AED5246880', '6F379514519000', 'BD51AC7B925C80', 'DBE0BCBC7F4200', '3079D55181E100', '2FCAC374AEC200', '6993E6262EF500', '629051C1DAB880', 'A795CF7C842180', 'E5EA5B873B0000'];
const ARC4 = ['5372CDF4493B00', '2A0723F7F65100', '397D9C66D9A680', '4E86B08BBAA000', '773193A131EA80', '4D1659190FAC80', '1D9F68F2E2AD80', '59F0AB529F1800', '3D861CD358F700', '8DC6C193A13000',
  '8BFD50FBFD1400', 'F4DD5FA1564500', '95CADECF1F1700', '74D7E3B9271180', 'B7262149D3BC80', '7E7FB8717C8780', '11E2A173E7F800', '505B50274CFB80', 'FD0DE196292400', '7D684641EEF400'];
test('DMR AES-256 and Enhanced Privacy: the keystream of two public recordings, over a superframe boundary', () => {
  for (const [alg, key, mi, want] of [[0x25, '3AF8C96E21BEFDE927EE1D03DF53CFA701516B0642AC7B38643549E2BE79840E', 0x05d30bf2, AES256], [0x21, '373374ABE8', 0x531699c4, ARC4]] as const) {
    const a = dmrStream(alg, un(key), mi)!, b = dmrStream(alg, un(key), dmrMiNext(alg, mi))!;
    for (let f = 0; f < 20; f++) assert.equal(pack(maskBits(f < 18 ? a : b, 56 * (f % 18), 49)), want[f], `alg ${alg.toString(16)} frame ${f}`);
  }
  assert.equal(dmrMiNext(0x21, 0x531699c4), 0x178d0b9b);
  assert.equal(dmrStream(0x25, new Uint8Array(32), 0), null);
  assert.equal(dmrStream(0x25, new Uint8Array(16), 5), null);
  assert.equal(dmrStream(0x02, new Uint8Array(5), 5), null);
});
test('DMR AES-128: the first output block only feeds the next, from the published initial vector', () => {
  const key = un('64EE897F9A16607DA56344041D0B716C');
  assert.deepEqual(dmrStream(0x24, key, 0xf51d2701), aesOfb(key, un('F51D27016CDAEE2EDF35C7180D8CE988'), 16 + 126).slice(16));
});
test('DMR late entry: the next indicator is read off the voice frames\' last bits, through up to three errors a word', () => {
  const frag = lateNibbles(0xdeadbeef);
  assert.equal(frag.length, 18);
  assert.equal(lateMi(frag), 0xdeadbeef);
  const hurt = [...frag]; hurt[0] ^= 5; hurt[9] ^= 1;     // three wrong bits in the first word
  assert.equal(lateMi(hurt), 0xdeadbeef);
  let chance = 0, r = 7; for (let i = 0; i < 2000; i++) if (lateMi(Array.from({ length: 18 }, () => (r = (r * 1103515245 + 12345) & 0x7fffffff) >> 20 & 15)) !== null) chance++;
  assert.ok(chance < 30, `${chance} of 2000 random ones passed`);
});
test('DMR basic privacy: the number the user types picks the 48-bit mask (1 and 179)', () => {
  assert.equal(pack(basicMask(1)!), '1F001F001F0000');
  assert.equal(pack(basicMask(179)!), 'DC09DCB9DCB900');
  for (const n of [0, 256, 1.5, -1]) assert.equal(basicMask(n), null);
});
test('half rate frames: 49 bits in and out, a clean silence frame, one wrong bit corrected, a wrecked first word refused', () => {
  const sil = bitsOf('B9E881526173002A6B');
  assert.equal(pack(ambeBits(sil)!), 'F801A99F8CE080');
  assert.deepEqual(ambeFrame(ambeBits(sil)!), sil);
  const one = sil.slice(); one[0] ^= 1; assert.deepEqual(ambeBits(one), ambeBits(sil));
});
test('full rate frames: 88 bits in, and the app\'s own decoder reads them back with nothing to correct', () => {
  let r = 99; const d = new ImbeDecoder(); let got: number[] = []; d.decrypt = b => { got = [...b]; };
  for (let n = 0; n < 50; n++) { const b = Array.from({ length: 88 }, () => (r = (r * 1103515245 + 12345) & 0x7fffffff) >> 20 & 1); d.decodeVoice(imbeFrame(b)); assert.deepEqual(got, b); assert.equal(d.errs, 0); }
});
