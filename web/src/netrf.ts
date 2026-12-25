/**
 * FORK: a HackRF on an iPhone's USB-C port.
 *
 * An iPhone lets no app drive a USB radio, but it does accept a USB network card, and with RocketGod's NetRF firmware
 * (the Firmware tool's "iPhone support") that is what a HackRF in HackRF mode is: a tiny network with the radio at
 * 10.77.0.1, spoken to in UDP. [NetRfDevice] stands in for the HackRF's USB device, turning the vendor requests of
 * hackrf.ts into NetRF's commands and its packets of samples into bulk reads, so hackrf.ts drives it as it is.
 *
 * Commands (netrf_net.c in RocketGod-git/netrf-hackrf, GPL-2.0-or-later): "NR" 1 <letter> and big-endian arguments,
 * answered with the letter + 0x80. Samples: "NRD1", u32 sequence, u32 shortfalls, signed 8-bit I/Q. It only receives.
 */
import type { Datagrams } from './iosapp.js';
import type { RadioLimits } from './radio.js';

export type NetRfModel = 'pro' | 'one';
export const NETRF_HOST = '10.77.0.1', NETRF_PORT = 7700;
/** It has no command to transmit, and its network carries about 9.7 Msps (measured by NetRF's author on a HackRF One). */
export const NETRF_LIMITS: RadioLimits = { minHz: 1_000_000, maxHz: 6_000_000_000, rates: [[1_000_000, 10_000_000]], canTransmit: false, cleanRate: 8_000_000 };
export const NETRF_SILENT = 'the HackRF does not answer';

const PAYLOAD = 1400, HEAD = 12;
/** As many lost packets in a row are filled with zeros, so everything after them stays in time. More is a real gap. */
const FILL_MAX = 64;
/** Samples kept for a page that is late, bytes. */
const KEEP = 16 << 20;
const u32 = (b: Uint8Array, p: number) => ((b[p] << 24) | (b[p + 1] << 16) | (b[p + 2] << 8) | b[p + 3]) >>> 0;
const be = (...v: number[]): Uint8Array => { const d = new DataView(new ArrayBuffer(4 * v.length)); v.forEach((x, i) => d.setUint32(4 * i, x)); return new Uint8Array(d.buffer); };
const tag = (b: Uint8Array, s: string) => b.length >= s.length && [...s].every((c, i) => b[i] === c.charCodeAt(0));

export class NetRfDevice {
  readonly vendorId = 0x1d50; readonly productId = 0x6089;
  readonly productName: string; readonly manufacturerName = 'NetRF'; readonly serialNumber: string;
  readonly limits = NETRF_LIMITS;
  opened = false;
  readonly configuration = { interfaces: [{ alternate: { endpoints: [{ type: 'bulk', direction: 'in', endpointNumber: 1 }] } }] };
  /** Packets that never arrived, since opening. */
  lost = 0;
  /** Waits, ms: for an answer before asking again, and without samples before asking if it is still there. */
  answerMs = 400; quietMs = 2000;

  private net: Datagrams | null = null;
  private readonly waiting = new Map<number, (body: Uint8Array) => void>();
  private line: Promise<unknown> = Promise.resolve();
  private next = -1;
  private streaming = false;
  private quiet: ReturnType<typeof setTimeout> | undefined;
  private reads: { n: number; ok: (r: USBInTransferResult) => void; no: (e: Error) => void }[] = [];
  private held: Uint8Array[] = [];
  private heldBytes = 0;

  constructor(readonly model: NetRfModel, private readonly dial: (host: string, port: number) => Promise<Datagrams>, private readonly onGone: () => void) {
    this.productName = model === 'pro' ? 'HackRF Pro on USB-C' : 'HackRF One on USB-C';
    this.serialNumber = `netrf-${model}`;
  }

