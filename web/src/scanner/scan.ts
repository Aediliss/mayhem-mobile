/**
 * FORK: Audio's scanner: which channels to look at, where to put the radio, and when to stop, stay and move on. No DOM and
 * no radio in here; main.ts feeds it the worker's channel levels and does what it says.
 *
 * The radio hears a couple of megahertz at once, so channels near each other are looked at together: the list is cut into
 * views (one radio frequency each) and every channel of a view is measured in the same few hundredths of a second. The scan
 * then goes from view to view rather than channel to channel, and a list that fits one view is watched whole, all the time.
 *
 *  - look: a view, once the radio has settled there. A channel over the squelch in two readings running is stopped on; when
 *    there are several, the next one after the last stop, so one busy channel never hides the rest.
 *  - on: a channel with something on it. `stayMs` is the most it holds the scan while it never goes quiet (0: no limit).
 *  - wait: it went quiet; a reply within `waitMs` keeps the scan there.
 *  - hold: kept on one channel until it is let go.
 * A channel left with SKIP, or for never going quiet, is passed over until it has gone quiet, or for a minute; when every
 * channel is on the air all the time (a list of broadcast stations) it is not, and the scan just goes round them.
 */
export type ScanMode = 'WFM' | 'NFM' | 'AM' | 'USB' | 'LSB';
export interface ScanChannel { key: string; hz: number; mode: ScanMode; name: string }
export interface ScanView { center: number; chans: number[] }

/** A reading is trusted this long after the radio says it is there, or after it was asked when it does not say. */
export const SETTLE_ACK_MS = 90, SETTLE_MS = 300;
/** Readings (33 ms each) a view gets before the scan goes on, and how many running a channel must be open to count. */
export const LOOK_READS = 4, OPEN_READS = 2;
/** A stop shorter than this was a click or a crackle: no waiting for a reply. */
export const BLIP_MS = 300;
/** How long a channel that was skipped or never went quiet is passed over, unless it goes quiet first. */
export const PASS_MS = 60_000, PASS_QUIET_MS = 1_500;
/** Once open, a channel stays open down to this much under the squelch (as the squelch itself does). */
const HYST_DB = 2;
/** The radio's own spike, either side of its center (dial-shift.ts), and where a lone channel would rather sit. */
const SPIKE = 30_000, LONE_SHIFT = 250_000;

const halfWidth = (m: ScanMode): number => m === 'WFM' ? 100_000 : m === 'NFM' ? 6_250 : 5_000;

/** What a channel with no mode saved is most likely heard in. */
export function guessMode(hz: number): ScanMode {
  if (hz >= 87.5e6 && hz <= 108e6) return 'WFM';
  if ((hz >= 108e6 && hz < 137e6) || (hz >= 225e6 && hz < 400e6)) return 'AM';
  if (hz >= 28e6) return 'NFM';
  if (hz >= 26.9e6) return 'AM';
  const ham: [number, number, ScanMode][] = [[1.8e6, 2e6, 'LSB'], [3.5e6, 4e6, 'LSB'], [5.3e6, 5.41e6, 'USB'], [7e6, 7.3e6, 'LSB'], [14e6, 14.35e6, 'USB'], [18.068e6, 18.168e6, 'USB'], [21e6, 21.45e6, 'USB'], [24.89e6, 24.99e6, 'USB']];
  return ham.find(([a, b]) => hz >= a && hz <= b)?.[2] ?? 'AM';
}

/**
 * The views that take in every channel, lowest first: as many channels to a view as fit within `reach` either side of the
 * center, which is kept off every one of them. `min` and `max` bound the center. Channels no center reaches are left out.
 */
