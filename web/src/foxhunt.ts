/**
 * FORK: fox hunting's page side (pure: no DOM): levels against the bearing the antenna (or the body shielding it)
 * points to. 36 sectors of 10°; each keeps the strongest recent level heard while pointing there. The best bearing is the
 * circular mean of the sectors near the strongest (a directional antenna's lobe; held against the body, the radio reads
 * strongest facing the fox, since the body shadows it from behind). NULL mode looks for the weakest sectors instead (a
 * loop's or a null antenna's sharp null points at the fox). There is a bearing only when the whole circle was looked at,
 * one side stands out of the flicker from sector to sector, and it is one side (or, a loop, two opposite ones).
 */
export interface FoxSector { deg: number; levelDb: number; ms: number; /** Looked at, and nothing heard: the level is the noise. */ quiet: boolean }
/** [both]: it may as well be the opposite way (a loop's two nulls). */
export interface FoxBearing { deg: number; spreadDeg: number; sectors: number; both: boolean }
/**
 * What the turn says so far. 'turn': part of the circle was not looked at yet; 'quiet': looked, nothing heard; 'gone': the
 * signal went away while turning; 'same': as strong from every side; 'many': strongest on several sides (reflections).
 */
export interface FoxVerdict { state: 'turn' | 'quiet' | 'gone' | 'same' | 'many' | 'bearing'; bearing: FoxBearing | null; looked: number }

/** The widest part of the circle that may be missing. */
const GAP_DEG = 60;
/** A lobe that fades into the noise does so by degrees; heard this far over it right beside silence, the fox stopped sending. */
const CLIFF_DB = 12;
/** How far the best side must stand over the worst, dB, however steady the levels. */
const STAND_DB = 6;
/** ...and how many times the flicker between neighbors (noise alone then gives a bearing
 *  in under 1 turn of 100; slow fading, a level that wanders over seconds, still does in about 1 of 6, so a second turn must agree). */
const STAND_X = 5;
const turnOff = (a: number, b: number): number => Math.abs(((a - b + 540) % 360 + 360) % 360 - 180);

