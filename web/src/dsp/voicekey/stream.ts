/**
 * FORK: the keystreams of the voice ciphers the DM-32 firmware plays with a key its owner typed in: P25 (AES-256, DES-OFB
 * and ADP, both phases), DMR in the Motorola layout (AES-256, AES-128, Enhanced Privacy, basic privacy) and NXDN (AES-256
 * and the scrambler). Each is the cipher and its octet plan only: nothing here finds, guesses or tests a key.
 *
 * P25 follows TIA-102.AAAD-A as OP25 reads it, NXDN TS 1-D 5.3 and 5.4.4, DMR what DSD-FME, dmrgo (MIT) and Open25-DM32
 * (core/dmr/dmrAes.c, GPL-3.0-or-later, lyra XE1POC) do. The basic privacy table is DSD-FME's include/bp.h, Copyright (C)
 * 2010 DSD Author, ISC license.
 */
import { desOfbKeystream } from '../../p25des.js';
import { rc4Discard, rc4Init, rc4Keystream } from '../../p25adp.js';
import { aesOfb } from './aes.js';

const zero = (b: ArrayLike<number>, n: number) => { for (let i = 0; i < n; i++) if (b[i]) return false; return true; };
/** Bits [at, at + n) of a stream, one a byte. */
export function maskBits(ks: ArrayLike<number>, at: number, n: number): Uint8Array {
  const o = new Uint8Array(n); for (let i = 0; i < n; i++) o[i] = (ks[(at + i) >> 3] >> (7 - ((at + i) & 7))) & 1; return o;
}
/** The 64-bit message indicator of the next superframe: x^64 + x^62 + x^46 + x^38 + x^27 + x^15 + 1, 64 steps. */
export function miNext64(mi: ArrayLike<number>): Uint8Array {
  let hi = 0, lo = 0; for (let i = 0; i < 4; i++) { hi = (hi << 8) | mi[i]; lo = (lo << 8) | mi[4 + i]; }
  for (let i = 0; i < 64; i++) {
    const fb = ((hi >>> 31) ^ (hi >>> 29) ^ (hi >>> 13) ^ (hi >>> 5) ^ (lo >>> 26) ^ (lo >>> 14)) & 1;
    hi = (hi << 1) | (lo >>> 31); lo = (lo << 1) | fb;
  }
  return Uint8Array.of(hi >>> 24, hi >>> 16, hi >>> 8, hi, lo >>> 24, lo >>> 16, lo >>> 8, lo);
}

// ------------------------------------------------------------------------------------------------ P25
/** Octets of a key by P25 algorithm ID, for those played here. */
export const P25_KEY_LEN: Record<number, number> = { 0x81: 8, 0x84: 32, 0xaa: 5 };
/** One superframe's stream (224 octets), the cipher's own warm-up already dropped; null without a usable key or indicator. */
export function p25Stream(alg: number, key: ArrayLike<number>, mi: ArrayLike<number>): Uint8Array | null {
  if (!P25_KEY_LEN[alg] || key.length !== P25_KEY_LEN[alg] || mi.length < 8 || zero(mi, 8)) return null;
  const iv = Array.from({ length: 8 }, (_, i) => mi[i]);
  if (alg === 0x84) return aesOfb(key, [...iv, ...miNext64(iv)], 16 + 224).slice(16);
  if (alg === 0x81) return desOfbKeystream(Array.from(key, b => b.toString(16).padStart(2, '0')).join(''), Uint8Array.from(iv), 29).slice(8);
  const r = rc4Init([...Array.from(key), ...iv]); rc4Discard(r, 256); return rc4Keystream(r, 224);
}
/** The 88 bits over IMBE frame [f] (0 to 17) of a Phase 1 superframe: past the link control's 11 octets, and past the two
 *  octets of low speed data before the ninth frame of each LDU, which are sent clear. */
export const p25Mask = (ks: Uint8Array, f: number) => maskBits(ks, 8 * (11 + 11 * f + 2 * (Number(f >= 8) + Number(f >= 17))), 88);
/** The 49 bits over half rate frame [f] (0 to 17) of a Phase 2 superframe: seven octets a frame. */
export const p2Mask = (ks: Uint8Array, f: number) => maskBits(ks, 56 * f, 49);

