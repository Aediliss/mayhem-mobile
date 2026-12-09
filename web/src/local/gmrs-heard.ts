/**
 * FORK (local): GMRS repeaters HEARD HERE, kept between visits. No owner page lists the Wichita-area GMRS repeaters
 * (only directories do, and their listings aren't ours to copy), so this isn't pre-loaded. The GMRS app already pairs a
 * repeater's input with its output and reads both tones live; this keeps what it found, so the tone to transmit to use a
 * repeater is still there next time. gmrs-heard-ui.ts draws it and saves it.
 */

/** What the GMRS app's snapshot gives for one keyup (only the fields used here). */
export interface RowLike {
  id: number; live: boolean; endMs: number;
  rpt: { outHz: number; inHz: number; inTone: number; inDcs: number; outTone: number; outDcs: number; outHeard: boolean } | null;
  calls?: string[];
}

export interface HeardRepeater {
  outHz: number; inHz: number;
  /** The tone users send to open it (heard on its input); 0 = none heard yet. */
  inTone: number; inDcs: number;
  /** The tone it sends back (heard on its output). */
  outTone: number; outDcs: number;
  keyups: number;
  /** Callsigns heard in Morse IDs on it, newest first, up to six. */
  calls: string[];
  firstMs: number; lastMs: number;
}
export type GmrsBook = Record<string, HeardRepeater>;

/** A GMRS callsign (four letters and three digits, or the older three letters and four digits). */
export const isGmrsCall = (c: string) => /^[A-Z]{4}\d{3}$|^[A-Z]{3}\d{4}$/.test(c);

/**
 * Add a snapshot's finished keyups to the book. `seen` holds row ids already counted (snapshots repeat rows), so it
 * lives as long as the app session. Returns true if the book changed.
 */
export function noteRows(book: GmrsBook, rows: RowLike[], seen: Set<number>): boolean {
  let changed = false;
  for (const r of rows) {
    if (r.live || !r.rpt || seen.has(r.id)) continue;
    seen.add(r.id);
    const p = r.rpt, key = String(p.outHz);
    const h = book[key] ??= { outHz: p.outHz, inHz: p.inHz, inTone: 0, inDcs: 0, outTone: 0, outDcs: 0, keyups: 0, calls: [], firstMs: r.endMs, lastMs: r.endMs };
    // the latest tone heard wins, but a keyup that carried none doesn't erase one
    if (p.inTone > 0 || p.inDcs > 0) { h.inTone = p.inTone; h.inDcs = p.inDcs; }
    if (p.outHeard && (p.outTone > 0 || p.outDcs > 0)) { h.outTone = p.outTone; h.outDcs = p.outDcs; }
    for (const c of r.calls ?? []) if (isGmrsCall(c)) h.calls = [c, ...h.calls.filter(x => x !== c)].slice(0, 6);
    h.keyups++;
    h.lastMs = Math.max(h.lastMs, r.endMs);
    changed = true;
  }
  return changed;
}

export const sortedRepeaters = (b: GmrsBook) => Object.values(b).sort((a, c) => c.lastMs - a.lastMs);
