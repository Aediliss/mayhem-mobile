/**
 * FORK: fox hunting's page side (pure: no DOM): levels against the bearing the antenna (or the body shielding it)
 * points to. 36 sectors of 10°; each keeps the strongest recent level heard while pointing there. The best bearing is the
 * circular mean of the sectors within 3 dB of the strongest (a directional antenna's lobe; held against the body, the
 * radio reads strongest facing the fox, since the body shadows it from behind). NULL mode looks for the weakest sectors
 * instead (a loop's or a null antenna's sharp null points at the fox). Our own design.
 */
export interface FoxSector { deg: number; levelDb: number; ms: number }

export class FoxPlot {
  readonly sectors: (FoxSector | null)[] = new Array(36).fill(null);
  /** Levels older than this are dropped (the fox, or you, moved). */
  maxAgeMs = 120_000;
  /** FORK: within this time a sector keeps its best level (a fox that keys on and off); after it, the newest. */
  renewMs = 10_000;
  /** 'peak': the strongest side (a directional antenna, or the radio held against the body); 'null': the weakest (a
   *  loop or null antenna). */
  mode: 'peak' | 'null' = 'peak';
  add(bearingDeg: number, levelDb: number, now = Date.now()): void {
    const b = ((bearingDeg % 360) + 360) % 360, i = Math.floor(b / 10) % 36, s = this.sectors[i];
    // FORK: looking that way again after renewMs takes what is heard now: an old peak was renewed by every weaker level and never went
    if (!s || now - s.ms > this.renewMs || (this.mode === 'peak' ? levelDb > s.levelDb : levelDb < s.levelDb)) this.sectors[i] = { deg: i * 10 + 5, levelDb, ms: now };
  }
  clear(): void { this.sectors.fill(null); }
  live(now = Date.now()): FoxSector[] { return this.sectors.filter((s): s is FoxSector => !!s && now - s.ms <= this.maxAgeMs); }
  /** The best bearing (degrees) and how sure (the spread of the sectors used; null with fewer than 4 sectors). */
  best(now = Date.now()): { deg: number; spreadDeg: number; sectors: number } | null {
    const ss = this.live(now); if (ss.length < 4) return null;
    const top = this.mode === 'peak' ? Math.max(...ss.map(s => s.levelDb)) : Math.min(...ss.map(s => s.levelDb));
    const use = ss.filter(s => Math.abs(s.levelDb - top) <= 3);
    let x = 0, y = 0; for (const s of use) { const w = 1 + 3 - Math.abs(s.levelDb - top), r = s.deg * Math.PI / 180; x += w * Math.sin(r); y += w * Math.cos(r); }
    let deg = Math.atan2(x, y) * 180 / Math.PI; if (deg < 0) deg += 360;
    const spread = Math.max(...use.map(s => { const d = Math.abs(s.deg - deg) % 360; return Math.min(d, 360 - d); }));
    return { deg: Math.round(deg), spreadDeg: Math.round(spread), sectors: ss.length };
  }
}

/** A compass heading (degrees from north, clockwise) from a DeviceOrientationEvent, or null. */
export function headingOf(e: { alpha?: number | null; absolute?: boolean; webkitCompassHeading?: number }): number | null {
  if (typeof e.webkitCompassHeading === 'number' && Number.isFinite(e.webkitCompassHeading)) return e.webkitCompassHeading;   // iOS
  if (e.absolute && typeof e.alpha === 'number') return (360 - e.alpha) % 360;   // Android Chrome: deviceorientationabsolute
  return null;
}
