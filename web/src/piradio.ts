/**
 * FORK: an RTL-SDR on a Raspberry Pi, used over the network as if it were plugged in here.
 *
 * The Pi runs pi/mayhem_pi.py, which serves this very app and the samples of the dongle attached to it. A page that
 * came from a Pi carries a <meta name="mayhem-pi"> naming it; on any other page nothing here does anything. This is
 * how an iPhone, whose browsers have no WebUSB, gets a radio.
 *
 * To the app it is an ordinary RTL-SDR ([PiRadio] is an [RtlSdr], and [piDevice] stands in for its USB device), so
 * every app, the RADIO panel and the decoders treat it as one. Only the bottom layer differs: librtlsdr on the Pi does
 * the register work, and one WebSocket (wss, same origin, /iq) carries settings up and samples down:
 *
 *   up    text    {"type":"set", rate, freq, gain (tenths of a dB, -1 the tuner's own AGC), ppm, direct, rtlAgc, bias}
 *   down  text    hello (what the dongle is) · rate (what follows is at this rate) · tuned (what follows is at this
 *                 frequency) · gap (this many samples were left out here, the network being behind) · error
 *   down  binary  offset-binary I/Q, as the dongle gives it
 *
 * One page has the radio at a time, the last to ask. The one before is told (close code 4001) and does not fight back.
 */
import { shellSocket } from './iosapp.js';
import { GAIN_AUTO, RtlSdr } from './rtlsdr.js';
import type { RadioEvents } from './radio.js';

/** Close codes of the Pi's own: another page took the radio; the radio could not be opened or has gone. */
export const PI_TAKEN = 4001, PI_FAILED = 4002;
const HF_BELOW_HZ = 24_000_000;
const OPEN_MS = 8_000;

/** The name of the Pi this page came from, or null. */
export function piHost(): string | null {
  if (typeof document === 'undefined') return null;
  return document.querySelector<HTMLMetaElement>('meta[name="mayhem-pi"]')?.content || null;
}

let made: USBDevice | null | undefined;
/** The Pi's dongle as a device the app can list, prefer and connect to; null on a page that did not come from a Pi. */
export function piDevice(): USBDevice | null {
  if (made === undefined) {
    const host = piHost();
    made = host ? { vendorId: 0x0bda, productId: 0x2838, productName: `on ${host}`, manufacturerName: 'Raspberry Pi', serialNumber: `pi-${host}`, opened: false } as unknown as USBDevice : null;
  }
  return made;
}
/** In the iPhone app (iosapp.ts) a Pi is a device of its own, carrying the address the app reaches it at. */
const appHost = (d: USBDevice | null | undefined): string | undefined => (d as { piHost?: string } | null | undefined)?.piHost;
export const isPiDevice = (d: USBDevice | null | undefined): boolean => !!d && (d === made || !!appHost(d));
export const piNameOf = (d: USBDevice | null | undefined): string => appHost(d) ?? piHost() ?? 'the Pi';

/** Everything the Pi is told, in one message, so nothing can arrive half changed. */
export interface PiSettings { rate: number; freq: number; gain: number; ppm: number; direct: boolean; rtlAgc: boolean; bias: boolean }
type Down = { type: 'hello'; name: string; tuner: string } | { type: 'rate'; hz: number } | { type: 'tuned'; hz: number }
  | { type: 'gap'; samples: number } | { type: 'error'; message: string };

/** The part of WebSocket used, so a test can stand in for it. */
export type SocketLike = Pick<WebSocket, 'send' | 'close' | 'binaryType' | 'onmessage' | 'onclose' | 'onerror'>;

export class PiRadio extends RtlSdr {
  private sock: SocketLike | null = null;
  private halt = false;
  private bias = false;
  private told = '';
  private freqNow = 0;
  private rateNow = 0;
  /** Why the connection ended, for [run]. */
  private end: { code: number; reason: string } | null = null;
  private wake: (() => void) | null = null;
  private giveUp: (() => void) | null = null;
  /** Wait before asking again for a radio that was lost (the phone slept, the Wi-Fi dropped), ms. */
  retryMs = 1_500;

  constructor(dev: USBDevice, private readonly out: RadioEvents,
              private readonly dial: (query: string) => SocketLike = q => appHost(dev) ? shellSocket(`wss://${appHost(dev)}/iq${q}`) : new WebSocket(new URL(`./iq${q}`, location.href.replace(/^http/, 'ws')))) {
    super(dev, out);
  }

  /** This page, so the Pi can tell it coming back from another device; and whether it has had the radio already. */
  private readonly me = Math.random().toString(36).slice(2, 12);
  private had = false;

