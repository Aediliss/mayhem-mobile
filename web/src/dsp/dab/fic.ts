/**
 * FORK: DAB (Eureka-147) Fast Information Channel coding and the FIGs it carries, receive only. Written from ETSI EN
 * 300 401 V2.1.1 (free from ETSI; facts and tables): energy dispersal (clause 10: x^9 + x^5 + 1 from all ones), the
 * rate-1/4 K=7 mother code (11.1.1: octal 133, 171, 145, 133) and its puncturing (11.1.2, table 13; the FIC in mode I,
 * 11.2.1: 21 blocks at PI 16, 3 at PI 15, the tail at VT), the FIB (5.2.1: 30 bytes and a complemented CRC-16
 * x^16 + x^12 + x^5 + 1 from all ones) and the FIGs that name the ensemble (5.2.2, 6.2.1, 6.3.1, 8.1: 0/0 ensemble,
 * 0/1 sub-channels, 0/2 services, 1/0 and 1/1 labels).
 */

/** Puncturing vectors PI = 1..24 (table 13), 32 bits each, as 0 / 1. */
export const PUNCT: number[][] = [
  '11001000100010001000100010001000', '11001000100010001100100010001000', '11001000110010001100100010001000', '11001000110010001100100011001000',
  '11001100110010001100100011001000', '11001100110010001100110011001000', '11001100110011001100110011001000', '11001100110011001100110011001100',
  '11101100110011001100110011001100', '11101100110011001110110011001100', '11101100111011001110110011001100', '11101100111011001110110011101100',
  '11101110111011001110110011101100', '11101110111011001110111011101100', '11101110111011101110111011101100', '11101110111011101110111011101110',
  '11111110111011101110111011101110', '11111110111011101111111011101110', '11111110111111101111111011101110', '11111110111111101111111011111110',
  '11111111111111101111111011111110', '11111111111111101111111111111110', '11111111111111111111111111111110', '11111111111111111111111111111111',
].map(s => Array.from(s, c => c === '1' ? 1 : 0));
export const VT = Array.from('110011001100110011001100', c => c === '1' ? 1 : 0);
const POLYS = [0o133, 0o171, 0o145, 0o133];
const parity = (x: number) => { x ^= x >> 4; x ^= x >> 2; x ^= x >> 1; return x & 1; };
/** Mother code outputs for a register (bit 6 the newest bit, bit 0 the oldest). */
const OUT = Array.from({ length: 128 }, (_, r) => POLYS.map(p => parity(r & p)));

export function prbs(n: number): Uint8Array {
  const o = new Uint8Array(n); let r = 0x1ff;
  for (let i = 0; i < n; i++) { const b = ((r >> 8) ^ (r >> 4)) & 1; o[i] = b; r = ((r << 1) | b) & 0x1ff; }
  return o;
}
const PRBS = /*#__PURE__*/ prbs(768);

export function crc16(bytes: ArrayLike<number>, n: number): number {
  let c = 0xffff;
  for (let i = 0; i < n; i++) for (let b = 7; b >= 0; b--) { const fb = ((c >> 15) ^ (bytes[i] >> b)) & 1; c = (c << 1) & 0xffff; if (fb) c ^= 0x1021; }
  return c ^ 0xffff;
}

/** The FIC's puncturing plan in mode I: for each mother-code bit, whether it is sent. */
const FIC_PLAN = /*#__PURE__*/ (() => {
  const plan: number[] = [];
  for (let b = 0; b < 24; b++) { const v = PUNCT[(b < 21 ? 16 : 15) - 1]; for (let s = 0; s < 4; s++) plan.push(...v); }
  plan.push(...VT);
  return plan;   // 3096 entries, 2304 ones
})();

/** 768 bits → the 2304-bit convolutional codeword (scrambling included). Exported for tests. */
export function ficEncode(bits: Uint8Array): Uint8Array {
  const a = bits.map((b, i) => b ^ PRBS[i]);
  const mother: number[] = []; let reg = 0;
  for (let i = 0; i < 774; i++) { reg = (reg >> 1) | ((i < 768 ? a[i] : 0) << 6); mother.push(...OUT[reg]); }
  const out = new Uint8Array(2304); let k = 0;
  for (let i = 0; i < mother.length; i++) if (FIC_PLAN[i]) out[k++] = mother[i];
  return out;
}

