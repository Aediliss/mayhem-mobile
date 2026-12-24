/**
 * IQ capture to the browser's origin-private file system (OPFS): signed-int8 I/Q as `.c8` (the HackRF's native
 * hackrf_transfer format) plus a Mayhem-style `.txt` sidecar. Writes use a synchronous access handle, which
 * exists only inside workers — exactly where the IQ already is.
 */
import type { Emit, IqProcessor } from './core.js';

interface SyncHandle { write(b: BufferSource): number; flush(): void; close(): void; }
interface FileHandleWithSync extends FileSystemFileHandle { createSyncAccessHandle(): Promise<SyncHandle>; }

export class IqRecorder implements IqProcessor {
  private handle: SyncHandle | null = null;
  private name = '';
  private bytes = 0;
  private lastReport = 0;

  constructor(private readonly emit: Emit) {}
  reset(): void {}
  get recording(): boolean { return this.handle !== null; }

  private static async dir(): Promise<FileSystemDirectoryHandle> {
    const root = await navigator.storage.getDirectory();
    return root.getDirectoryHandle('captures', { create: true });
  }

  // FORK: starts and stops take turns, so a STOP pressed while the file is still being made stops it; a retune or a new
  // rate ends the file, whose name and sidecar say what it was, and a new one starts once the radio has settled; a
  // failed write says so instead of leaving REC lit over nothing; samples that never arrived are counted in the sidecar
  private turn: Promise<unknown> = Promise.resolve();
  private at = { freq: 0, rate: 0 };
  private lost = 0;
  private lastBase = '';
  private again: ReturnType<typeof setTimeout> | null = null;
  private queue<T>(f: () => Promise<T>): Promise<T> { const p = this.turn.then(f); this.turn = p.catch(() => undefined); return p; }
  private noAgain(): void { if (this.again !== null) clearTimeout(this.again); this.again = null; }

  start(freqHz: number, rate: number): Promise<void> {
    this.noAgain();
    return this.queue(async () => {
      try { await this.begin(freqHz, rate); }
      catch (e) { this.emit({ type: 'capture', recording: false, name: '', bytes: 0, error: `could not start recording: ${(e as Error).message}` }); throw e; }
    });
  }
  stop(): Promise<void> {
    const waiting = this.again !== null; this.noAgain();
    return this.queue(async () => {
      if (this.handle) await this.end();
      else if (waiting) this.emit({ type: 'capture', recording: false, name: this.name, bytes: this.bytes });
    });
  }
  /** The radio is moving to `freqHz` at `rate`. */
  moved(freqHz: number, rate: number): void {
    if (freqHz === this.at.freq && rate === this.at.rate && this.handle) return;
    if (!this.handle && this.again === null) return;
    if (this.handle) {
      const h = this.shut();
      this.emit({ type: 'capture', recording: true, name: '', bytes: 0 });
      void this.queue(() => this.finish(h));
    }
    this.noAgain();
    this.again = setTimeout(() => { this.again = null; void this.start(freqHz, rate).catch(() => undefined); }, 800);
  }
  /** `lost` samples never arrived. */
  gap(lost: number): void { if (this.handle) this.lost += Math.max(0, Math.round(lost)); }

  private async begin(freqHz: number, rate: number): Promise<void> {
    if (this.handle) await this.end();
    const dir = await IqRecorder.dir();
    const t = new Date();
    const ts = `${t.getFullYear()}${String(t.getMonth() + 1).padStart(2, '0')}${String(t.getDate()).padStart(2, '0')}_${String(t.getHours()).padStart(2, '0')}${String(t.getMinutes()).padStart(2, '0')}${String(t.getSeconds()).padStart(2, '0')}`;
    let base = `${ts}_${(freqHz / 1e6).toFixed(3)}MHz_${Math.round(rate / 1000)}k`;
    if (base === this.lastBase) base += '_2';   // FORK: back on the same frequency within the second: not over the first
    this.lastBase = base;
    const txt = await dir.getFileHandle(`${base}.txt`, { create: true });
    const w = await txt.createWritable();
    await w.write(`sample_rate=${rate}\ncenter_frequency=${freqHz}\nformat=c8 (signed int8 I,Q)\n`);
    await w.close();
    const fh = await dir.getFileHandle(`${base}.c8`, { create: true }) as FileHandleWithSync;
    this.handle = await fh.createSyncAccessHandle();
    this.name = `${base}.c8`;
    this.bytes = 0; this.lost = 0; this.at = { freq: freqHz, rate };
    this.emit({ type: 'capture', recording: true, name: this.name, bytes: 0 });
    this.emit({ type: 'log', line: `capture: recording ${this.name}` });
  }