  /** Whether it is plugged in and answering, asked without disturbing it. */
  async answers(): Promise<boolean> {
    if (this.opened) return true;
    let net: Datagrams | null = null;
    try {
      net = await this.dial(NETRF_HOST, NETRF_PORT);
      const n = net;
      return await new Promise<boolean>(r => {
        n.onPacket = b => { if (tag(b, 'NR\x01') && b[3] === (0x48 | 0x80)) r(true); };
        n.send(this.command('H'));
        setTimeout(r, this.answerMs, false);
      });
    } catch { return false; } finally { net?.close(); }
  }

  async open(): Promise<void> {
    if (this.opened) return;
    this.lost = 0; this.clear();
    this.net = await this.dial(NETRF_HOST, NETRF_PORT);
    this.net.onPacket = b => this.packet(b);
    this.opened = true;
    try { await this.ask('H'); } catch (e) { this.shut(); throw e; }
  }
  async close(): Promise<void> {
    if (!this.opened) return;
    if (this.streaming) await this.mode(0).catch(() => undefined);
    this.shut();
  }
  private shut(): void {
    this.opened = false; this.streaming = false; clearTimeout(this.quiet);
    this.net?.close(); this.net = null;
    this.waiting.clear();
    this.fail('The device was disconnected.');
  }
  private fail(why: string): void { const r = this.reads; this.reads = []; for (const x of r) x.no(Object.assign(new Error(why), { name: 'NetworkError' })); }
  private clear(): void { this.held = []; this.heldBytes = 0; this.next = -1; }

  async selectConfiguration(): Promise<void> { /* there is one */ }
  async claimInterface(): Promise<void> { /* nobody else can have it */ }
  async releaseInterface(): Promise<void> { /* see close */ }
  async clearHalt(): Promise<void> { /* never halts */ }

  // ---- commands ---------------------------------------------------------------------------------------------------
  private command(c: string, body: Uint8Array = new Uint8Array(0)): Uint8Array {
    const m = new Uint8Array(4 + body.length); m.set([0x4e, 0x52, 1, c.charCodeAt(0)]); m.set(body, 4); return m;
  }
  /** One command at a time, asked again when an answer is late: either way of a datagram can be lost. */
  private ask(c: string, body?: Uint8Array): Promise<Uint8Array> {
    const turn = this.line.then(async () => {
      const id = c.charCodeAt(0) | 0x80;
      for (let i = 0; i < 4; i++) {
        const net = this.net; if (!net) break;
        const r = await new Promise<Uint8Array | null>(done => {
          const t = setTimeout(done, this.answerMs, null);
          this.waiting.set(id, b => { clearTimeout(t); done(b); });
          net.send(this.command(c, body));
        });
        this.waiting.delete(id);
        if (r) return r;
      }
      throw new Error(NETRF_SILENT);
    });
    this.line = turn.catch(() => undefined);
    return turn;
  }
  private async mode(m: number): Promise<void> {
    this.streaming = false; clearTimeout(this.quiet);
    if (m) this.clear();
    const port = this.net?.port ?? 0;
    await this.ask('M', new Uint8Array([m, port >> 8, port & 255, PAYLOAD >> 8, PAYLOAD & 255]));
    this.streaming = m === 1;
    if (this.streaming) this.listen();
  }

