/**
 * FORK: keeps the phone's screen lit while something that needs it runs (a balloon chase, Fox Hunt, Weather Balloons): a phone
 * that sleeps stops the radio. One lock for all who want it. The browser drops it whenever the page is hidden, and may drop or
 * refuse it by itself (a low battery): it is asked for again when the page is back, and by the next want().
 */
export interface ScreenLock { release(): Promise<void>; addEventListener?(type: 'release', f: () => void): void }
export interface ScreenHost { hidden(): boolean; request(): Promise<ScreenLock> | undefined }

const RETRY_MS = 20_000;

export class ScreenOn {
  private readonly who = new Set<string>(); private lock: ScreenLock | null = null; private asking = false; private failedAt = -Infinity;
  constructor(private readonly h: ScreenHost, private readonly now: () => number = Date.now) {}
  get on(): boolean { return !!this.lock; }
  /** [who] needs the screen, or no longer does. May be called over and over. */
  want(who: string, on: boolean): void { if (on) this.who.add(who); else this.who.delete(who); this.sync(); }
  /** The page is shown again. */
  shown(): void { this.failedAt = -Infinity; this.sync(); }
  private sync(): void {
    if (!this.who.size) { const l = this.lock; this.lock = null; void l?.release().catch(() => undefined); return; }
    if (this.lock || this.asking || this.h.hidden() || this.now() - this.failedAt < RETRY_MS) return;
    const p = this.h.request(); if (!p) return;
    this.asking = true;
    p.then(l => {
      this.asking = false; this.lock = l;
      l.addEventListener?.('release', () => { if (this.lock === l) this.lock = null; });
      if (!this.who.size) this.sync();   // no longer wanted meanwhile
    }, () => { this.asking = false; this.failedAt = this.now(); });
  }
}

export const screenOn = new ScreenOn({
  hidden: () => document.hidden,
  request: () => (navigator as unknown as { wakeLock?: { request(t: 'screen'): Promise<ScreenLock> } }).wakeLock?.request('screen'),
});
if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => { if (!document.hidden) screenOn.shown(); });