// ------------------------------------------------------------------------------------------------ DMR
/** DMR algorithm IDs by the kind of key: others send them without bit 5. */
export const DMR_EP = 0x21, DMR_AES128 = 0x24, DMR_AES256 = 0x25;
export const DMR_KEY_LEN: Record<number, number> = { [DMR_EP]: 5, [DMR_AES128]: 16, [DMR_AES256]: 32 };
/** The 32-bit indicator of the next superframe. */
export function dmrMiNext(alg: number, mi: number): number {
  for (let i = 0; i < 32; i++) mi = (mi << 1) | ((alg === DMR_EP ? (mi >>> 31) ^ (mi >>> 3) ^ (mi >>> 1) : (mi >>> 31) ^ (mi >>> 21) ^ (mi >>> 1) ^ mi) & 1);
  return mi >>> 0;
}
/** One superframe's stream: 126 octets, seven for each of its 18 frames, the first 49 bits of them used. */
export function dmrStream(alg: number, key: ArrayLike<number>, mi: number): Uint8Array | null {
  if (!DMR_KEY_LEN[alg] || key.length !== DMR_KEY_LEN[alg] || !mi) return null;
  const be = (v: number) => [v >>> 24, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
  if (alg === DMR_EP) { const r = rc4Init([...Array.from(key), ...be(mi)]); rc4Discard(r, 256); return rc4Keystream(r, 126); }
  const iv = be(mi); let m = mi; for (let k = 0; k < 3; k++) { m = dmrMiNext(alg, m); iv.push(...be(m)); }
  return aesOfb(key, iv, 16 + 126).slice(16);
}
/** Golay (24,12) of the encryption sync in the voice (ETSI TS 102 361-1 B.3): the parity rows of its generator. */
const LE = [0b110001110101, 0b011000111011, 0b111101101000, 0b011110110100, 0b001111011010, 0b110110011001, 0b011011001101, 0b001101100111, 0b110111000110, 0b101010010111, 0b100100111110, 0b100011101011];
const lePar = (d: number) => { let p = 0; for (let i = 0; i < 12; i++) if ((d >> (11 - i)) & 1) p ^= LE[i]; return p; };
/** Syndrome to the data bits in error, for every pattern of up to three. */
const LE_FIX = (() => {
  const col = [...LE, ...Array.from({ length: 12 }, (_, i) => 1 << (11 - i))], m = new Map<number, number>([[0, 0]]), d = (i: number) => i < 12 ? 1 << (11 - i) : 0;
  for (let a = 0; a < 24; a++) { m.set(col[a], d(a)); for (let b = a + 1; b < 24; b++) { m.set(col[a] ^ col[b], d(a) | d(b)); for (let c = b + 1; c < 24; c++) m.set(col[a] ^ col[b] ^ col[c], d(a) | d(b) | d(c)); } }
  return m;
})();
/** x^4 + x + 1 over the 32 bits, inverted. */
const crc4 = (v: number) => { let r = 0; for (let i = 31; i >= -4; i--) { r = (r << 1) | (i >= 0 ? (v >>> i) & 1 : 0); if (r & 16) r ^= 0x13; } return (r ^ 15) & 15; };
/**
 * A superframe's voice frames each give up their last four bits: 18 nibbles in the order sent, three Golay words side by
 * side, spelling the NEXT superframe's indicator and a four-bit check. It is how a radio that joins late gets started.
 */
export function lateNibbles(mi: number): number[] {
  const w = [mi >>> 20, (mi >>> 8) & 0xfff, ((mi & 0xff) << 4) | crc4(mi)].map(d => (d << 12) | lePar(d));
  return Array.from({ length: 18 }, (_, f) => (w[f % 3] >> (20 - 4 * Math.floor(f / 3))) & 15);
}
export function lateMi(nib: ArrayLike<number>): number | null {
  const d: number[] = [];
  for (let k = 0; k < 3; k++) {
    let w = 0; for (let b = 0; b < 6; b++) w = (w << 4) | nib[3 * b + k];
    const fix = LE_FIX.get(lePar(w >>> 12) ^ (w & 0xfff)); if (fix === undefined) return null;
    d.push((w >>> 12) ^ fix);
  }
  const mi = ((d[0] << 20) | (d[1] << 8) | (d[2] >> 4)) >>> 0;
  return mi && crc4(mi) === (d[2] & 15) ? mi : null;
}
/** Where in the 72 bits sent the four sit, highest first. */
export const LATE_AT = [71, 67, 63, 59];

const BASIC = '00001F00E300FC0025033A03C603D9034A055505A905B6056F0670068C06930626183918C518DA18031B1C1BE01BFF1B6C1D731D8F1D901D491E561EAA1EB51E'
  + '4B285428A828B7286E2B712B8D2B922B012D1E2DE22DFD2D242E3B2EC72ED82E6D3072308E30913048335733AB33B43327353835C435DB3502361D36E136FE36'
  + '2B493449C849D7490E4A114AED4AF24A614C7E4C824C9D4C444F5B4FA74FB84F0D511251EE51F15128523752CB52D45247545854A454BB5462577D5781579E57'
  + '60617F6183619C6145625A62A662B9622A643564C964D6640F671067EC67F36746795979A579BA79637A7C7A807A9F7A0C7C137CEF7CF07C297F367FCA7FD57F'
  + '4D895289AE89B189688A778A8B8A948A078C188CE48CFB8C228F3D8FC18FDE8F6B917491889197914E925192AD92B29221943E94C294DD9404971B97E797F897'
  + '06A119A1E5A1FAA123A23CA2C0A2DFA24CA453A4AFA4B0A469A776A78AA795A720B93FB9C3B9DCB905BA1ABAE6BAF9BA6ABC75BC89BC96BC4FBF50BFACBFB3BF'
  + '66C079C085C09AC043C35CC3A0C3BFC32CC533C5CFC5D0C509C616C6EAC6F5C684D085DF8AD38BDCB6D5B7DAB8D6B9D9D0DAD1D5DED9DFD6E2DFE3D0ECDCEDD3'
  + '2DE832E8CEE8D1E808EB17EBEBEBF4EB67ED78ED84ED9BED42EE5DEEA1EEBEEE0BF014F0E8F0F7F02EF331F3CDF3D2F341F55EF5A2F5BDF564F67BF687F698F6';
/** Motorola basic privacy: the key number (1 to 255) names one fixed 48-bit mask, the same over every frame. */
export function basicMask(n: number): Uint8Array | null {
  if (!Number.isInteger(n) || n < 1 || n > 255) return null;
  const k = parseInt(BASIC.slice(4 * n, 4 * n + 4), 16), o = new Uint8Array(49);
  for (let i = 0; i < 48; i++) o[i] = ((i < 16 ? k & 0xff0f : k) >> (15 - (i & 15))) & 1;
  return o;
}

// ------------------------------------------------------------------------------------------------ NXDN
export const NXDN_SCRAMBLE = 1, NXDN_AES = 3;
export const nxdnIvNext = miNext64;
/** An encryption session: two SACCH superframes, 32 half rate frames of 49 bits. */
export function nxdnStream(key: ArrayLike<number>, iv: ArrayLike<number>): Uint8Array | null {
  if (key.length !== 32 || iv.length < 8 || zero(iv, 8)) return null;
  const v = Array.from({ length: 8 }, (_, i) => iv[i]);
  return aesOfb(key, [...v, ...miNext64(v)], 16 + 196).slice(16);
}
/** The scrambler's 49 bits over half rate frame [n] (0 to 15) of a SACCH superframe. */
export function nxdnScrambleMask(key: number, n: number): Uint8Array {
  const o = new Uint8Array(49); let s = key & 0x7fff;
  for (let i = -49 * n; i < 49; i++) { if (i >= 0) o[i] = s & 1; s = (s >> 1) | (((s ^ (s >> 1)) & 1) << 14); }
  return o;
}
