// FORK: a GOES HRIT downlink for the tests (dsp/goes): LRIT files (headers, Rice-compressed or plain data) cut into
// CCSDS packets with their CRC and transport header, M_PDUs in VCDUs, RS (255,223) ×4 in the dual basis, the CCSDS
// randomiser, NRZ-M, the K=7 code, and BPSK with a root-raised-cosine pulse at any sample rate.
import { TAL, TAL1, crc16, CADU } from '../../src/dsp/goes/hrit.js';
import { G1, G2 } from '../../src/dsp/ham/lrpt-fec.js';
import { rrcTaps } from '../../src/dsp/goes/bpsk.js';

// ---- Rice (CCSDS 121.0) encoder: the predictor, split samples (k 0–5), zero blocks, no-compression ------------------------
export function riceEncode(px: ArrayLike<number>, n: number, J: number): Uint8Array {
  const bits: number[] = [], put = (v: number, w: number) => { for (let i = w - 1; i >= 0; i--) bits.push((v >> i) & 1); };
  const xmax = (1 << n) - 1, d = new Array<number>(px.length);
  d[0] = px[0];
  for (let i = 1; i < px.length; i++) {
    const p = px[i - 1], x = px[i], th = Math.min(p, xmax - p), D = x - p;
    d[i] = D >= 0 && D <= th ? 2 * D : D < 0 && -D <= th ? -2 * D - 1 : th + Math.abs(D);
  }
  const idLen = n <= 8 ? 3 : 4, blocks = Math.ceil(px.length / J);
  for (let b = 0; b < blocks; b++) {
    const s = b === 0 ? 1 : 0, vals = Array.from({ length: J }, (_, i) => d[b * J + i] ?? 0).slice(s);
    if (vals.every(v => v === 0) && b > 0) { put(0, idLen); bits.push(0); bits.push(1); continue; }   // one zero block (FS 0)
    let bestK = -1, bestLen = n * vals.length;
    for (let k = 0; k <= 5; k++) { const len = vals.reduce((a, v) => a + (v >> k) + 1 + k, 0); if (len < bestLen) { bestLen = len; bestK = k; } }
    if (bestK < 0) { put((1 << idLen) - 1, idLen); if (s) put(px[0], n); for (const v of vals) put(v, n); continue; }
    put(bestK + 1, idLen); if (s) put(px[0], n);
    for (const v of vals) { for (let z = 0; z < v >> bestK; z++) bits.push(0); bits.push(1); }
    if (bestK) for (const v of vals) put(v & ((1 << bestK) - 1), bestK);
  }
  const out = new Uint8Array(Math.ceil(bits.length / 8)); bits.forEach((v, i) => { out[i >> 3] |= v << (7 - (i & 7)); }); return out;
}

