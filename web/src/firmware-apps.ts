/**
 * FORK: Firmware tool, the SD card's apps: copies a Mayhem package's APPS files onto the card of a PortaPack that is
 * running that Mayhem, over its serial shell (ppshell.ts), and reads every byte back. No DOM; the screen comes in as hooks.
 *
 * The rules: nothing is written before one yes; the first thing written is a small app under a name of its own, and only
 * when this Mayhem lists it (so it is the version these apps are for) is any other file touched; a file gets its true
 * first bytes last, after the rest was read back right, so an app cut short can never be started; other files are left alone.
 * Mayhem's own `crc32` is not used: up to v2.4.0 each call leaves a file open and memory lost until a restart.
 */
import type { BoardKind, TarEntry } from './firmware.js';
import { PpGone, PpRefused, READ_CHUNK, WRITE_CHUNK, type PpShell } from './ppshell.js';

export interface AppsPlan { files: number; bytes: number; replaced: number; added: number; others: number }
export interface AppsHooks {
  log(m: string): void;
  progress(done: number, total: number, file: number, files: number, name: string): void;
  confirm(p: AppsPlan): Promise<boolean>;
  /** True once the person asked to stop; looked at between files. */
  stopped(): boolean;
}
export interface AppsResult { ok: boolean; title: string; detail: string; copied: number; same: number }

const DIR = '/APPS', PROBE = 'mmcheck';
/** Enough to cover the header version of both kinds of app (.ppma: byte 8, .ppmp: byte 0). All ones there is a version
 *  Mayhem skips, in its menus and in applist. */
export const HEAD = 64;
const blank = new Uint8Array(HEAD).fill(0xff);
const eq = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);
class Stop extends Error {}

/** Does the card hold exactly `want` from `from` on? Ends at the first difference. */
async function holds(sh: PpShell, path: string, want: Uint8Array, from: number, to = want.length, tick?: (n: number) => void): Promise<boolean> {
  await sh.open(path);
  await sh.seek(from);
  let good = true;
  for (let i = from; i < to && good; i += READ_CHUNK) {
    const n = Math.min(READ_CHUNK, to - i);
    good = eq(await sh.read(n), want.subarray(i, i + n));
    tick?.(n);
  }
  await sh.close();
  return good;
}
async function put(sh: PpShell, b: Uint8Array, tick?: (n: number) => void): Promise<void> {
  for (let i = 0; i < b.length; i += WRITE_CHUNK) { const c = b.subarray(i, i + WRITE_CHUNK); await sh.write(c); tick?.(c.length); }
}
/** Writes one app and checks it, twice at most. `at` gets how far along it is, 0 to 2 times the size (written, read back). */
async function writeApp(sh: PpShell, path: string, data: Uint8Array, at: (n: number) => void, log: (m: string) => void): Promise<void> {
  for (let go = 1; go <= 2; go++) {
    let n = 0; const tick = (k: number) => at(n += k);
    await sh.open(path);
    await sh.seek(0);
    await put(sh, blank, tick);
    await sh.ok('fsync', 'Writing to the SD card');   // until then a new file is an empty one on the card
    // Room for all of it first: a seek past the end takes the space, and a full card is then a plain refusal. Found out
    // in the middle of a write, it would leave the rest of that data to be read as typed commands.
    try { await sh.seek(data.length); }
    catch (e) { if (e instanceof PpRefused && /bad seek|disk full/.test(e.reply)) throw new Error(`The SD card is full: no room for ${path.slice(DIR.length + 1)}.`); throw e; }
    await sh.seek(HEAD);
    await put(sh, data.subarray(HEAD), tick);
    await sh.ok('ftruncate', 'Cutting the old file to length');
    await sh.close();
    // a read that went wrong on the cable is not a bad file: look twice before writing again
    if (await sh.size(path) === data.length && (await holds(sh, path, data, HEAD, data.length, tick) || await holds(sh, path, data, HEAD))) {
      await sh.open(path); await sh.seek(0); await sh.write(data.subarray(0, HEAD)); await sh.close();
      if (await holds(sh, path, data, 0, HEAD) || await holds(sh, path, data, 0, HEAD)) { at(2 * data.length); return; }
    }
    log(`SD card: ${path} did not read back the same (write ${go})`);
  }
  throw new Error(`${path.slice(DIR.length + 1)} did not read back the same after two writes. The SD card may be failing.`);
}
/** A name for the test file that no file of the person's has. One that a cut-off copy of ours left is used again: the
 *  test app's very length (or the blank bytes alone), its first bytes still blank. Anything else is not ours to touch. */
async function probePath(sh: PpShell, data: Uint8Array): Promise<string> {
  for (let i = 1; i <= 9; i++) {
    const path = `${DIR}/${PROBE}${i > 1 ? i : ''}.ppma`, size = await sh.size(path);
    if (size === null || ((size === HEAD || size === data.length) && await holds(sh, path, blank, 0))) return path;
  }
  throw new Error(`The APPS folder already has files named ${PROBE}.ppma to ${PROBE}9.ppma.`);
}
/** Which files Mayhem lists. A row is the file's name and the title in its header, and rows of some menus come without a
 *  line end, so each is looked for as that pair: a name alone could be a word of another app's title. */
async function listed(sh: PpShell): Promise<(file: string, data: Uint8Array) => boolean> {
  const flat = (s: string) => s.toLowerCase().replace(/\s+/g, ' '), all = flat(` ${await sh.cmd('applist', 30_000)} `);   // a file keeps the letter case it had
  return (file, data) => {
    const at = /\.ppma$/i.test(file) ? 16 : 4, title = /^[ -~]*/.exec(String.fromCharCode(...data.subarray(at, at + 16)))![0];
    return all.includes(flat(` ${file.replace(/\.\w+$/, '')} ${title}${data[at + title.length] === 0 ? ' ' : ''}`));
  };
}

