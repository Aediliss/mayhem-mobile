/**
 * FORK: the DM-32 page's working state, without a screen: what was read from the radio, what is being edited, and the
 * steps to a firmware write. Two things are always so. Before a codeplug is written, the one in the radio is saved as a
 * file. Before firmware is written, a backup has been saved, opened again from the disk and matched with the radio.
 */
import { connectCps, openCodeplug, packCodeplug, restored, type Codeplug, type Cps } from './cps.js';
import { identify, WrongFile, type Backup, type Firmware } from './files.js';
import type { Line } from './line.js';
import { Loader, Stopped, type SectorState } from './loader.js';
import { decodePlug, encodePlug } from './plug-io.js';
import { problems, type Plug } from './plug.js';
import { install, ownBackup, planInstall, takeBackup, type Plan } from './tools.js';

export interface DeskHost { cable(): Promise<Line>; save(name: string, data: Uint8Array): void; changed(): void; log(m: string): void; pace?: { answer?: number; pause?: number } }
const stamp = (d = new Date()): string => d.toISOString().slice(0, 16).replace(/[-:]/g, '').replace('T', '-');
const ALL_MODES = ['P25', 'NXDN', 'YSF', 'M17', 'DSTAR', 'AM_RX', 'AUTO_DIGITAL'];
export type Step = 'start' | 'backup' | 'check' | 'write';

export class Dm32Desk {
  /** What is running, or ''. */
  busy = ''; done = 0; error = ''; note = '';
  plug: Plug | null = null; version = ''; fromRadio = false;
  /** The codeplug the edits are made on, and the radio's own as last read. */
  private work: Codeplug | null = null; private now: Codeplug | null = null; private features: string[] = ALL_MODES;
  private halt = false; private line: Line | null = null; private loader: Loader | null = null;
  firmware: Firmware | null = null; maker: Firmware | null = null; plan: Plan | null = null; private own: Backup | null = null; private took = false;
  sectors = new Map<number, SectorState>();
  constructor(private readonly h: DeskHost) {}

  /** Nothing may be closed while this is true. */
  writing = false;
  stop(): void { this.halt = true; }
  private async run(what: string, f: () => Promise<void>): Promise<void> {
    if (this.busy) return; this.busy = what; this.done = 0; this.error = ''; this.note = ''; this.halt = false; this.h.changed();
    try { await f(); } catch (e) { const m = (e as Error)?.message ?? String(e); if (e instanceof Stopped) this.note = 'Stopped. Nothing was changed after that.'; else if ((e as Error)?.name === 'NotFoundError') this.note = 'No cable was picked.'; else { this.error = m; this.h.log(`DM-32: ${m}`); } }
    this.busy = ''; this.writing = false; this.h.changed();
  }
  private at = (d: number): void => { const b = Math.floor(d * 200); if (b !== Math.floor(this.done * 200) || d === 1) { this.done = d; this.h.changed(); } };
  private opts = { progress: (d: number) => this.at(d), stop: () => this.halt };

  // ---- the codeplug
  private async session(f: (c: Cps) => Promise<void>): Promise<void> {
    if (this.loader) await this.quit();
    const l = await this.h.cable(); try { const c = await connectCps(l, this.h.pace); this.version = c.version; this.features = c.firmware === 'open' ? c.features : []; await f(c); } finally { await l.close().catch(() => undefined); }
  }
  private take(c: Codeplug): void { this.now = this.work = c; this.plug = decodePlug(c, this.features); this.fromRadio = true; }
  readRadio(): Promise<void> { return this.run('Reading the radio', () => this.session(async c => { const p = await c.read(this.opts); this.take(p); await c.finish(); this.note = `Read ${this.plug!.channels.length} channels. The radio runs ${c.firmware === 'open' ? 'RadioFoundry' : 'the original firmware'}${c.version ? ` ${c.version}` : ''}.`; })); }
  /** How many bytes the edits would change. */
  changes(): number {
    if (!this.plug || !this.work) return 0; if (problems(this.plug).length) return 1;
    let n: Codeplug; try { n = encodePlug(this.work, this.plug, this.features); } catch { return 1; } const base = (this.now ?? this.work).bytes; return n.bytes.some((x, i) => x !== base[i]) ? 1 : 0;
  }
  writeRadio(): Promise<void> {
    return this.run('Writing the radio', async () => {
      if (!this.plug || !this.work) throw new Error('Read the radio or open a file first.');
      const want = encodePlug(this.work, this.plug, this.features);
      await this.session(async c => {
        if (c.firmware !== want.firmware) throw new WrongFile('The radio runs the other firmware than the one this codeplug is for. Export the channels as CSV, read the radio, and import them there.');
        const now = this.fromRadio && this.now ? this.now : await c.read({ ...this.opts, progress: d => this.at(d * 0.6) }), r = this.fromRadio ? { want, missing: [] as number[] } : restored(want, now);
        this.h.save(`dm32-codeplug-before-${stamp()}.json`, await packCodeplug(now));
        this.writing = true; this.h.changed(); const n = await c.write(r.want, now, { progress: d => this.at(this.fromRadio ? d : 0.6 + 0.4 * d) }); await c.finish(); this.writing = false;
        this.take(r.want); this.note = `${n ? 'Written and read back.' : 'The radio already held this.'}${n && c.firmware === 'original' ? ' Switch the radio off and on.' : ''}${r.missing.length ? ` ${r.missing.length} page${r.missing.length > 1 ? 's' : ''} of the file had no place in this radio and stayed out.` : ''}`;
      });
    });
  }
  saveCodeplug(): Promise<void> { return this.run('Saving', async () => { if (!this.plug || !this.work) return; this.h.save(`dm32-codeplug-${stamp()}.json`, await packCodeplug(encodePlug(this.work, this.plug, this.features))); }); }
  /** A codeplug saved here. With a radio read, it is laid over what the radio holds. */
  openFile(f: Uint8Array): Promise<void> {
    return this.run('Opening', async () => {
      const c = await openCodeplug(f); if (this.now && this.fromRadio) { const r = restored(c, this.now); this.work = r.want; this.plug = decodePlug(this.work, this.features); this.note = `Opened over the radio\u2019s own. WRITE puts it in.${r.missing.length ? ` ${r.missing.length} of its pages have no place in this radio.` : ''}`; return; }
      this.features = c.firmware === 'open' ? ALL_MODES : []; this.work = c; this.now = null; this.fromRadio = false; this.plug = decodePlug(c, this.features); this.note = `Opened ${this.plug.channels.length} channels.`;
    });
  }

