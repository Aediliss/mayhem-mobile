/** Test-only 802.11 OFDM transmitter (IEEE 802.11-2020 clause 17): STF, LTF, SIGNAL, DATA at 20 MS/s, complex. */
import { fft } from '../../src/fft.js';
import { DATA_SC, PILOT_SC, PILOT_VAL, POLARITY, LTF, convEncode, puncture, interleaveMap, mapPoint, rateOf, crc32 } from '../../src/dsp/wifi/ofdm.js';

function ifft64(fr: Float32Array, fi: Float32Array): [Float32Array, Float32Array] {
  const r = fr.slice(), i = fi.map(v => -v); fft(r, i); return [r.map(v => v / 8), i.map(v => -v / 8)];
}
const STF_V: Record<number, number> = { [-24]: 1, [-20]: -1, [-16]: 1, [-12]: -1, [-8]: -1, [-4]: 1, 4: -1, 8: -1, 12: 1, 16: 1, 20: 1, 24: 1 };
/** A frame body (without FCS) → its PSDU with the FCS. */
export function withFcs(body: ArrayLike<number>): number[] { const b = Array.from(body), c = crc32(b, b.length); return [...b, c & 255, (c >>> 8) & 255, (c >>> 16) & 255, c >>> 24]; }
/** PSDU → baseband samples (interleaved re, im). */
export function ofdmPpdu(psdu: number[], mbps: number, scramblerSeed = 0x5d): Float32Array {
  const out: number[] = [];
  const emit = (r: Float32Array, i: Float32Array, from: number, len: number) => { for (let k = 0; k < len; k++) out.push(r[(from + k) & 63], i[(from + k) & 63]); };
  // STF: period 16, 160 samples
  { const fr = new Float32Array(64), fi = new Float32Array(64), a = Math.sqrt(13 / 6);
    for (const [s, v] of Object.entries(STF_V)) { const k = (Number(s) + 64) & 63; fr[k] = v * a; fi[k] = v * a; }
    const [r, i] = ifft64(fr, fi); for (let n = 0; n < 160; n++) out.push(r[n & 63], i[n & 63]); }
  // LTF: GI2 (32) + 2 × 64
  { const fr = new Float32Array(64), fi = new Float32Array(64); for (let s = -26; s <= 26; s++) fr[(s + 64) & 63] = LTF[s + 26];
    const [r, i] = ifft64(fr, fi); emit(r, i, 32, 32); emit(r, i, 0, 64); emit(r, i, 0, 64); }
  const symbol = (pts: [number, number][], idx: number) => {
    const fr = new Float32Array(64), fi = new Float32Array(64);
    DATA_SC.forEach((s, k) => { const j = (s + 64) & 63; fr[j] = pts[k][0]; fi[j] = pts[k][1]; });
    PILOT_SC.forEach((s, j) => { fr[(s + 64) & 63] = PILOT_VAL[j] * POLARITY[idx % 127]; });
    const [r, i] = ifft64(fr, fi); emit(r, i, 48, 16); emit(r, i, 0, 64);
  };
  const rate = rateOf(mbps);
  // SIGNAL
  const sig: number[] = []; for (let b = 3; b >= 0; b--) sig.push((rate.bits >> b) & 1); sig.push(0);
  for (let b = 0; b < 12; b++) sig.push((psdu.length >> b) & 1);
  sig.push(sig.reduce((a, b) => a ^ b, 0)); for (let b = 0; b < 6; b++) sig.push(0);
  const sc = convEncode(sig), P1 = interleaveMap(48, 1), si = new Array<number>(48); for (let k = 0; k < 48; k++) si[P1[k]] = sc[k];
  symbol(si.map(b => mapPoint([b], 1)), 0);
  // DATA: SERVICE (16 zero), PSDU LSB first, tail, pad; scrambled; tail re-zeroed
  const nsym = Math.ceil((16 + 8 * psdu.length + 6) / rate.dbps), nbits = nsym * rate.dbps, d = new Array<number>(nbits).fill(0);
  for (let j = 0; j < 8 * psdu.length; j++) d[16 + j] = (psdu[j >> 3] >> (j & 7)) & 1;
  let s = scramblerSeed; for (let k = 0; k < nbits; k++) { const o = ((s >> 6) ^ (s >> 3)) & 1; s = ((s << 1) | o) & 0x7f; d[k] ^= o; }
  for (let k = 0; k < 6; k++) d[16 + 8 * psdu.length + k] = 0;
  const coded = puncture(convEncode(d), rate.punct), P = interleaveMap(rate.cbps, rate.bpsc);
  for (let n = 0; n < nsym; n++) {
    const blk = coded.slice(n * rate.cbps, (n + 1) * rate.cbps), il = new Array<number>(rate.cbps); for (let k = 0; k < rate.cbps; k++) il[P[k]] = blk[k];
    symbol(Array.from({ length: 48 }, (_, k) => mapPoint(il.slice(k * rate.bpsc, (k + 1) * rate.bpsc), rate.bpsc)), n + 1);
  }
  return Float32Array.from(out);
}