export async function copyApps(sh: PpShell, pkg: { apps: TarEntry[]; kind: BoardKind; version: string }, h: AppsHooks): Promise<AppsResult> {
  let copied = 0, same = 0, writing = '';
  const no = (title: string, detail: string): AppsResult => ({ ok: false, title, detail, copied, same });
  const files = pkg.apps.map(a => ({ name: a.name.replace(/^APPS\//i, ''), data: a.data }));
  try {
    const odd = files.find(f => !/^[\w-]+\.ppm[ap]$/i.test(f.name) || `fopen ${DIR}/${f.name}`.length > 63 || f.data.length <= HEAD);
    const probe = files.filter(f => /\.ppma$/i.test(f.name)).sort((a, b) => a.data.length - b.data.length)[0];
    if (odd || !probe) return no('Not copied', `${odd ? `This package holds a file the PortaPack cannot take (${odd.name}).` : 'This package has no SD card apps.'} Nothing was written.`);

    await sh.sync();
    const type = (await sh.cmd('getdevtype')).split('\r\n')[0], kind = ({ PORTAPACK: 'one', HPRO: 'pro' } as Record<string, BoardKind>)[type];
    if (kind !== pkg.kind) {
      return no('Not copied', type === 'PORTARF' || kind ? `These apps are for a ${pkg.kind === 'pro' ? 'HackRF Pro' : 'HackRF One'}, and this PortaPack is on a ${kind === 'pro' ? 'HackRF Pro' : kind ? 'HackRF One' : 'PortaRF'}. Nothing was written.`
        : 'This Mayhem does not say which board it runs on, so it is not the version just written. Restart the PortaPack and try again. Nothing was written.');
    }
    let dir: number | null;
    try { dir = await sh.size(DIR); }
    catch (e) { if (e instanceof PpRefused) return no('No SD card', `The PortaPack cannot read its SD card (${e.message}). Put one in, wait for its icon at the top of the screen, and try again. Nothing was written.`); throw e; }
    const there = dir === null ? [] : (await sh.cmd(`ls ${DIR}`, 30_000)).split('\r\n').filter(Boolean).map(n => n.toLowerCase());
    const names = new Set(files.map(f => f.name.toLowerCase())), replaced = there.filter(n => names.has(n)).length;
    const plan: AppsPlan = { files: files.length, bytes: files.reduce((n, f) => n + f.data.length, 0), replaced, added: files.length - replaced, others: there.length - replaced };
    if (!(await h.confirm(plan))) return no('Canceled', 'Nothing was written.');

    if (dir === null) { await sh.ok(`mkdir ${DIR}`, 'Making the APPS folder'); h.log('SD card: made the APPS folder'); }
    const test = await probePath(sh, probe.data);
    writing = test;
    await writeApp(sh, test, probe.data, () => undefined, h.log);
    const fits = (await listed(sh))(test.slice(DIR.length + 1), probe.data);
    await sh.ok(`unlink ${writing}`, 'Removing the test file'); writing = '';
    if (!fits) return no('Not copied', `The Mayhem running on the PortaPack is not ${pkg.version}, the one these apps are for. Restart it so the new firmware starts, then try again. None of your files were changed.`);
    h.log(`SD card: this Mayhem takes the apps of ${pkg.version}`);

    const total = 2 * plan.bytes; let base = 0;
    for (const [i, f] of files.entries()) {
      if (h.stopped()) throw new Stop();
      const path = `${DIR}/${f.name}`, at = (n: number) => h.progress(base + Math.min(n, 2 * f.data.length), total, i + 1, files.length, f.name);
      at(0);
      if (there.includes(f.name.toLowerCase()) && await sh.size(path) === f.data.length && await holds(sh, path, f.data, 0)) same++;
      else { writing = path; await writeApp(sh, path, f.data, at, h.log); writing = ''; copied++; }
      base += 2 * f.data.length;
      h.progress(base, total, i + 1, files.length, f.name);
    }
    const seen = await listed(sh), lost = files.filter(f => !seen(f.name, f.data));
    if (lost.length) return no('Copied, but not all are listed', `Every file reads back right, but Mayhem does not list ${lost.slice(0, 5).map(f => f.name).join(', ')}${lost.length > 5 ? ` and ${lost.length - 5} more` : ''}. Restart the PortaPack and look in its menus.`);
    return { ok: true, copied, same, title: 'SD card apps are up to date', detail: `${copied} copied${same ? `, ${same} already right` : ''}. Every byte was read back, and Mayhem lists all ${files.length}.${plan.others ? ` ${plan.others} other file${plan.others === 1 ? '' : 's'} in APPS left as ${plan.others === 1 ? 'it was' : 'they were'} (one made for another Mayhem shows as outdated in the menus).` : ''}` };
  } catch (e) {
    let left = '';
    if (writing && !(e instanceof PpGone)) {
      // take the unfinished file off the card; if even that fails it stays without its header, which Mayhem skips
      const path = writing;
      left = await sh.sync().then(() => sh.ok(`unlink ${path}`)).then(() => ` ${path.slice(1)} was taken off the card.`, () => '');
    }
    const n = copied + same, some = n || writing ? ` ${n} of ${files.length} apps are on the card and checked.${left} Try again to go on from there.` : ' None of the apps were changed.';
    return e instanceof Stop ? no('Stopped', some.trim()) : no('Copy stopped', `${(e as Error).message}${some}`);
  }
}