  // ---- firmware
  step(): Step { return !this.loader ? 'start' : this.own ? 'write' : this.took ? 'check' : 'backup'; }
  startLoader(): Promise<void> {
    return this.run('Waiting for the radio: switch it on now', async () => {
      await this.quit(); const l = this.line = await this.h.cable(), x = new Loader(l, m => this.h.log(`DM-32: ${m}`));
      try { await x.start({ stop: () => this.halt, loading: () => { this.busy = 'Loading the loader into the radio\u2019s RAM'; this.h.changed(); }, progress: (d, n) => this.at(d / n) }); } catch (e) { await this.quit(); throw e; }
      this.loader = x; this.note = 'The radio is ready. Its screen stays dark while this page holds it.';
    });
  }
  private async quit(): Promise<void> { const l = this.line; this.line = this.loader = null; this.own = null; this.took = false; this.plan = null; this.sectors.clear(); await l?.close().catch(() => undefined); }
  leaveLoader(): Promise<void> { return this.run('Starting the radio', async () => { const x = this.loader; if (x) await x.restart().catch(() => undefined); await this.quit(); this.note = 'The radio started its firmware again.'; }); }
  takeBackup(all: boolean): Promise<void> { return this.run('Reading the whole radio', async () => { if (!this.loader) return; const z = await takeBackup(this.loader, { all, ...this.opts }); this.h.save(`dm32-backup-${stamp()}.zip`, z); this.took = true; this.note = 'Saved. Now pick that file, so this page can check that it is whole and of this radio.'; }); }
  /** The backup, picked again from the disk. An older one of this radio does too. */
  checkBackup(f: Uint8Array): Promise<void> { return this.run('Checking the backup', async () => { if (!this.loader) return; this.own = await ownBackup(this.loader, f); await this.replan(); this.note = 'The backup is whole and of this radio.'; }); }
  private async replan(): Promise<void> { this.plan = this.own && this.firmware ? await planInstall(this.firmware, this.own, this.maker) : null; }
  pickFirmware(f: Uint8Array): Promise<void> { return this.run('Checking the file', async () => { this.firmware = this.plan = null; this.firmware = await identify(f); await this.replan(); }); }
  /** The maker's own firmware file, for the voice codec in it. */
  pickMaker(f: Uint8Array): Promise<void> { return this.run('Checking the file', async () => { const m = await identify(f); if (m.kind !== 'original') throw new WrongFile('This has to be the maker\u2019s own DM-32 firmware file.'); this.maker = m; await this.replan(); if (this.plan?.voice === 'none') { this.maker = null; throw new WrongFile('This file holds no voice codec this page knows. Try another version of the maker\u2019s firmware.'); } }); }
  install(): Promise<void> {
    return this.run('Writing the firmware', async () => {
      if (!this.loader || !this.own) throw new Error('A backup of this radio has to be saved and checked first.'); if (!this.plan) throw new Error('Pick a firmware file first.');
      this.sectors.clear(); this.writing = true; this.h.changed();
      const n = await install(this.loader, this.own, this.plan, { sector: (a, s) => { this.sectors.set(a, s); }, progress: (d, t) => this.at(t ? d / t : 1) }); this.writing = false;
      this.now = null; this.fromRadio = false; await this.quit(); this.note = `Done: ${n} sectors written and read back. The radio is starting ${n ? 'its new firmware' : 'again'}.`;
    });
  }
  async close(): Promise<void> { this.halt = true; if (this.writing) return; const x = this.loader; if (x && !this.busy) await x.restart().catch(() => undefined); await this.quit(); }
}
