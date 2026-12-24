/**
 * FORK: what an aircraft is about to do: the altitude and heading its crew has selected and the autopilot's modes (ADS-B
 * "target state and status", type 29 subtype 1), and TCAS collision advisories, which it sends three ways with the same
 * bits: ADS-B type 28 subtype 2, Comm-B register 3,0 and the DF16 coordination reply. From RTCA DO-260B 2.2.3.2.7.1 / .8
 * and ICAO Annex 10 volume IV 4.3.8.4.2.
 */
const bits = (r: ArrayLike<number>, from: number, n: number): number => { let v = 0; for (let k = from - 1; k < from - 1 + n; k++) v = v * 2 + ((r[k >> 3] >> (7 - (k & 7))) & 1); return v; };

export interface Target { selAlt?: number; /** The altitude comes from the flight management system, not the crew's dial. */ fms?: boolean; qnh?: number; selHdg?: number; /** Engaged modes; undefined when the aircraft does not say. */ modes?: string[]; tcas: boolean }
/** A selected altitude as the crew dials it: whole hundreds of feet, which arrive in steps of 32 (or 16 over Comm-B). One that is not near a hundred (metres) stays as it came. */
export const dialFt = (ft: number): number => { const h = Math.round(ft / 100) * 100; return Math.abs(h - ft) <= 16 ? h : ft; };
/** The 7 bytes of an ADS-B type 29 message, or null when it is not subtype 1. */
export function target(me: ArrayLike<number>): Target | null {
  if (bits(me, 1, 5) !== 29 || bits(me, 6, 2) !== 1) return null;
  const out: Target = { tcas: bits(me, 53, 1) === 1 }, alt = bits(me, 10, 11), baro = bits(me, 21, 9);
  if (alt) { out.selAlt = (alt - 1) * 32; out.fms = bits(me, 9, 1) === 1; }
  if (baro) out.qnh = Math.round((800 + (baro - 1) * 0.8) * 10) / 10;
  if (bits(me, 30, 1)) out.selHdg = bits(me, 31, 9) * 180 / 256;
  if (bits(me, 47, 1)) out.modes = ([[48, 'autopilot'], [49, 'VNAV'], [50, 'altitude hold'], [52, 'approach'], [54, 'LNAV']] as [number, string][]).filter(([k]) => bits(me, k, 1)).map(([, s]) => s);
  return out;
}

export interface Advisory {
  /** What the crew is told to do, e.g. "CLIMB". */ text: string;
  /** It has ended (sent for 18 seconds afterwards). */ over: boolean;
  /** The other aircraft: its address, or how far off and where from the nose. */ threat?: string; nmi?: number; bearing?: number; multi: boolean;
}
/** The 7 bytes of any of the three, from the byte that says which (its first 8 bits are the caller's to check). */
export function advisory(r: ArrayLike<number>, threatSent = true): Advisory | null {
  const b = (k: number) => bits(r, 8 + k, 1), multi = bits(r, 28, 1) === 1;
  let text: string;
  if (b(1)) {
    const up = !b(3), dir = up ? 'CLIMB' : 'DESCEND';
    text = !b(7) ? `${b(2) ? '' : 'PREVENTIVE: '}LIMIT ${up ? 'DESCENT' : 'CLIMB'}` : !b(2) ? `PREVENTIVE: MAINTAIN ${dir}` : `${b(4) ? 'INCREASE ' : ''}${b(6) ? 'CROSSING ' : ''}${dir}${b(5) ? ' NOW (REVERSED)' : ''}`;
  } else if (multi && bits(r, 10, 6)) {   // several aircraft, above and below
    text = [b(3) ? 'CLIMB' : b(2) ? 'LIMIT DESCENT' : '', b(5) ? 'DESCEND' : b(4) ? 'LIMIT CLIMB' : ''].filter(Boolean).join(', '); if (!text) return null;
  } else return null;   // no advisory: most of these messages say just that
  const out: Advisory = { text, over: bits(r, 27, 1) === 1, multi };
  if (!threatSent) return out;
  const kind = bits(r, 29, 2);
  if (kind === 3 || (kind === 0 && bits(r, 31, 26)) || (kind === 1 && bits(r, 55, 2))) return null;   // not laid out as one: some other register
  if (kind === 1) out.threat = bits(r, 31, 24).toString(16).padStart(6, '0');
  if (kind === 2) { const d = bits(r, 44, 7), a = bits(r, 51, 6); if (d) out.nmi = (d - 1) / 10; if (a >= 1 && a <= 60) out.bearing = (a - 1) * 6 + 3; }
  return out;
}

/** An advisory as shown. */
export interface Collision extends Advisory { ms: number }
/** Advisories by aircraft: one counts when the aircraft says it twice within 10 s (it repeats it about once a second). */
export class Advisories {
  private readonly last = new Map<string, number>();
  heard(icao: string, a: Advisory | null, now: number): Collision | undefined {
    if (!a) return undefined;
    const before = this.last.get(icao); if (this.last.size > 512) this.last.clear(); this.last.set(icao, now);
    return before !== undefined && now - before <= 10_000 ? { ...a, ms: now } : undefined;
  }
  clear(): void { this.last.clear(); }
}
/** One line for the card, the list and the banner. */
export function advisoryText(a: Advisory): string {
  const who = a.threat ? ` · other aircraft ${a.threat.toUpperCase()}` : a.nmi !== undefined ? ` · other aircraft ${a.nmi.toFixed(1)} nmi off${a.bearing !== undefined ? `, ${a.bearing}° from its nose` : ''}` : '';
  return `TCAS ${a.text}${a.multi ? ' · several aircraft' : ''}${who}${a.over ? ' · clear of conflict' : ''}`;
}
