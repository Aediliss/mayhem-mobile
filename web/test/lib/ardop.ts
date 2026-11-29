/** Test-only ARDOP modulator, after ardopcf's Modulate.c (leader + SYNC, frame type, 4FSK data) and its encoders. */
import { ARDOP_FS, TONES50, TONES100, typeParity, frameInfo, crc16, rsAppend, stationBytes, pack6 } from '../../src/dsp/ardop/ardop.js';

const AMP = 26000 / 32768;
function tone(out: number[], f: number, n: number, sign: number): void { for (let k = 0; k < n; k++) out.push(sign * AMP * 1.1 * Math.sin(2 * Math.PI * f * k / ARDOP_FS)); }
export function ardopFrame(bytes: number[], leaderMs = 240): Float32Array {
  const out: number[] = [], syms = Math.floor(leaderMs / 20), d = frameInfo(bytes[0])!;
  let sign = syms & 1 ? -1 : 1;
  for (let i = 0; i < syms; i++) {
    const s = i !== syms - 1 ? sign : -sign;
    for (let j = 0; j < 240; j++) { const y = Math.sin(2 * Math.PI * 1475 * j / ARDOP_FS), z = Math.sin(2 * Math.PI * 1525 * j / ARDOP_FS); out.push(s * AMP * 0.55 * (y - z)); }
    sign = -sign;
  }
  for (let j = 0; j < 2; j++) for (let k = 0; k < 5; k++) {
    const sym = k < 4 ? (bytes[j] >> (2 * (3 - k))) & 3 : typeParity(bytes[0]);
    tone(out, TONES50[sym], 240, ((5 * j + k) & 1) === 0 ? 1 : -1);
  }
  const L = d.baud === 50 ? 240 : 120, T = d.baud === 50 ? TONES50 : TONES100;
  for (let m = 2; m < bytes.length; m++) for (let k = 0; k < 4; k++) tone(out, T[(bytes[m] >> (2 * (3 - k))) & 3], L, (k & 1) === 0 ? 1 : -1);
  for (let k = 0; k < 240; k++) out.push(0);
  return Float32Array.from(out);
}
export const control = (type: number, session: number) => [type, type ^ session];
export function conReq(type: number, from: string, to: string): number[] {
  const b = new Uint8Array(16); b.set(stationBytes(from), 0); b.set(stationBytes(to), 6); rsAppend(b, 12, 4);
  return [type, type ^ 0xff, ...b];
}
export function idFrame(call: string, grid: string): number[] {
  const b = new Uint8Array(16); b.set(stationBytes(call), 0); b.set(pack6(grid), 6); rsAppend(b, 12, 4);
  return [0x30, 0x30 ^ 0xff, ...b];
}
export function fskData(type: number, session: number, data: number[]): number[] {
  const d = frameInfo(type)!, b = new Uint8Array(d.data + 3 + d.rs);
  b[0] = Math.min(data.length, d.data); b.set(data.slice(0, d.data), 1);
  const c = crc16(b, d.data + 1); b[d.data + 1] = c >> 8; b[d.data + 2] = (c & 0xff) ^ type;
  rsAppend(b, d.data + 3, d.rs);
  return [type, type ^ session, ...b];
}
