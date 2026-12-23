/**
 * Every sonde heard: its latest frame, its track, the flight phase (on the ground, climbing, burst, falling, landed)
 * and where it will come down. The landing prediction is a simple balloon model: the sonde keeps its climb rate to a
 * burst altitude (30 km unless it is already past that), then falls under a parachute whose speed grows with the
 * thinning air; on the way it drifts with the wind it measured itself on the way up, layer by layer. (FORK: see land.ts)
 * The TypeScript twin of core/sonde/SondeTrack.kt and SondeTrack.swift.
 */
import type { SondeFrame } from './types.js';
import { Winds, fallFactor, landing, type Leg, type WindFrom, type WindLevel } from './land.js';   // FORK: the landing forecast

export type SondePhase = 'ground' | 'ascent' | 'descent' | 'landed' | '';
export interface SondeField { name: string; value: string }
export interface SondePrediction {
  lat: number; lon: number; inS: number; burstAlt: number; path: [number, number][];
  // FORK: how far off it may be (m), what the wind below comes from, the ground height used, and the way down with its times
  doubt: number; from: WindFrom; ground: number; legs: Leg[];
}
/** FORK: what others know about a sonde: ground height at the landing, its site's burst height and fall speed, winds from a forecast. */
export interface SondeHelp { ground?: number; burst?: number; fall?: number; winds?: WindLevel[] }
export interface SondeRow {
  serial: string; type: string; model?: string; hz: number; level: number; firstMs: number; lastMs: number; frames: number;
  frame?: number; lat?: number; lon?: number; alt?: number; vH?: number; heading?: number; climb?: number;
  tempC?: number; rh?: number; hPa?: number; battV?: number; sats?: number; killS?: number; timeS?: number; date?: string;
  maxAlt?: number; phase: SondePhase; burst?: { lat: number; lon: number; alt: number; ms: number };
  track: [number, number, number][]; predict?: SondePrediction; fields: SondeField[]; fixed: number;
  rest?: { lat: number; lon: number; alt: number; n: number };   // FORK: down and still heard: the mean of its fixes (GPS wanders)
  times?: number[]; fixMs?: number;                              // FORK: when each point of the track, and the last position, was heard
  fall0?: number;                                                // FORK: its fall speed reduced to sea level, m/s
}

// FORK: 32 km and 6 m/s fit today's flights better than upstream's 30 km and 5 m/s; the site's own figures win when known
const DEFAULT_BURST = 32_000, DEFAULT_ASCENT = 5, DEFAULT_DESCENT = 6;

interface Point { ms: number; lat: number; lon: number; alt: number }