/** 2304 soft bits (positive = 1) → 768 descrambled bits, by depuncturing and a full Viterbi (terminated). */
export function ficDecode(soft: ArrayLike<number>): Uint8Array {
  const m = new Float32Array(3096); let k = 0;
  for (let i = 0; i < 3096; i++) if (FIC_PLAN[i]) m[i] = soft[k++];
  const steps = 774, NS = 64, prev = new Uint8Array(steps * NS);
  let cur = new Float64Array(NS).fill(-1e30), nxt = new Float64Array(NS); cur[0] = 0;
  for (let t = 0; t < steps; t++) {
    nxt.fill(-1e30); const s0 = m[4 * t], s1 = m[4 * t + 1], s2 = m[4 * t + 2], s3 = m[4 * t + 3];
    for (let s = 0; s < NS; s++) {
      const base = cur[s]; if (base <= -1e29) continue;
      for (let b = 0; b <= 1; b++) {
        // state = the last 6 bits, newest at bit 5; the register: the new bit at 6, the state below it
        const R = (b << 6) | s, o = OUT[R], ns = R >> 1;
        const v = base + (o[0] ? s0 : -s0) + (o[1] ? s1 : -s1) + (o[2] ? s2 : -s2) + (o[3] ? s3 : -s3);
        if (v > nxt[ns]) { nxt[ns] = v; prev[t * NS + ns] = s; }
      }
    }
    [cur, nxt] = [nxt, cur];
  }
  const bits = new Uint8Array(steps); let s = 0;
  for (let t = steps - 1; t >= 0; t--) { bits[t] = (s >> 5) & 1; s = prev[t * NS + s]; }
  const out = new Uint8Array(768); for (let i = 0; i < 768; i++) out[i] = bits[i] ^ PRBS[i];
  return out;
}

// ---- FIGs -------------------------------------------------------------------------------------------------------------
export interface DabSubCh { id: number; start: number; size: number; protection: string; kbps: number; eep?: { set: 'A' | 'B'; level: number }; uep?: { level: number } }
export interface DabService { sid: number; label: string; components: { subCh: number; ascty: number; tmid: number; primary: boolean }[] }
export interface DabEnsemble { eid: number; label: string; cifCount: number; subChannels: Map<number, DabSubCh>; services: Map<number, DabService> }
export function newEnsemble(): DabEnsemble { return { eid: -1, label: '', cifCount: -1, subChannels: new Map(), services: new Map() }; }

/** Table 8: UEP sub-channel size, protection level and bit rate by table index. */
const UEP: [number, number, number][] = [
  [16, 5, 32], [21, 4, 32], [24, 3, 32], [29, 2, 32], [35, 1, 32], [24, 5, 48], [29, 4, 48], [35, 3, 48], [42, 2, 48], [52, 1, 48],
  [29, 5, 56], [35, 4, 56], [42, 3, 56], [52, 2, 56], [32, 5, 64], [42, 4, 64], [48, 3, 64], [58, 2, 64], [70, 1, 64],
  [40, 5, 80], [52, 4, 80], [58, 3, 80], [70, 2, 80], [84, 1, 80], [48, 5, 96], [58, 4, 96], [70, 3, 96], [84, 2, 96], [104, 1, 96],
  [58, 5, 112], [70, 4, 112], [84, 3, 112], [104, 2, 112], [64, 5, 128], [84, 4, 128], [96, 3, 128], [116, 2, 128], [140, 1, 128],
  [80, 5, 160], [104, 4, 160], [116, 3, 160], [140, 2, 160], [168, 1, 160], [96, 5, 192], [116, 4, 192], [140, 3, 192], [168, 2, 192], [208, 1, 192],
  [116, 5, 224], [140, 4, 224], [168, 3, 224], [208, 2, 224], [232, 1, 224], [128, 5, 256], [168, 4, 256], [192, 3, 256], [232, 2, 256], [280, 1, 256],
  [160, 5, 320], [208, 4, 320], [280, 2, 320], [192, 5, 384], [280, 3, 384], [416, 1, 384],
];
/** EEP: capacity units per 8 kbit/s (A) or 32 kbit/s (B), by protection level 1-4. */
const EEP_A = [12, 8, 6, 4], EEP_B = [27, 21, 18, 15];

/** EBU Latin based on ISO 646 (charset 0) is ASCII in the printable range; UTF-8 is charset 15. */
function label(b: ArrayLike<number>, at: number, charset: number): string {
  const bytes = Array.from({ length: 16 }, (_, i) => b[at + i]);
  if (charset === 15) { try { return new TextDecoder().decode(Uint8Array.from(bytes)).replace(/\0+$/, '').trim(); } catch { /* fall through */ } }
  return bytes.map(c => c >= 0x20 && c < 0x7f ? String.fromCharCode(c) : c === 0 ? '' : '·').join('').trim();
}

