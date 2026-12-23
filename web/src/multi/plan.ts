/**
 * FORK: several radios at once: the rules, with no page behind them. Which radio is which, who may open it, where a found
 * signal goes, and the list of everything heard. multi/main.ts is the page, multi/deck.ts the side inside a panel.
 */
import type { DecodeEvent } from '../export/event.js';
import { blockedBecause, canTune, type AppNeeds, type RadioLimits } from '../radio.js';

/** The parts of a USBDevice that say which radio it is. */
export interface UsbId { vendorId: number; productId: number; serialNumber?: string }
export type Family = 'hackrf' | 'rtlsdr' | 'pluto';

/** One id per radio, in the order the browser lists them: two dongles with the same serial number get #2, #3... */
export function radioIds(devs: UsbId[]): string[] {
  const seen = new Map<string, number>();
  return devs.map(d => {
    const k = `${d.vendorId.toString(16)}:${d.productId.toString(16)}:${d.serialNumber ?? ''}`, n = (seen.get(k) ?? 0) + 1;
    seen.set(k, n);
    return n > 1 ? `${k}#${n}` : k;
  });
}
/** A PortaPack in Mayhem mode, which has to switch before it is a HackRF. */
export const isSerialId = (id: string) => id.startsWith('1d50:6018:');
export const familyOf = (id: string): Family => id.startsWith('1d50:') ? 'hackrf' : id.startsWith('0456:') || id.startsWith('456:') ? 'pluto' : 'rtlsdr';

export interface Panel { n: number; radio: string; app: string | null }

/** May panel `n` open radio `id`? '' when it may, else the panel number that has it. */
export function heldBy(panels: Panel[], n: number, id: string): number | '' {
  return panels.find(p => p.n !== n && p.radio === id)?.n ?? '';
}
/** A PortaPack plugged in again starts as a serial device, not as the HackRF its panel holds: the panel missing a HackRF gets it. */
const missesHackRf = (p: Panel) => familyOf(p.radio) === 'hackrf' && !isSerialId(p.radio);
/**
 * Whether panel `n` should connect to a radio that just appeared: its own, the HackRF its PortaPack came back as, or that
 * PortaPack plugged in again. `down`: the panels with no radio running.
 */
export function comesBack(panels: Panel[], n: number, id: string, switching: boolean, down: number[] = []): boolean {
  const me = panels.find(p => p.n === n);
  if (!me || heldBy(panels, n, id) !== '') return false;
  if (isSerialId(id) && me.radio !== id) return panels.find(p => down.includes(p.n) && missesHackRf(p))?.n === n;
  return me.radio === id || (switching && isSerialId(me.radio) && familyOf(id) === 'hackrf' && !isSerialId(id));
}
/** The panels to open with: last time's whose radios are here, then a new one for each radio not yet in one. */
export function openingPanels(saved: Panel[], here: string[], max: number): Panel[] {
  const out: Panel[] = [], used = new Set<string>();
  const back = here.filter(id => isSerialId(id) && !saved.some(p => p.radio === id));
  saved = saved.map(p => !here.includes(p.radio) && missesHackRf(p) && back.length ? { ...p, radio: back.shift()! } : p);
  for (const p of saved) if (here.includes(p.radio) && !used.has(p.radio) && out.length < max) { used.add(p.radio); out.push({ ...p, n: out.length + 1 }); }
  for (const id of here) if (!used.has(id) && out.length < max) { used.add(id); out.push({ n: out.length + 1, radio: id, app: null }); }
  return out;
}
/** Saved panels, or none when what is stored is not that. */
export function readPanels(raw: string | null): Panel[] {
  try {
    const v: unknown = JSON.parse(raw ?? '[]');
    return Array.isArray(v) ? v.filter((p): p is Panel => typeof p?.radio === 'string' && (p.app === null || typeof p.app === 'string')) : [];
  } catch { return []; }
}

/** What a panel says about itself, a few times a second. */
export interface DeckState {
  app: string | null; title: string; hz: number; mode: string;
  /** The radio's name once it is known, else ''. */
  label: string; running: boolean; limits: RadioLimits | null;
}
export type Peer = { n: number; state: DeckState | null };

/** Which panel should listen to `hz`: a running radio that reaches it, one that is not searching first. */
export function listenerFor(peers: Peer[], from: number, hz: number): number | null {
  const able = peers.filter(p => p.n !== from && p.state?.running && p.state.limits && canTune(p.state.limits, hz));
  return (able.find(p => !SEARCHING.has(p.state!.app ?? '')) ?? able[0])?.n ?? null;
}
/** The apps that look for signals: a tap on one of theirs goes to another radio, and the search goes on. */
export const SEARCHING: ReadonlySet<string> = new Set(['search', 'lookingglass']);

