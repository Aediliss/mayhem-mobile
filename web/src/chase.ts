/**
 * FORK: chasing a weather balloon, the page's side without the page (no DOM; the screen is chase-ui.ts). Where to go (the
 * forecast landing, or where it lies), how long until it is down, which way and how far, and the signal meter for the last
 * stretch on foot. Receive only. Our own design.
 */
import type { SondeRow } from './dsp/sonde/track.js';

export interface Place { lat: number; lon: number }
/** A position of the person chasing: accuracy in m, course over ground in degrees (null standing still), m/s. */
export interface Fix extends Place { acc: number; ms: number; course: number | null; speed: number | null }

/** Kilometers and the bearing (degrees from north) from a to b. */
export function wayTo(a: Place, b: Place): { km: number; deg: number } {
  const r = Math.PI / 180, dLat = (b.lat - a.lat) * r, dLon = (b.lon - a.lon) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) ** 2;
  const y = Math.sin(dLon) * Math.cos(b.lat * r), x = Math.cos(a.lat * r) * Math.sin(b.lat * r) - Math.sin(a.lat * r) * Math.cos(b.lat * r) * Math.cos(dLon);
  return { km: 12_742 * Math.asin(Math.min(1, Math.sqrt(h))), deg: (Math.atan2(y, x) / r + 360) % 360 };
}

/** Nothing decoded for this long: the signal is lost, and what is shown is worked out from the last frame. */
export const LOST_S = 30;
/**
 * [aim]: 'landing' = the forecast, 'due' = the forecast, its time run out with nothing heard since (it should be down),
 * 'down' = it was heard lying there, 'seen' = no forecast, only where it was last heard, 'none' = no position at all.
 */
export interface Target { aim: 'landing' | 'due' | 'down' | 'seen' | 'none'; at: Place | null; /** Give or take, m. */ doubt: number; /** Seconds until it is down. */ inS: number | null; quietS: number; lost: boolean; rising: boolean }
export function targetOf(s: SondeRow, now: number): Target {
  const quietS = Math.max(0, (now - s.lastMs) / 1000), base = { quietS, lost: quietS > LOST_S, rising: s.phase === 'ascent' };
  const here = s.lat !== undefined && s.lon !== undefined ? { lat: s.lat, lon: s.lon } : null;
  // 'ground' is one not seen flying: before its launch, or lying there when the app was opened again
  if ((s.phase === 'landed' || s.phase === 'ground') && here) return { ...base, aim: 'down', at: s.rest ? { lat: s.rest.lat, lon: s.rest.lon } : here, doubt: 15, inS: null };
  if (s.predict) {
    // the forecast counts from the last frame, so it runs on while nothing is heard
    const inS = s.predict.inS - quietS;
    return { ...base, aim: inS <= 0 && base.lost ? 'due' : 'landing', at: { lat: s.predict.lat, lon: s.predict.lon }, doubt: s.predict.doubt, inS: Math.max(0, inS) };
  }
  return { ...base, aim: here ? 'seen' : 'none', at: here, doubt: 0, inS: null };
}
/** The countdown: to the second while it falls; on the way up the burst is still a guess, so whole minutes. */
export function countdown(inS: number, rough: boolean): string {
  const s = Math.max(0, Math.round(inS)), two = (n: number) => String(n).padStart(2, '0');
  if (rough) { const m = Math.max(1, Math.round(s / 60)); return m < 60 ? `~${m} min` : `~${Math.floor(m / 60)} h ${two(m % 60)}`; }
  return s < 3600 ? `${Math.floor(s / 60)}:${two(s % 60)}` : `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`;
}

/** The last stretch: it is down (or should be) and close by. Once there, a little further out before it is the road again. */
export const onFoot = (t: Target, km: number | null, was: boolean): boolean =>
  (t.aim === 'down' || t.aim === 'due' || (t.aim === 'landing' && t.inS !== null && t.inS < 60)) && (km === null || km < (was ? 1.5 : 1));

/** Which way the arrow points on a screen whose top faces `facing` (null: north is up). */
export const arrowDeg = (toDeg: number, facing: number | null): number => ((toDeg - (facing ?? 0)) % 360 + 360) % 360;
/** Where the person faces: the compass, else the course while really moving. */
export function facingOf(compass: number | null, fix: Fix | null, now: number): { deg: number; by: 'compass' | 'course' } | null {
  if (compass !== null) return { deg: compass, by: 'compass' };
  return fix && fix.course !== null && (fix.speed ?? 0) > 1.5 && now - fix.ms < 10_000 ? { deg: fix.course, by: 'course' } : null;
}
/** A ring of points around a place, for the map. */
export function ring(c: Place, m: number, n = 48): [number, number][] {
  const k = 111_320, w = Math.max(0.05, Math.cos(c.lat * Math.PI / 180));
  return Array.from({ length: n }, (_, i) => { const a = 2 * Math.PI * i / n; return [c.lat + m * Math.cos(a) / k, c.lon + m * Math.sin(a) / (k * w)]; });
}
/** The way there in the phone's map app. */
export const mapsUrl = (p: Place, walk: boolean): string => `https://www.google.com/maps/dir/?api=1&destination=${p.lat.toFixed(5)},${p.lon.toFixed(5)}&travelmode=${walk ? 'walking' : 'driving'}`;

