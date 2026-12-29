/**
 * FORK: HFDL that notices it hears nothing. The plan (plan.ts) guesses from distance and the hour; every ground station
 * sends a squitter about every 32 s on every frequency it uses, so a span silent for [HEAR_MS] is a wrong guess, not bad
 * luck. Its frequencies then count for little until [FORGET_MS] later, and the plan is made again without them. Once every
 * likely span was silent it starts over, more slowly: the band changes with the hour.
 */
export const HEAR_MS = 100_000, SLOW_MS = 300_000, FORGET_MS = 20 * 60_000;
/** A silent frequency's share of its score. */
const SILENT = 0.03;
export class HfdlSilence {
  private silent = new Map<number, number>(); private since = 0; private heardAt = 0; private frames = 0;
  /** Every likely span has been silent. */
  dry = false;
  /** The radio came to a span, or starts over. */
  begin(now: number): void { this.since = now; this.heardAt = 0; this.frames = 0; }
  reset(now: number): void { this.silent.clear(); this.dry = false; this.begin(now); }
  /** `frames`: good frames on this span so far. While it hears, the silent ones stay marked: a working span is not left for them. */
  heard(frames: number, now: number): void {
    if (frames > this.frames) { this.heardAt = now; this.dry = false; for (const k of this.silent.keys()) this.silent.set(k, now); }
    this.frames = frames;
  }
  /** Whether this span has been silent long enough to try another. */
  due(now: number): boolean { return now - (this.heardAt || this.since) >= (this.dry || this.heardAt ? SLOW_MS : HEAR_MS); }
  /** Seconds until it tries another, 0 when it has heard something here. */
  left(now: number): number { return this.heardAt ? 0 : Math.max(0, Math.ceil((this.since + (this.dry ? SLOW_MS : HEAR_MS) - now) / 1000)); }
  note(khz: number[], now: number): void { for (const k of khz) this.silent.set(k, now); }
  /** The plan's scores with the silent frequencies marked down. */
  weigh(scores: Map<number, number>, now: number): Map<number, number> {
    const out = new Map(scores);
    for (const [k, at] of this.silent) { if (now - at >= FORGET_MS) this.silent.delete(k); else if (out.has(k)) out.set(k, out.get(k)! * SILENT); }
    return out;
  }
  /** Nothing likely is left to try (`best`: the plan's own best score, `next`: the best with the silent ones marked down): start over. */
  spent(best: number, next: number): boolean { if (next >= 0.12 * best) return false; this.silent.clear(); this.dry = true; return true; }
}
