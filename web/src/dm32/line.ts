/**
 * FORK: the DM-32's programming cable over Web Serial. The radio has no USB of its own: the cable is a USB-to-serial
 * adapter on its two-pin jack, 115200 baud. A radio that is switched off and on with the cable in gives the port a run of
 * breaks and framing errors, each of which ends the browser's reader, so the reading starts again until the port is gone.
 */
import type { SerialLike } from '../multi/espsdr.js';
import { concat, sleep } from './bytes.js';

/** Bytes to and from the radio: what came in waits in `buf`. */
export interface Line { readonly buf: Uint8Array; readonly lost: boolean; clear(): void; take(n: number): Uint8Array; write(b: Uint8Array): Promise<void>; close(): Promise<void> }

export class CableGone extends Error { constructor(m = 'The programming cable was unplugged.') { super(m); this.name = 'CableGone'; } }
const SOFT = new Set(['FramingError', 'ParityError', 'BreakError', 'BufferOverrunError']);
const BAUD = 115200;
const late = Symbol('late');
async function within<T>(p: Promise<T>, ms: number): Promise<T | typeof late> {
  let t: ReturnType<typeof setTimeout> | undefined;
  p.catch(() => undefined);
  try { return await Promise.race([p, new Promise<typeof late>(r => { t = setTimeout(() => r(late), ms); })]); } finally { clearTimeout(t); }
}

export class SerialLine implements Line {
  buf: Uint8Array = new Uint8Array(0); lost = false;
  private closing = false; private stuck = false; private reader: ReadableStreamDefaultReader<Uint8Array> | null = null; private pump: Promise<void> = Promise.resolve();
  private out = 0;
  private constructor(private readonly port: SerialLike) {}
  static async open(port: SerialLike): Promise<SerialLine> {
    if (await within(port.open({ baudRate: BAUD, bufferSize: 65536 }), 10_000) === late) throw new CableGone('The cable did not open. Unplug it from the computer, plug it in again and try once more.');
    const l = new SerialLine(port); l.pump = l.run(); return l;
  }
  private async run(): Promise<void> {
    let bad = 0;
    while (!this.closing && this.port.readable) {
      const r = this.reader = this.port.readable.getReader();
      try { for (;;) { const { value, done } = await r.read(); if (done) break; if (value?.length) { bad = 0; this.buf = concat(this.buf, value); } } if (!this.closing) break; }
      catch (e) { if (!SOFT.has((e as Error)?.name)) break; if (++bad > 20) await sleep(20); }
      finally { r.releaseLock(); }
    }
    if (!this.closing) this.lost = true;
  }
  clear(): void { this.buf = new Uint8Array(0); }
  take(n: number): Uint8Array { const b = this.buf.slice(0, n); this.buf = this.buf.slice(n); return b; }
  async write(b: Uint8Array): Promise<void> {
    if (this.lost || !this.port.writable) throw new CableGone();
    if (this.stuck) throw new CableGone('The cable stopped taking data. Unplug it from the computer and plug it in again.');
    const w = this.port.writable.getWriter(), ms = b.length * 10_000 / BAUD;
    this.out = Math.max(this.out, Date.now()) + ms;
    try { if (await within(w.write(b), 5000 + ms) === late) { this.stuck = true; void w.abort().catch(() => undefined); throw new CableGone('The cable stopped taking data. Unplug it from the computer and plug it in again.'); } }
    finally { try { w.releaseLock(); } catch { /* aborted */ } }
  }
  /** What was written leaves first: some adapters hang for good when their port closes with data on its way out. */
  async close(): Promise<void> {
    this.closing = true;
    if (!this.stuck) await sleep(Math.min(3000, Math.max(0, this.out + 150 - Date.now())));
    await within(this.reader?.cancel() ?? Promise.resolve(), 1000).catch(() => undefined);
    await within(this.pump, 2000);
    await within(this.port.close(), 2000).catch(() => undefined);
  }
}

interface SerialHost { requestPort(o?: unknown): Promise<SerialLike> }
export const hasSerial = (): boolean => typeof navigator !== 'undefined' && 'serial' in navigator;
/** Asks which port the cable is, from a tap. Any adapter works, so nothing is filtered out. */
export async function openCable(nav: Navigator = navigator): Promise<Line> {
  const s = (nav as unknown as { serial?: SerialHost }).serial;
  if (!s) throw new Error('This browser has no Web Serial. Use Chrome or Edge on a computer.');
  return SerialLine.open(await s.requestPort());
}
