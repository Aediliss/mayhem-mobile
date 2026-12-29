/** System Fusion frames for the tests: the FICH, data units and whole 480-symbol frames, as levels (±1, ±3). */
import { convEncode, crc16Msb, golay24Encode, YSF_G, YSF_K } from '../../src/dsp/hamid/fec.js';
import { YSF_SYNC, ysfWhitening } from '../../src/dsp/hamid/ysf.js';

const LEVEL = [1, 3, -1, -3], WHITE = ysfWhitening(160);
/** Coded and interleaved: bits (tail included) → dibits as sent, [cols] columns of 20 rows. */
function send(bits: number[], cols: number): number[] {
  const c = convEncode(bits, YSF_K, YSF_G), n = c.length >> 1, out = new Array(n);
  for (let i = 0; i < n; i++) out[(i % cols) * 20 + Math.floor(i / cols)] = c[2 * i] * 2 + c[2 * i + 1];
  return out;
}
const bitsOf = (b: ArrayLike<number>) => Array.from({ length: b.length * 8 }, (_, i) => (b[i >> 3] >> (7 - (i & 7))) & 1);
const withCrc = (b: ArrayLike<number>) => { const c = crc16Msb(Uint8Array.from(Array.from(b)), b.length); return [...Array.from(b), c >> 8, c & 255]; };
export interface Fich { fi: number; bn?: number; bt?: number; fn?: number; ft?: number; dt?: number; sc?: number }
export function fichDibits(f: Fich): number[] {
  const w = ((f.fi << 30) | (2 << 28) | ((f.bn ?? 0) << 24) | ((f.bt ?? 0) << 22) | ((f.fn ?? 0) << 19) | ((f.ft ?? 0) << 16) | ((f.dt ?? 0) << 8) | (f.sc ?? 0)) >>> 0;
  const o = withCrc([w >>> 24, (w >>> 16) & 255, (w >>> 8) & 255, w & 255]), bits: number[] = [];
  for (let i = 0; i < 4; i++) { const at = 12 * i, v = bitsOf(o).slice(at, at + 12).reduce((a, b) => a * 2 + b, 0), g = golay24Encode(v); for (let k = 23; k >= 0; k--) bits.push((g >> k) & 1); }
  return send([...bits, 0, 0, 0, 0], 5);
}
/** A data unit of 20 or 10 octets. */
export function unitDibits(u: ArrayLike<number>): number[] {
  const w = Uint8Array.from(Array.from(u)); for (let i = 0; i < w.length * 8; i++) if (WHITE[i]) w[i >> 3] ^= 0x80 >> (i & 7);
  return send([...bitsOf(withCrc(w)), 0, 0, 0, 0], u.length === 20 ? 9 : 5);
}
/** A header, a terminator or a data full rate frame: its two units of 20 octets. */
export function ysfFrame(f: Fich, a: ArrayLike<number>, b: ArrayLike<number>): number[] {
  const x = unitDibits(a), y = unitDibits(b), p: number[] = [];
  for (let j = 0; j < 5; j++) p.push(...x.slice(36 * j, 36 * j + 36), ...y.slice(36 * j, 36 * j + 36));
  return [...Array.from(YSF_SYNC), ...[...fichDibits(f), ...p].map(d => LEVEL[d])];
}
const text = (s: string, n: number) => Array.from(s.padEnd(n).slice(0, n), c => c.charCodeAt(0));
/** A node's message as it sends it: a header, then data full rate frames in blocks of up to 260 octets, then a terminator. */
export function ysfMessage(m: number[], dgid = 0): number[][] {
  const csd = text('ALL', 10).concat(text('N0NODE', 10)), blank = text('', 20), bt = m.length > 260 ? 1 + Math.floor((m.length - 260) / 259) : 0, out = [ysfFrame({ fi: 0, sc: dgid }, csd, csd)];
  for (let bn = 0, at = 0; bn <= bt; bn++) {
    // a block after the first starts with an octet that holds nothing
    const d = bn ? [0, ...m.slice(at, at + 259)] : m.slice(0, 260); at += bn ? 259 : 260;
    const ft = Math.max(1, 1 + Math.ceil((d.length - 20) / 40)), o = [...d, ...new Array(300).fill(0)], h = { fi: 1, dt: 1, bn, bt, ft, sc: dgid };
    out.push(ysfFrame({ ...h, fn: 0 }, csd, csd), ysfFrame({ ...h, fn: 1 }, blank, o.slice(0, 20)));
    for (let fn = 2; fn <= ft; fn++) out.push(ysfFrame({ ...h, fn }, o.slice(40 * fn - 60, 40 * fn - 40), o.slice(40 * fn - 40, 40 * fn - 20)));
  }
  return [...out, ysfFrame({ fi: 2, sc: dgid }, csd, csd)];
}
/** Closes a WIRES-X message: the end mark and the sum of all before it. */
export const wxEnd = (m: number[]) => { const o = [...m, 3]; return [...o, o.reduce((a, x) => a + x, 0) & 255]; };
/** A page of a node's room list: the rooms given, in a page of twenty places. */
export function wxRooms(rooms: { id: string; name: string; count: number }[], total: number, search = false): number[] {
  const m = [9, 0x5d, 0x46, 0x5f, 0x26, ...text(search ? '02' : '21', 2), ...text('54321', 5), ...text('N0NODE-ND', 10), ...text(search ? '120' : '020', 3), ...text(String(total).padStart(3, '0'), 3), 13];
  for (let j = 0; j < 20; j++) { const r = rooms[j]; m.push(...text(r ? `${search ? 1 : 5}${r.id}${r.name.padEnd(16).slice(0, 16)}${String(r.count).padStart(3, '0')}` : '', 49), 13); }
  return wxEnd(m);
}
/** A node's own information (51), or what it is connected to (41), in room [room] or in none. */
export function wxStatus(info: boolean, state: string, room = '', id = '', model = 0x26): number[] {
  const m = [5, 0x5d, info ? 0x51 : 0x41, 0x5f, model, ...text('54321', 5), ...text('N0NODE-ND', 10), ...text('TEST NODE', 14), 0x31, ...text(state, 1), ...text(id, 5), ...text(room, 16), ...text(room ? '012' : '000', 3)];
  while (m.length < (info ? 127 : 89)) m.push(32);
  return wxEnd(m);
}