export class FoxPlot {
  readonly sectors: (FoxSector | null)[] = new Array(36).fill(null);
  /** Levels older than this are dropped (the fox, or you, moved). */
  maxAgeMs = 120_000;
  /** FORK: within this time a sector keeps its best level (a fox that keys on and off); after it, the newest. */
  renewMs = 10_000;
  /** 'peak': the strongest side (a directional antenna, or the radio held against the body); 'null': the weakest (a
   *  loop or null antenna). */
  mode: 'peak' | 'null' = 'peak';
  /** [heard] false: pointing there now, and only noise. */
  add(bearingDeg: number, levelDb: number, now = Date.now(), heard = true): void {
    const b = ((bearingDeg % 360) + 360) % 360, i = Math.floor(b / 10) % 36, s = this.sectors[i], fresh = s && now - s.ms <= this.maxAgeMs;
    if (!heard) { if (!fresh || s.quiet) this.sectors[i] = { deg: i * 10 + 5, levelDb, ms: now, quiet: true }; return; }   // a fox between two calls: what was heard stays
    // FORK: looking that way again after renewMs takes what is heard now: an old peak was renewed by every weaker level and never went
    if (!s || s.quiet || now - s.ms > this.renewMs || (this.mode === 'peak' ? levelDb > s.levelDb : levelDb < s.levelDb)) this.sectors[i] = { deg: i * 10 + 5, levelDb, ms: now, quiet: false };
  }
  clear(): void { this.sectors.fill(null); }
  live(now = Date.now()): FoxSector[] { return this.sectors.filter((s): s is FoxSector => !!s && now - s.ms <= this.maxAgeMs); }
  /** The bearing, if there is one (degrees, and give or take how many). */
  best(now = Date.now()): FoxBearing | null { return this.verdict(now).bearing; }
  verdict(now = Date.now()): FoxVerdict {
    const all = this.sectors.map(s => (s && now - s.ms <= this.maxAgeMs ? s : null)), looked = all.filter(s => s).length;
    const say = (state: FoxVerdict['state'], bearing: FoxBearing | null = null): FoxVerdict => ({ state, bearing, looked });
    if (gap(all) > GAP_DEG) return say('turn');
    if (all.filter(s => s && !s.quiet).length < 2) return say('quiet');
    // silence counts as weak only where the signal faded into it. Not for a null: there a pause of the fox looks just like one
    const lv = all.map((s, i) => (!s || (s.quiet && (this.mode === 'null' || cliff(all, i))) ? null : s.levelDb * (this.mode === 'peak' ? 1 : -1)));
    if (gap(lv) > GAP_DEG) return say('gone');
    // each sector evened out with its neighbors
    const at = (i: number) => lv[(i + 36) % 36], ev = lv.map((v, i) => { if (v === null) return null; const w = [at(i - 1), v, v, at(i + 1)].filter((x): x is number => x !== null); return w.reduce((x, y) => x + y, 0) / w.length; });
    const vals = ev.filter((v): v is number => v !== null), top = Math.max(...vals), stand = top - Math.min(...vals);
    // the flicker: how far each sector is off the line between its neighbors (a lobe's slope is not flicker)
    const bend = lv.flatMap((v, i) => { const a = at(i - 1), b = at(i + 1); return v === null || a === null || b === null ? [] : [Math.abs(a + b - 2 * v)]; }).sort((x, y) => x - y);
    const flick = bend.length < 8 ? 0 : bend[bend.length >> 1] * 1.4826 / Math.sqrt(6);
    if (stand < Math.max(STAND_DB, STAND_X * flick)) return say('same');
    const reach = Math.min(3, stand / 4), use = ev.flatMap((v, i) => (v !== null && top - v <= reach ? [{ deg: i * 10 + 5, w: 1 + reach - (top - v) }] : []));
    const mean = (k: number) => {
      let x = 0, y = 0, n = 0; for (const s of use) { const r = k * s.deg * Math.PI / 180; x += s.w * Math.sin(r); y += s.w * Math.cos(r); n += s.w; }
      return { deg: ((Math.atan2(x, y) * 180 / Math.PI + 360) % 360) / k, one: Math.hypot(x, y) / n };
    };
    const m = mean(1), two = mean(2), both = m.one < 0.6 && two.one >= 0.8;
    if (m.one < 0.75 && !both) return say('many');
    const deg = both ? two.deg : m.deg, w = use.reduce((n, s) => n + s.w, 0);
    const far = (d: number) => (both ? Math.min(turnOff(d, deg), turnOff(d, deg + 180)) : turnOff(d, deg));
    // the middle of the strong side is known better than it is wide: half of it held in 7 of 10 simulated turns with the level wandering by 1.5 dB, nearly always without
    const spread = 0.5 * Math.sqrt(use.reduce((n, s) => n + s.w * far(s.deg) ** 2, 0) / w);
    return say('bearing', { deg: Math.round(deg) % 360, spreadDeg: Math.max(5, Math.round(spread)), sectors: looked, both });
  }
}
/** The widest hole in what was looked at, degrees between the sectors beside it. */
function gap(v: readonly unknown[]): number {
  const have = v.flatMap((x, i) => (x === null ? [] : [i]));
  return have.length ? 10 * Math.max(...have.map((i, k) => (have[(k + 1) % have.length] - i + 36) % 36 || 36)) : 360;
}
/** Whether the silence around sector i begins or ends abruptly beside a strong signal. */
function cliff(all: readonly (FoxSector | null)[], i: number): boolean {
  return [-1, 1].some(d => { let k = 1; while (k < 36 && all[(i + d * k + 36 * 2) % 36]?.quiet) k++; const e = all[(i + d * k + 36 * 2) % 36]; return !!e && !e.quiet && e.levelDb - all[(i + d * (k - 1) + 36 * 2) % 36]!.levelDb > CLIFF_DB; });
}

/** A compass heading (degrees from north, clockwise) from a DeviceOrientationEvent, or null. */
export function headingOf(e: { alpha?: number | null; absolute?: boolean; webkitCompassHeading?: number }): number | null {
  if (typeof e.webkitCompassHeading === 'number' && Number.isFinite(e.webkitCompassHeading)) return e.webkitCompassHeading;   // iOS
  if (e.absolute && typeof e.alpha === 'number') return (360 - e.alpha) % 360;   // Android Chrome: deviceorientationabsolute
  return null;
}
/** The same by the top of the screen: held sideways, that is another side of the phone ([angle]: how far the screen is turned). */
export function screenHeading(e: Parameters<typeof headingOf>[0], angle: number): number | null {
  const h = headingOf(e); return h === null ? null : (((h + angle) % 360) + 360) % 360;
}
/** How far the screen is turned from upright, degrees (an iPhone before iOS 16.4 has only the old property). */
export const screenAngle = (): number => screen.orientation?.angle ?? (window as unknown as { orientation?: number }).orientation ?? 0;