export function planViews(chans: readonly ScanChannel[], reach: number, min: number, max: number): ScanView[] {
  const order = chans.map((_, i) => i).sort((a, b) => chans[a].hz - chans[b].hz), views: ScanView[] = [];
  const reachOf = (i: number) => reach - (chans[i].mode === 'WFM' ? 100_000 : 0), clear = (i: number) => halfWidth(chans[i].mode) + SPIKE;
  /** The center for these channels (lowest first) nearest where it would like to be: the gaps between them, walked once. */
  const centerFor = (set: number[]): number | null => {
    let lo = min, hi = max; for (const i of set) { lo = Math.max(lo, chans[i].hz - reachOf(i)); hi = Math.min(hi, chans[i].hz + reachOf(i)); }
    const first = chans[set[0]].hz, last = chans[set[set.length - 1]].hz, want = set.length === 1 ? first + LONE_SHIFT : (first + last) / 2;
    let best: number | null = null, from = lo;
    const gap = (a: number, b: number) => { if (a > b) return; const c = Math.max(a, Math.min(b, want)); if (best === null || Math.abs(c - want) < Math.abs(best - want)) best = c; };
    for (const { a, b } of set.map(i => ({ a: chans[i].hz - clear(i), b: chans[i].hz + clear(i) })).sort((x, y) => x.a - y.a)) { gap(from, Math.min(hi, a)); from = Math.max(from, b); }
    gap(from, hi);
    return best === null ? null : Math.round(best);
  };
  for (let k = 0; k < order.length;) {
    let n = 1; while (k + n < order.length && chans[order[k + n]].hz - chans[order[k]].hz <= reachOf(order[k]) + reachOf(order[k + n])) n++;
    let center = centerFor(order.slice(k, k + n));
    // packed too tight for the center to sit between them: as many as it can see from just above the last
    if (center === null && n > 1) { n = 1; while (k + n < order.length && chans[order[k + n]].hz - chans[order[k]].hz + clear(order[k + n]) <= reachOf(order[k])) n++; center = centerFor(order.slice(k, k + n)); }
    if (center === null) { n = 1; center = centerFor([order[k]]); }
    if (center !== null) views.push({ center, chans: order.slice(k, k + n) });
    k += n;
  }
  return views;
}

export type ScanPhase = 'look' | 'on' | 'wait' | 'hold';
export interface ScanPrefs { waitMs: number; stayMs: number; squelch: number }
/** What the page is to do: put the radio at `center`, and listen to channel `ch` (null: listen to nothing, just look). */
export interface ScanMove { center: number; ch: number | null }

export class Scanner {
  phase: ScanPhase = 'look';
  /** The channel stopped on, while there is one. */
  ch: number | null = null;
  view = 0;
  /** How often each channel was stopped on, when it was last heard, and its level at the last reading that took it in. */
  readonly stops: number[]; readonly heard: number[]; readonly level: number[];
  private settled = false; private asked: number; private ackAt = NaN;
  private reads = 0; private readonly run: number[];
  private onSince = 0; private lastOpen = 0; private stopAt = 0; private last = -1;
  private readonly pass = new Map<number, { until: number; quiet: number }>();
  /** Since the last stop: views looked at to the end, and the quiet channels in them. */
  private round = { views: 0, quiet: 0 };

  constructor(readonly chans: readonly ScanChannel[], public views: ScanView[], private readonly locked: (key: string) => boolean, now: number) {
    this.stops = chans.map(() => 0); this.heard = chans.map(() => 0); this.level = chans.map(() => NaN); this.run = chans.map(() => 0); this.asked = now;
  }
  /** Where the radio should be now. */
  get center(): number { return this.views[this.view]?.center ?? 0; }
  /** The views in use changed (the span got wider or narrower): start over from the view that holds the last stop. */
  replan(views: ScanView[], now: number): ScanMove | null {
    this.views = views; this.view = Math.max(0, views.findIndex(v => v.chans.includes(this.ch ?? this.last)));
    if (this.ch !== null && !views[this.view]?.chans.includes(this.ch)) { this.ch = null; this.phase = 'look'; }
    if (this.ch === null) this.phase = 'look';
    return this.go(this.view, now, this.ch);
  }
  /** The radio says it is on the view's frequency. */
  tuned(now: number): void { if (!this.settled && Number.isNaN(this.ackAt)) this.ackAt = now; }

