/**
 * FORK: MPEG-1 / MPEG-2 Audio Layer II decoder, for classic DAB audio. Ported to TypeScript from kjmp2 1.1 by Martin J.
 * Fiedler (zlib licence: altered source, plainly marked as such; the original notice follows). Integer arithmetic as
 * in the original; output 16-bit-scaled samples as floats (-1..1), 1152 per channel a frame.
 *
 *   kjmp2 -- a minimal MPEG-1/2 Audio Layer II decoder library, version 1.1
 *   Copyright (C) 2006-2013 Martin J. Fiedler <martin.fiedler@gmx.net>
 *   This software is provided 'as-is', without any express or implied warranty. In no event will the authors be held
 *   liable for any damages arising from the use of this software. Permission is granted to anyone to use this software
 *   for any purpose, including commercial applications, and to alter it and redistribute it freely, subject to the
 *   following restrictions: 1. The origin of this software must not be misrepresented; you must not claim that you
 *   wrote the original software. If you use this software in a product, an acknowledgment in the product
 *   documentation would be appreciated but is not required. 2. Altered source versions must be plainly marked as such,
 *   and must not be misrepresented as being the original software. 3. This notice may not be removed or altered from
 *   any source distribution.
 */
const SAMPLE_RATES = [44100, 48000, 32000, 0, 22050, 24000, 16000, 0];
const BITRATES = [32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
const SCF_BASE = [0x02000000, 0x01965FEA, 0x01428A30];
const D = new Int32Array([
  0, 0, 0, 0, 0, 0, 0, -1, -1, -1, -1, -2, -2, -3, -3, -4,
  -4, -5, -6, -6, -7, -8, -9, -10, -12, -13, -15, -16, -18, -20, -23, -25,
  -28, -30, -34, -37, -40, -44, -48, -52, -57, -62, -67, -72, -78, -84, -90, -96,
  -103, -110, -116, -124, -131, -138, -146, -153, -160, -168, -175, -182, -189, -195, -201, -207,
  213, 218, 222, 225, 227, 228, 228, 227, 224, 221, 215, 208, 200, 189, 177, 163,
  146, 127, 106, 83, 57, 29, -1, -35, -71, -110, -152, -196, -243, -293, -346, -400,
  -458, -518, -580, -644, -710, -778, -847, -918, -990, -1063, -1136, -1209, -1282, -1355, -1427, -1497,
  -1566, -1633, -1697, -1758, -1816, -1869, -1918, -1961, -2000, -2031, -2056, -2074, -2084, -2086, -2079, -2062,
  2037, 2000, 1952, 1893, 1822, 1739, 1644, 1535, 1414, 1280, 1131, 970, 794, 605, 402, 185,
  -44, -287, -544, -813, -1094, -1387, -1691, -2005, -2329, -2662, -3003, -3350, -3704, -4062, -4424, -4787,
  -5152, -5516, -5878, -6236, -6588, -6934, -7270, -7596, -7909, -8208, -8490, -8754, -8997, -9218, -9415, -9584,
  -9726, -9837, -9915, -9958, -9965, -9934, -9862, -9749, -9591, -9388, -9138, -8839, -8491, -8091, -7639, -7133,
  6574, 5959, 5288, 4561, 3776, 2935, 2037, 1082, 70, -997, -2121, -3299, -4532, -5817, -7153, -8539,
  -9974, -11454, -12979, -14547, -16154, -17798, -19477, -21188, -22928, -24693, -26481, -28288, -30111, -31946, -33790, -35639,
  -37488, -39335, -41175, -43005, -44820, -46616, -48389, -50136, -51852, -53533, -55177, -56777, -58332, -59837, -61288, -62683,
  -64018, -65289, -66493, -67628, -68691, -69678, -70589, -71419, -72168, -72834, -73414, -73907, -74312, -74629, -74855, -74991,
  75038, 74992, 74856, 74630, 74313, 73908, 73415, 72835, 72169, 71420, 70590, 69679, 68692, 67629, 66494, 65290,
  64019, 62684, 61289, 59838, 58333, 56778, 55178, 53534, 51853, 50137, 48390, 46617, 44821, 43006, 41176, 39336,
  37489, 35640, 33791, 31947, 30112, 28289, 26482, 24694, 22929, 21189, 19478, 17799, 16155, 14548, 12980, 11455,
  9975, 8540, 7154, 5818, 4533, 3300, 2122, 998, -69, -1081, -2036, -2934, -3775, -4560, -5287, -5958,
  6574, 7134, 7640, 8092, 8492, 8840, 9139, 9389, 9592, 9750, 9863, 9935, 9966, 9959, 9916, 9838,
  9727, 9585, 9416, 9219, 8998, 8755, 8491, 8209, 7910, 7597, 7271, 6935, 6589, 6237, 5879, 5517,
  5153, 4788, 4425, 4063, 3705, 3351, 3004, 2663, 2330, 2006, 1692, 1388, 1095, 814, 545, 288,
  45, -184, -401, -604, -793, -969, -1130, -1279, -1413, -1534, -1643, -1738, -1821, -1892, -1951, -1999,
  2037, 2063, 2080, 2087, 2085, 2075, 2057, 2032, 2001, 1962, 1919, 1870, 1817, 1759, 1698, 1634,
  1567, 1498, 1428, 1356, 1283, 1210, 1137, 1064, 991, 919, 848, 779, 711, 645, 581, 519,
  459, 401, 347, 294, 244, 197, 153, 111, 72, 36, 2, -28, -56, -82, -105, -126,
  -145, -162, -176, -188, -199, -207, -214, -220, -223, -226, -227, -227, -226, -224, -221, -217,
  213, 208, 202, 196, 190, 183, 176, 169, 161, 154, 147, 139, 132, 125, 117, 111,
  104, 97, 91, 85, 79, 73, 68, 63, 58, 53, 49, 45, 41, 38, 35, 31,
  29, 26, 24, 21, 19, 17, 16, 14, 13, 11, 10, 9, 8, 7, 7, 6,
  5, 5, 4, 4, 3, 3, 2, 2, 2, 2, 1, 1, 1, 1, 1, 1,
]);
const STEP1 = [[0, 0, 1, 1, 1, 2, 2, 2, 2, 2, 2, 2, 2, 2], [0, 0, 0, 0, 0, 0, 1, 1, 1, 2, 2, 2, 2, 2]];
const TAB_A = 27 | 64, TAB_B = 30 | 64, TAB_C = 8, TAB_D = 12;
const STEP2 = [[TAB_C, TAB_C, TAB_D], [TAB_A, TAB_A, TAB_A], [TAB_B, TAB_A, TAB_B]];
const STEP3 = [
  [0x44, 0x44, 0x34, 0x34, 0x34, 0x34, 0x34, 0x34, 0x34, 0x34, 0x34, 0x34],
  [0x43, 0x43, 0x43, 0x42, 0x42, 0x42, 0x42, 0x42, 0x42, 0x42, 0x42, 0x31, 0x31, 0x31, 0x31, 0x31, 0x31, 0x31, 0x31, 0x31, 0x31, 0x31, 0x31, 0x20, 0x20, 0x20, 0x20, 0x20, 0x20, 0x20],
  [0x45, 0x45, 0x45, 0x45, 0x34, 0x34, 0x34, 0x34, 0x34, 0x34, 0x34, 0x24, 0x24, 0x24, 0x24, 0x24, 0x24, 0x24, 0x24, 0x24, 0x24, 0x24, 0x24, 0x24, 0x24, 0x24, 0x24, 0x24, 0x24, 0x24],
];
const STEP4 = [
  [0, 1, 2, 17], [0, 1, 2, 3, 4, 5, 6, 17], [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 17], [0, 1, 3, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17],
  [0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 17], [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
];
interface Quant { nlevels: number; grouping: boolean; bits: number }
const QUANT: Quant[] = [[3, 1, 5], [5, 1, 7], [7, 0, 3], [9, 1, 10], [15, 0, 4], [31, 0, 5], [63, 0, 6], [127, 0, 7], [255, 0, 8], [511, 0, 9], [1023, 0, 10], [2047, 0, 11], [4095, 0, 12], [8191, 0, 13], [16383, 0, 14], [32767, 0, 15], [65535, 0, 16]]
  .map(([nlevels, g, bits]) => ({ nlevels, grouping: g === 1, bits }));
const N = /*#__PURE__*/ (() => { const n = new Int32Array(64 * 32); for (let i = 0; i < 64; i++) for (let j = 0; j < 32; j++) n[i * 32 + j] = Math.trunc(256 * Math.cos((16 + i) * ((j << 1) + 1) * 0.0490873852123405)); return n; })();

export interface Mp2Frame { left: Float32Array; right: Float32Array; rate: number; kbps: number; channels: number; bytes: number }

export class Mp2Decoder {
  private readonly V = [new Int32Array(1024), new Int32Array(1024)]; private voffs = 0;
  private win = 0; private inWin = 0; private pos = 0; private buf: Uint8Array = new Uint8Array(0);
  private bits(n: number): number {
    const r = this.win >> (24 - n);
    this.win = (this.win << n) & 0xFFFFFF; this.inWin -= n;
    while (this.inWin < 16) { this.win |= (this.buf[this.pos++] ?? 0) << (16 - this.inWin); this.inWin += 8; }
    return r;
  }
  /** One frame (starting at its sync word) → PCM, or null when the header is not Layer II. */
  decode(frame: Uint8Array): Mp2Frame | null {
    if (frame.length < 4 || frame[0] !== 0xFF || (frame[1] & 0xF6) !== 0xF4) return null;
    this.buf = frame; this.win = frame[2] << 16; this.inWin = 8; this.pos = 3;
    let br = this.bits(4) - 1; if (br < 0 || br > 13) return null;
    let sf = this.bits(2); if (sf === 3) return null;
    if ((frame[1] & 0x08) === 0) { sf += 4; br += 14; }
    const pad = this.bits(1); this.bits(1); const mode = this.bits(2);
    let bound: number;
    if (mode === 1) bound = (this.bits(2) + 1) << 2; else { this.bits(2); bound = mode === 3 ? 0 : 32; }
    this.bits(4); if ((frame[1] & 1) === 0) this.bits(16);
    const bytes = Math.floor(144000 * BITRATES[br] / SAMPLE_RATES[sf]) + pad;
    let tab: number, sblimit: number;
    if (sf & 4) { tab = 2; sblimit = 30; }
    else { tab = STEP2[STEP1[mode === 3 ? 0 : 1][br]][sf]; sblimit = tab & 63; tab >>= 6; }
    if (bound > sblimit) bound = sblimit;
    const alloc: (Quant | null)[][] = [new Array(32).fill(null), new Array(32).fill(null)];
    const read = (sb: number): Quant | null => { const t = STEP3[tab][sb], i = STEP4[t & 15][this.bits(t >> 4)]; return i ? QUANT[i - 1] : null; };
    for (let sb = 0; sb < bound; sb++) for (let ch = 0; ch < 2; ch++) alloc[ch][sb] = read(sb);
    for (let sb = bound; sb < sblimit; sb++) alloc[0][sb] = alloc[1][sb] = read(sb);
    const nch = mode === 3 ? 1 : 2, scfsi = [new Int32Array(32), new Int32Array(32)], scf = [0, 1].map(() => Array.from({ length: 32 }, () => [0, 0, 0]));
    for (let sb = 0; sb < sblimit; sb++) { for (let ch = 0; ch < nch; ch++) if (alloc[ch][sb]) scfsi[ch][sb] = this.bits(2); if (mode === 3) scfsi[1][sb] = scfsi[0][sb]; }
    for (let sb = 0; sb < sblimit; sb++) {
      for (let ch = 0; ch < nch; ch++) if (alloc[ch][sb]) {
        const s = scf[ch][sb];
        switch (scfsi[ch][sb]) {
          case 0: s[0] = this.bits(6); s[1] = this.bits(6); s[2] = this.bits(6); break;
          case 1: s[0] = s[1] = this.bits(6); s[2] = this.bits(6); break;
          case 2: s[0] = s[1] = s[2] = this.bits(6); break;
          case 3: s[0] = this.bits(6); s[1] = s[2] = this.bits(6); break;
        }
      }
      if (mode === 3) scf[1][sb] = scf[0][sb].slice();
    }
    const left = new Float32Array(1152), right = new Float32Array(1152), sample = [new Int32Array(96), new Int32Array(96)], U = new Int32Array(512);
    const samples = (q: Quant | null, sc: number, out: Int32Array, at: number) => {
      if (!q) { out[at] = out[at + 1] = out[at + 2] = 0; return; }
      let s: number;
      if (sc === 63) s = 0; else { const adj = Math.floor(sc / 3); s = (SCF_BASE[sc % 3] + ((1 << adj) >> 1)) >> adj; }
      let adj = q.nlevels;
      if (q.grouping) { let v = this.bits(q.bits); out[at] = v % adj; v = Math.floor(v / adj); out[at + 1] = v % adj; out[at + 2] = Math.floor(v / adj); }
      else for (let i = 0; i < 3; i++) out[at + i] = this.bits(q.bits);
      const scale = Math.floor(65536 / (adj + 1)); adj = ((adj + 1) >> 1) - 1;
      for (let i = 0; i < 3; i++) { const v = (adj - out[at + i]) * scale; out[at + i] = (v * (s >> 12) + ((v * (s & 4095) + 2048) >> 12)) >> 12; }
    };
    let o = 0;
    for (let part = 0; part < 3; part++) for (let gr = 0; gr < 4; gr++) {
      for (let sb = 0; sb < bound; sb++) for (let ch = 0; ch < 2; ch++) samples(alloc[ch][sb], scf[ch][sb][part], sample[ch], sb * 3);
      for (let sb = bound; sb < sblimit; sb++) { samples(alloc[0][sb], scf[0][sb][part], sample[0], sb * 3); for (let i = 0; i < 3; i++) sample[1][sb * 3 + i] = sample[0][sb * 3 + i]; }
      for (let ch = 0; ch < 2; ch++) for (let sb = sblimit; sb < 32; sb++) for (let i = 0; i < 3; i++) sample[ch][sb * 3 + i] = 0;
      for (let idx = 0; idx < 3; idx++) {
        const t = this.voffs = (this.voffs - 64) & 1023;
        for (let ch = 0; ch < 2; ch++) {
          const V = this.V[ch], S = sample[ch];
          for (let i = 0; i < 64; i++) { let sum = 0; for (let j = 0; j < 32; j++) sum += N[i * 32 + j] * S[j * 3 + idx]; V[t + i] = (sum + 8192) >> 14; }
          for (let i = 0; i < 8; i++) for (let j = 0; j < 32; j++) { U[(i << 6) + j] = V[(t + (i << 7) + j) & 1023]; U[(i << 6) + j + 32] = V[(t + (i << 7) + j + 96) & 1023]; }
          for (let i = 0; i < 512; i++) U[i] = (U[i] * D[i] + 32) >> 6;
          const out = ch ? right : left;
          for (let j = 0; j < 32; j++) { let sum = 0; for (let i = 0; i < 16; i++) sum -= U[(i << 5) + j]; sum = (sum + 8) >> 4; out[o + idx * 32 + j] = Math.max(-32768, Math.min(32767, sum)) / 32768; }
        }
      }
      o += 96;
    }
    return { left, right, rate: SAMPLE_RATES[sf], kbps: BITRATES[br], channels: nch, bytes };
  }
}
