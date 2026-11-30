// FORK: a Wi-Fi HaLow (S1G) transmitter for the tests, written from IEEE Std 802.11-2024 23.3.8–23.3.9: S1G_1M and
// S1G_SHORT PPDUs (single stream, BCC, fixed pilots) as complex samples at 2 MS/s, a 1 MHz PPDU placed ±0.5 MHz off
// the window's center; and an S1G Beacon frame.
import { CONV_OUT, convNext, scramblerSeq, POLARITY } from '../../src/dsp/wlan/ofdm.js';
import { crc32 } from '../../src/dsp/wlan/mac.js';
import { fft } from '../../src/fft.js';
import { BW1, BW2, KEEP, REP_S, interleaver, rates, nSym, sigCrc, type Bw } from '../../src/dsp/halow/phy.js';

function conv(bits: number[]): number[] {
  const out: number[] = []; let st = 0;
  for (const b of bits) { const o = CONV_OUT[st << 1 | b]; out.push(o & 1, o >> 1); st = convNext(st, b); }
  return out;
}
const puncture = (c: number[], punct: number) => c.filter((_, i) => KEEP[punct][i % KEEP[punct].length]);
/** Gray per axis: b0 the axis's MSB (17.3.5.8), normalized to unit average power. */
function map(bits: number[], nbpsc: number): [number, number] {
  if (nbpsc === 1) return [bits[0] ? 1 : -1, 0];
  const m = nbpsc >> 1, M = 1 << m, norm = Math.sqrt(2 * (M * M - 1) / 3);
  const axis = (b: number[]) => { let g = 0; for (const x of b) g = g * 2 + x; let i = g; for (let s = g >> 1; s; s >>= 1) i ^= s; return (2 * i - (M - 1)) / norm; };
  return [axis(bits.slice(0, m)), axis(bits.slice(m))];
}

interface Sym { k: number; re: number; im: number }
/** One OFDM symbol at the output rate (FFT `nOut`, tones moved by `shift` bins), with a guard of `gi` output samples. */
function ofdm(tones: Sym[], nOut: number, shift: number, gi: number, out: number[][]): void {
  const re = new Float32Array(nOut), im = new Float32Array(nOut);
  for (const t of tones) { const b = ((t.k + shift) % nOut + nOut) % nOut; re[b] += t.re; im[b] -= t.im; }
  // every field at the same average power (the standard's per-field tone scaling, Table 23-8)
  const e = Math.sqrt(tones.reduce((a, t) => a + t.re * t.re + t.im * t.im, 0)) || 1;
  fft(re, im);   // an inverse FFT by conjugation
  const r = Array.from(re, v => v / e), q = Array.from(im, v => -v / e);
  for (let i = nOut - gi; i < nOut; i++) out.push([r[i], q[i]]);
  for (let i = 0; i < nOut; i++) out.push([r[i], q[i]]);
}

