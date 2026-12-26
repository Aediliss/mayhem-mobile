/**
 * FORK: the page inside the iPhone and iPad app (ios/).
 *
 * That app is a thin shell: it shows the published web app, so whatever is published here is what it runs. What an
 * iPhone's browser cannot do, reach a radio, the shell offers as plain pipes, and everything that knows about radios
 * stays on this side, where it is updated with the rest of the page:
 *
 *   to the shell   webkit.messageHandlers.mayhem.postMessage({op, ...}), answered with a promise ([ShellOp])
 *   from the shell the answers to `read`: what has come in since the last one, in base64, or null when the pipe has
 *                  closed. It is a run of records: u32 length (big-endian, of the payload) · u8 type (REC) · payload
 *
 * (An https page may not fetch() from a scheme of the app's own: WebKit counts it as mixed content.)
 *
 * On top of the pipes this module gives the page a `navigator.usb` of its own, holding the radios the app can reach: a
 * HackRF on the USB-C port (netrf.ts) and an RTL-SDR on a Raspberry Pi (piradio.ts). The rest of the page connects,
 * lists, remembers and forgets them as it does USB radios in Chrome. Imported first in main.ts; anywhere but in the
 * app it does nothing.
 */
import { NetRfDevice, type NetRfModel, type NetRfSpeed, type SpeedStore } from './netrf.js';
import type { SocketLike } from './piradio.js';

/** Record types on a pipe. */
export const REC = { data: 0, text: 1, open: 2, close: 3 } as const;
/** What the shell is asked. A `read` is answered once there is something, and the page asks again when it is done with it. */
export type ShellOp =
  | { op: 'reach'; host: string; port: number; ms: number }
  | { op: 'udp'; host: string; port: number }
  | { op: 'ws'; url: string }
  | { op: 'send'; id: number; text?: string; b64?: string }
  | { op: 'read'; id: number }
  | { op: 'close'; id: number }
  | { op: 'awake'; on: boolean };
type Shell = { postMessage(m: ShellOp): Promise<unknown> };

const shell = (): Shell | null => (globalThis as { webkit?: { messageHandlers?: { mayhem?: Shell } } }).webkit?.messageHandlers?.mayhem ?? null;
/** Whether this page is running inside the iPhone and iPad app. */
export const inIosApp = (): boolean => !!shell();
const ask = async <T>(m: ShellOp): Promise<T> => { const s = shell(); if (!s) throw new Error('not in the app'); return await s.postMessage(m) as T; };

/** Cuts a stream of bytes, arriving in any pieces, back into records. */
export class Records {
  private held: Uint8Array = new Uint8Array(0);
  constructor(private readonly out: (type: number, body: Uint8Array) => void) {}
  push(chunk: Uint8Array): void {
    let b = chunk;
    if (this.held.length) { b = new Uint8Array(this.held.length + chunk.length); b.set(this.held); b.set(chunk, this.held.length); }
    let p = 0;
    while (b.length - p >= 5) {
      const n = ((b[p] << 24) | (b[p + 1] << 16) | (b[p + 2] << 8) | b[p + 3]) >>> 0;
      if (b.length - p < 5 + n) break;
      this.out(b[p + 4], b.subarray(p + 5, p + 5 + n));
      p += 5 + n;
    }
    this.held = b.slice(p);
  }
}

/** Bytes from base64, by the browser's own decoder where it has one (Safari 18.2). */
export function unb64(s: string): Uint8Array {
  const own = (Uint8Array as unknown as { fromBase64?: (s: string) => Uint8Array }).fromBase64;
  if (own) return own.call(Uint8Array, s);
  const t = atob(s), b = new Uint8Array(t.length);
  for (let i = 0; i < b.length; i++) b[i] = t.charCodeAt(i);
  return b;
}
/** Reads a pipe to its end. */
async function pump(id: number, rec: (type: number, body: Uint8Array) => void): Promise<void> {
  const cut = new Records(rec);
  for (;;) {
    const s = await ask<string | null>({ op: 'read', id });
    if (s === null || s === undefined) return;
    cut.push(unb64(s));
  }
}
const b64 = (u: Uint8Array): string => btoa(String.fromCharCode(...u));

/** Datagrams to and from one address. */
export interface Datagrams {
  /** The port this side has, which a radio is told to send to. */
  readonly port: number;
  send(b: Uint8Array): void;
  close(): void;
  onPacket: ((b: Uint8Array) => void) | null;
}
export async function openDatagrams(host: string, port: number): Promise<Datagrams> {
  const { id, port: mine } = await ask<{ id: number; port: number }>({ op: 'udp', host, port });
  const d: Datagrams = {
    port: mine, onPacket: null,
    send: b => { void ask({ op: 'send', id, b64: b64(b) }).catch(() => undefined); },   // a datagram may be lost anyway: whoever sent it asks again
    close: () => { d.onPacket = null; void ask({ op: 'close', id }).catch(() => undefined); },
  };
  pump(id, (t, b) => { if (t === REC.data) d.onPacket?.(b); }).catch(() => undefined);
  return d;
}