class Sonde {
  row: SondeRow;
  private pts: Point[] = [];
  private climbAvg = 0; private climbInit = false;
  private ascended = false;
  private landedSince = 0;
  // FORK: the wind heard, the height it stood at before launch, the lowest height of the climb, its fall speed at sea level
  private readonly winds = new Winds();
  private padAlt?: number; private still = 0; private climbMin = 500; private fixes = 0;
  private fall0 = 0; private fallN = 0;
  help: SondeHelp = {};
  constructor(f: SondeFrame, hz: number, now: number) {
    this.row = { serial: f.serial, type: f.type, hz, level: 0, firstMs: now, lastMs: now, frames: 0, phase: '', track: [], fields: [], fixed: 0 };
  }
  add(f: SondeFrame, hz: number, level: number, now: number, events: string[]): void {
    const r = this.row;
    r.type = f.type; if (f.model) r.model = f.model;
    r.hz = hz; r.level = level; r.lastMs = now; r.frames++;
    r.fixed += f.fixed ?? 0;
    for (const k of ['frame', 'tempC', 'rh', 'hPa', 'battV', 'sats', 'killS', 'timeS', 'date'] as const) if (f[k] !== undefined) (r as unknown as Record<string, unknown>)[k] = f[k];
    if (f.extra) {
      const m = new Map(r.fields.map(x => [x.name, x.value]));
      for (const [k, v] of Object.entries(f.extra)) m.set(k, v);
      if (f.txKHz) m.set('REPORTED FREQUENCY', `${(f.txKHz / 1000).toFixed(2)} MHz`);
      if (f.tHumC !== undefined) m.set('HUMIDITY SENSOR', `${f.tHumC.toFixed(1)} °C`);
      r.fields = [...m].map(([name, value]) => ({ name, value }));
    }
    if (f.lat === undefined || f.lon === undefined || f.alt === undefined || !Number.isFinite(f.lat) || !Number.isFinite(f.lon)) return;
    if (Math.abs(f.lat) < 1e-6 && Math.abs(f.lon) < 1e-6) return;
    const prev = this.pts[this.pts.length - 1];
    r.lat = f.lat; r.lon = f.lon; r.alt = f.alt; r.fixMs = now;   // FORK: + fixMs
    r.vH = f.vH; r.heading = f.heading;
    let climb = f.climb;
    // FORK: types that send no climb rate: over 4 s and more, so that GPS jitter does not turn the phase over
    if (climb === undefined && prev) {
      let k = this.pts.length - 1; while (k > 0 && now - this.pts[k].ms < 4000) k--;
      if (now - this.pts[k].ms >= 3000) climb = (f.alt - this.pts[k].alt) / ((now - this.pts[k].ms) / 1000);
    }
    if (climb !== undefined && Number.isFinite(climb)) {
      r.climb = climb;
      this.climbAvg = this.climbInit ? this.climbAvg + (climb - this.climbAvg) * 0.15 : climb; this.climbInit = true;
    }
    let vH = f.vH, hd = f.heading;
    if ((vH === undefined || hd === undefined) && prev && now - prev.ms > 500) {
      const dn = (f.lat - prev.lat) * 111_320, de = (f.lon - prev.lon) * 111_320 * Math.cos(f.lat * Math.PI / 180), dt = (now - prev.ms) / 1000;
      vH = Math.hypot(dn, de) / dt; hd = (Math.atan2(de, dn) * 180 / Math.PI + 360) % 360;
      r.vH = vH; r.heading = hd;
    }
    if (vH !== undefined && hd !== undefined) {
      if (r.phase !== 'landed' && (vH > 0.5 || r.phase !== 'ground')) this.winds.add(f.alt, vH, hd, now);   // FORK: standing still is not the wind
    }
    this.fixes++;   // FORK
    if (!r.burst && r.phase !== 'descent') this.climbMin = Math.min(this.climbMin, f.alt);   // FORK
    if (r.maxAlt === undefined || f.alt > r.maxAlt) r.maxAlt = f.alt;
    // phase
    const was = r.phase;
    if (this.climbAvg > 1.5) { r.phase = 'ascent'; this.ascended = true; this.landedSince = 0; }
    else if (this.climbAvg < -2 && (this.ascended || this.fixes >= 4)) {   // FORK: was: after 150 m of falling, up to half a minute without a phase
      r.phase = 'descent';
      // FORK: a burst is one that was heard: climbing before it, and no long silence around it
      if (!r.burst && this.ascended && prev && now - prev.ms < 120_000 && r.maxAlt !== undefined && r.maxAlt - f.alt > 100) {
        const top = this.pts.reduce((a, p) => (p.alt > a.alt ? p : a), this.pts[0] ?? { ms: now, lat: f.lat, lon: f.lon, alt: f.alt });
        r.burst = { lat: top.lat, lon: top.lon, alt: top.alt, ms: top.ms };
        events.push(`${r.serial} burst at ${Math.round(top.alt)} m`);
      }
    } else if (Math.abs(this.climbAvg) < 0.7 && (vH ?? 0) < 3) {
      if (r.phase === 'descent' || r.phase === 'landed') {
        if (!this.landedSince) this.landedSince = now;
        if (now - this.landedSince > 20_000) r.phase = 'landed';
      } else if (!this.ascended && this.climbInit) { r.phase = 'ground'; if (++this.still >= 10) this.padAlt = f.alt; }   // FORK: + the height it stands at
    }
    // FORK: its own fall speed, freed of the thin air: a steady number to forecast with, from the parachute's first minute on
    if (r.phase === 'descent' && climb !== undefined && climb < -1) { const v = -climb / fallFactor(f.alt); this.fallN++; this.fall0 += (v - this.fall0) / Math.min(this.fallN, 45); r.fall0 = this.fall0; }
    if (r.phase === 'landed') { const q = r.rest ?? { lat: 0, lon: 0, alt: 0, n: 0 }, n = q.n + 1, m = Math.min(n, 600); r.rest = { lat: q.lat + (f.lat - q.lat) / m, lon: q.lon + (f.lon - q.lon) / m, alt: q.alt + (f.alt - q.alt) / m, n }; } else delete r.rest;
    if (r.phase === 'landed' && was !== 'landed') events.push(`${r.serial} landed at ${f.lat.toFixed(5)}, ${f.lon.toFixed(5)}`);
    if (r.phase === 'ascent' && was === 'ground') events.push(`${r.serial} launched`);
    // the track: a point every 2 s or 25 m of height, at most 1500 (thinned evenly beyond that)
    if (!prev || now - prev.ms >= 2000 || Math.abs(f.alt - prev.alt) > 25) {
      this.pts.push({ ms: now, lat: f.lat, lon: f.lon, alt: f.alt });
      if (this.pts.length > 1500) this.pts = this.pts.filter((_, i) => i % 2 === 0 || i === this.pts.length - 1);
    }
    r.track = this.pts.map(p => [p.lat, p.lon, Math.round(p.alt)]); r.times = this.pts.map(p => p.ms);   // FORK: + times
    r.predict = this.predict(f.lat, f.lon, f.alt);
  }

