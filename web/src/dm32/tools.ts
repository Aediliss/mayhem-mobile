/**
 * FORK: backing up a DM-32 and putting firmware in it, in the order that keeps a radio safe: the whole program memory and
 * both codeplugs are read and saved, the saved file is opened again and has to be this radio's, and only then is anything
 * written: from 0xC000 up, never the bootloader, never the memory that holds the codeplugs and the calibration.
 */
import { crc32 } from './bytes.js';
import { DATA_AREAS, belongsTo, installImage, makeBackup, openBackup, WrongFile, type Backup, type Firmware } from './files.js';
import { APP_START, LoaderError, PROGRAM_SIZE, SECTOR, type Loader, type WriteOpts } from './loader.js';
import { buildSlot, CODECS, findVoice, readSlot, SLOT_AT, type VoiceCodec } from './voice.js';

export interface BackupOpts { /** All 16 MB of the data memory, not only the codeplugs. */ all: boolean; progress?: (done: number) => void; stop?: () => boolean }
export async function takeBackup(l: Loader, o: BackupOpts): Promise<Uint8Array> {
  const areas = DATA_AREAS[o.all ? 'all' : 'codeplug'], total = PROGRAM_SIZE + areas.reduce((n, [a, b]) => n + b - a, 0); let base = 0;
  const step = { stop: o.stop, progress: (d: number) => o.progress?.((base + d) / total) };
  const program = await l.read('program', 0, PROGRAM_SIZE, step), data: [number, Uint8Array][] = []; base = PROGRAM_SIZE;
  for (const [a, b] of areas) { data.push([a, await l.read('data', a, b, step)]); base += b - a; }
  return makeBackup({ at: Date.now(), program, data });
}
const NOT_THIS = 'This backup is of another radio. Take one of the radio on the cable first.';
/** The saved file, opened again and matched with the radio on the cable. */
export async function ownBackup(l: Loader, file: Uint8Array): Promise<Backup> {
  const b = await openBackup(file); if (!await belongsTo(b, (at, n) => l.sums('data', at, n))) throw new WrongFile(NOT_THIS); return b;
}

export interface Plan { /** What goes at 0xC000. */ image: Uint8Array; label: string; /** Where the DMR voice codec comes from. */ voice: 'kept' | 'radio' | 'file' | 'none' | 'not needed' }
/** RadioFoundry's firmware brings no DMR voice codec: the original firmware's own is used, from the radio or from the maker's file. */
export async function planInstall(fw: Firmware, own: Backup, maker: Firmware | null, known: VoiceCodec[] = CODECS): Promise<Plan> {
  if (fw.kind === 'backup' || fw.kind === 'program') return { image: (fw.backup?.program.slice(APP_START) ?? fw.app)!, label: fw.label, voice: 'not needed' };
  if (fw.kind === 'original') return { image: installImage(fw.app!, null), label: fw.label, voice: 'not needed' };
  if (readSlot(own.program.subarray(SLOT_AT))) return { image: installImage(fw.app!, null), label: fw.label, voice: 'kept' };
  for (const [from, b] of [['radio', own.program], ['file', maker?.kind === 'original' ? maker.app : null]] as ['radio' | 'file', Uint8Array | null][]) { const v = b && await findVoice(b, known); if (v) return { image: installImage(fw.app!, buildSlot(v)), label: fw.label, voice: from }; }
  return { image: installImage(fw.app!, null), label: fw.label, voice: 'none' };
}
/** Writes the plan and starts the radio. The radio has to be the one the backup is of, with the bootloader it had then. */
export async function install(l: Loader, own: Backup, plan: Plan, o: WriteOpts = {}): Promise<number> {
  if (!await belongsTo(own, (at, n) => l.sums('data', at, n))) throw new LoaderError(NOT_THIS);
  const boot = await l.sums('program', 0, APP_START / SECTOR); if (boot.some((s, i) => s.crc !== crc32(own.program.subarray(i * SECTOR, (i + 1) * SECTOR)))) throw new LoaderError('The radio\u2019s bootloader is not the one in the backup, so nothing is written. Take a new backup.');
  const { written } = await l.writeProgram(plan.image, APP_START, o); await l.restart(); return written;
}