export interface TxOpts { mcs?: number; sgi?: boolean; offsetMhz?: number; aggregation?: boolean }
/** An S1G PPDU carrying `psdu`, as interleaved complex samples at 2 MS/s. */
export function s1gPpdu(bw: 1 | 2, psdu: Uint8Array, o: TxOpts = {}): Float32Array {
  const B: Bw = bw === 1 ? BW1 : BW2, mcs = o.mcs ?? 0, one = bw === 1;
  const nOut = 64, up = nOut / B.n, shift = one ? Math.round((o.offsetMhz ?? -0.5) * 32) : 0;
  const out: number[][] = [], tone = (k: number, re: number, im = 0): Sym => ({ k, re, im });
  // STF: tones on multiples of 4 (period 8 µs); 1 MHz 23.3.8.3.3, 2 MHz the HT-STF
  const stf: Sym[] = one ? [[-12, 0.5], [-8, -1], [-4, 1], [4, -1], [8, -1], [12, -0.5]].map(([k, v]) => tone(k, v, v))
    : [[-24, 1], [-20, -1], [-16, 1], [-12, -1], [-8, -1], [-4, 1], [4, -1], [8, -1], [12, 1], [16, 1], [20, 1], [24, 1]].map(([k, v]) => tone(k, v, v));
  const stfSyms: number[][] = []; ofdm(stf, nOut, shift, 0, stfSyms);
  for (let i = 0; i < 160 * up; i++) out.push(stfSyms[i % stfSyms.length]);
  // LTF1: GI2 + two symbols (+ two more with a normal GI for 1 MHz)
  const ltf = B.used.map(k => tone(k, B.ltf[k + B.n / 2]));
  const l: number[][] = []; ofdm(ltf, nOut, shift, 0, l);
  for (let i = nOut - nOut / 2; i < nOut; i++) out.push(l[i]);
  out.push(...l, ...l);
  if (one) { ofdm(ltf, nOut, shift, nOut / 4, out); ofdm(ltf, nOut, shift, nOut / 4, out); }
  // SIG
  const len = psdu.length;
  const ns = o.aggregation ? Math.ceil(len / rates(B, mcs).ndbps) : nSym(B, mcs, len);
  const lenField = o.aggregation ? ns : len;
  const put = (b: number[], at: number, v: number, n: number) => { for (let i = 0; i < n; i++) b[at + i] = (v >> i) & 1; };
  let sig: number[];
  if (one) {
    sig = new Array(36).fill(0); put(sig, 2, o.sgi ? 1 : 0, 1); sig[4] = 1; sig[6] = 1; put(sig, 7, mcs, 4); sig[11] = o.aggregation ? 1 : 0; put(sig, 12, lenField, 9);
    const c = sigCrc(sig, 26); sig[26] = (c >> 3) & 1; sig[27] = (c >> 2) & 1; sig[28] = (c >> 1) & 1; sig[29] = c & 1;
    const coded = conv(sig), perm = interleaver(24, 1, 8);
    for (let s = 0; s < 6; s++) {
      const c12 = coded.slice(12 * s, 12 * s + 12), rep = [...c12, ...c12.map((v, k) => v ^ REP_S[k])], sym = new Array(24);
      for (let k = 0; k < 24; k++) sym[perm[k]] = rep[k];
      const t = B.sigK.map((k, d) => tone(k, sym[d] ? 1 : -1));
      t.push(tone(-7, POLARITY[s]), tone(7, POLARITY[s]));
      ofdm(t, nOut, shift, nOut / 4, out);
    }
  } else {
    sig = new Array(48).fill(0); sig[0] = 1; put(sig, 16, o.sgi ? 1 : 0, 1); sig[18] = 1; put(sig, 19, mcs, 4); sig[24] = o.aggregation ? 1 : 0; put(sig, 25, lenField, 9);
    const c = sigCrc(sig, 38); sig[38] = (c >> 3) & 1; sig[39] = (c >> 2) & 1; sig[40] = (c >> 1) & 1; sig[41] = c & 1;
    const coded = conv(sig), perm = interleaver(48, 1, 16);
    for (let s = 0; s < 2; s++) {
      const sym = new Array(48); for (let k = 0; k < 48; k++) sym[perm[k]] = coded[48 * s + k];
      // QBPSK: the BPSK points rotated by 90°
      const t = B.sigK.map((k, d) => tone(k, 0, sym[d] ? 1 : -1));
      [-21, -7, 7, 21].forEach((k, q) => t.push(tone(k, [1, 1, 1, -1][q] * POLARITY[s])));
      ofdm(t, nOut, shift, nOut / 4, out);
    }
  }
  // Data: SERVICE, PSDU, pad, scrambled; six zero tail bits; BCC; puncturing; (MCS 10: repetition); interleaving
  const { nbpsc, ncbps, ndbps, punct } = rates(B, mcs), total = ns * ndbps;
  const bits = new Array(total).fill(0);
  for (let i = 0; i < len * 8; i++) bits[8 + i] = (psdu[i >> 3] >> (i & 7)) & 1;
  const scr = scramblerSeq(0x5D, total), tailAt = 8 + 8 * len;
  for (let i = 0; i < total; i++) bits[i] ^= scr[i];
  for (let i = 0; i < 6; i++) bits[tailAt + i] = 0;
  const coded = puncture(conv(bits), punct);
  const perSym = mcs === 10 ? 12 : ncbps, perm = interleaver(mcs === 10 ? 24 : ncbps, nbpsc, B.ncol);
  for (let s = 0; s < ns; s++) {
    let c = coded.slice(s * perSym, (s + 1) * perSym);
    if (mcs === 10) c = [...c, ...c.map((v, k) => v ^ REP_S[k])];
    const sym = new Array(c.length); for (let k = 0; k < c.length; k++) sym[perm[k]] = c[k];
    const t = B.dataK.map((k, d) => { const [a, b] = map(sym.slice(d * nbpsc, (d + 1) * nbpsc), nbpsc); return tone(k, a, b); });
    const pol = POLARITY[(s + (one ? 6 : 2)) % 127];
    if (one) t.push(tone(-7, pol), tone(7, pol));
    else [-21, -7, 7, 21].forEach((k, q) => t.push(tone(k, [1, 1, 1, -1][(s + q) % 4] * pol)));
    ofdm(t, nOut, shift, s > 0 && o.sgi ? nOut / 8 : nOut / 4, out);
  }
  const iq = new Float32Array(2 * out.length);
  out.forEach(([a, b], i) => { iq[2 * i] = a; iq[2 * i + 1] = b; });
  return iq;
}

