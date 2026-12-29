/**
 * FORK: Ham Radio's FIND: where on each ham band people talk, send Morse and run FT8 (US band plan), where the radio sits to
 * hear all of it at once, and which band is worth listening to now. That is the band report (band-report.ts) and what
 * this radio heard at this time of day before, kept in this browser.
 */
import type { Cond } from '../band-report.js';
import type { LookPlan } from './look.js';

export interface FindBand { id: string; name: string; voice: [number, number][]; cw: [number, number][]; ft8: number; center: number }
const M = 1e6;
/** The center is off everything looked for: the radio has a spike of its own there. */
export const FIND_BANDS: FindBand[] = [
  { id: '160m', name: '160 m', cw: [[1.8 * M, 1.838 * M]], voice: [[1.845 * M, 2.0 * M]], ft8: 1_840_000, center: 2_250_000 },
  { id: '80m', name: '80 m', cw: [[3.5 * M, 3.57 * M]], voice: [[3.6 * M, 4.0 * M]], ft8: 3_573_000, center: 4_150_000 },
  { id: '40m', name: '40 m', cw: [[7.0 * M, 7.07 * M]], voice: [[7.125 * M, 7.3 * M]], ft8: 7_074_000, center: 7_450_000 },
  { id: '30m', name: '30 m', cw: [[10.1 * M, 10.13 * M]], voice: [], ft8: 10_136_000, center: 10_400_000 },
  { id: '20m', name: '20 m', cw: [[14.0 * M, 14.07 * M]], voice: [[14.15 * M, 14.35 * M]], ft8: 14_074_000, center: 14_500_000 },
  { id: '17m', name: '17 m', cw: [[18.068 * M, 18.095 * M]], voice: [[18.11 * M, 18.168 * M]], ft8: 18_100_000, center: 18_400_000 },
  { id: '15m', name: '15 m', cw: [[21.0 * M, 21.07 * M]], voice: [[21.2 * M, 21.45 * M]], ft8: 21_074_000, center: 21_600_000 },
  { id: '12m', name: '12 m', cw: [[24.89 * M, 24.912 * M]], voice: [[24.93 * M, 24.99 * M]], ft8: 24_915_000, center: 25_200_000 },
  { id: '10m', name: '10 m', cw: [[28.0 * M, 28.07 * M]], voice: [[28.3 * M, 29.0 * M]], ft8: 28_074_000, center: 28_240_000 },
  { id: '6m', name: '6 m', cw: [[50.0 * M, 50.1 * M]], voice: [[50.1 * M, 50.3 * M]], ft8: 50_313_000, center: 50_600_000 },
  { id: '2m', name: '2 m', cw: [[144.05 * M, 144.1 * M]], voice: [[144.18 * M, 144.275 * M]], ft8: 144_174_000, center: 144_500_000 },
];
const PAD = 7_000;
/** What one look at a band covers. */
export function lookPlan(b: FindBand): LookPlan {
  const all = [...b.voice, ...b.cw, [b.ft8, b.ft8 + 3_000]];
  return { lo: Math.min(...all.map(s => s[0])) - PAD, hi: Math.max(...all.map(s => s[1])) + PAD, voice: b.voice, cw: b.cw, ft8: b.ft8 };
}

export type Want = 'voice' | 'cw' | 'both';
export const wants = (w: Want, kind: string): boolean => w === 'both' || w === kind;
/** The bands with anything of what is wanted, that the radio reaches. */
export const bandsFor = (w: Want, reaches: (hz: number) => boolean): FindBand[] =>
  FIND_BANDS.filter(b => (w === 'cw' ? b.cw : w === 'voice' ? b.voice : [...b.voice, ...b.cw]).length && reaches(lookPlan(b).lo) && reaches(b.center));

const KEY = 'mm.hamfind.heard.v1', CAP = 40;
interface Store { getItem(k: string): string | null; setItem(k: string, v: string): void }
const COND: Record<Cond, number> = { good: 1, fair: 0.6, poor: 0.12 };

/** With no report: what a band is usually worth by day (7 to 18, the device's clock) and by night. Above 30 MHz it is luck, less than a closed HF band's: those come last. */
const USUAL: Record<string, [number, number]> = { '160m': [0.05, 0.35], '80m': [0.2, 0.7], '60m': [0.3, 0.6], '40m': [0.6, 0.9], '30m': [0.6, 0.6], '20m': [0.9, 0.5], '17m': [0.7, 0.25], '15m': [0.65, 0.15], '12m': [0.45, 0.1], '10m': [0.5, 0.1] };
const usual = (band: string, now: number): number => { const h = new Date(now).getHours(); return USUAL[band]?.[h >= 7 && h < 18 ? 0 : 1] ?? 0.08; };

/** What each band gave at this time of day (three-hour pieces of the UTC day), as looks and how many of them heard something. */
export class BandMemory {
  private seen: Record<string, [number, number]> = {};
  constructor(private readonly store: Store | null) {
    try {
      const v = JSON.parse(store?.getItem(KEY) ?? '{}') as Record<string, unknown>;
      for (const [k, x] of Object.entries(v ?? {})) if (Array.isArray(x) && Number.isFinite(x[0]) && Number.isFinite(x[1]) && x[1] >= 0 && x[1] <= x[0]) this.seen[k] = [x[0], x[1]];
    } catch { /* start afresh */ }
  }
  private key(band: string, what: string, now: number): string { return `${what}|${band}|${Math.floor(new Date(now).getUTCHours() / 3)}`; }
  note(band: string, what: string, hit: boolean, now: number): void {
    const s = this.seen[this.key(band, what, now)] ??= [0, 0];
    s[0]++; if (hit) s[1]++;
    if (s[0] > CAP) { s[0] /= 2; s[1] /= 2; }   // the old ones fade: seasons change
    try { this.store?.setItem(KEY, JSON.stringify(this.seen)); } catch { /* not remembered */ }
  }
  /** 0 to 1; a half when nothing is known yet. */
  odds(band: string, what: string, now: number): number { const [n, h] = this.seen[this.key(band, what, now)] ?? [0, 0]; return (h + 1) / (n + 2); }
  /** How much a band is worth a listen now: the report, bent by experience. */
  merit(band: string, what: string, cond: Cond | null, now: number): number { return (cond ? COND[cond] : usual(band, now)) * (0.4 + 1.2 * this.odds(band, what, now)); }
}
