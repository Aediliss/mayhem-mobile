/**
 * FORK: who is working whom, for the lines on Ham Map and the JS8 map (the idea is QSO Studio's live map). A message sent
 * from one callsign to another is half of a contact; when the other end is heard answering, it is a whole one. A line needs
 * a grid square heard from both ends, on either mode, so most contacts wait for one before they show.
 */
import { gridToLatLon } from './callsign.js';
import type { GeoShape } from './geomap.js';
import { SPOT_MAX_AGE_MS, cleanCall, type HamSpot } from './ham-spots.js';

export type ContactMode = 'FT8' | 'JS8';
export interface HamContact {
  mode: ContactMode; a: string; b: string;
  /** Which of the two were heard sending to the other. */
  fromA: boolean; fromB: boolean; lastMs: number;
}

/** The two ends of an FT8-family message, "W9XYZ K1ABC -12": the second is the one sending. CQs and free text have none. */
export function ft8Pair(text: string): { from: string; to: string } | null {
  const t = text.trim().toUpperCase().split(/\s+/); if (t.length < 2 || t.length > 4) return null;
  const to = cleanCall(t[0]), from = cleanCall(t[1]);
  return to && from && to !== from ? { from, to } : null;
}

export class HamContacts {
  private readonly all = new Map<string, HamContact>();
  constructor(readonly maxAgeMs = SPOT_MAX_AGE_MS, readonly cap = 300) { }
  hear(mode: ContactMode, from: string, to: string, ms: number): void {
    const f = cleanCall(from), t = cleanCall(to); if (!f || !t || f === t) return;
    const [a, b] = f < t ? [f, t] : [t, f], id = `${mode}:${a}:${b}`, old = this.all.get(id);
    this.all.delete(id);
    this.all.set(id, { mode, a, b, fromA: f === a || !!old?.fromA, fromB: f === b || !!old?.fromB, lastMs: Math.max(ms, old?.lastMs ?? 0) });
    for (const k of this.all.keys()) { if (this.all.size <= this.cap) break; this.all.delete(k); }
  }
  ft8(text: string, ms: number): void { const p = ft8Pair(text); if (p) this.hear('FT8', p.from, p.to, ms); }
  /** Newest first, without the ones not heard for an hour. */
  list(now = Date.now()): HamContact[] {
    for (const [k, c] of this.all) if (now - c.lastMs > this.maxAgeMs) this.all.delete(k);
    return [...this.all.values()].sort((x, y) => y.lastMs - x.lastMs);
  }
  clear(): void { this.all.clear(); }
}
/** The one store the decoders write and the maps read. */
export const hamContacts = new HamContacts();

/** The shortest way over the globe between two places, in pieces where it crosses the date line. */
export function greatCircle(p: { lat: number; lon: number }, q: { lat: number; lon: number }): [number, number][][] {
  const r = Math.PI / 180, v = (x: { lat: number; lon: number }) => [Math.cos(x.lat * r) * Math.cos(x.lon * r), Math.cos(x.lat * r) * Math.sin(x.lon * r), Math.sin(x.lat * r)];
  const a = v(p), b = v(q), w = Math.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2])));
  if (w < 1e-6 || Math.PI - w < 1e-6) return w < 1 ? [] : [[[p.lat, p.lon], [q.lat, q.lon]]];
  const n = Math.max(2, Math.ceil(w / r / 3)), out: [number, number][][] = [[]];
  for (let i = 0; i <= n; i++) {
    const s = Math.sin((1 - i / n) * w) / Math.sin(w), t = Math.sin(i / n * w) / Math.sin(w), [x, y, z] = [0, 1, 2].map(k => s * a[k] + t * b[k]);
    const at: [number, number] = [Math.atan2(z, Math.hypot(x, y)) / r, Math.atan2(y, x) / r], seg = out[out.length - 1], last = seg[seg.length - 1];
    if (last && Math.abs(at[1] - last[1]) > 180) {   // over the date line: meet it on both sides
      const east = last[1] > 0 ? 180 : -180, f = (east - last[1]) / (at[1] + 2 * east - last[1]), lat = last[0] + f * (at[0] - last[0]);
      seg.push([lat, east]); out.push([[lat, -east], at]);
    } else seg.push(at);
  }
  return out.filter(s => s.length > 1);
}

/** Lines for the contacts whose two ends have a known grid: solid when both were heard, dashed when only one was. */
export function contactShapes(list: HamContact[], gridOf: (call: string) => string | undefined, o: { sel: string; id: (c: HamContact, call: string) => string; color: (m: ContactMode) => string }): GeoShape[] {
  return list.flatMap(c => {
    const p = gridToLatLon(gridOf(c.a) ?? ''), q = gridToLatLon(gridOf(c.b) ?? ''); if (!p || !q) return [];
    const both = c.fromA && c.fromB, who = c.fromA ? c.a : c.b, on = !!o.sel && (o.id(c, c.a) === o.sel || o.id(c, c.b) === o.sel);
    const label = both ? `${c.a} and ${c.b} · ${c.mode}` : `${who} to ${who === c.a ? c.b : c.a} · ${c.mode}`;
    return greatCircle(p, q).map(pts => ({ id: o.id(c, who), pts, line: true, dashed: !both, color: o.color(c.mode), sel: on, label }));
  });
}
/** A station's grid, whichever mode it was heard sending it on. */
export const spotGrid = (get: (id: string) => HamSpot | undefined) => (call: string): string | undefined => (get(`ft8:${call}`) ?? get(`js8:${call}`))?.grid;

const KEY = 'mayhem.hammap.contacts';
export const contactsOn = (): boolean => { try { return localStorage.getItem(KEY) !== '0'; } catch { return true; } };
export const setContactsOn = (on: boolean): void => { try { localStorage.setItem(KEY, on ? '1' : '0'); } catch { /* private window */ } };
