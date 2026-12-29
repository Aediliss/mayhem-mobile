/**
 * FORK: AUTO BAND for FT8, FT4, WSPR, JT65, JT9 and JS8, the rules: tries the bands, likeliest first, for one or two full slots each, settles on
 * the one with the most messages, and tries the others again now and then, or when it goes quiet. No DOM, no radio.
 */
export interface HopBand { id: string; hz: number }
/** `quiet`: silent slots before it looks elsewhere; `settleMs`: how long it stays before it compares again. */
export interface HopPlan { periodMs: number; slots: number; graceMs: number; quiet?: number; settleMs?: number }
export type HopMode = 'ft8' | 'ft4' | 'wspr' | 'jt65' | 'jt9' | 'js8';
/**
 * The slot, full slots a band gets, and how long after its end the messages may take to be decoded. WSPR, JT65 and JT9 are
 * sent and read well inside their long slots, so the radio moves just before the next one starts (a negative grace) and
 * misses none of it. JS8 is sparse, a few transmissions a minute on a good band: each band gets three of its Normal
 * slots, and a quiet spell is not a dead band.
 */
export const HOP: Record<HopMode, HopPlan> = {
  ft8: { periodMs: 15_000, slots: 1, graceMs: 4_000 }, ft4: { periodMs: 7_500, slots: 2, graceMs: 2_500 },
  wspr: { periodMs: 120_000, slots: 1, graceMs: -1_000, settleMs: 40 * 60_000 },
  jt65: { periodMs: 60_000, slots: 1, graceMs: -1_500, settleMs: 20 * 60_000 }, jt9: { periodMs: 60_000, slots: 1, graceMs: -1_500, settleMs: 20 * 60_000 },
  js8: { periodMs: 15_000, slots: 3, graceMs: 3_000, quiet: 16, settleMs: 15 * 60_000 },
};
export const hasHop = (mode: string): mode is HopMode => mode in HOP;
export const SETTLE_FOR_MS = 6 * 60_000, QUIET_SLOTS = 4, FAIR = 0.3;

export class BandHop {
  phase: 'try' | 'stay' = 'try';
  at: HopBand;
  /** Messages a slot, by band, from its last visit. */
  readonly rate = new Map<string, number>();
  private todo: HopBand[] = []; private n = 0; private until = 0; private stayTill = 0; private quietAt = 0;
  private readonly order: () => HopBand[];
  /** `merit`: how good a band is now, 0 to 1 or so; those under FAIR are tried only when the others give nothing. */
  constructor(bands: HopBand[], private readonly plan: HopPlan, merit: (b: HopBand) => number, now: number) {
    this.order = () => bands.slice().sort((a, b) => merit(b) - merit(a));
    const all = this.order(), good = all.filter(b => merit(b) >= FAIR);
    this.todo = good.length ? good : all; this.rest = good.length ? all.filter(b => !good.includes(b)) : [];
    this.at = this.todo.shift()!; this.visit(now);
  }
  private rest: HopBand[];
  get left(): number { return this.todo.length; }
  heard(messages: number): void { this.n += messages; }
  /** When the radio came to the band it is on. */
  since = 0;
  /** The person is in the middle of something here (sending, say): the band's time starts over. */
  keep(now: number): void { if (this.phase === 'try') this.until = Math.max(this.until, now + 2 * this.plan.periodMs); else { this.quietAt = Math.max(this.quietAt, now + this.quietMs); this.stayTill = Math.max(this.stayTill, now + this.quietMs); } }
  private get quietMs(): number { return (this.plan.quiet ?? QUIET_SLOTS) * this.plan.periodMs; }
  private visit(now: number): void { const P = this.plan.periodMs; this.n = 0; this.since = now; this.until = Math.ceil(now / P) * P + this.plan.slots * P + this.plan.graceMs; }
  /** Called a few times a second; the band to go to, or null to stay put. `done` hears how each band did. */
  tick(now: number, done: (b: HopBand, perSlot: number) => void = () => undefined): HopBand | null {
    if (this.phase === 'stay') {
      if (this.n > 0) { this.quietAt = now + this.quietMs; this.total += this.n; this.n = 0; }
      if (now < this.stayTill && now < this.quietAt) return null;
      this.rate.set(this.at.id, this.total * this.plan.periodMs / Math.max(this.plan.periodMs, now - this.stayFrom));
      const here = this.at; this.todo = this.order().filter(b => b.id !== here.id && !this.rest.includes(b)).slice(0, 4);
      this.phase = 'try'; if (!this.todo.length) { this.settle(now); return null; }
      return this.go(this.todo.shift()!, now);
    }
    if (now < this.until) return null;
    const per = this.n / this.plan.slots; this.rate.set(this.at.id, per); done(this.at, per);
    if (this.todo.length) return this.go(this.todo.shift()!, now);
    // nothing at all on the good bands: the rest are worth a try after all
    if (this.rest.length && ![...this.rate.values()].some(r => r >= 1)) { this.todo = this.rest; this.rest = []; return this.go(this.todo.shift()!, now); }
    return this.settle(now);
  }
  private total = 0; private stayFrom = 0;
  private go(b: HopBand, now: number): HopBand { this.at = b; this.visit(now); return b; }
  private settle(now: number): HopBand | null {
    const was = this.at, all = this.order(); let best = all[0];   // nothing heard anywhere: wait on the likeliest band, not the last one tried
    for (const b of all) if ((this.rate.get(b.id) ?? 0) > (this.rate.get(best.id) ?? 0)) best = b;
    if (best !== was) this.since = now;
    this.phase = 'stay'; this.at = best; this.n = 0; this.total = 0; this.stayFrom = now;
    this.stayTill = now + (this.plan.settleMs ?? SETTLE_FOR_MS); this.quietAt = now + this.quietMs + this.plan.periodMs;
    return best === was ? null : best;
  }
}
