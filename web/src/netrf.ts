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
/**
 * It has no command to transmit. The radio itself samples up to 20 Msps, but how much of that the link carries depends on
 * the firmware, the phone and the page together, so it is measured ([NetRfDevice.measure]). Until then: what NetRF's author
 * saw on a bench, 9.7 Msps on a HackRF One. An app that lives on short bursts may go past it (burstRate).
 */
export const NETRF_LIMITS: RadioLimits = { minHz: 1_000_000, maxHz: 6_000_000_000, rates: [[1_000_000, 10_000_000]], canTransmit: false, cleanRate: 8_000_000, burstRate: 20_000_000 };
export const NETRF_SILENT = 'the HackRF does not answer';

const PAYLOAD = 1400, HEAD = 12;
/** The firmware sends USB blocks of 4096 bytes and starts a new one when the next packet does not fit: two packets of 1400
 *  bytes, but three of 1294, which is 39 % more samples in a block. The two are compared in [NetRfDevice.measure]. */
const PAYLOADS = [1294, PAYLOAD];
/** The rates tried, slowest first, and what counts as whole: under 0.2 % lost, and arriving as fast as they are sampled. */
export const SPEED_RATES = [10_000_000, 12_500_000, 15_360_000, 16_000_000, 18_000_000, 20_000_000];
const LOSS_OK = 0.002, PACE_OK = 0.95;
/** What this phone and this radio were found to carry whole: samples a second, and the packet size that did it. */
export interface NetRfSpeed { rate: number; payload: number; /** What stopped it there, in a sentence or two. */ note?: string; /** The firmware it was measured with, by its own name. */ fw?: string }
export interface SpeedStore { load(): NetRfSpeed | null; save(s: NetRfSpeed): void }
/** What one try saw: the shares the HackRF left out and that went missing after it, and how much came in the time it took. */
interface Result { packets: number; radio: number; way: number; pace: number }
interface Trial { t0: number; t1: number; packets: number; bytes: number; first: number; last: number; short0: number; short1: number }
/** As many lost packets in a row are filled with zeros, so everything after them stays in time. More is a real gap. */
const FILL_MAX = 64;
/** Samples kept for a page that is late, bytes. */
const KEEP = 16 << 20;
/** The HackRF's stand-in, when that is what this device is. */
export const netRfOf = (d: unknown): NetRfDevice | null => d instanceof NetRfDevice ? d : null;
const u32 = (b: Uint8Array, p: number) => ((b[p] << 24) | (b[p + 1] << 16) | (b[p + 2] << 8) | b[p + 3]) >>> 0;
const be = (...v: number[]): Uint8Array => { const d = new DataView(new ArrayBuffer(4 * v.length)); v.forEach((x, i) => d.setUint32(4 * i, x)); return new Uint8Array(d.buffer); };
const tag = (b: Uint8Array, s: string) => b.length >= s.length && [...s].every((c, i) => b[i] === c.charCodeAt(0));

const pct = (x: number): string => `${(x * 100).toFixed(1)}%`;
/** Where the samples went at the rate that failed. */
function stoppedBy(rate: number, r: Result): string {
  const at = `At ${rate / 1e6} Msps`;
  if (r.radio >= r.way && r.radio > LOSS_OK) return `${at} the HackRF could not send ${pct(r.radio)} of it.`;
  if (r.way > LOSS_OK) return `${at} ${pct(r.way)} was sent but never reached the app.`;
  return `${at} only ${(r.pace * 100).toFixed(0)}% arrived in time.`;
}

export class NetRfDevice {
  readonly vendorId = 0x1d50; readonly productId = 0x6089;
  readonly productName: string; readonly manufacturerName = 'NetRF'; readonly serialNumber: string;
  limits = NETRF_LIMITS;
  /** Where the measured speed is kept. With one, the first connection measures (about four seconds). */
  speeds: SpeedStore | null = null;
  /** The measured speed, or null. */
  speed: NetRfSpeed | null = null;
  /** What the last measuring saw, a line for each try. */
  tries: string[] = [];
  opened = false;
  readonly configuration = { interfaces: [{ alternate: { endpoints: [{ type: 'bulk', direction: 'in', endpointNumber: 1 }] } }] };
  /** Times the stream had to be paused for an answer, since opening. */
  pauses = 0;
  /** Packets that never arrived, since opening. */
  lost = 0;
  /** Waits, ms: for an answer before asking again, and without samples before asking if it is still there. */
  answerMs = 400; quietMs = 2000;
  /** How long each rate is tried, ms. */
  trialMs = 600;