  /** One set of readings, dB over the noise by channel (NaN: not in this view), at `now` ms. */
  step(over: ArrayLike<number>, now: number, p: ScanPrefs): ScanMove | null {
    if (!this.views.length) return null;
    if (!this.settled) {
      if (!(now - this.ackAt >= SETTLE_ACK_MS || now - this.asked >= SETTLE_MS)) return null;
      this.settled = true;
    }
    const v = this.views[this.view];
    for (const i of v.chans) {
      const db = over[i], was = this.run[i] > 0; this.level[i] = db;
      this.run[i] = db > p.squelch - (was ? HYST_DB : 0) ? this.run[i] + 1 : 0;
      if (this.run[i] >= OPEN_READS) this.heard[i] = now;
      const q = this.pass.get(i);
      if (q) {
        if (this.run[i]) q.quiet = 0; else if (!q.quiet) q.quiet = now;
        if (now >= q.until || (q.quiet && now - q.quiet >= PASS_QUIET_MS)) this.pass.delete(i);
      }
    }
    this.reads++;
    if (this.phase === 'hold') return null;
    if (this.ch !== null) {
      const open = this.run[this.ch] > 0;
      if (open) {
        if (this.phase === 'wait') { this.phase = 'on'; this.onSince = now; }
        this.lastOpen = now;
        if (!p.stayMs || now - this.onSince < p.stayMs || this.usable() < 2) return null;
        this.passOver(this.ch, now);
      } else {
        this.phase = 'wait';
        const wait = this.lastOpen - this.stopAt < BLIP_MS ? 0 : p.waitMs;
        if (now - this.lastOpen < wait) return null;
      }
      this.leave();
      const next = this.pick(v);
      return next !== null ? this.stop(next, now) : { center: v.center, ch: null };
    }
    const next = this.pick(v);
    if (next !== null) return this.stop(next, now);
    if (this.reads < LOOK_READS) return null;
    this.round.views++; this.round.quiet += v.chans.filter(i => !this.locked(this.chans[i].key) && !this.run[i]).length;
    return this.onward(now);
  }

  /** Leave this channel now and pass it over for a while. */
  skip(now: number): ScanMove | null {
    if (this.ch === null) return null;
    this.passOver(this.ch, now); this.leave();
    return { center: this.center, ch: null };
  }
  /** Stay on the channel stopped on, or let it go on scanning. */
  hold(on: boolean, now: number): void {
    if (this.ch === null) return;
    if (on) this.phase = 'hold';
    else { this.phase = 'on'; this.onSince = this.lastOpen = now; this.stopAt = now - BLIP_MS; }
  }
  /** Go to one channel and stay there. */
  goTo(i: number, now: number): ScanMove | null {
    const w = this.views.findIndex(v => v.chans.includes(i)); if (w < 0) return null;
    this.ch = i; this.last = i; this.phase = 'hold'; this.stops[i]++; this.pass.delete(i);
    if (w === this.view) return { center: this.center, ch: i };
    return this.go(w, now, i);
  }
  /** When the wait for a reply ends (0: not waiting). */
  waitEnds(p: ScanPrefs): number { return this.phase === 'wait' ? this.lastOpen + p.waitMs : 0; }

  private usable(): number { let n = 0; for (const v of this.views) for (const i of v.chans) if (!this.locked(this.chans[i].key)) n++; return n; }
  private passOver(i: number, now: number): void { this.pass.set(i, { until: now + PASS_MS, quiet: 0 }); }
  private leave(): void { this.ch = null; this.phase = 'look'; this.reads = 0; this.round = { views: 0, quiet: 0 }; }
  private stop(i: number, now: number): ScanMove {
    this.ch = this.last = i; this.phase = 'on'; this.onSince = this.lastOpen = this.stopAt = now; this.stops[i]++;
    return { center: this.center, ch: i };
  }
  /** The next open channel of the view after the last stop, by frequency and round again. */
  private pick(v: ScanView): number | null {
    const at = v.chans.indexOf(this.last), n = v.chans.length;
    for (let k = 1; k <= n; k++) {
      const i = v.chans[(at + k + n) % n];
      if (this.run[i] >= OPEN_READS && !this.pass.has(i) && !this.locked(this.chans[i].key)) return i;
    }
    return null;
  }
  /** The next view with a channel in it that is not locked out. */
  private onward(now: number): ScanMove | null {
    const n = this.views.length, use = this.views.map(x => x.chans.some(i => !this.locked(this.chans[i].key))); let w = this.view;
    for (let k = 1; k <= n; k++) if (use[(this.view + k) % n]) { w = (this.view + k) % n; break; }
    // a whole round without one quiet channel: nothing on this list ever stops, so nothing but the last stop is passed over for that
    if (this.round.views >= use.filter(Boolean).length) { if (!this.round.quiet) for (const i of [...this.pass.keys()]) if (i !== this.last) this.pass.delete(i); this.round = { views: 0, quiet: 0 }; }
    if (w === this.view) { this.reads = 0; return null; }
    return this.go(w, now, null);
  }
  private go(w: number, now: number, ch: number | null): ScanMove {
    this.view = w; this.settled = false; this.asked = now; this.ackAt = NaN; this.reads = 0; this.run.fill(0);
    if (ch !== null) { this.onSince = this.lastOpen = now + SETTLE_MS; this.stopAt = now; }
    return { center: this.center, ch };
  }
}