/** A WebSocket made by the app and not the page, so a Raspberry Pi with a certificate of its own can be reached. */
export function shellSocket(url: string): SocketLike {
  let id = 0, gone = false;
  const s = { binaryType: 'arraybuffer', onmessage: null, onclose: null, onerror: null } as unknown as SocketLike & { onmessage: ((e: MessageEvent) => void) | null; onclose: ((e: CloseEvent) => void) | null };
  const end = (code: number, reason: string) => { if (gone) return; gone = true; s.onclose?.({ code, reason } as CloseEvent); };
  s.send = m => { if (id && !gone) void ask({ op: 'send', id, text: String(m) }).catch(() => undefined); };
  s.close = () => { if (id && !gone) void ask({ op: 'close', id }).catch(() => undefined); gone = true; };
  void (async () => {
    try {
      const r = await ask<{ id: number }>({ op: 'ws', url });
      id = r.id;
      if (gone) { void ask({ op: 'close', id }).catch(() => undefined); return; }
      await pump(id, (t, b) => {
        if (gone) return;
        if (t === REC.data) s.onmessage?.({ data: b.slice().buffer } as MessageEvent);
        else if (t === REC.text) s.onmessage?.({ data: new TextDecoder().decode(b) } as MessageEvent);
        else if (t === REC.close) { const c = JSON.parse(new TextDecoder().decode(b)) as { code: number; reason: string }; end(c.code, c.reason); }
      });
      end(0, '');
    } catch (e) { end(0, (e as Error).message); }
  })();
  return s;
}

// ---- the radios the app can reach ------------------------------------------------------------------------------

/** One the user has chosen before. */
type Known = { kind: 'netrf'; model: NetRfModel } | { kind: 'pi'; host: string };
const KEY = 'mayhem.ios.radios';
const same = (a: Known, b: Known) => a.kind === 'netrf' ? b.kind === 'netrf' : b.kind === 'pi' && a.host === b.host;