  /** What its firmware calls itself. Another firmware is measured afresh. */
  fw = '';
  private payload = PAYLOAD;
  private trial: Trial | null = null;
  private arrived = false;
  private flood: { t0: number; t1: number; packets: number; bytes: number } | null = null;
  /** The measuring under way: the driver's own commands wait for it. */
  private measuring: Promise<unknown> | null = null;
  private lastRate: Uint8Array | null = null;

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
    this.lost = this.pauses = 0; this.clear();
    this.net = await this.dial(NETRF_HOST, NETRF_PORT);
    this.net.onPacket = b => this.packet(b);
    this.opened = true;
    try {
      this.fw = new TextDecoder().decode(await this.ask('H'));
      const known = this.speeds?.load();
      if (known && (known.fw === this.fw || (!known.fw && !/direct/.test(this.fw)))) this.use(known); else if (this.speeds) await this.measure();
    } catch (e) { this.shut(); throw e; }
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
  /**
   * One command at a time, asked again when an answer is late: either way of a datagram can be lost. While samples stream
   * close to what the link carries, the firmware has no room for an answer and leaves it out, though it did what was asked.
   * So from the second time on the stream is paused first, which makes room, and goes on afterwards.
   */
  private ask(c: string, body?: Uint8Array): Promise<Uint8Array> {
    const turn = this.line.then(async () => {
      const live = this.streaming;
      let paused = false, r: Uint8Array | null = null;
      for (let i = 0; i < (live ? 6 : 4) && !r && this.net; i++) {
        if (live && i) { paused = true; this.net.send(this.command('M', this.modeArgs(0))); }
        r = await this.once(c, body);
      }
      if (paused && this.net) {
        this.pauses++;
        let on: Uint8Array | null = null;
        this.next = -1;
        for (let i = 0; r && i < 4 && !on && this.net; i++) on = await this.once('M', this.modeArgs(1));
        if (!on) r = null;
      }
      if (r) return r;
      // it was receiving and is silent now: it has gone, and is looked for again
      if (live && this.opened) { this.shut(); this.onGone(); }
      throw new Error(NETRF_SILENT);
    });
    this.line = turn.catch(() => undefined);
    return turn;
  }
  private modeArgs(m: number): Uint8Array { const port = this.net?.port ?? 0; return new Uint8Array([m, port >> 8, port & 255, this.payload >> 8, this.payload & 255]); }
  /** Sends a command and waits for its answer, or null. */
  private async once(c: string, body?: Uint8Array): Promise<Uint8Array | null> {
    const id = c.charCodeAt(0) | 0x80, net = this.net; if (!net) return null;
    const r = await new Promise<Uint8Array | null>(done => {
      const t = setTimeout(done, this.answerMs, null);
      this.waiting.set(id, b => { clearTimeout(t); done(b); });
      net.send(this.command(c, body));
    });
    this.waiting.delete(id);
    return r;
  }
  private async mode(m: number): Promise<void> {
    this.streaming = false; clearTimeout(this.quiet);
    if (m) this.clear();
    await this.ask('M', this.modeArgs(m));
    this.streaming = m === 1;
    if (this.streaming) this.listen();
  }

  // ---- how fast it goes -------------------------------------------------------------------------------------------
  private use(s: NetRfSpeed): void {
    this.speed = s; this.payload = s.payload;
    this.limits = { ...NETRF_LIMITS, rates: [[1_000_000, s.rate]], cleanRate: Math.min(s.rate, NETRF_LIMITS.cleanRate!) };
  }
  /**
   * Finds the highest rate that arrives whole, by receiving at each in turn, and uses it from then on. Null when the radio
   * sent nothing. While it is receiving for the driver, that pauses and goes on afterwards.
   */
  measure(): Promise<NetRfSpeed | null> {
    const run = (async () => {
      const was = this.streaming;
      this.tries = [];
      let best: NetRfSpeed | null = null, heard = false, size = PAYLOADS[0], fell: { rate: number; r: Result } | null = null;
      try {
        for (const rate of SPEED_RATES) {
          let ok = false;
          for (const p of [size, ...PAYLOADS.filter(x => x !== size), size]) {   // the first again last: one busy moment of the phone is not its speed
            const t = await this.tryRate(rate, p);
            heard ||= t.packets > 0;
            if (!heard) break;
            this.tries.push(`HackRF link: ${rate / 1e6} Msps in packets of ${p}: ${pct(t.radio)} left out by the HackRF, ${pct(t.way)} lost after it, ${(t.pace * 100).toFixed(0)}% on time`);
            if (t.radio + t.way <= LOSS_OK && t.pace >= PACE_OK) { ok = true; size = p; best = { rate, payload: p }; break; }
            fell = { rate, r: t };
          }
          if (!ok) break;
          fell = null;
        }
      } finally {
        this.trial = null;
        this.payload = this.speed?.payload ?? PAYLOAD;
      }
      if (heard && fell) {
        const note = [stoppedBy(fell.rate, fell.r), await this.linkAlone().catch(() => '')].filter(Boolean).join(' ');
        this.tries.push(`HackRF link: ${note}`);
        if (best) best = { ...(best as NetRfSpeed), note };
      }
      if (best) best = { ...(best as NetRfSpeed), fw: this.fw };
      // not even the slowest: too poor a result to keep, so the next connection measures again
      if (best) this.speeds?.save(best); else if (heard) best = { rate: NETRF_LIMITS.cleanRate!, payload: PAYLOAD };
      if (best) this.use(best);
      if (this.lastRate) await this.ask('R', this.lastRate);
      if (was) await this.mode(1);
      return best;
    })();
    this.measuring = run.catch(() => undefined).finally(() => { this.measuring = null; });
    return run;
  }
  private async tryRate(rate: number, payload: number): Promise<Result> {
    this.payload = payload;
    await this.mode(0);
    this.arrived = false;
    await this.ask('R', be(rate, 1));
    await this.mode(1);
    // up to two tries' time for its first packet, then a moment to settle
    for (let i = 0; i < 40 && !this.arrived; i++) await new Promise(r => setTimeout(r, this.trialMs / 20));
    if (!this.arrived) { await this.mode(0); return { packets: 0, radio: 1, way: 0, pace: 0 }; }
    await new Promise(r => setTimeout(r, this.trialMs / 6));
    const t: Trial = { t0: 0, t1: 0, packets: 0, bytes: 0, first: 0, last: 0, short0: 0, short1: 0 };
    this.trial = t;
    await new Promise(r => setTimeout(r, this.trialMs));
    this.trial = null;
    await this.mode(0);
    if (t.packets < 2) return { packets: t.packets, radio: 1, way: 0, pace: 0 };
    // left out on the way (the sequence numbers), and by the radio itself, which counts what it could not send
    const way = Math.max(0, t.last - t.first + 1 - t.packets) * payload, radio = Math.max(0, t.short1 - t.short0), all = t.bytes + way + radio;
    return { packets: t.packets, radio: radio / all, way: way / all, pace: Math.min(1, t.bytes / (rate * 2 * (t.t1 - t.t0) / 1000)) };
  }

