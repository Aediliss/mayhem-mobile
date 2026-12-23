/**
 * FORK: an ESP32 running the ESP-SDR firmware, as a watcher of 2.4 GHz (and 5 GHz on a C5). The board works out the spectrum
 * itself and sends rows of power over serial; it can't stream what an app needs to decode, so it is not a `Radio`.
 * Protocol, start-up order and frame layout after ESPARGOS's esp-sdr and esp-web-sdr (GPL-3.0; see credits.ts). Receive only.
 */
export interface SerialLike {
  open(o: { baudRate: number; bufferSize?: number }): Promise<void>; close(): Promise<void>;
  readable: ReadableStream<Uint8Array> | null; writable: WritableStream<Uint8Array> | null;
  setSignals?(s: { dataTerminalReady?: boolean; requestToSend?: boolean }): Promise<void>;
  getInfo?(): { usbVendorId?: number; usbProductId?: number };
}
const ESPRESSIF = 0x303a, BRIDGES = [0x10c4, 0x1a86, 0x0403, 0x067b];
/** Espressif's own USB, and the USB-to-serial chips on most boards. */
export const ESP_FILTERS = [ESPRESSIF, ...BRIDGES].map(usbVendorId => ({ usbVendorId }));

/** [samples/s, rate code, bins, stride, units per frame, continuous] as the board lists them. */
export type Profile = number[];
export interface Row { db: Float32Array; ffts: number }

const CRC = Uint32Array.from({ length: 256 }, (_, i) => { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
export function crc32(b: Uint8Array): number { let c = 0xffffffff; for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }

/** The board's bins (FFT order, mirrored) as dBFS from the lowest frequency up, the receiver's own spike in the middle bridged. */
export function toDb(bins: Uint8Array): Float32Array {
  const n = bins.length, out = new Float32Array(n), c = n / 2;
  for (let j = 0; j < n; j++) out[j] = bins[(c - j + n) % n] / 2 - 84.3;
  out[c - 1] = out[c] = out[c + 1] = (out[c - 2] + out[c + 2]) / 2;
  return out;
}

/** Cuts the serial bytes into spectrum rows, whatever pieces they arrive in; damaged frames are dropped and counted. */
export class SpectrumFrames {
  private b = new Uint8Array(0);
  bad = 0;
  constructor(private readonly n: number) {}
  feed(more: Uint8Array): { rows: Row[]; end: string | null } {
    const b = new Uint8Array(this.b.length + more.length); b.set(this.b); b.set(more, this.b.length);
    const rows: Row[] = [], len = 32 + this.n; let at = 0, end: string | null = null;
    while (b.length - at >= 4 && end === null) {
      if (b[at] !== 0x53 || b[at + 1] !== 0x50) { at++; continue; }                  // "SP"
      const tag = String.fromCharCode(b[at + 2], b[at + 3]);
      if (tag === 'EC') {                                                             // SPECEND <12 numbers>
        const nl = b.indexOf(10, at);
        if (nl < 0 && b.length - at < 256) break;
        const line = String.fromCharCode(...b.subarray(at, nl < 0 ? at : nl)).trim();
        if (/^SPECEND(?: \d+){12}$/.test(line)) { end = line; at = nl + 1; } else at++;
      } else if (tag === 'C1') {
        if (b.length - at < len) {                                                    // cut short by a stop?
          const stop = String.fromCharCode(...b.subarray(at)).search(/SPECEND(?: \d+){12}\r?\n/);
          if (stop < 0) break;
          this.bad++; at += stop; continue;
        }
        const dv = new DataView(b.buffer, at, len);
        if (b[at + 27] === 2 && b[at + 26] === Math.log2(this.n) && crc32(b.subarray(at, at + len - 4)) === dv.getUint32(len - 4, true)) {
          rows.push({ db: toDb(b.subarray(at + 28, at + 28 + this.n)), ffts: dv.getUint16(20, true) }); at += len;
        } else { this.bad++; at++; }
      } else at++;
    }
    this.b = b.slice(at);
    return { rows, end };
  }
}

/** A signal in words; stable, so the combined list can count it. Something as wide as Wi-Fi is named by its channel. */
export function whatIs(s: { mhz: number; wide: number }): string {
  const { mhz, wide } = s;
  if (wide >= 12 && mhz >= 2403 && mhz <= 2482) return `Wi-Fi channel ${Math.max(1, Math.min(13, Math.round((mhz - 2407) / 5)))}`;
  if (wide >= 12 && mhz >= 5735 && mhz <= 5895) return `Wi-Fi channel ${149 + Math.round((mhz - 5745) / 20) * 4}`;
  if (wide >= 12 && mhz >= 5170) return `Wi-Fi channel ${Math.round((mhz - 5000) / 20) * 4}`;
  return `${Math.round(mhz)} MHz, a narrow signal`;
}
/** The quiet level of a row: low enough down that a Wi-Fi signal filling most of the view doesn't count as noise. */
export const quiet = (db: Float32Array): number => Float32Array.from(db).sort()[Math.floor(db.length / 20)];
/** The strongest signal in a row, if it stands `over` dB clear: its middle and its width (all within 10 dB of its top). */
export function strongest(db: Float32Array, centreMhz: number, rate: number, over = 12): { mhz: number; wide: number; over: number } | null {
  const n = db.length, per = rate / n / 1e6, w = Math.max(1, Math.round(1 / per)), m = new Float32Array(n);
  for (let i = 0, sum = 0; i < n; i++) { sum += db[i]; if (i >= w) sum -= db[i - w]; m[i] = sum / Math.min(i + 1, w); }   // about 1 MHz
  let at = 0; for (let i = 1; i < n; i++) if (m[i] > m[at]) at = i;
  const up = m[at] - quiet(db); if (up < over) return null;
  let a = at, b = at; while (a > 0 && m[a - 1] > m[at] - 10) a--; while (b < n - 1 && m[b + 1] > m[at] - 10) b++;
  return { mhz: centreMhz + ((a + b) / 2 - (w - 1) / 2 - n / 2) * per, wide: (b - a + 1) * per, over: up };
}

const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));
export const NOT_ESPSDR = 'This board does not answer as an ESP-SDR. It needs the ESP-SDR firmware; if it has it, unplug it, plug it back in and try again.';