/** A frame with its FCS appended (CRC-32, little endian). */
export function withFcs(body: number[]): Uint8Array {
  const p = new Uint8Array(body.length + 4); p.set(body); const c = crc32(p, body.length) >>> 0;
  p[body.length] = c & 255; p[body.length + 1] = (c >> 8) & 255; p[body.length + 2] = (c >> 16) & 255; p[body.length + 3] = c >>> 24;
  return p;
}
const mac = (s: string) => s.split(':').map(h => parseInt(h, 16));
const ie = (id: number, d: number[]) => [id, d.length, ...d];
/** An S1G Beacon (9.3.4.3) from `sa`, the full set: the short SSID, S1G Beacon Compatibility, S1G Operation, SSID, RSN. */
export function s1gBeacon(sa: string, ssid: string, o: { opClass?: number; primaryCh?: number; centerCh?: number; width?: number; rsn?: boolean; tu?: number; noSsid?: boolean } = {}): Uint8Array {
  const ss = Array.from(new TextEncoder().encode(ssid)), short = crc32(Uint8Array.from(ss), ss.length) >>> 0;
  // Frame Control: PV 0, type 3, subtype 1; B9 Short SSID present, B11–B13 BSS BW, B14 Security
  const fc = (3 << 2) | (1 << 4) | (1 << 9) | (1 << 11) | (o.rsn ? 1 << 14 : 0);
  const body = [fc & 255, fc >> 8, 0, 0, ...mac(sa), 0x78, 0x56, 0x34, 0x12, 7, short & 255, (short >> 8) & 255, (short >> 16) & 255, short >>> 24];
  const tu = o.tu ?? 100;
  body.push(...ie(213, [0x01, 0x00, tu & 255, tu >> 8, 0, 0, 0, 0]));
  body.push(...ie(232, [o.width ?? 0b11, o.opClass ?? 1, o.primaryCh ?? 37, o.centerCh ?? 38, 0xF0, 0xFF]));
  if (!o.noSsid) body.push(...ie(0, ss));
  if (o.rsn) body.push(...ie(48, [1, 0, 0, 0x0F, 0xAC, 4, 1, 0, 0, 0x0F, 0xAC, 4, 1, 0, 0, 0x0F, 0xAC, 8, 0x80, 0]));
  return withFcs(body);
}

/** A probe response (type 0 subtype 5) from `bssid` naming `ssid`. */
export function probeResponse(bssid: string, to: string, ssid: string): Uint8Array {
  const ss = Array.from(new TextEncoder().encode(ssid));
  return withFcs([0x50, 0, 0, 0, ...mac(to), ...mac(bssid), ...mac(bssid), 0x10, 0, 1, 2, 3, 4, 5, 6, 7, 8, 100, 0, 0x11, 0, ...ie(0, ss)]);
}
