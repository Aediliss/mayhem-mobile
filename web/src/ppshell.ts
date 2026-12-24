/**
 * FORK: a two-way line to a PortaPack running Mayhem: its USB serial shell, one command and one answer at a time, over
 * Web Serial or WebUSB. No DOM. Written from the firmware's own sources (GPL, see credits.ts): os/various/shell.c,
 * usb_serial_shell_filesystem.cpp, usb_serial_host_to_device.cpp.
 *
 * What the shell does, and this file leans on: it echoes the line, prints the answer, then "ch> ". A line holds 63
 * characters. It keeps its state when the page goes away, so a page closed in the middle of `fwb` leaves it waiting for
 * the rest of the data, and a file left open stays open: see sync().
 */
import type { SerialLike } from './multi/espsdr.js';

export const PP_VID = 0x1d50, PP_PID = 0x6018;
/** The most sent at once, and so the most one `fwb` carries: one USB packet. More in one go froze Mayhem v2.4.0 on a real PortaPack
 *  until it was restarted (a 1024 byte `fwb`; a typed line over 64 bytes likely does too). Each packet waits for the shell's answer to the last. */
export const WRITE_CHUNK = 64;
/** The most file data a shell may still wait for: what this page's first version asked for at once. */
const WAITING = 1024;
export const READ_CHUNK = 4096;
const MAX_LINE = 63;

export class PpGone extends Error { constructor(m = 'The PortaPack was unplugged or restarted.') { super(m); this.name = 'PpGone'; } }
export class PpSilent extends Error { constructor(what: string) { super(`The PortaPack stopped answering (${what}).`); this.name = 'PpSilent'; } }
/** The shell answered, and the answer was a refusal; `reply` holds its words. */
export class PpRefused extends Error {
  constructor(what: string, readonly reply: string) { super(`${what}: ${reply.replace(/^Error calling delete_file: -?\d+ /, '') || 'no reason given'}`); this.name = 'PpRefused'; }
}

/** Bytes to and from the PortaPack. `read` waits up to `ms` for some, and gives null when none came. */
export interface PpLink { write(b: Uint8Array): Promise<void>; read(ms: number): Promise<Uint8Array | null>; close(): Promise<void> }

/** What arrived, for a reader that waits with a time limit. */
class Inbox {
  private q: Uint8Array[] = []; private wake: (() => void) | null = null; private gone = false;
  push(b: Uint8Array): void { if (b.length) { this.q.push(b); this.wake?.(); } }
  end(): void { this.gone = true; this.wake?.(); }
  async read(ms: number): Promise<Uint8Array | null> {
    if (!this.q.length && !this.gone) await new Promise<void>(r => { const t = setTimeout(r, ms); this.wake = () => { clearTimeout(t); r(); }; });
    this.wake = null;
    const b = this.q.shift();
    if (!b && this.gone) throw new PpGone();
    return b ?? null;
  }
}
/** A write that never ends (the board hung, or went away without a word) must not hang the page. */
async function limited(p: Promise<unknown>, ms = 10_000): Promise<void> {
  let t: ReturnType<typeof setTimeout> | undefined;
  try { await Promise.race([p, new Promise((_, no) => { t = setTimeout(() => no(new PpSilent('it took no data')), ms); })]); }
  catch (e) { throw e instanceof PpSilent ? e : new PpGone(); }
  finally { clearTimeout(t); }
}

export async function serialLink(port: SerialLike): Promise<PpLink> {
  await port.open({ baudRate: 115200, bufferSize: 65536 });
  const reader = port.readable!.getReader(), writer = port.writable!.getWriter(), box = new Inbox();
  const pump = (async () => { try { for (;;) { const { done, value } = await reader.read(); if (done) break; box.push(value); } } catch { /* unplugged */ } box.end(); })();
  return {
    write: b => limited(writer.write(b)),
    read: ms => box.read(ms),
    close: async () => {
      await reader.cancel().catch(() => undefined); await pump;
      try { reader.releaseLock(); } catch { /* gone */ }
      // a write that never finished holds its lock; abort drops it, or the port could not be closed
      await Promise.race([writer.abort().catch(() => undefined), new Promise(r => setTimeout(r, 1000))]);
      try { writer.releaseLock(); } catch { /* gone */ }
      await port.close().catch(() => undefined);
    },
  };
}

