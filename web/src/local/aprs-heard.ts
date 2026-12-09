/**
 * FORK (local): APRS digipeaters and IGates HEARD HERE. No club or owner page lists the Wichita-area digipeaters (only
 * aggregator sites do, and their listings aren't ours to copy), so this list isn't pre-loaded: it is built from the
 * packets this radio decodes, which is the truest local list there is. aprs-heard-ui.ts draws it and saves it.
 *
 * In a TNC2 header (SRC>DEST,PATH:info) the decoder marks a hop that has repeated the packet with '*'. The station we
 * actually heard on the air is the last marked hop, or the source when no hop is marked. Earlier marked hops relayed it
 * too, but out of our range.
 */

export interface Heard {
  /** Stations heard directly on RF: the last relay, or the source when it came straight to us. */
  direct: string | null;
  /** True when `direct` relayed the packet (a digipeater), false when it is the sender. */
  relayed: boolean;
  /** Real callsigns that relayed it before that, beyond our range. */
  upstream: string[];
}

/**
 * A ham callsign: a 1–2 character prefix, a digit, 1–4 letters, an optional SSID. Path aliases (WIDE2-1, TRACE3-3,
 * RELAY, state aliases like KS2-2), q-constructs and TCPIP don't fit, so they are never taken for a station.
 */
export const isCall = (hop: string) => /^[A-Z0-9]?[A-Z]\d[A-Z]{1,4}(-\d{1,2})?$/.test(hop);

/** Who we heard, from one decoded packet's line (as the APRS decoder emits it). Null when it isn't a header. */
export function heardFrom(line: string): Heard | null {
  const m = /^([A-Z0-9-]{1,9})>([A-Z0-9-]{1,9})((?:,[A-Za-z0-9*-]+)*):/.exec(line);
  if (!m) return null;
  const src = m[1];
  const hops = m[3] ? m[3].slice(1).split(',') : [];
  if (hops.some(h => /^(TCPIP|TCPXX)\*?$|^q[A-Z]{2}$/.test(h))) return { direct: null, relayed: false, upstream: [] };   // came from the internet
  let last = -1;
  hops.forEach((h, i) => { if (h.endsWith('*')) last = i; });
  if (last < 0) return { direct: isCall(src) ? src : null, relayed: false, upstream: [] };
  const used = hops.slice(0, last + 1).map(h => h.replace(/\*$/, ''));
  const near = used[used.length - 1];
  return { direct: isCall(near) ? near : null, relayed: true, upstream: used.slice(0, -1).filter(isCall) };
}

export interface HeardStation { call: string; relays: number; direct: number; lastMs: number }
export interface HeardBook { digis: Record<string, HeardStation>; upstream: Record<string, HeardStation> }

export const emptyBook = (): HeardBook => ({ digis: {}, upstream: {} });

const bump = (rec: Record<string, HeardStation>, call: string, now: number, relayed: boolean) => {
  const s = rec[call] ??= { call, relays: 0, direct: 0, lastMs: now };
  if (relayed) s.relays++; else s.direct++;
  s.lastMs = now;
};

/** Add one packet to the book. Only relays go in: a car heard directly isn't a digipeater. Returns true if it changed. */
export function note(book: HeardBook, line: string, now: number): boolean {
  const h = heardFrom(line);
  if (!h) return false;
  let changed = false;
  if (h.direct && h.relayed) { bump(book.digis, h.direct, now, true); changed = true; }
  for (const u of h.upstream) if (!book.digis[u]) { bump(book.upstream, u, now, true); changed = true; }
  // a station that relays for us and also beacons itself: count its own beacons too
  if (h.direct && !h.relayed && book.digis[h.direct]) { bump(book.digis, h.direct, now, false); changed = true; }
  if (h.direct && h.relayed) delete book.upstream[h.direct];
  return changed;
}

/** Most recent first. */
export const sorted = (rec: Record<string, HeardStation>) => Object.values(rec).sort((a, b) => b.lastMs - a.lastMs);

export function agoText(ms: number): string {
  const min = Math.round(ms / 60_000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  if (h < 48) return `${h} h ago`;
  return `${Math.round(h / 24)} days ago`;
}