// ---- LRIT files -----------------------------------------------------------------------------------------------------------------
const be = (v: number, w: number) => Array.from({ length: w }, (_, i) => Math.floor(v / 2 ** (8 * (w - 1 - i))) & 255);
const hdr = (t: number, body: number[]) => [t, ...be(body.length + 3, 2), ...body];
const str = (s: string) => Array.from(s, c => c.charCodeAt(0));
export interface ImageSpec { columns: number; lines: number; pixel: (x: number, y: number) => number; rice: boolean; segment?: [number, number, number, number]; product?: number }
/** An image file's headers and its data packets' payloads (one line each when Rice compressed). */
export function lritImage(name: string, im: ImageSpec): { headers: number[]; chunks: Uint8Array[] } {
  const sec = [
    ...hdr(1, [8, ...be(im.columns, 2), ...be(im.lines, 2), im.rice ? 1 : 0]),
    ...hdr(4, str(name)),
    ...hdr(129, [...str('NOAA'), ...be(im.product ?? 16, 2), ...be(1, 2), ...be(13, 2), im.rice ? 1 : 0]),
    ...(im.rice ? hdr(131, [...be(49, 2), 16, 1]) : []),
    ...(im.segment ? hdr(128, [...be(im.segment[0], 2), ...be(im.segment[1], 2), 0, 0, ...be(im.segment[2], 2), ...be(im.segment[3], 2), ...be(im.columns, 2), ...be(im.lines * im.segment[3], 2)]) : []),
    ...hdr(6, str('Satellite=G16;Instrument=ABI;Channel=13;Region=Full Disk')),
  ];
  const total = 16 + sec.length, bits = im.columns * im.lines * 8;
  const headers = [0, 0, 16, 0, ...be(total, 4), ...be(Math.floor(bits / 2 ** 32), 4), ...be(bits >>> 0, 4), ...sec];
  const lines = Array.from({ length: im.lines }, (_, y) => Array.from({ length: im.columns }, (_, x) => im.pixel(x, y) & 255));
  const chunks = im.rice ? lines.map(l => riceEncode(l, 8, 16)) : [Uint8Array.from(lines.flat())];
  return { headers, chunks };
}
export function lritText(name: string, body: string, fileType = 2, product = 9): { headers: number[]; chunks: Uint8Array[] } {
  const sec = [...hdr(4, str(name)), ...hdr(129, [...str('NOAA'), ...be(product, 2), 0, 0, 0, 0, 0])], total = 16 + sec.length, data = str(body);
  return { headers: [0, 0, 16, fileType, ...be(total, 4), ...be(0, 4), ...be(data.length * 8, 4), ...sec], chunks: [Uint8Array.from(data)] };
}