export class EspBoard {
  chip = ''; range: [number, number] | null = null; profiles: Profile[] = [];
  /** Set once the board is gone. */
  failed: Error | null = null;
  private caps: string[] = []; private transport = 'USB'; private q: Uint8Array[] = []; private wake: (() => void) | null = null;
  private reader: ReadableStreamDefaultReader<Uint8Array> | null = null; private writer: WritableStreamDefaultWriter<Uint8Array> | null = null;
  private pumping: Promise<void> = Promise.resolve();
  constructor(private readonly port: SerialLike) {}

  async connect(): Promise<void> {
    const id = this.port.getInfo?.() ?? {}, rates = id.usbVendorId === ESPRESSIF ? [2e6] : [2e6, 1e6];
    let why: unknown;
    for (const baudRate of rates) {
      try {
        await this.port.open({ baudRate, bufferSize: 131072 });
        this.failed = null; this.q = [];
        this.reader = this.port.readable!.getReader(); this.writer = this.port.writable!.getWriter();
        this.pumping = this.pump();
        await this.startFirmware(id); await this.sync(id);
        await this.learn();
        return;
      } catch (e) { why = e; await this.close(); }
    }
    throw why;
  }
  /** Leave a board on a USB-serial chip running its firmware, not held in reset or its loader. */
  private async startFirmware(id: { usbVendorId?: number; usbProductId?: number }): Promise<void> {
    const set = (dtr: boolean, rts: boolean) => this.port.setSignals?.({ dataTerminalReady: dtr, requestToSend: rts });
    if (id.usbVendorId === ESPRESSIF && id.usbProductId === 0x0002) {   // S2: DTR down first, or it reboots into its loader
      await this.port.setSignals?.({ dataTerminalReady: false }); await this.port.setSignals?.({ requestToSend: false }); await sleep(200);
    } else if (BRIDGES.includes(id.usbVendorId ?? 0)) { await set(false, true); await sleep(100); await set(false, false); }
  }
  private async sync(id: { usbVendorId?: number; usbProductId?: number }): Promise<void> {
    const jtag = id.usbVendorId === ESPRESSIF && id.usbProductId === 0x1001;
    for (let go = 0; go < (jtag ? 4 : 3); go++) {
      if (jtag && go === 1) { await this.port.setSignals?.({ dataTerminalReady: false }).catch(() => {}); await sleep(1500); }   // restarts the chip
      const mark = `SYNC ${Date.now()}`, end = performance.now() + 2000; let seen = '';
      await this.send(`\n${mark}`);
      try { for (;;) { seen = (seen + String.fromCharCode(...await this.some(end))).slice(-70000); const i = seen.indexOf(`${mark}\n`); if (i >= 0) { const rest = seen.slice(i + mark.length + 1); if (rest) this.q.unshift(Uint8Array.from(rest, c => c.charCodeAt(0))); return; } } } catch (e) { if (this.failed) throw e; }
    }
    throw new Error(NOT_ESPSDR);
  }
  private async learn(): Promise<void> {
    const m = /^(ESP32|C2|C3|C5|C6|C61|H2|S2|S3|S31)SDR \d+ burst \d+$/.exec(await this.ask('INFO'));
    if (!m) throw new Error(NOT_ESPSDR);
    this.chip = m[1] === 'ESP32' ? 'ESP32' : `ESP32-${m[1]}`;
    this.caps = (await this.ask('CAPS')).split(' ');
    if (this.has('UARTBAUD')) this.transport = (await this.ask('TRANSPORT?')).split(' ')[1];
    if (this.has('TUNEEXT')) { const r = (await this.ask('RANGE?')).split(' ').map(Number); if (r[1] >= 100 && r[2] > r[1]) this.range = [r[1], r[2]]; }
    if (this.has('SPECCAPS')) {
      const c = JSON.parse((await this.ask('SPECINFO?')).slice(9)) as { transports: string[]; profiles: Profile[] };
      if (c.transports.includes(this.transport)) this.profiles = c.profiles.filter(p => p.length >= 5 && p.every(Number.isInteger) && [256, 512, 1024, 2048].includes(p[2]));
    }
    if (!this.profiles.length) throw new Error(`This ${this.chip} can't send its spectrum over this connection. Update its ESP-SDR firmware, or use the board's other USB socket.`);
    if (this.has('HWAGC')) await this.ok('GAIN HARDWARE');
  }
  private has(c: string): boolean { return this.caps.includes(c); }
  /** Older firmware takes only Wi-Fi channel centres; the C5 is the chip with 5 GHz. */
  canTune(mhz: number): boolean {
    if (this.range) return mhz >= this.range[0] && mhz <= this.range[1] && (mhz < 3000 || this.chip === 'ESP32-C5');
    return (mhz >= 2412 && mhz <= 2472 && (mhz - 2412) % 5 === 0) || (this.chip === 'ESP32-C5' && mhz >= 4900 && mhz <= 5900);
  }
  /** Sample rates it can show, narrowest first. */
  rates(): number[] { return [...new Set(this.profiles.map(p => p[0]))].sort((a, b) => a - b); }

