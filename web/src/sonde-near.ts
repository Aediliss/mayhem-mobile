/**
 * FORK: the balloons SondeHub reported near you, before your own radio hears them. SondeHub is asked once per place and never
 * on a timer (they asked for that), so what it said grows old: this works out what each balloon should be doing by now, and
 * takes it off the list when nothing sensible can be said any more. No request is made here.
 */
import { fallFactor } from './dsp/sonde/land.js';
import { wayTo, type Place } from './chase.js';
import type { HubSonde } from './sondehub.js';
import type { SondeRow } from './dsp/sonde/track.js';

/** 'up' / 'fall' / 'float': as reported. 'falling-by-now': it was climbing. 'down': it should lie on the ground by now. */
export type NearState = 'up' | 'fall' | 'float' | 'falling-by-now' | 'down';
export interface Near { s: HubSonde; km: number; deg: number; ageS: number; state: NearState }

const BURST = 32_000, FALL = 6, FORGET_S = 3 * 3600;

/** Seconds to sea level from [alt], falling at [v0] m/s down there and faster in thin air. */
function fallS(alt: number, v0: number): number {
  let t = 0; for (let h = alt; h > 0; h -= 250) t += Math.min(250, h) / (v0 * fallFactor(h)); return t;
}
export function stateNow(s: HubSonde, ageS: number): NearState {
  const c = s.climb ?? 0;
  if (c > 1) { const up = Math.max(0, BURST - s.alt) / c; return ageS < up ? 'up' : ageS < up + fallS(BURST, FALL) ? 'falling-by-now' : 'down'; }
  if (c < -1) return ageS < fallS(s.alt, Math.max(2, Math.min(25, -c / fallFactor(s.alt)))) ? 'fall' : 'down';
  return s.climb !== null && s.alt < 5000 && (s.speedMs ?? 0) < 3 ? 'down' : 'float';
}
const bare = (s: string) => s.toUpperCase().replace(/^(RS41|RS92|DFM|M10|M20|IMET|IMS100|LMS6|MRZ|MTS01)-/, '').replace(/[^A-Z0-9]/g, '');
/** The same balloon: by its serial, or (some types have a made-up one) by its frequency and place. */
export function sameSonde(h: HubSonde, r: SondeRow): boolean {
  return bare(h.serial) === bare(r.serial) || (h.mhz !== null && Math.abs(h.mhz * 1e6 - r.hz) <= 5000 && r.lat !== undefined && r.lon !== undefined && wayTo(h, { lat: r.lat, lon: r.lon }).km < 50);
}
/** Those your radio does not hear itself: the ones in the air first, the nearest first. */
export function nearNow(air: HubSonde[], heard: SondeRow[], me: Place, now: number): Near[] {
  return air.filter(s => Number.isFinite(s.ms) && now - s.ms < FORGET_S * 1000 && !heard.some(r => sameSonde(s, r)))
    .map(s => { const w = wayTo(me, s), ageS = Math.max(0, (now - s.ms) / 1000); return { s, km: w.km, deg: w.deg, ageS, state: stateNow(s, ageS) }; })
    .sort((a, b) => Number(a.state === 'down') - Number(b.state === 'down') || a.km - b.km);
}