/** What the worker measures at the chased frequency (dsp/sonde/front.ts), a few times a second. */
export interface MeterMsg { serial: string; hz: number; covered: boolean; levelDb: number; floorDb: number; snrDb: number; clip: number }
export interface Reading {
  /** dB over the quietest noise seen, with the radio's gain taken out; null when nothing is heard. */
  db: number | null;
  /** The strongest so far, and how long ago. */
  best: number | null; bestAgoS: number;
  trend: 'up' | 'down' | 'same' | null;
  overload: boolean; covered: boolean; /** Measurements are coming in at all. */ live: boolean;
}
/** Below this over the noise beside it, it is noise. */
const HEARD_DB = 3;
/** Most types send a burst a second with gaps between: the strongest of this long is its level. */
const HOLD_MS = 1300;
/** After a gain change the radio takes this long until what is measured was received with the new gain. */
const SETTLE_MS = 700;
/**
 * The signal meter. Walking up to a balloon the radio's automatic gain steps down by 60 dB and more, so the raw level hardly moves:
 * what counts is the level less the gain. A minute of it is kept, and the trend compares the last seconds with those before.
 */
export class ChaseMeter {
  private raw: { ms: number; db: number }[] = []; private secs: { s: number; db: number }[] = [];
  private gain: number | null = null; private gainMs = -Infinity; private floor = Infinity; private top: { db: number; ms: number } | null = null;
  private lastMs = -Infinity; private over = false; private covered = true;
  add(m: MeterMsg, gainDb: number, now: number): void {
    this.lastMs = now; this.covered = m.covered; this.over = m.clip > 0.01;
    if (this.gain !== null && gainDb !== this.gain) this.gainMs = now;
    this.gain = gainDb;
    if (!m.covered || now - this.gainMs < SETTLE_MS) return;
    this.floor = Math.min(this.floor, m.floorDb - gainDb);
    if (m.snrDb < HEARD_DB) return;
    const db = m.levelDb - gainDb, s = Math.floor(now / 1000), last = this.secs[this.secs.length - 1];
    this.raw = this.raw.filter(r => now - r.ms <= HOLD_MS); this.raw.push({ ms: now, db });
    if (last && last.s === s) last.db = Math.max(last.db, db); else this.secs.push({ s, db });
    while (this.secs.length && s - this.secs[0].s > 60) this.secs.shift();
    if (!this.top || db > this.top.db) this.top = { db, ms: now };
  }
  /** Forget the strongest and the past (a new place to search from). */
  reset(): void { this.raw = []; this.secs = []; this.top = null; }
  private mean(from: number, to: number): number | null {
    const v = this.secs.filter(x => x.s >= from && x.s <= to).map(x => x.db); return v.length < 3 ? null : v.reduce((a, b) => a + b, 0) / v.length;
  }
  read(now: number): Reading {
    const v = this.raw.filter(r => now - r.ms <= HOLD_MS), over = (x: number) => Math.max(0, x - this.floor), s = Math.floor(now / 1000);
    const late = this.mean(s - 4, s), early = this.mean(s - 16, s - 7), d = late !== null && early !== null ? late - early : null;
    return { db: v.length ? over(Math.max(...v.map(r => r.db))) : null, best: this.top ? over(this.top.db) : null, bestAgoS: this.top ? (now - this.top.ms) / 1000 : 0,
      trend: !v.length || d === null ? null : d > 3 ? 'up' : d < -3 ? 'down' : 'same', overload: this.over, covered: this.covered, live: now - this.lastMs < 3000 };
  }
  /** The last minute, a value a second, the oldest first (null: nothing heard). */
  minute(now: number): (number | null)[] {
    const s = Math.floor(now / 1000), m = new Map(this.secs.map(x => [x.s, Math.max(0, x.db - this.floor)]));
    return Array.from({ length: 60 }, (_, i) => m.get(s - 59 + i) ?? null);
  }
}

/** A chase outlives the page: a phone drops the tab while the map app is in front. What was last known, without the long track. */
const KEEP_MS = 6 * 3_600_000;
export const saveChase = (s: SondeRow): string => JSON.stringify({ ...s, track: s.track.slice(-60), times: undefined });
export function loadChase(text: string | null, now: number): SondeRow | null {
  try {
    const s = JSON.parse(text ?? 'null') as SondeRow | null;
    if (!s || typeof s.serial !== 'string' || !s.serial || !Number.isFinite(s.hz) || !Number.isFinite(s.lastMs) || now - s.lastMs > KEEP_MS || s.lastMs > now + 60_000 || !Array.isArray(s.track)) return null;
    return { ...s, fields: [] };
  } catch { return null; }
}
/** The row to go by: what the radio has now, unless it has no position yet and what was kept does. */
export const freshest = (now: SondeRow | undefined, kept: SondeRow): SondeRow => (now && (now.lat !== undefined || kept.lat === undefined) ? now : kept);