export async function usbLink(d: USBDevice): Promise<PpLink> {
  if (!d.opened) await d.open();
  try {
    if (!d.configuration) await d.selectConfiguration(1);
    const ifs = d.configuration!.interfaces, data = ifs.find(i => i.alternate.interfaceClass === 0x0a), comm = ifs.find(i => i.alternate.interfaceClass === 0x02);
    const ep = (dir: USBDirection) => data?.alternate.endpoints.find(e => e.direction === dir && e.type === 'bulk')?.endpointNumber;
    const out = ep('out'), inp = ep('in');
    if (!data || out === undefined || inp === undefined) throw new Error('This PortaPack has no serial connection.');
    await d.claimInterface(data.interfaceNumber);
    if (comm) {
      // The shell starts once the control line state is set. Where the system keeps the control interface (macOS), the
      // same request addressed to the device gets through (as portapackViaWebUsb in main.ts does).
      const recipient = await d.claimInterface(comm.interfaceNumber).then(() => 'interface' as const, () => 'device' as const);
      await d.controlTransferOut({ requestType: 'class', recipient, request: 0x20, value: 0, index: comm.interfaceNumber }, new Uint8Array([0x00, 0xc2, 0x01, 0x00, 0, 0, 8])).catch(() => undefined);   // 115200 8N1
      await d.controlTransferOut({ requestType: 'class', recipient, request: 0x22, value: 3, index: comm.interfaceNumber }).catch(() => undefined);
    }
    const box = new Inbox(); let open = true;
    const pump = (async () => {
      try {
        while (open) {
          const r = await d.transferIn(inp, 4096);
          if (r.status === 'stall') await d.clearHalt('in', inp);
          else if (r.data?.byteLength) box.push(new Uint8Array(r.data.buffer, r.data.byteOffset, r.data.byteLength));
        }
      } catch { /* unplugged or closed */ }
      box.end();
    })();
    return {
      write: b => limited(d.transferOut(out, b as BufferSource).then(r => { if (r.status !== 'ok') throw new Error(r.status); })),
      read: ms => box.read(ms),
      close: async () => { open = false; await d.close().catch(() => undefined); await pump; },
    };
  } catch (e) { await d.close().catch(() => undefined); throw e; }
}

interface SerialHost { getPorts(): Promise<SerialLike[]>; requestPort(o: unknown): Promise<SerialLike> }
/**
 * The PortaPack on this computer or phone. On a computer the system's serial driver owns it, so Web Serial comes first;
 * on Android nothing does, and WebUSB reaches it. Call it from a tap: the browser may have to ask which device.
 */
export async function openPortaPack(nav: Navigator = navigator): Promise<PpLink> {
  const serial = (nav as unknown as { serial?: SerialHost }).serial;
  if (serial && !/Android/i.test(nav.userAgent)) {
    const mine = (await serial.getPorts().catch(() => [])).filter(p => { const i = p.getInfo?.(); return i?.usbVendorId === PP_VID && i.usbProductId === PP_PID; });
    return serialLink(mine.length === 1 ? mine[0] : await serial.requestPort({ filters: [{ usbVendorId: PP_VID, usbProductId: PP_PID }] }));
  }
  const mine = (await nav.usb.getDevices()).filter(d => d.vendorId === PP_VID && d.productId === PP_PID);
  return usbLink(mine.length === 1 ? mine[0] : await nav.usb.requestDevice({ filters: [{ vendorId: PP_VID, productId: PP_PID }] }));
}

const enc = new TextEncoder();
const latin1 = (b: Uint8Array) => { let s = ''; for (let i = 0; i < b.length; i += 4096) s += String.fromCharCode(...b.subarray(i, i + 4096)); return s; };

export class PpShell {
  private buf = new Uint8Array(0);
  constructor(private readonly link: PpLink, private readonly quietMs = 150) {}

  private add(b: Uint8Array): void { const n = new Uint8Array(this.buf.length + b.length); n.set(this.buf); n.set(b, this.buf.length); this.buf = n; }
  private take(n: number): Uint8Array { const b = this.buf.slice(0, n); this.buf = this.buf.slice(n); return b; }
  /** Everything up to the end of the first match. */
  private async until(re: RegExp, ms: number, what: string): Promise<string> {
    const end = Date.now() + ms;
    for (;;) {
      const s = latin1(this.buf), m = re.exec(s);
      if (m) { this.take(m.index + m[0].length); return s.slice(0, m.index + m[0].length); }
      const left = end - Date.now();
      if (left <= 0) throw new PpSilent(what);
      const b = await this.link.read(left);
      if (b) this.add(b);
    }
  }
  private async exactly(n: number, ms: number, what: string): Promise<Uint8Array> {
    let end = Date.now() + ms;
    while (this.buf.length < n) {
      const left = end - Date.now();
      if (left <= 0) throw new PpSilent(what);
      const b = await this.link.read(left);
      if (b) { this.add(b); end = Date.now() + ms; }
    }
    return this.take(n);
  }