/** One FIB (32 bytes, CRC last) → the ensemble updated; false when the CRC fails. */
export function parseFib(fib: Uint8Array, e: DabEnsemble): boolean {
  if (crc16(fib, 30) !== ((fib[30] << 8) | fib[31])) return false;
  let p = 0;
  while (p < 30) {
    const h = fib[p]; if (h === 0xff) break;
    const type = h >> 5, len = h & 31, d = fib.subarray(p + 1, p + 1 + len); p += 1 + len;
    if (p > 30 || len === 0) break;
    if (type === 0) fig0(d, e); else if (type === 1) fig1(d, e);
  }
  return true;
}
function fig0(d: Uint8Array, e: DabEnsemble): void {
  const cn = d[0] >> 7, pd = (d[0] >> 5) & 1, ext = d[0] & 31;
  if (ext === 0 && d.length >= 5) { e.eid = (d[1] << 8) | d[2]; e.cifCount = ((d[3] & 31) * 250) + d[4]; return; }
  if (cn) return;   // the next configuration: not shown
  if (ext === 1) {
    let q = 1;
    while (q + 3 <= d.length) {
      const id = d[q] >> 2, start = ((d[q] & 3) << 8) | d[q + 1], long = d[q + 2] >> 7;
      if (!long) {
        const u = UEP[d[q + 2] & 63];
        if (u) e.subChannels.set(id, { id, start, size: u[0], protection: `UEP ${u[1]}`, kbps: u[2], uep: { level: u[1] } });
        q += 3;
      } else {
        if (q + 4 > d.length) break;
        const opt = (d[q + 2] >> 4) & 7, lvl = (d[q + 2] >> 2) & 3, size = ((d[q + 2] & 3) << 8) | d[q + 3];
        const kbps = opt === 0 ? Math.round(size / EEP_A[lvl] * 8) : opt === 1 ? Math.round(size / EEP_B[lvl] * 32) : 0;
        e.subChannels.set(id, { id, start, size, protection: `EEP ${lvl + 1}-${opt === 0 ? 'A' : opt === 1 ? 'B' : '?'}`, kbps, ...(opt <= 1 ? { eep: { set: opt === 0 ? 'A' as const : 'B' as const, level: lvl + 1 } } : {}) });
        q += 4;
      }
    }
  } else if (ext === 2) {
    let q = 1; const sl = pd ? 4 : 2;
    while (q + sl + 1 <= d.length) {
      let sid = 0; for (let i = 0; i < sl; i++) sid = sid * 256 + d[q + i];
      const n = d[q + sl] & 15; q += sl + 1;
      const s = e.services.get(sid) ?? { sid, label: '', components: [] }; s.components = [];
      for (let c = 0; c < n && q + 2 <= d.length; c++, q += 2) {
        const tmid = d[q] >> 6, ascty = d[q] & 63, subCh = d[q + 1] >> 2, primary = ((d[q + 1] >> 1) & 1) === 1;
        s.components.push({ tmid, ascty, subCh, primary });
      }
      e.services.set(sid, s);
    }
  }
}
function fig1(d: Uint8Array, e: DabEnsemble): void {
  const charset = d[0] >> 4, ext = d[0] & 7;
  if (ext === 0 && d.length >= 19) { e.eid = (d[1] << 8) | d[2]; e.label = label(d, 3, charset); }
  else if (ext === 1 && d.length >= 19) {
    const sid = (d[1] << 8) | d[2], s = e.services.get(sid) ?? { sid, label: '', components: [] };
    s.label = label(d, 3, charset); e.services.set(sid, s);
  }
}

/** For tests: FIGs → one FIB (padded, CRC). */
export function makeFib(figs: number[][]): Uint8Array {
  const b = new Uint8Array(32); let p = 0;
  for (const f of figs) { b.set(f, p); p += f.length; }
  if (p < 30) b[p] = 0xff;
  const c = crc16(b, 30); b[30] = c >> 8; b[31] = c & 255; return b;
}
export function figLabel(ext: number, id: number, text: string): number[] {
  const t = Array.from({ length: 16 }, (_, i) => i < text.length ? text.charCodeAt(i) : 0);
  const body = [ext & 7, id >> 8, id & 255, ...t, 0xff, 0x00];
  return [(1 << 5) | body.length, ...body];
}