  override async open(): Promise<void> {
    this.halt = false; this.end = null; this.told = '';
    const s = this.sock = this.dial(`?id=${this.me}${this.had ? '&again=1' : ''}`);   // coming back by itself never takes it from someone else
    s.binaryType = 'arraybuffer';
    await new Promise<void>((ok, no) => {
      const t = setTimeout(() => { this.sock = null; s.close(); no(new Error('the Pi did not answer')); }, OPEN_MS);
      this.giveUp = () => { clearTimeout(t); no(new Error('stopped')); };   // no effect once open
      s.onclose = e => {
        clearTimeout(t);
        if (this.sock === s) { this.sock = null; this.end = { code: e.code, reason: e.reason }; this.poke(); }
        no(new Error(e.reason || 'the Pi did not answer'));
      };
      s.onerror = () => { /* a close always follows, and says more */ };
      s.onmessage = e => {
        if (this.sock !== s) return;
        if (typeof e.data !== 'string') { this.samples(e.data as ArrayBuffer); return; }
        const m = JSON.parse(e.data) as Down;
        if (m.type === 'hello') { clearTimeout(t); this.had = true; this.hello(m); ok(); } else this.news(m);
      };
    });
  }

  /** Runs until stopped, taken over, or the Pi's radio fails. A connection merely lost is made again. */
  override async run(): Promise<void> {
    if (this.running) return;
    this.running = true;
    const poll = setInterval(() => this.sync(), 50);
    try {
      this.sync();
      while (!this.halt) {
        if (!this.end) { await this.pause(1_000); continue; }
        const { code, reason } = this.end;
        if (code === PI_TAKEN) { this.out.onLog('Pi radio error: another phone or computer has it now'); break; }
        if (code === PI_FAILED) { this.out.onLog(`Pi radio error: ${reason}`); break; }
        this.out.onStatus('lost the Pi, connecting again…');
        await this.pause(this.retryMs);
        if (this.halt) break;
        try { await this.open(); this.sync(); this.out.onLog('Pi radio: connected again'); }
        catch (e) { this.end ??= { code: 0, reason: (e as Error).message }; }
      }
    } finally {
      clearInterval(poll);
      this.shut();
      this.running = false;
      this.out.onLog('Pi radio: stopped');
    }
  }

  override stop(): void { this.halt = true; this.shut(); this.giveUp?.(); this.poke(); }
  override releaseNow(): void { this.stop(); }
  override async setBiasTee(on: boolean): Promise<void> { this.bias = on; this.sync(); }

  /** What the Pi should be doing now. */
  wanted(): PiSettings {
    return {
      rate: Math.round(this.targetRateHz), freq: Math.round(this.targetFreqHz), ppm: Math.round(this.ppm),
      gain: this.tunerAgc ? GAIN_AUTO : this.targetGainTenthDb, rtlAgc: this.rtlAgc, bias: this.bias,
      direct: this.caps.directSampling && this.directSamplingAllowed && this.targetFreqHz < HF_BELOW_HZ,
    };
  }

  /** Tell the Pi what changed since it was last told. The app sets plain fields, so this is asked often. */
  private sync(): void {
    if (!this.sock || !this.running) return;
    const msg = JSON.stringify({ type: 'set', ...this.wanted() });
    if (msg === this.told) return;
    this.told = msg;
    this.sock.send(msg);
  }

  private hello(m: { name: string; tuner: string }): void {
    this.tuner = m.tuner;
    this.label = m.name;
    this.freqNow = this.rateNow = 0;
    this.setDirectSampling(this.directSamplingAllowed);   // the floor of the range follows the tuner found
    this.out.onLog(`Pi radio: ${m.name}, tuner ${m.tuner || 'unknown'}`);
  }

  private news(m: Down): void {
    if (m.type === 'rate') {
      this.rateNow = m.hz;
      // up to a second may be queued on the way before the Pi leaves anything out, so a shorter stall is no loss
      this.delivery.restart(m.hz, performance.now(), m.hz, 32_768);
    } else if (m.type === 'tuned') {
      this.freqNow = m.hz;
      this.status();
    } else if (m.type === 'gap') {
      this.out.onGap?.({ lost: m.samples, back: 0, slack: 0 });
    } else if (m.type === 'error') this.out.onLog(`Pi radio: ${m.message}`);
  }

  private lastStatus = 0;
  private status(): void {
    this.lastStatus = performance.now();
    this.out.onStatus(`${this.label} · ${(this.freqNow / 1e6).toFixed(3)} MHz`);
  }

  private samples(data: ArrayBuffer): void {
    if (this.halt || !this.rateNow) return;
    const raw = new Uint8Array(data);
    for (let k = 0; k < raw.length; k++) raw[k] ^= 0x80;   // offset binary to signed, as rtlsdr.ts does
    this.delivery.push(raw.length >> 1, performance.now());   // its share only: the Pi says exactly where a gap is
    this.out.onIq(new Int8Array(data));
    this.sync();
    if (performance.now() - this.lastStatus > 1000) this.status();
  }

  private shut(): void { const s = this.sock; this.sock = null; if (s) { s.onmessage = s.onclose = null; s.close(); } }
  private poke(): void { const w = this.wake; this.wake = null; w?.(); }
  private pause(ms: number): Promise<void> {
    return new Promise(r => { const t = setTimeout(() => { this.wake = null; r(); }, ms); this.wake = () => { clearTimeout(t); r(); }; });
  }
}
