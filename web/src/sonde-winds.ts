/**
 * FORK: the wind forecast and the height of the ground where a weather balloon is coming down, for the landing forecast
 * (dsp/sonde/land.ts). A balloon first heard halfway down says nothing about the winds below it. Asked of Open-Meteo
 * (open-meteo.com, CC BY 4.0, no key) about the balloon's landing place, never about where you are; the forecast works
 * without it, only wider. Seldom asked: once a balloon, again when its landing place has moved far or an hour has passed.
 */
import type { SondeHelp, SondeRow } from './dsp/sonde/track.js';
import type { WindLevel } from './dsp/sonde/land.js';

const LEVELS = [1000, 975, 950, 925, 900, 850, 800, 700, 600, 500, 400, 300, 250, 200, 150, 100, 70, 50, 30];
/** Asked again when the landing place is this far from the one asked about (closer when it is low: hills), or after this long. */
const FAR_KM = 25, NEAR_KM = 3, LOW_M = 5000, OLD_MS = 3_600_000;
/** Between two questions about one balloon, also after one that failed. */
const WAIT_MS = 120_000;
const TIMEOUT_MS = 20_000;

export const windsUrl = (lat: number, lon: number): string => `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(2)}&longitude=${lon.toFixed(2)}`
  + `&hourly=${LEVELS.flatMap(p => [`wind_speed_${p}hPa`, `wind_direction_${p}hPa`, `geopotential_height_${p}hPa`]).join()}&wind_speed_unit=ms&timeformat=unixtime&past_hours=1&forecast_hours=5`;

/** The answer as the landing forecast takes it, for the time `ms` (between the two hours around it). Null: not usable. */
export function windsOf(j: unknown, ms: number): SondeHelp | null {
  const r = j as { elevation?: unknown; hourly?: Record<string, unknown> } | null, h = r?.hourly, t = h?.time;
  if (!h || !Array.isArray(t) || !t.length) return null;
  const at = ms / 1000; let i = 0; while (i < t.length - 2 && t[i + 1] <= at) i++;
  const k = Math.min(i + 1, t.length - 1), u = k === i ? 0 : Math.max(0, Math.min(1, (at - t[i]) / (t[k] - t[i])));
  if (!Number.isFinite(u) || at < t[0] - 5400 || at > t[t.length - 1] + 5400) return null;   // a forecast for another time
  const ground = typeof r!.elevation === 'number' && Number.isFinite(r!.elevation) ? r!.elevation : undefined;
  const one = (p: number, n: number): WindLevel | null => {
    const v = ['wind_speed', 'wind_direction', 'geopotential_height'].map(x => { const a = h[`${x}_${p}hPa`]; return Array.isArray(a) ? a[n] as unknown : null; });
    if (!v.every(x => typeof x === 'number' && Number.isFinite(x))) return null;
    const [s, d, z] = v as number[], to = (d + 180) * Math.PI / 180;   // it names where the wind comes from
    return [z, s * Math.cos(to), s * Math.sin(to)];
  };
  const winds: WindLevel[] = [];
  for (const p of LEVELS) {
    const a = one(p, i), b = one(p, k), w = a && b ? a.map((x, n) => x + (b[n] - x) * u) as WindLevel : a ?? b;
    if (w && w[0] > (ground ?? -500)) winds.push(w);   // a pressure level under the ground is made up
  }
  if (winds.length < 5) return null;
  return { winds, ...(ground !== undefined ? { ground } : {}) };
}

interface Asked { lat: number; lon: number; at: number; tried: number; busy: boolean; help: SondeHelp | null; firstMs: number }
const apart = (a: { lat: number; lon: number }, b: { lat: number; lon: number }): number => Math.hypot((a.lat - b.lat) * 111.32, (a.lon - b.lon) * 111.32 * Math.cos(a.lat * Math.PI / 180));

export class SondeWinds {
  private readonly all = new Map<string, Asked>();
  constructor(private readonly give: (serial: string, help: SondeHelp) => void, private readonly get: typeof fetch = (...a) => fetch(...a), private readonly log: (line: string) => void = () => undefined) {}
  /** Called with what the radio has now, as often as it likes. */
  heard(rows: SondeRow[], now: number): void {
    for (const s of rows) {
      const p = s.predict; if (!p || now - s.lastMs > 60_000) continue;
      let a = this.all.get(s.serial);
      if (!a) this.all.set(s.serial, a = { lat: p.lat, lon: p.lon, at: 0, tried: -Infinity, busy: false, help: null, firstMs: s.firstMs });
      if (a.firstMs !== s.firstMs) { a.firstMs = s.firstMs; if (a.help) this.give(s.serial, a.help); }   // the receiver started afresh and forgot it
      const far = apart(a, p) > ((s.alt ?? Infinity) < LOW_M ? NEAR_KM : FAR_KM);
      if (a.busy || now - a.tried < WAIT_MS || (a.help && !far && now - a.at < OLD_MS)) continue;
      void this.ask(s.serial, a, p, now);
    }
  }
  private async ask(serial: string, a: Asked, p: { lat: number; lon: number; inS: number }, now: number): Promise<void> {
    a.busy = true; a.tried = now;
    const stop = new AbortController(), t = setTimeout(() => stop.abort(), TIMEOUT_MS);
    try {
      const r = await this.get(windsUrl(p.lat, p.lon), { signal: stop.signal }); if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const help = windsOf(await r.json(), now + p.inS * 500);   // the winds of halfway through what is left
      if (!help) throw new Error('an answer it cannot use');
      if (!a.help) this.log(`Sondes: ${serial}: the landing forecast now uses the winds forecast there (open-meteo.com)`);
      a.help = help; a.lat = p.lat; a.lon = p.lon; a.at = now; this.give(serial, help);
    } catch (e) { if (!a.help) this.log(`Sondes: no wind forecast for ${serial} (${(e as Error)?.message ?? e}), so its landing place is less sure`); }
    finally { clearTimeout(t); a.busy = false; }
  }
}
