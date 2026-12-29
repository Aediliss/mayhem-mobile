/**
 * FORK: the DMR voice codec an open firmware borrows on a DM-32. RadioFoundry holds no codec: it runs the radio's own, which
 * it looks for in a slot at the end of the program memory. This finds the codec in what was read from the radio, or in the
 * maker's firmware file, by its exact checksum, and lays the slot out as RadioFoundry's c7000.js does (MIT). The codec only
 * moves from the user's radio or file back into the user's radio; none of it is in this app.
 */
import { concat, crc32, find, le32, sha256, u32 } from './bytes.js';

export const SLOT_AT = 0xe8000, SLOT_SIZE = 0x18000;
export interface VoiceCodec { name: string; tag: number; code: { len: number; run: number; sha: string }; tables: { len: number; ram: number; sha: string; head: number }; entries: number[]; moves: number[] }
const T = '10684c33e3cc8238376e455fd96b1c15a863a864420dbbaa4589803c4eb0b0e1', E = [0, 608, 180, 132, 788, 740, 7160], M = [6868, 6872, 11916];
const row = (name: string, tag: number, sha: string, ram: number): VoiceCodec => ({ name, tag, code: { len: 83456, run: 93404, sha }, tables: { len: 12152, ram, sha: T, head: 289887113 }, entries: E, moves: M });
/** Every codec build RadioFoundry has a map for, by the firmware it came in: only checksums, lengths and places. */
export const CODECS: VoiceCodec[] = [
  row('DM32.01.01.049', 49, '355ca9061979eceb2991826da9d39c95b4a9d40466245923d541a6556ceeafd1', 402656936),
  { name: 'DM32.00.01.046HRVocoder', tag: 46, code: { len: 82140, run: 112696, sha: '02743cf4b3d252b8764fe083fb808b00ab42f0f0ab76935e62ca59fd5c5e64fb' }, tables: { len: 12152, ram: 402656840, sha: 'cd5a4d270f555cdbd586bca8de89e4e845789ed7aa2a2bb7414b6c3a270ef803', head: 289887113 }, entries: [0, 608, 180, 132, 788, 740, 7628], moves: [7336, 7340, 12384] },
  row('DM32.01.01.032', 32, 'cc17ee0bf3ee45d16912e44351a3434fc1ebcbc6e22ef3e42463e394624bb164', 402656936),
  row('DM32.01.01.037', 37, '6b1c46cb4bfefbbe9fe5d2d47d43624a4854fa4d52d5db29b75a5c968d68a065', 402656936),
  row('DM32.01.01.046', 46, '9720ec0c923ac32bc909d06a0d4c414c6a1e80c3eaa6e9c5b5df0d0bf5ff5665', 402656936),
  row('DM32.01.L01.048', 48, 'cf275cd01ef8ba09c2873009ac5923dd5d2bc2384f6ceaa8b658b9d46d4478e2', 402656936),
  row('DM32.01.01.049 NRF build', 49, 'cd0820a18df0b53bf011907a02d5b649bfbccf030c3d0432f4e363077d67a2c0', 402656944),
  row('DM32.NRFB.01.050', 50, '8d7f57eb84147dc6fc85d7ca4dd80fe6f2256cfb2cfe5b822bae07088a642db7', 402656960),
];
const SIGN = concat(le32(354751704), le32(1959229133)), MAGIC = 0x43524444, HEAD = 128;
/** Where the codec may run and keep its tables in the DM-32's RAM. */
const RUN_ROOM = 360448 - 276992, TABLES: [number, number] = [402656840, 402669112];

export interface Voice { of: VoiceCodec; code: Uint8Array; tables: Uint8Array }
/** The codec anywhere in a read of the program memory, or in the firmware file's application, or null. */
export async function findVoice(b: Uint8Array, known: VoiceCodec[] = CODECS): Promise<Voice | null> {
  for (let at = find(b, SIGN); at >= 0; at = find(b, SIGN, at + 1)) for (const of of known) {
    const code = b.subarray(at, at + of.code.len);
    if (code.length !== of.code.len || await sha256(code) !== of.code.sha) continue;
    for (let i = 0; i + of.tables.len <= b.length; i += 4) {
      if (crc32(b.subarray(i, i + 64)) !== of.tables.head) continue;
      const tables = b.subarray(i, i + of.tables.len);
      if (await sha256(tables) === of.tables.sha) return { of, code: code.slice(), tables: tables.slice() };
    }
  }
  return null;
}
const up4 = (n: number): number => (n + 3) & ~3;
/** The slot: what it holds, the code, its tables, and the places in the code that name an address, which move with it. */
export function buildSlot(v: Voice): Uint8Array {
  const { of, code, tables } = v, tab = HEAD + up4(code.length), rel = tab + up4(tables.length), rels = concat(...of.moves.map(le32));
  if (code.length > RUN_ROOM || of.tables.ram < TABLES[0] || of.tables.ram + tables.length > TABLES[1] || rel + rels.length > SLOT_SIZE) throw new Error('This voice codec does not fit the DM-32\u2019s open firmware.');
  const out = new Uint8Array(rel + rels.length).fill(0xff); out.fill(0, 0, HEAD);
  const w = [MAGIC, 2, HEAD, code.length, of.code.run, tab, tables.length, of.tables.ram, ...of.entries, of.tag, crc32(rels, crc32(tables, crc32(code))), rel, of.moves.length];
  w.forEach((x, i) => out.set(le32(x), 4 * i)); out.set(code, HEAD); out.set(tables, tab); out.set(rels, rel);
  return out;
}
/** A slot as the radio holds it, checked as the firmware checks it: its codec's version and its length, or null. */
export function readSlot(s: Uint8Array): { tag: number; length: number } | null {
  if (s.length < HEAD) return null;
  const w = (i: number) => u32(s, 4 * i), [co, cl, , to, tl] = [w(2), w(3), w(4), w(5), w(6)], ro = w(17), rn = w(18), end = Math.max(to + tl, ro + 4 * rn);
  if (w(0) !== MAGIC || w(1) !== 2 || co < HEAD || !cl || co + cl > s.length || end > s.length || rn > 64) return null;
  const crc = crc32(s.subarray(ro, ro + 4 * rn), crc32(s.subarray(to, to + tl), crc32(s.subarray(co, co + cl))));
  return crc === w(16) && find(s.subarray(co, co + 8), SIGN) === 0 ? { tag: w(15), length: end } : null;
}