/** Which other panel's radio can run an app this one can't. */
export function runnerFor(peers: Peer[], from: number, needs: AppNeeds | undefined): number | null {
  return peers.find(p => p.n !== from && p.state?.running && p.state.limits && !blockedBecause(needs, p.state.limits))?.n ?? null;
}

/** Not for a panel: transmitting next to another receiver, and the firmware tool, which takes a radio for itself. */
export const NOT_IN_PANEL: ReadonlySet<string> = new Set(['transmit', 'troll', 'duplex', 'doppler', 'firmware']);

/** Saved settings that belong to a radio, not to the browser: each radio type has its own copy. */
export const PER_RADIO: ReadonlySet<string> = new Set(['mm.radio.pref', 'mayhem.dial', 'mayhem.gain', 'mayhem.gain.pro', 'mm.antennas']);
export interface Store { getItem(k: string): string | null; setItem(k: string, v: string): void }
/** Where a key is kept for a radio type; read falls back to the ordinary page's until this radio has its own. */
export const scopedKey = (k: string, scope: string) => (PER_RADIO.has(k) ? `${k}@${scope}` : k);

export interface HeardRow { id: string; panel: number; at: number; what: string; text: string; times: number }
type Row = Record<string, unknown>;
const s = (v: unknown) => (v === undefined || v === null || v === '' ? '' : String(v));
const mhz = (hz?: number) => (hz ? `${(hz / 1e6).toFixed(3)} MHz` : '');

/** One line for the list, or null for what is not worth one (raw frames). `key` is the same for the same thing heard again. */
export function heard(ev: DecodeEvent): { key: string; what: string; text: string } | null {
  const d: Row = ev.data ?? {};
  switch (ev.kind) {
    case 'line': return ev.text ? { key: `l:${ev.app}:${ev.text}`, what: ev.app, text: ev.text } : null;
    case 'adsb.aircraft': {
      const more = [d.alt !== undefined ? `${s(d.alt)} ft` : '', typeof d.gs === 'number' ? `${Math.round(d.gs)} kt` : ''].filter(Boolean).join(' · ');
      return { key: `a:${s(d.icao)}`, what: 'aircraft', text: [s(d.flight).trim() || s(d.icao), more].filter(Boolean).join(' · ') };
    }
    case 'ais.vessel': return { key: `v:${s(d.mmsi)}`, what: 'ship', text: [s(d.name).trim() || `MMSI ${s(d.mmsi)}`, s(d.type)].filter(Boolean).join(' · ') };
    case 'aprs.station': { const c = s(d.call ?? d.callsign ?? d.src); return { key: `s:${c}`, what: 'station', text: [c, s(d.comment)].filter(Boolean).join(' · ') }; }
    case 'device': {
      const name = s(d.model) || 'device', id = s(d.id);
      const vals = Object.entries(d).filter(([k, v]) => !['model', 'id', 'time', 'mic', 'protocol', 'raw'].includes(k) && (typeof v === 'number' || typeof v === 'string')).slice(0, 4).map(([k, v]) => `${k.replace(/_/g, ' ')} ${s(v)}`);
      return { key: `d:${name}:${id}`, what: 'device', text: [name + (id ? ` ${id}` : ''), ...vals].join(' · ') };
    }
    case 'jam.alert': return { key: `j:${s(ev.text)}:${ev.t}`, what: 'jamming', text: `${s(ev.text)} ${mhz(ev.centerHz)}`.trim() };
    default: return null;
  }
}

/** Everything heard, newest first. The same aircraft, ship or device again moves its line up instead of adding one. */
export class HeardList {
  private rows = new Map<string, HeardRow>();
  constructor(private readonly max = 300) {}
  add(panel: number, ev: DecodeEvent, now = Date.now()): boolean {
    const h = heard(ev);
    if (!h) return false;
    const id = `${panel}|${h.key}`, was = this.rows.get(id);
    this.rows.delete(id);     // a Map keeps insertion order: out and in again puts it last
    this.rows.set(id, { id, panel, at: now, what: h.what, text: h.text, times: (was?.times ?? 0) + 1 });
    while (this.rows.size > this.max) this.rows.delete(this.rows.keys().next().value!);
    return true;
  }
  list(): HeardRow[] { return [...this.rows.values()].reverse(); }
  drop(panel: number): void { for (const [k, r] of this.rows) if (r.panel === panel) this.rows.delete(k); }
  clear(): void { this.rows.clear(); }
}
