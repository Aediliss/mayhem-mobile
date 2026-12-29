/**
 * FORK: the files of the DM-32 tools: which firmware is for this radio, and the backup file a flash asks for first. A file
 * is taken only when it says it is a DM-32's: the maker's "BFUV32-V2" header, the board name RadioFoundry builds into its
 * image, or the bootloader's name in a read of the whole program memory. No DOM.
 */
import { makeZip } from '../firmware.js';
import { ascii, concat, crc32, find, sha256, text } from './bytes.js';
import { APP_START, DATA_SIZE, PROGRAM_SIZE, SECTOR } from './loader.js';
import { SLOT_AT } from './voice.js';

export class WrongFile extends Error { constructor(m: string) { super(m); this.name = 'WrongFile'; } }
export const MODEL = 'DM-32UV', MAKER = 'BFUV32-V2';
/** Other radios whose images look alike; a file that names one is said to be for that radio. */
const OTHERS = ['DB25-D', 'DM-1801 Pro', 'DM-36', 'DM-1701', 'MD-9600', 'MD-UV380', 'MD-UV390', 'MD-380', 'RT-950', 'RT-10'];
/** What a backup reads of the data memory. `codeplug`: the original firmware's pages (channels, settings and the factory
 *  calibration), then what RadioFoundry keeps. `all`: the whole chip, with the contact database and recordings too. */
export const DATA_AREAS: Record<'codeplug' | 'all', [number, number][]> = { codeplug: [[0, 0xc9000], [0x700000, 0x7af000]], all: [[0, DATA_SIZE]] };

export type FileKind = 'original' | 'open' | 'program' | 'backup';
export interface Firmware { kind: FileKind; label: string; /** What goes at 0xC000. */ app?: Uint8Array; backup?: Backup }

