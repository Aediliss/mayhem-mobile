/**
 * FORK: the app running as one panel of the several-radios page (multi.html). Null on the ordinary page, where nothing here
 * does anything. main.ts imports this file FIRST: its settings are read while the other modules load, and a panel's gain,
 * dial and antennas are its own radio's.
 */
import { EventAdapter, type DecodeEvent } from '../export/event.js';
import { NOT_IN_PANEL, PER_RADIO, familyOf, radioIds, scopedKey, type DeckState } from './plan.js';

/** What the page around the panels offers them (window.mmShell there). */
export interface Shell {
  /** The radio this panel is for. */
  radioOf(n: number): string;
  /** The app to open with. */
  appOf(n: number): string | null;
  /** Take a radio for this panel: 0, or the number of the panel that has it. */
  take(n: number, id: string): number;
  holder(n: number, id: string): number;
  comesBack(n: number, id: string, switching: boolean): boolean;
  heard(n: number, evs: DecodeEvent[]): void;
  handOff(n: number, hz: number, mode: string): boolean;
  offer(n: number, app: string, title: string): boolean;
  wantsSound(n: number): boolean;
}
/** What a panel offers the page (window.mmDeck in its frame). */
export interface DeckApi {
  state(): DeckState;
  listen(hz: number, mode: string): void;
  open(app: string): void;
  sound(): void;
  stop(): Promise<void>;
}

/** Worker messages the combined list uses; the rest (audio, spectra, raw frames) are not looked at. */
const LISTED = new Set(['packet', 'aircraft', 'table', 'stations', 'r433', 'jamAlert']);

export class Deck {
  /** Set by an app switch made on purpose, so an app this radio can't run opens anyway ("stay here"). */
  stay = false;
  constructor(readonly n: number, private readonly shell: Shell) {}
  get quiet(): boolean { return !this.shell.wantsSound(this.n); }
  get app(): string | null { return this.shell.appOf(this.n); }
  hides(app: string | null | undefined): boolean { return !!app && NOT_IN_PANEL.has(app); }
  private async idOf(d: USBDevice): Promise<string> {
    const ds = await navigator.usb.getDevices(), i = ds.indexOf(d);
    return i >= 0 ? radioIds(ds)[i] : radioIds([...ds, d]).pop()!;
  }
  /** This panel's radio among those the browser allows. */
  async mine(): Promise<USBDevice | undefined> {
    const ds = await navigator.usb.getDevices(), i = radioIds(ds).indexOf(this.shell.radioOf(this.n));
    return i >= 0 ? ds[i] : undefined;
  }
  /** Before a radio is opened: '' when it is this panel's now, else why not. */
  async take(d: USBDevice): Promise<string> {
    const other = this.shell.take(this.n, await this.idOf(d));
    return other ? `Panel ${other} is using that radio. Pick another one here, or close panel ${other} first.` : '';
  }
  /** Which other panel has this radio, 0 for none. */
  async holder(d: USBDevice): Promise<number> { return this.shell.holder(this.n, await this.idOf(d)); }
  async comesBack(d: USBDevice, switching: boolean): Promise<boolean> { return this.shell.comesBack(this.n, await this.idOf(d), switching); }
  handOff(hz: number, mode: string): boolean { return this.shell.handOff(this.n, hz, mode); }
  /** Offer an app this radio can't run to a panel that can. True when the question is on screen. */
  offer(app: string, title: string): boolean { if (this.stay) { this.stay = false; return false; } return this.shell.offer(this.n, app, title); }
  /** Everything the decoders say, for the combined list. */
  tap(worker: Worker, ctx: () => { app: string; centerHz: number; freqHz: number }): void {
    const adapter = new EventAdapter();
    worker.addEventListener('message', (e: MessageEvent) => {
      const m = e.data as { type?: string } | null;
      if (!m?.type || !LISTED.has(m.type)) return;
      const evs = adapter.map(m as Record<string, unknown>, ctx());
      if (evs.length) this.shell.heard(this.n, evs);
    });
  }
  attach(api: DeckApi): void { (window as unknown as { mmDeck: DeckApi }).mmDeck = api; }
}

function find(): Deck | null {
  if (typeof window === 'undefined' || typeof location === 'undefined') return null;
  const n = Number(new URLSearchParams(location.search).get('panel'));
  if (!n || window.parent === window) return null;
  let shell: Shell | undefined;
  try { shell = (window.parent as unknown as { mmShell?: Shell }).mmShell; } catch { /* another site's page around us */ }
  if (!shell) return null;
  // this radio's own gain, dial and antennas
  try {
    const scope = familyOf(shell.radioOf(n)), get = Storage.prototype.getItem, set = Storage.prototype.setItem, local = window.localStorage;
    Storage.prototype.getItem = function (this: Storage, k: string) { return this === local && PER_RADIO.has(k) ? get.call(this, scopedKey(k, scope)) ?? get.call(this, k) : get.call(this, k); };
    Storage.prototype.setItem = function (this: Storage, k: string, v: string) { set.call(this, this === local ? scopedKey(k, scope) : k, v); };
  } catch { /* storage blocked */ }
  document.documentElement.classList.add('deck');
  const st = document.createElement('style');
  st.textContent = '.deck #nav-chat,.deck #chat-btn,.deck #mute,.deck #nav-mute,.deck #start-here{display:none!important}';
  document.head.append(st);
  return new Deck(n, shell);
}
export const deck: Deck | null = find();