// ---- frames (as opendroneid-core-c's wifi.c builds them) -----------------------------------------------------------------
const macB = (m: string) => m.split(':').map(x => parseInt(x, 16));
function mgmt(sub: number, dst: string, src: string, bssid: string): number[] { return [sub << 4, 0, 0, 0, ...macB(dst), ...macB(src), ...macB(bssid), 0x10, 0]; }
/** A beacon: SSID, rates, DS parameter (channel), optional RSN; optional Remote ID vendor element. */
export function beacon(o: { bssid: string; ssid: string; channel: number; rsn?: boolean; rid?: { counter: number; pack: number[] } }): number[] {
  const f = [...mgmt(8, 'FF:FF:FF:FF:FF:FF', o.bssid, o.bssid), 0, 0, 0, 0, 0, 0, 0, 0, 100, 0, o.rsn ? 0x11 : 0x01, 0];
  f.push(0, o.ssid.length, ...[...o.ssid].map(c => c.charCodeAt(0)), 1, 1, 0x8c, 3, 1, o.channel);
  if (o.rsn) f.push(48, 2, 1, 0);
  if (o.rid) f.push(221, 5 + o.rid.pack.length, 0xfa, 0x0b, 0xbc, 0x0d, o.rid.counter, ...o.rid.pack);
  return f;
}
/** A NAN Service Discovery Frame with the Remote ID service (odid_wifi_build_message_pack_nan_action_frame). */
export function nanRid(src: string, counter: number, pack: number[]): number[] {
  const si = [counter, ...pack], sda = [0x88, 0x69, 0x19, 0x9d, 0x92, 0x09, 1, 0, 0x10, si.length, ...si];
  return [...mgmt(13, '51:6F:9A:01:00:00', src, '50:6F:9A:01:00:FF'), 0x04, 0x09, 0x50, 0x6f, 0x9a, 0x13, 0x03, sda.length & 255, sda.length >> 8, ...sda,
    0x0e, 4, 0, 1, 0x00, 0x02, counter];
}

// ---- 802.11b DSSS (clauses 15 / 16) ----------------------------------------------------------------------------------------
import { BARKER } from '../../src/dsp/wifi/dsss.js';
function crc16b(bits: number[]): number { let c = 0xffff; for (const b of bits) { const f = ((c >> 15) ^ b) & 1; c = (c << 1) & 0xffff; if (f) c ^= 0x1021; } return c ^ 0xffff; }
/** PSDU → 20 MS/s baseband (interleaved): long or short preamble, 1 or 2 Mbit/s, rectangular chips at 11 Mchip/s. */
export function dsssPpdu(psdu: number[], mbps: 1 | 2, preamble: 'long' | 'short' = 'long'): Float32Array {
  const bits: number[] = [], lsb = (v: number, n: number) => { for (let i = 0; i < n; i++) bits.push((v >> i) & 1); };
  if (preamble === 'long') { for (let i = 0; i < 128; i++) bits.push(1); lsb(0xf3a0, 16); } else { for (let i = 0; i < 56; i++) bits.push(0); lsb(0x05cf, 16); }
  const hdrStart = bits.length; const length = Math.ceil(psdu.length * 8 / mbps);
  lsb(mbps === 1 ? 0x0a : 0x14, 8); lsb(0x04, 8); lsb(length, 16);
  const c = crc16b(bits.slice(hdrStart)); for (let i = 15; i >= 0; i--) bits.push((c >> i) & 1);
  const hdrEnd = bits.length;
  for (const b of psdu) lsb(b, 8);
  // scramble (self-synchronising, seeded as the standard's 1101100 for long, 0011011 for short)
  let z = preamble === 'long' ? 0x1b : 0x6c; const sb = bits.map(b => { const o = b ^ ((z >> 3) & 1) ^ ((z >> 6) & 1); z = ((z << 1) | o) & 0x7f; return o; });
  // symbols: DBPSK for the preamble (and header when long), DQPSK after (2 Mbit/s, or the short header)
  const ph: number[] = []; let phase = 0;
  const dq = (a: number, b: number) => [0, Math.PI / 2, -Math.PI / 2, Math.PI][(a << 1) | b];   // 00 0, 01 π/2, 10 3π/2, 11 π
  let i = 0; const hdrDq = preamble === 'short';
  while (i < sb.length) {
    const inHdr = i >= hdrStart && i < hdrEnd, inData = i >= hdrEnd;
    if ((inHdr && hdrDq) || (inData && mbps === 2)) { phase += dq(sb[i], sb[i + 1]); i += 2; } else { phase += sb[i] ? Math.PI : 0; i++; }
    ph.push(phase);
  }
  const out = new Float32Array(2 * ph.length * 20);
  for (let n = 0; n < ph.length * 20; n++) { const s = Math.floor(n / 20), chip = BARKER[Math.floor(((n % 20) + 0.5) * 11 / 20)]; out[2 * n] = chip * Math.cos(ph[s]); out[2 * n + 1] = chip * Math.sin(ph[s]); }
  return out;
}