  async controlTransferOut(s: USBControlTransferParameters, data?: BufferSource): Promise<USBOutTransferResult> {
    const arg = data ? new DataView(data instanceof ArrayBuffer ? data : data.buffer, data instanceof ArrayBuffer ? 0 : data.byteOffset) : null;
    const done = (ok = true) => ({ status: ok ? 'ok' : 'stall', bytesWritten: data?.byteLength ?? 0 }) as USBOutTransferResult;
    // the answer's byte is the firmware's radio_error_t, whose 1 is OK
    const put = async (c: string, body: Uint8Array) => done((await this.ask(c, body))[0] === 1);
    switch (s.request) {
      case 1: if (s.value > 1) return done(false); await this.mode(s.value); return done();
      case 6: return put('R', be(arg!.getUint32(0, true), arg!.getUint32(4, true)));
      case 7: return put('W', be(s.value | (s.index << 16)));
      case 16: { const hz = arg!.getUint32(0, true) * 1e6 + arg!.getUint32(4, true); return put('F', be(Math.floor(hz / 2 ** 32), hz % 2 ** 32)); }
      case 17: return put('A', new Uint8Array([s.value ? 1 : 0]));
      case 23: return put('B', new Uint8Array([s.value ? 1 : 0]));
      case 29: return done(s.value === 0);   // it has no hardware sync, so it is off
      default: return done(false);
    }
  }
  async controlTransferIn(s: USBControlTransferParameters, _length: number): Promise<USBInTransferResult> {
    const give = (b: Uint8Array) => ({ status: 'ok', data: new DataView(b.slice().buffer) }) as USBInTransferResult;
    switch (s.request) {
      case 14: return give(new Uint8Array([this.model === 'pro' ? 5 : 2]));
      case 15: return give(new TextEncoder().encode('NetRF'));
      case 19: return give((await this.ask('L', new Uint8Array([s.index]))).subarray(0, 1));
      case 20: return give((await this.ask('V', new Uint8Array([s.index]))).subarray(0, 1));
      default: return { status: 'stall' } as USBInTransferResult;
    }
  }

  // ---- samples ----------------------------------------------------------------------------------------------------
  private packet(b: Uint8Array): void {
    if (tag(b, 'NRD1') && b.length > HEAD) this.samples(u32(b, 4), b.subarray(HEAD));
    else if (tag(b, 'NR\x01') && b.length >= 4) this.waiting.get(b[3])?.(b.slice(4));
  }
  private samples(seq: number, iq: Uint8Array): void {
    if (!this.streaming) return;
    if (this.next >= 0 && seq !== this.next) {
      const miss = seq - this.next;
      if (miss < 0 && miss > -1000) return;   // late, and its place is already filled
      if (miss > 0) { this.lost += miss; if (miss <= FILL_MAX) this.keep(new Uint8Array(miss * iq.length)); }
    }
    this.next = seq + 1;
    this.keep(iq.slice());
    this.serve();
  }
  private keep(b: Uint8Array): void { if (this.heldBytes + b.length <= KEEP) { this.held.push(b); this.heldBytes += b.length; } }
  private serve(): void {
    while (this.reads.length && this.heldBytes >= this.reads[0].n) {
      const { n, ok } = this.reads.shift()!, out = new Uint8Array(n);
      let p = 0, i = 0;
      while (p < n) {
        const h = this.held[i], take = Math.min(h.length, n - p);
        out.set(take === h.length ? h : h.subarray(0, take), p); p += take;
        if (take === h.length) i++; else this.held[i] = h.subarray(take);
      }
      this.held.splice(0, i); this.heldBytes -= n;
      this.listen();
      ok({ status: 'ok', data: new DataView(out.buffer) } as USBInTransferResult);
    }
  }
  transferIn(_ep: number, n: number): Promise<USBInTransferResult> {
    return new Promise((ok, no) => {
      if (!this.opened) { no(Object.assign(new Error('The device was disconnected.'), { name: 'NetworkError' })); return; }
      this.reads.push({ n, ok, no }); this.serve();
    });
  }
  async transferOut(): Promise<USBOutTransferResult> { return { status: 'stall', bytesWritten: 0 } as USBOutTransferResult; }

  /** Samples stop when the cable is pulled, and nothing else says so. */
  private listen(): void {
    clearTimeout(this.quiet);
    this.quiet = setTimeout(() => {
      if (!this.streaming) return;
      this.ask('H').then(() => { if (this.streaming) this.listen(); }, () => { if (this.opened) { this.shut(); this.onGone(); } });
    }, this.quietMs);
  }
}
