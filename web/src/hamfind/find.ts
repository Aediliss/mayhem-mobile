/**
 * FORK: Ham Radio's FIND, the rules: which band to look at next, which station to stop on, when to stay and when to go on.
 * No DOM and no radio; ui.ts feeds it what look.ts heard and does what it says.
 *
 *  - look: a band at a time, the likeliest first. Each band comes round again sooner the better it is, so a dead band is
 *    looked at now and then and a lively one often.
 *  - on: a station it stopped on. The whole band is still watched, so the list stays current.
 *  - wait: it went quiet. Hams pause between overs, so it waits WAIT_MS for the reply (a voice nobody heard twice gets less).
 *  - hold: kept until let go.
 * A station left with NEXT, or for its time being up, is passed over for a while; a locked one always.
 */
import { wants, type FindBand, type Want } from './bands.js';
import type { Look, Station } from './look.js';

export const WAIT_MS = 9_000, BLIP_MS = 4_000, PASS_MS = 5 * 60_000, KEEP_MS = 10 * 60_000;
/** Two dials this close are one station: the look places a voice to a few hundred hertz. */
export const SAME_HZ = 1_200, SAME_CW_HZ = 250;
export interface Heard extends Station { band: string; at: number; stops: number }
export interface BandState { at: number; n: number; ft8: number | null }
export type Move = { to: 'band'; band: FindBand } | { to: 'station'; band: FindBand; st: Heard };
export type Phase = 'look' | 'on' | 'wait' | 'hold';

const same = (a: Pick<Station, 'kind' | 'hz'>, b: Pick<Station, 'kind' | 'hz'>): boolean => a.kind === b.kind && Math.abs(a.hz - b.hz) <= (a.kind === 'cw' ? SAME_CW_HZ : SAME_HZ);

export class HamFinder {
  phase: Phase = 'look';
  band: FindBand | null = null;
  st: Heard | null = null;
  list: Heard[] = [];
  readonly state = new Map<string, BandState>();
  /** Every band was looked at since the last stop, and none had a station to stop on. */
  dry = false;
  private since = 0; private lastOn = 0; private looks = 0; private pass: { kind: Station['kind']; hz: number; until: number }[] = []; private round = new Set<string>();

  constructor(readonly bands: FindBand[], public want: Want, private readonly merit: (b: FindBand, now: number) => number, private readonly locked: (s: Station) => boolean) {}

  start(now: number): Move | null { return this.onward(now); }

  /** What was just heard on the band the radio is on. */
  look(l: Look, now: number, stayMs: number): Move | null {
    const b = this.band; if (!b) return null;
    const was = this.state.get(b.id);
    this.state.set(b.id, { at: now, n: l.stations.length, ft8: l.ft8 ?? was?.ft8 ?? null });
    for (const s of l.stations) {
      const h = this.list.find(x => same(x, s));
      if (h) { h.at = now; h.snr = s.snr; if (h !== this.st) h.hz = s.hz; } else this.list.push({ ...s, band: b.id, at: now, stops: 0 });
    }
    this.list = this.list.filter(h => now - h.at < KEEP_MS || h === this.st);
    if (this.phase === 'hold') { if (this.st && l.stations.some(s => same(s, this.st!))) this.lastOn = now; return null; }
    if (this.st) {
      if (l.stations.some(s => same(s, this.st!))) { this.lastOn = now; this.looks++; this.phase = 'on'; if (!stayMs || now - this.since < stayMs) return null; this.skipOver(this.st, now); }
      else { this.phase = 'wait'; if (now - this.lastOn < (this.looks < 2 ? BLIP_MS : WAIT_MS)) return null; }
      this.st = null; this.phase = 'look';
    }
    this.round.add(b.id);
    return this.pick(now) ?? this.onward(now);
  }
  /** Leave this station and look on. */
  next(now: number): Move | null {
    if (this.st) this.skipOver(this.st, now);
    this.st = null; this.phase = 'look';
    return this.pick(now) ?? this.onward(now);
  }
  hold(on: boolean, now: number): void { if (!this.st) return; this.phase = on ? 'hold' : 'on'; if (!on) { this.since = this.lastOn = now; this.looks = 2; } }
  /** A station picked from the list: go there and stay. */
  goTo(h: Heard, now: number): Move | null {
    const b = this.bands.find(x => x.id === h.band); if (!b) return null;
    this.pass = this.pass.filter(p => !same(p, h));
    const m = this.stop(h, b, now); this.phase = 'hold';
    return m;
  }
  /** When the wait for a reply ends (0: not waiting). */
  get waitEnds(): number { return this.phase === 'wait' ? this.lastOn + (this.looks < 2 ? BLIP_MS : WAIT_MS) : 0; }

  private skipOver(s: Station, now: number): void { this.pass.push({ kind: s.kind, hz: s.hz, until: now + PASS_MS }); }
  private stop(h: Heard, b: FindBand, now: number): Move {
    this.st = h; h.stops++; this.band = b; this.phase = 'on'; this.since = this.lastOn = now; this.looks = 0; this.round.clear(); this.dry = false;
    return { to: 'station', band: b, st: h };
  }
  private open(h: Heard, now: number): boolean {
    return wants(this.want, h.kind) && !this.locked(h) && !this.pass.some(p => p.until > now && same(p, h));
  }
  /** The best station of this band's last look: strong ones first, those not listened to yet before them. */
  private pick(now: number): Move | null {
    const b = this.band; if (!b) return null;
    const fresh = this.list.filter(h => h.band === b.id && now - h.at < 1_500 && this.open(h, now)).sort((x, y) => (y.snr - 8 * y.stops) - (x.snr - 8 * x.stops));
    return fresh[0] ? this.stop(fresh[0], b, now) : null;
  }
  /** The band most overdue for a look: never looked at first, by how good it is; then by age against its own pace. */
  private onward(now: number): Move | null {
    this.pass = this.pass.filter(p => p.until > now);
    if (this.round.size >= this.bands.length) {
      this.dry = true; this.round.clear();
      // everything on the air has been passed over: going round them again beats silence
      if (this.pass.some(p => this.list.some(h => same(p, h) && now - h.at < 60_000))) this.pass = [];
    }
    let best: FindBand | null = null, top = -1;
    for (const b of this.bands) {
      const m = this.merit(b, now), s = this.state.get(b.id);
      if (b === this.band && this.bands.length > 1) continue;
      const due = s ? (now - s.at) * m / 1e9 : 1 + m;
      if (due > top) { top = due; best = b; }
    }
    if (!best) return null;
    this.band = best;
    return { to: 'band', band: best };
  }
}