  /** Close the file at once: nothing more is written to it. */
  private shut(): { name: string; bytes: number; lost: number; freq: number; rate: number } {
    const h = this.handle; this.handle = null;
    try { h?.flush(); h?.close(); } catch { /* ignore */ }
    return { name: this.name, bytes: this.bytes, lost: this.lost, ...this.at };
  }
  private async finish(f: { name: string; bytes: number; lost: number; freq: number; rate: number }): Promise<void> {
    if (f.lost) {
      try {
        const w = await (await (await IqRecorder.dir()).getFileHandle(f.name.replace(/\.c8$/, '.txt'), { create: true })).createWritable();
        await w.write(`sample_rate=${f.rate}\ncenter_frequency=${f.freq}\nformat=c8 (signed int8 I,Q)\nlost_samples=${f.lost}\n`);
        await w.close();
      } catch { /* the storage is full: the log line below still says it */ }
    }
    this.emit({ type: 'log', line: `capture: stopped ${f.name} (${(f.bytes / 1e6).toFixed(1)} MB)${f.lost ? ` · ${f.lost.toLocaleString('en-US')} samples never arrived from the radio, so it has gaps` : ''}` });
    await this.list();
  }
  private async end(error?: string): Promise<void> {
    const f = this.shut();
    this.emit({ type: 'capture', recording: false, name: f.name, bytes: f.bytes, ...(error ? { error } : {}) });
    await this.finish(f);
  }

  onIq(iq: Int8Array): void {
    const h = this.handle;
    if (!h) return;
    try {
      const wrote = h.write(iq);
      this.bytes += wrote;
      if (wrote < iq.length) throw new Error('the browser has no more room');   // FORK
      const now = performance.now();
      if (now - this.lastReport > 500) { this.lastReport = now; this.emit({ type: 'capture', recording: true, name: this.name, bytes: this.bytes }); }
    } catch (e) {
      this.emit({ type: 'log', line: `capture write failed: ${(e as Error).message}` });
      void this.end(`recording stopped: ${(e as Error).message}`).catch(() => undefined);   // FORK
    }
  }

  async list(): Promise<void> {
    const dir = await IqRecorder.dir();
    const files: { name: string; size: number }[] = [];
    const entries = (dir as unknown as { entries(): AsyncIterable<[string, FileSystemHandle]> }).entries();
    for await (const [name, handle] of entries) {
      if (handle.kind === 'file' && name.endsWith('.c8')) files.push({ name, size: (await (handle as FileSystemFileHandle).getFile()).size });
    }
    files.sort((a, b) => b.name.localeCompare(a.name));
    this.emit({ type: 'captures', files });
  }

  async get(name: string): Promise<void> {
    const dir = await IqRecorder.dir();
    const f = await (await dir.getFileHandle(name)).getFile();
    let txt = '';
    try { txt = await (await (await dir.getFileHandle(name.replace(/\.c8$/, '.txt'))).getFile()).text(); } catch { /* optional */ }
    this.emit({ type: 'captureFile', name, file: f, sidecar: txt });
  }

  async remove(name: string): Promise<void> {
    const dir = await IqRecorder.dir();
    await dir.removeEntry(name).catch(() => undefined);
    await dir.removeEntry(name.replace(/\.c8$/, '.txt')).catch(() => undefined);
    await this.list();
  }
}