  /** Watch around `mhz` until `stop()` says so. */
  async watch(mhz: number, rate: number, onRow: (r: Row) => void, stop: () => boolean): Promise<void> {
    const all = this.profiles.filter(p => p[0] === rate), p = all.filter(x => x[2] <= 1024).sort((a, b) => b[2] - a[2])[0] ?? all[0];
    if (!p) throw new Error('The board has no such width.');
    await this.ok(`FREQ ${mhz}`);
    // a chip that listens without gaps would send thousands of rows a second: have it merge them into about 30
    const units = p[5] && /S3/.test(this.chip) ? Math.min(1000, Math.max(p[4], Math.floor(0.03 * rate / 12288))) : p[4];
    const head = (await this.ask(`SPEC 0 ${p[3]} ${units} 1 ${p[1]}${this.has('SPECN') ? ` ${p[2]}` : ''}`)).split(' ');
    if (head[0] !== 'SPEC' || Number(head[1]) !== p[2]) throw new Error(`The board refused: ${head.join(' ')}`);
    const f = new SpectrumFrames(p[2]); let stopping = 0;
    for (;;) {
      if (!stopping && stop()) { stopping = performance.now() + 3000; await this.send(''); }
      const { rows, end } = f.feed(await this.some(stopping || performance.now() + 5000));
      if (end) { if (!stopping) throw new Error('The board stopped by itself.'); return; }
      if (!stopping) for (const r of rows) onRow(r);
    }
  }
  async close(): Promise<void> {
    if (this.writer && !this.failed && (this.has('SERIALLEASE') || this.has('DUALSERIAL'))) await this.ok('RELEASE').catch(() => {});
    await this.reader?.cancel().catch(() => {}); await this.pumping;
    try { this.reader?.releaseLock(); this.writer?.releaseLock(); } catch { /* gone */ }
    this.reader = null; this.writer = null; this.caps = [];
    await this.port.close().catch(() => {});
  }

  private async pump(): Promise<void> {
    try {
      for (;;) {
        let r: ReadableStreamReadResult<Uint8Array>;
        try { r = await this.reader!.read(); } catch (e) {
          // a break or framing error (the board being reset) ends the stream, not the port
          if (!['BreakError', 'FramingError', 'ParityError', 'BufferOverrunError'].includes((e as Error)?.name) || !this.port.readable) throw e;
          this.reader!.releaseLock(); this.reader = this.port.readable.getReader(); continue;
        }
        if (r.done) break;
        this.q.push(r.value);
        while (this.q.length > 4096) this.q.shift();   // fell behind: the checksums drop the cut frame
        this.wake?.();
      }
    } catch { /* unplugged */ }
    this.failed ??= new Error('The board was unplugged.'); this.wake?.();
  }
  private async some(end: number): Promise<Uint8Array> {
    while (!this.q.length) {
      if (this.failed) throw this.failed;
      const ms = end - performance.now();
      if (ms <= 0) throw new Error('The board stopped answering.');
      await new Promise<void>(r => { const t = setTimeout(r, ms); this.wake = () => { clearTimeout(t); r(); }; }); this.wake = null;
    }
    return this.q.shift()!;
  }
  private send(s: string): Promise<void> { return this.writer!.write(new TextEncoder().encode(`${s}\n`)); }
  private async line(): Promise<string> {
    const end = performance.now() + 5000; let s = '';
    for (;;) {
      const b = await this.some(end), nl = b.indexOf(10);
      s += String.fromCharCode(...(nl < 0 ? b : b.subarray(0, nl)));
      if (nl >= 0) { if (nl + 1 < b.length) this.q.unshift(b.subarray(nl + 1)); return s.trim(); }
      if (s.length > 8192) throw new Error('The board sent nonsense.');
    }
  }
  private async ask(s: string): Promise<string> { await this.send(s); return this.line(); }
  private async ok(s: string): Promise<void> { const r = await this.ask(s); if (!r.startsWith('OK')) throw new Error(`The board refused ${s}: ${r}`); }
}
