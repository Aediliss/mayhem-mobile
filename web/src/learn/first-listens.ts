/**
 * FORK (learn): guided first listens. Six things a new ham can hear with no license, each opening the right app,
 * tuned and ready. first-listens-ui.ts draws them as a checklist on Home. Data and progress only.
 */

export interface Listen {
  id: string;
  title: string;
  /** Where it opens, as shown. */
  where: string;
  /** What to do once there. */
  how: string;
  /** What opening it does: an app id, then optionally a mode and frequency, or the Ham Radio DIGITAL decoder. */
  go: { app: string; mode?: string; hz?: number; digi?: string };
  /** The exam subelement it shows in practice. */
  sub?: string;
}

export const LISTENS: Listen[] = [
  { id: 'repeater', title: 'Hear your local repeater', where: 'Repeaters', sub: 'T2',
    how: 'Every repeater and simplex channel in range at once. Wait for a tile to light up and tap it to listen. Evenings and commute times are busiest.',
    go: { app: 'hamplus' } },
  { id: 'noaa', title: 'NOAA weather radio', where: 'Audio · NFM · 162.550 MHz',
    how: 'Your area uses one of seven channels from 162.400 to 162.550 MHz. If this one is quiet, step down 25 kHz at a time until you hear the robot voice.',
    go: { app: 'audio', mode: 'NFM', hz: 162_550_000 } },
  { id: 'aprs', title: 'Watch APRS stations appear', where: 'Ham Map · 144.390 MHz', sub: 'T8',
    how: 'Cars, weather stations and digipeaters beacon their position on one shared frequency. Give it a few minutes; each one lands on the map.',
    go: { app: 'aprs' } },
  { id: 'iss', title: 'Catch an ISS pass', where: 'Satellites · 145.800 MHz', sub: 'T8',
    how: 'UP NOW & NEXT shows when the station is overhead; a pass lasts about 10 minutes. You may hear crew contacts with schools, or SSTV pictures during special events.',
    go: { app: 'sat' } },
  { id: 'ft8', title: 'Decode FT8 on 20 m', where: 'Ham Radio · DIGITAL · 14.074 MHz USB', sub: 'T8',
    how: 'Stations around the world trade 15-second messages. Needs a HackRF or an HF-capable RTL-SDR and a long wire antenna; daytime is best on 20 m.',
    go: { app: 'ham', mode: 'USB', hz: 14_074_000, digi: 'ft8' } },
  { id: 'net', title: 'Listen to a club net', where: 'Repeaters, then Ham Radio · LOG', sub: 'T2',
    how: 'Nets meet at set times on a club repeater; the club\'s website lists them. Listen to net control call for check-ins and note the callsigns you hear in LOG.',
    go: { app: 'hamplus' } },
];

export interface ListenState { done: string[]; hidden: boolean }

export function parseListenState(text: string | null): ListenState {
  try {
    const v = JSON.parse(text ?? '{}') as Partial<ListenState>;
    const ids = new Set(LISTENS.map(l => l.id));
    return { done: Array.isArray(v.done) ? v.done.filter(d => typeof d === 'string' && ids.has(d)) : [], hidden: v.hidden === true };
  } catch { return { done: [], hidden: false }; }
}

/** Tick or untick one. */
export function toggleDone(s: ListenState, id: string): ListenState {
  return { ...s, done: s.done.includes(id) ? s.done.filter(d => d !== id) : [...s.done, id] };
}

/** The first one not done yet, or null when all are. */
export function nextListen(s: ListenState): Listen | null {
  return LISTENS.find(l => !s.done.includes(l.id)) ?? null;
}