// ---- packets, VCDUs, CADUs -----------------------------------------------------------------------------------------------------
/** A file → its packets (the first with the transport header and the LRIT headers; then one per chunk). */
export function packets(f: { headers: number[]; chunks: Uint8Array[] }, apid: number, counter: number): Uint8Array[] {
  const users: number[][] = [[...be(counter, 2), ...be(0, 8), ...f.headers]];
  if (f.chunks.length === 1 && f.chunks[0].length < 4000) users[0].push(...f.chunks[0]); else for (const c of f.chunks) users.push([...c]);
  return users.map((u, i) => {
    const flag = users.length === 1 ? 3 : i === 0 ? 1 : i === users.length - 1 ? 2 : 0, c = crc16(u, 0, u.length), d = [...u, c >> 8, c & 255];
    return Uint8Array.from([(apid >> 8) & 7, apid & 255, (flag << 6) | ((i >> 8) & 0x3f), i & 255, ...be(d.length - 1, 2), ...d]);
  });
}
/** Packets → 892-byte VCDUs on [vcid] (then fill VCDUs). */
export function vcdus(pk: Uint8Array[], vcid: number, scid = 0x31): Uint8Array[] {
  const stream: number[] = [], starts = new Set<number>(); for (const p of pk) { starts.add(stream.length); stream.push(...p); }
  const out: Uint8Array[] = []; let counter = 0;
  for (let at = 0; at < stream.length; at += 884) {
    const v = new Uint8Array(892), zone = stream.slice(at, at + 884);
    let fhp = 2047; for (let i = 0; i < zone.length; i++) if (starts.has(at + i)) { fhp = i; break; }
    v[0] = 0x40 | (scid >> 2); v[1] = ((scid & 3) << 6) | vcid; v[2] = (counter >> 16) & 255; v[3] = (counter >> 8) & 255; v[4] = counter & 255; counter++;
    v[6] = (fhp >> 8) & 7; v[7] = fhp & 255;
    v.set(zone, 8);
    const left = 884 - zone.length;   // an idle packet (APID 2047) fills the rest
    if (left >= 7) v.set([0x07, 0xff, 0xc0, 0, (left - 7) >> 8, (left - 7) & 255], 8 + zone.length);
    out.push(v);
  }
  return out;
}
// RS (255,223) encoder in the conventional basis (prim 0x187, roots α^(11(112+j)))
const EXP = new Uint8Array(512), LOG = new Uint8Array(256);
{ let x = 1; for (let i = 0; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 0x100) x ^= 0x187; } for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255]; }
const mul = (a: number, b: number) => a && b ? EXP[LOG[a] + LOG[b]] : 0;
const GEN = (() => { let g = [1]; for (let j = 0; j < 32; j++) { const r = EXP[(11 * (112 + j)) % 255], ng = new Array(g.length + 1).fill(0); for (let i = 0; i < g.length; i++) { ng[i] ^= g[i]; ng[i + 1] ^= mul(g[i], r); } g = ng; } return g; })();
function rsParity(msg: number[]): number[] {
  const p = new Array(32).fill(0);
  for (const m of msg) { const fb = m ^ p[0]; p.shift(); p.push(0); if (fb) for (let i = 0; i < 32; i++) p[i] ^= mul(fb, GEN[i + 1]); }
  return p;
}
const PN = (() => { const t = new Uint8Array(255); let st = 0xff; for (let i = 0; i < 255; i++) { let b = 0; for (let j = 0; j < 8; j++) { const nb = ((st >> 7) ^ (st >> 5) ^ (st >> 3) ^ st) & 1; b = (b << 1) | (st & 1); st = (st >> 1) | (nb << 7); } t[i] = b; } return t; })();
/** A VCDU → its CADU (marker, RS ×4 in the dual basis, randomised). */
export function cadu(v: Uint8Array): Uint8Array {
  const c = new Uint8Array(CADU); c.set([0x1a, 0xcf, 0xfc, 0x1d]);
  for (let i = 0; i < 4; i++) {
    const msg = Array.from({ length: 223 }, (_, j) => TAL1[v[j * 4 + i]]), par = rsParity(msg);
    for (let j = 0; j < 223; j++) c[4 + j * 4 + i] = v[j * 4 + i];
    for (let j = 0; j < 32; j++) c[4 + (223 + j) * 4 + i] = TAL[par[j]];
  }
  for (let i = 0; i < 1020; i++) c[4 + i] ^= PN[i % 255];
  return c;
}
/** CADUs → coded symbols (±1): NRZ-M, then the K=7 code, continuous across frames. */
export function symbols(cadus: Uint8Array[]): Int8Array {
  const out = new Int8Array(cadus.length * CADU * 16); let st = 0, e = 0, k = 0;
  const par = (x: number) => { x ^= x >> 4; x ^= x >> 2; x ^= x >> 1; return x & 1; };
  for (const c of cadus) for (let i = 0; i < CADU * 8; i++) { e ^= (c[i >> 3] >> (7 - (i & 7))) & 1; st = ((st >> 1) | (e << 6)) & 127; out[k++] = par(st & G1) ? 1 : -1; out[k++] = par(st & G2) ? 1 : -1; }
  return out;
}
/** Symbols → complex BPSK at [fs] (RRC 0.5), an offset [hz]. */
export function bpskIq(sym: Int8Array, baud: number, fs: number, hz = 0, lead = 2000): Float32Array {
  const sps = fs / baud, h = rrcTaps(0.5, 32, 10), half = (h.length - 1) / 2, n = Math.ceil(sym.length * sps) + 2 * lead, out = new Float32Array(2 * n), w = 2 * Math.PI * hz / fs;
  for (let s = 0; s < n; s++) {
    const t = (s - lead) / sps; let v = 0;
    for (let k = Math.max(0, Math.ceil(t - 5)); k <= Math.min(sym.length - 1, Math.floor(t + 5)); k++) { const x = (t - k) * 32 + half, i = Math.floor(x), f = x - i; if (i >= 0 && i + 1 < h.length) v += sym[k] * (h[i] * (1 - f) + h[i + 1] * f); }
    out[2 * s] = v * 32 * Math.cos(w * s); out[2 * s + 1] = v * 32 * Math.sin(w * s);
  }
  return out;
}