  /** The cable and the phone without the radio: the firmware sends a test pattern as fast as it can. And its own counters. */
  private async linkAlone(): Promise<string> {
    const before = await this.counters(), port = this.net?.port ?? 0, size = 1298;   // three to a block, as 1294 with its longer header
    this.flood = { t0: 0, t1: 0, packets: 0, bytes: 0 };
    try {
      await this.ask('S', new Uint8Array([port >> 8, port & 255, size >> 8, size & 255, 0, 0, 0, 0]));
      await new Promise(r => setTimeout(r, this.trialMs));
    } finally { await this.ask('X').catch(() => undefined); }
    const f = this.flood, after = await this.counters();
    this.flood = null;
    const out: string[] = [];
    if (f && f.packets > 1) out.push(`Without the radio, the cable and this device carry ${(f.bytes / 2 / (f.t1 - f.t0) / 1000).toFixed(1)} Msps.`);
    if (before && after && after[3] > before[3]) out.push(`Blocks of ${after[7] || 4096} bytes, ${((after[4] - before[4]) / (after[3] - before[3])).toFixed(1)} packets in each.`);
    return out.join(' ');
  }
  /** netrf_stats and the rest, as command T gives them: [3] blocks sent, [4] packets sent, [7] the block size the phone asked for. */
  private async counters(): Promise<number[] | null> {
    const b = await this.ask('T');
    return b.length >= 64 ? Array.from({ length: 16 }, (_, i) => u32(b, 4 * i)) : null;
  }

  async controlTransferOut(s: USBControlTransferParameters, data?: BufferSource): Promise<USBOutTransferResult> {
    const arg = data ? new DataView(data instanceof ArrayBuffer ? data : data.buffer, data instanceof ArrayBuffer ? 0 : data.byteOffset) : null;
    const done = (ok = true) => ({ status: ok ? 'ok' : 'stall', bytesWritten: data?.byteLength ?? 0 }) as USBOutTransferResult;
    if (this.measuring) await this.measuring;
    // the answer's byte is the firmware's radio_error_t, whose 1 is OK
    const put = async (c: string, body: Uint8Array) => done((await this.ask(c, body))[0] === 1);
    switch (s.request) {
      case 1: if (s.value > 1) return done(false); await this.mode(s.value); return done();
      case 6: return put('R', this.lastRate = be(arg!.getUint32(0, true), arg!.getUint32(4, true)));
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
    if (tag(b, 'NRD1') && b.length > HEAD) this.samples(u32(b, 4), u32(b, 8), b.subarray(HEAD));
    else if (tag(b, 'NRD0')) {
      const f = this.flood; if (!f) return;
      f.t1 = performance.now(); if (!f.packets++) f.t0 = f.t1; else f.bytes += b.length - 8;
    } else if (tag(b, 'NR\x01') && b.length >= 4) this.waiting.get(b[3])?.(b.slice(4));
  }
  private samples(seq: number, short: number, iq: Uint8Array): void {
    if (!this.streaming) return;
    this.arrived = true;
    const t = this.trial;
    if (t) {
      const now = performance.now();
      if (!t.packets) { t.t0 = now; t.first = seq; t.short0 = short; } else t.bytes += iq.length;
      t.t1 = now; t.packets++; t.last = Math.max(t.last, seq); t.short1 = short;
      return;
    }
    if (this.measuring) return;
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
      this.arrived = false;
      this.ask('H').then(() => {
        if (!this.streaming) return;
        if (this.arrived) this.listen(); else return this.mode(1);   // there, but not sending: started again
      }).catch(() => { if (this.opened) { this.shut(); this.onGone(); } });
    }, this.quietMs);
  }
}