  /** FORK: the forecast (land.ts) in place of upstream's: it took the lowest height heard for the ground, also while falling through it. */
  forecast(): void { const r = this.row; if (r.lat !== undefined && r.lon !== undefined && r.alt !== undefined) r.predict = this.predict(r.lat, r.lon, r.alt); }
  private predict(lat: number, lon: number, alt: number): SondePrediction | undefined {
    const r = this.row, h = this.help;
    if (r.phase === 'landed' || r.phase === 'ground' || r.phase === '') return undefined;
    if (h.winds) this.winds.setForecast(h.winds);
    // the ground at the landing: looked up, or where it stood before launch, or low country unless the climb began lower. One
    // that was not looked up is lower yet when the sonde is still falling at that height: never "lands in 0 s" in the air
    const ground = h.ground !== undefined ? Math.min(alt, h.ground) : Math.min(this.padAlt ?? Math.max(0, this.climbMin), alt - Math.min(100, alt / 2));
    const up = r.phase === 'ascent', burst = r.burst?.alt ?? Math.max(h.burst ?? DEFAULT_BURST, alt + 1500);
    // the first minute after the burst is a tumble: the usual speed counts for half a minute's worth of its own
    const usual = h.fall ?? DEFAULT_DESCENT, v0 = up || !this.fallN ? usual : Math.max(2, Math.min(25, (this.fall0 * this.fallN + usual * 15) / (this.fallN + 15)));
    const l = landing({ lat, lon, alt, climb: up ? (this.climbAvg > 1 ? this.climbAvg : DEFAULT_ASCENT) : 0, burst, burst_known: !up, v0, v0_known: !up && this.fallN > 30, ground, ground_known: h.ground !== undefined }, this.winds);
    return { lat: l.lat, lon: l.lon, inS: l.inS, burstAlt: Math.round(burst), path: l.legs.map(p => [p[0], p[1]]), doubt: l.doubt, from: l.from, ground: Math.round(ground), legs: l.legs };
  }
}

export class SondeTracker {
  private readonly sondes = new Map<string, Sonde>();
  readonly events: string[] = [];
  add(f: SondeFrame, hz: number, level: number, now: number): SondeRow {
    // the card shows the type beside the serial: drop a family prefix ("DFM-23038743" → "23038743")
    if (f.serial.startsWith(f.type + '-') && f.serial.length > f.type.length + 1) f = { ...f, serial: f.serial.slice(f.type.length + 1) };
    const key = `${f.type}:${f.serial}`;
    let s = this.sondes.get(key);
    if (!s) { s = new Sonde(f, hz, now); this.sondes.set(key, s); s.help = this.helps.get(f.serial) ?? {}; }   // FORK: help
    s.add(f, hz, level, now, this.events);
    return s.row;
  }
  rows(_now: number): SondeRow[] { return [...this.sondes.values()].map(s => s.row).sort((a, b) => b.lastMs - a.lastMs); }
  clear(): void { this.sondes.clear(); }
  // FORK: what others know about a sonde (it may come before the sonde is heard again)
  private readonly helps = new Map<string, SondeHelp>();
  help(serial: string, h: SondeHelp): void {
    const all = { ...this.helps.get(serial), ...h }; this.helps.set(serial, all);
    for (const s of this.sondes.values()) if (s.row.serial === serial) { s.help = all; s.forecast(); }
  }
}