/** What was typed for the Pi as host or host:port, or null when it is not an address. */
export function piAddress(typed: string): string | null {
  const t = typed.trim().toLowerCase().replace(/^(https?|wss?):\/\//, '').replace(/\/.*$/, '');
  if (!/^[a-z0-9]([a-z0-9.-]*[a-z0-9])?(:\d{1,5})?$/.test(t)) return null;
  return /[.:]/.test(t) || t === 'localhost' ? t : `${t}.local`;
}

/** The app's stand-in for a USB device: what piradio.ts needs to know is `piHost`. */
export type PiDevice = USBDevice & { piHost: string };

/** The speed found for each HackRF on this phone. The number is raised when measuring again is worth it. */
const speedStore = (model: NetRfModel): SpeedStore => {
  const key = `mayhem.netrf.speed.2.${model}`;
  return {
    load: () => { try { const s = JSON.parse(localStorage.getItem(key) ?? 'null') as NetRfSpeed | null; return s && s.rate >= 1e6 && s.rate <= 20e6 && s.payload >= 64 && s.payload <= 1400 ? s : null; } catch { return null; } },
    save: s => { try { localStorage.setItem(key, JSON.stringify(s)); } catch { /* measured again next time */ } },
  };
};

export class AppRadios extends EventTarget {
  private readonly made = new Map<string, USBDevice>();
  private polling = false;
  /** Whether the HackRF answered when last asked, so its arrival can be told. */
  private there = false;
  constructor(private readonly pick: (now: Known[]) => Promise<Known | null>) { super(); }

  known(): Known[] { try { const v = JSON.parse(localStorage.getItem(KEY) ?? '[]') as Known[]; return Array.isArray(v) ? v : []; } catch { return []; } }
  private keep(l: Known[]): void { try { localStorage.setItem(KEY, JSON.stringify(l)); } catch { /* asked again next time */ } }

  private device(k: Known): USBDevice {
    const id = k.kind === 'pi' ? `pi-${k.host}` : `netrf-${k.model}`;
    let d = this.made.get(id);
    if (!d) {
      const forget = async () => { this.keep(this.known().filter(x => !same(x, k))); };
      d = k.kind === 'pi'
        ? { vendorId: 0x0bda, productId: 0x2838, productName: `on ${k.host}`, manufacturerName: 'Raspberry Pi', serialNumber: id, opened: false, piHost: k.host, forget } as unknown as USBDevice
        : Object.assign(new NetRfDevice(k.model, openDatagrams, () => this.left(d!)), { forget, speeds: speedStore(k.model) }) as unknown as USBDevice;
      this.made.set(id, d);
    }
    return d;
  }
  private tell(type: 'connect' | 'disconnect', device: USBDevice): void { this.dispatchEvent(Object.assign(new Event(type), { device })); }
  private left(d: USBDevice): void { this.there = false; this.tell('disconnect', d); }

  private async present(k: Known): Promise<boolean> {
    if (k.kind === 'netrf') { const d = this.device(k) as unknown as NetRfDevice; return d.opened || (this.there = await d.answers()); }
    const [host, port] = k.host.split(':');
    return ask<boolean>({ op: 'reach', host, port: Number(port ?? 443), ms: 1500 }).catch(() => false);
  }

  /** As WebUSB: the radios allowed before that are there now. */
  async getDevices(): Promise<USBDevice[]> {
    const ks = this.known(), here = await Promise.all(ks.map(k => this.present(k)));
    this.watch();
    return ks.filter((_, i) => here[i]).map(k => this.device(k));
  }
  /** As WebUSB: the chooser. */
  async requestDevice(): Promise<USBDevice> {
    const k = await this.pick(this.known());
    if (!k) throw Object.assign(new Error('No device selected.'), { name: 'NotFoundError' });
    this.keep([k, ...this.known().filter(x => !same(x, k))]);
    this.watch();
    return this.device(k);
  }
  /** A HackRF chosen before is looked for while it is away, so plugging it in is enough. */
  private watch(): void {
    if (this.polling) return;
    this.polling = true;
    const look = async () => {
      const k = this.known().find(x => x.kind === 'netrf');
      if (k && !document.hidden) {
        const before = this.there, d = this.device(k);
        if (!d.opened && await this.present(k) && !before) this.tell('connect', d);
      }
      setTimeout(() => void look(), 3000);
    };
    setTimeout(() => void look(), 3000);
  }
}

// ---- the chooser -----------------------------------------------------------------------------------------------

function chooser(now: Known[]): Promise<Known | null> {
  return new Promise(res => {
    const pi = now.find(k => k.kind === 'pi');
    const box = document.createElement('dialog');
    box.className = 'iosradio';
    box.innerHTML = `<h3>CHOOSE A RADIO</h3>
      <h4>HackRF on the USB-C port</h4>
      <div class="ir-two"><button class="act" data-r="pro">HACKRF PRO</button>
      <button class="act" data-r="one">HACKRF ONE</button></div>
      <p>It needs iPhone support in its firmware first: on a computer, open this app in Chrome, then Settings, Firmware, ADD IPHONE SUPPORT. On a PortaPack, open HackRF mode before plugging it in.</p>
      <h4>RTL-SDR on a Raspberry Pi</h4>
      <form><input class="txin" name="host" placeholder="mayhem.local" autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="go" aria-label="The Pi's address"><button class="act">CONNECT</button></form>
      <p data-bad hidden>That is not an address. Use the Pi's name, such as mayhem.local, or its number, such as 192.168.1.20.</p>
      <button class="chip" data-r="">CANCEL</button>`;
    const input = box.querySelector('input')!;
    if (pi?.kind === 'pi') input.value = pi.host;
    const done = (k: Known | null) => { box.remove(); res(k); };
    box.addEventListener('cancel', () => done(null));
    box.addEventListener('click', e => {
      const r = (e.target as HTMLElement).closest<HTMLElement>('[data-r]')?.dataset.r;
      if (r !== undefined) done(r === 'pro' || r === 'one' ? { kind: 'netrf', model: r } : null);
    });
    box.querySelector('form')!.addEventListener('submit', e => {
      e.preventDefault();
      const host = piAddress(input.value || input.placeholder);
      if (host) done({ kind: 'pi', host }); else box.querySelector<HTMLElement>('[data-bad]')!.hidden = false;
    });
    document.body.append(box);
    box.showModal();
    (document.activeElement as HTMLElement | null)?.blur();   // no keyboard until the address is tapped
  });
}

// ---- keeping up with the published app ---------------------------------------------------------------------------

/** Away at least this long, and the page may be loaded afresh when it comes back. */
const AWAY_MS = 10 * 60_000;
/**
 * iOS keeps an app it has put aside for days, and coming back to it loads nothing. So when it comes back after a while
 * and a newer version is out, the page loads again, unless a radio is in use.
 */
function keepUp(busy: () => boolean): void {
  const published = async () => (await (await fetch('./version.json', { cache: 'no-store' })).json() as { commit: string }).commit;
  let mine = '', hid = 0;
  published().then(c => { mine = c; }, () => undefined);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { hid = Date.now(); return; }
    if (!hid || Date.now() - hid < AWAY_MS) return;
    published().then(c => { if (!mine) mine = c; else if (c !== mine && !busy()) location.reload(); }, () => undefined);
  });
}

let radios: AppRadios | null = null;
if (inIosApp()) {
  radios = new AppRadios(chooser);
  Object.defineProperty(navigator, 'usb', { value: radios, configurable: true });
  // without this the ring switch on the side of the phone silences the radio
  const session = (navigator as { audioSession?: { type: string } }).audioSession;
  if (session) {
    session.type = 'playback';
    const md = navigator.mediaDevices, mic = md?.getUserMedia.bind(md);
    if (mic) md.getUserMedia = c => { session.type = 'play-and-record'; return mic(c); };
  }
  if (!('wakeLock' in navigator)) {
    Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: {
      request: async () => { await ask({ op: 'awake', on: true }); return Object.assign(new EventTarget(), { release: () => ask({ op: 'awake', on: false }) }); },
    } });
  }
  keepUp(() => [...document.querySelectorAll('#connect')].some(b => b.textContent === 'DISCONNECT'));
}