const isZip = (b: Uint8Array): boolean => b.length > 22 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 3 && b[3] === 4;
/** A ZIP's files, stored or deflated, each checked against its CRC. */
export async function readZip(z: Uint8Array): Promise<Map<string, Uint8Array>> {
  const v = new DataView(z.buffer, z.byteOffset, z.length), out = new Map<string, Uint8Array>(); let e = z.length - 22;
  while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new WrongFile('This ZIP file is damaged.');
  let c = v.getUint32(e + 16, true), room = 64 << 20;
  try {
    for (let i = 0, n = v.getUint16(e + 10, true); i < n; i++) {
      if (v.getUint32(c, true) !== 0x02014b50) throw new Error();
      const how = v.getUint16(c + 10, true), crc = v.getUint32(c + 16, true), packed = v.getUint32(c + 20, true), size = v.getUint32(c + 24, true), nl = v.getUint16(c + 28, true), lh = v.getUint32(c + 42, true);
      const name = new TextDecoder().decode(z.subarray(c + 46, c + 46 + nl)); c += 46 + nl + v.getUint16(c + 30, true) + v.getUint16(c + 32, true);
      if (name.endsWith('/') || (how !== 0 && how !== 8)) continue;
      if ((room -= size) < 0) throw new WrongFile('This ZIP file is too big to be a DM-32\u2019s.');
      const at = lh + 30 + v.getUint16(lh + 26, true) + v.getUint16(lh + 28, true), raw = z.subarray(at, at + packed);
      const d = how ? new Uint8Array(await new Response(new Blob([raw as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer()) : raw;
      if (d.length !== size || crc32(d) !== crc) throw new Error();
      out.set(name, d);
    }
  } catch (x) { throw x instanceof WrongFile ? x : new WrongFile('This ZIP file is damaged.'); }
  return out;
}

const names = (b: Uint8Array, n: string): boolean => find(b, concat(Uint8Array.of(0), ascii(n), Uint8Array.of(0))) >= 0;
/** A read of the whole program memory whose bootloader is the DM-32's, with firmware behind it. */
const isProgram = (b: Uint8Array): boolean => b.length === PROGRAM_SIZE && find(b.subarray(0, APP_START), ascii(MAKER)) >= 0;

/** What a file is, or why it can't go into a DM-32. */
export async function identify(b: Uint8Array): Promise<Firmware> {
  if (isZip(b)) {
    const files = await readZip(b);
    if (files.has(META)) { const backup = await openBackup(b); return { kind: 'backup', label: `Backup of ${new Date(backup.at).toLocaleString()}`, app: backup.program.slice(APP_START), backup }; }
    const good: Firmware[] = []; let why: WrongFile | null = null;
    for (const [n, d] of files) if (/\.(bin|img)$/i.test(n)) { try { good.push({ ...await identify(d), label: n.split('/').pop()! }); } catch (e) { why = e as WrongFile; } }
    if (good.length === 1) return good[0];
    throw good.length ? new WrongFile('This ZIP holds more than one DM-32 firmware. Unpack it and pick the one you want.') : why ?? new WrongFile('This ZIP holds no firmware.');
  }
  if (b.length < 0x10000) throw new WrongFile('This file is too small to be a firmware.');
  if (text(b, 0, 3) === 'BFU' || /^BF\d/.test(text(b, 0, 5))) {
    const model = text(b, 0, 16);
    if (model !== MAKER || text(b, 0xfd, 3) !== 'END') throw new WrongFile(model === MAKER ? 'This DM-32 firmware file is damaged.' : `This firmware is for another radio (${model}).`);
    return { kind: 'original', label: 'the original firmware', app: fits(b.slice(256), PROGRAM_SIZE - APP_START) };
  }
  if (b.length === PROGRAM_SIZE) {
    if (!isProgram(b)) throw new WrongFile('This is a memory read of another radio, or not a firmware.');
    return { kind: 'program', label: 'a read of the whole program memory', app: b.slice(APP_START) };
  }
  if (find(b, ascii('RadioFoundry')) < 0) throw new WrongFile('This is not a firmware this page knows. It takes the maker\u2019s DM-32 files, RadioFoundry images and its own backups.');
  const other = OTHERS.find(n => names(b, n));
  if (other) throw new WrongFile(`This firmware is for another radio (${other}).`);
  if (!names(b, MODEL)) throw new WrongFile('This firmware does not name the DM-32, so it is not written.');
  return { kind: 'open', label: 'RadioFoundry', app: fits(b.slice(), PROGRAM_SIZE - APP_START) };
}
function fits(app: Uint8Array, room: number): Uint8Array {
  if (app.length > room) throw new WrongFile('This firmware is too big for a DM-32.');
  if (app.subarray(0, 16).every(x => x === 0xff || x === 0)) throw new WrongFile('This file has no firmware at its start.');
  return app;
}

/** What to write at 0xC000, in whole sectors: the image alone, or with `slot` the image, blank memory, then the codec. */
export function installImage(app: Uint8Array, slot: Uint8Array | null): Uint8Array {
  const room = SLOT_AT - APP_START;
  if (slot && app.length > room) throw new WrongFile('This firmware is too big to leave room for the radio\u2019s voice codec.');
  const out = new Uint8Array(slot ? PROGRAM_SIZE - APP_START : Math.ceil(app.length / SECTOR) * SECTOR).fill(0xff); out.set(app);
  if (slot) out.set(slot, room);
  return out;
}

// ---- the backup file: a ZIP of the memories as read, with their checksums
export interface Backup { at: number; program: Uint8Array; data: [number, Uint8Array][] }
const META = 'dm32-backup.json', PROGRAM = 'program-memory.bin', dataName = (at: number): string => `data-memory-${at.toString(16).padStart(6, '0')}.bin`;
export async function makeBackup(b: Backup): Promise<Uint8Array> {
  const files = [{ name: PROGRAM, data: b.program }, ...b.data.map(([a, d]) => ({ name: dataName(a), data: d }))];
  const parts = await Promise.all(files.map(async f => ({ name: f.name, sha256: await sha256(f.data) })));
  const meta = { format: 'dm32-backup/1', radio: MODEL, taken: new Date(b.at).toISOString(), parts: parts.map((p, i) => ({ ...p, memory: i ? 'data' : 'program', start: i ? b.data[i - 1][0] : 0 })) };
  return makeZip([...files, { name: META, data: new TextEncoder().encode(JSON.stringify(meta, null, 2)) }]);
}
export async function openBackup(z: Uint8Array): Promise<Backup> {
  let files: Map<string, Uint8Array>;
  try { files = await readZip(z); } catch { throw new WrongFile('This backup file is damaged.'); }
  let m: { format?: string; radio?: string; taken?: string; parts?: { name: string; sha256: string; memory: string; start: number }[] };
  try { m = JSON.parse(new TextDecoder().decode(files.get(META))); } catch { throw new WrongFile('This is not a DM-32 backup made here.'); }
  if (m.format !== 'dm32-backup/1' || m.radio !== MODEL || !Array.isArray(m.parts)) throw new WrongFile('This is not a DM-32 backup made here.');
  let program: Uint8Array | null = null; const data: [number, Uint8Array][] = [];
  for (const p of m.parts) {
    const d = files.get(p.name);
    if (!d || await sha256(d) !== p.sha256) throw new WrongFile('This backup file is damaged.');
    if (p.memory === 'program') program = d; else if (Number.isInteger(p.start) && p.start >= 0 && p.start + d.length <= DATA_SIZE) data.push([p.start, d]);
  }
  if (!program || !isProgram(program)) throw new WrongFile('This backup does not hold a DM-32\u2019s program memory.');
  return { at: Date.parse(m.taken ?? '') || 0, program, data };
}
/** Where the factory calibration is: the page of the original firmware's area that is numbered 2. It is unlike any other radio's. */
export function calibrationAt(area: Uint8Array): number { for (let a = 0x1000; a + SECTOR <= Math.min(area.length, 0xc9000); a += SECTOR) if (area[a + 0xfff] === 2) return a; return -1; }
/** Whether a backup was taken from the radio that answers now, by the calibration only that radio has. */
export async function belongsTo(b: Backup, sums: (at: number, n: number) => Promise<{ crc: number }[]>): Promise<boolean> {
  const area = b.data.find(([a]) => a === 0)?.[1], at = area ? calibrationAt(area) : -1;
  return at > 0 && (await sums(at, 1))[0].crc === crc32(area!.subarray(at, at + SECTOR));
}