  /**
   * To a clean prompt with no file open, whatever an earlier page left behind. Each round is 63 backspaces and a return:
   * they wipe a half-typed line instead of running it, and where the shell still waits for file data they are taken as
   * that data (the file has no valid header yet, see firmware-apps.ts), so enough rounds always free it.
   */
  async sync(): Promise<void> {
    const round = new Uint8Array(64).fill(8); round[63] = 13;
    let there = false;
    for (let i = 0; i < WAITING / 64 + 4 && !there; i++) {
      await this.link.write(round);
      there = await this.until(/ch> /, i ? 300 : 1000, 'no prompt').then(() => true, e => { if (e instanceof PpSilent) return false; throw e; });
    }
    if (!there) throw new PpSilent('no prompt. Is Mayhem\'s menu on its screen? If it is, press RESET on it and try again');
    while (await this.link.read(this.quietMs)) { /* prompts of earlier rounds */ }
    this.buf = new Uint8Array(0);
    await this.cmd('fclose');
  }

  /** One command; its answer without the echo and the prompt. */
  async cmd(line: string, ms = 10_000): Promise<string> {
    await this.send(line);
    const s = await this.until(/(^|\r\n)ch> /, ms, line);
    return s.replace(/(\r\n)?ch> $/, '');
  }
  private async send(line: string): Promise<void> {
    if (line.length > MAX_LINE || /[^\x20-\x7e]/.test(line)) throw new Error(`Not a command the PortaPack can take: ${line}`);
    await this.link.write(enc.encode(`${line}\r`));
    const echo = await this.until(/\r\n/, 5000, line);
    if (echo !== `${line}\r\n`) throw new Error(`The PortaPack misheard a command ("${line}").`);
  }
  /** A command that ends in "ok"; what came before it. */
  async ok(line: string, what = line, ms?: number): Promise<string> {
    const s = await this.cmd(line, ms), m = /^(?:([\s\S]*)\r\n)?ok$/.exec(s);
    if (!m) throw new PpRefused(what, s);
    return m[1] ?? '';
  }

  /** The file's size, or null when there is none. */
  async size(path: string): Promise<number | null> {
    const s = await this.cmd(`filesize ${path}`);
    const m = /^(\d+)\r\nok$/.exec(s);
    if (m) return Number(m[1]);
    if (/^Error calling \w+: [45] /.test(s)) return null;   // FR_NO_FILE, FR_NO_PATH
    throw new PpRefused(`Looking at ${path}`, s);
  }
  /** Opens it, made if it is not there. Mayhem starts at the END of the file. */
  async open(path: string): Promise<void> { await this.ok(`fopen ${path}`, `Opening ${path}`); }
  async seek(at: number): Promise<void> { await this.ok(`fseek ${at}`); }
  async close(): Promise<void> { await this.ok('fclose', 'Closing a file', 20_000); }

  /** Up to WRITE_CHUNK bytes where the open file stands. */
  async write(b: Uint8Array): Promise<void> {
    if (!b.length || b.length > WRITE_CHUNK) throw new RangeError('chunk size');
    await this.send(`fwb ${b.length}`);
    const go = await this.until(/^send \d+ bytes\r\n|(^|\r\n)ch> /, 5000, 'fwb');
    if (go !== `send ${b.length} bytes\r\n`) throw new PpRefused('Writing', go.replace(/\r\nch> $/, ''));
    await this.link.write(b);
    const s = (await this.until(/(^|\r\n)ch> /, 20_000, 'writing')).replace(/\r\nch> $/, '');
    if (s !== 'ok') throw new PpRefused('Writing to the SD card', s.split('\r\n')[0]);
  }
  /** `n` bytes from where the open file stands. */
  async read(n: number): Promise<Uint8Array> {
    await this.send(`frb ${n}`);
    const b = await this.exactly(n, 10_000, 'reading');
    await this.until(/^\r\nok\r\nch> /, 5000, 'the end of a read');
    return b;
  }
  shut(): Promise<void> { return this.link.close(); }
}
