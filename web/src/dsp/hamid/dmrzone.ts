/**
 * Zones shared over DMR data by RadioFoundry, the open firmware for the DM-32 and its cousins (its zone sharing record,
 * version 1, MIT, see the credits): UDP port 4100, a record of up to 1024 octets in one to eight pieces. A record holds the
 * zone's name, the contacts its channels use, and the channels: name, frequency, offset, color code and slot or tones. It
 * carries no keys. One that fails any check is dropped whole. No DOM.
 */
export const ZONE_PORT = 4100;
export interface SharedChannel {
  name: string; hz: number; offsetHz: number; dmr: boolean; wide: boolean; rxOnly: boolean;
  color: number; slot: number; direct: boolean; contact: SharedContact | null; rxTone: string; txTone: string;
}
export interface SharedContact { kind: 'group' | 'private' | 'all'; id: number; name: string }
export interface SharedZone { name: string; from: number; channels: SharedChannel[]; lines: string[] }

const MIN_PIECE = 128, MAX_PIECE = 562, MAX_RECORD = 1024, STALE_MS = 30_000;
const mhz = (hz: number) => `${+(hz / 1e6).toFixed(6)} MHz`;

/** A tone's two octets: CTCSS in tenths of a hertz, or a DCS code, normal or inverted; null when it is neither. */
function tone(v: number): string | null {
  const t = v >> 14, n = v & 0x3fff;
  if (t === 1) return n >= 600 && n <= 2600 ? `${(n / 10).toFixed(1)} Hz` : null;
  if (t === 2 || t === 3) return n <= 0o777 ? `D${n.toString(8).padStart(3, '0')}${t === 2 ? 'N' : 'I'}` : null;
  return null;
}

/** A whole record as a zone, or null when any part of it does not add up. */
export function parseZone(b: Uint8Array, from: number): SharedZone | null {
  let i = 0, bad = false;
  const u8 = () => { if (i >= b.length) { bad = true; return 0; } return b[i++]; };
  const u = (n: number) => { let v = 0; while (n--) v = v * 256 + u8(); return v; };
  const name = () => {
    const n = u8(); let s = ''; if (n > 16) bad = true;
    for (let k = 0; k < n && !bad; k++) { const c = u8(); if (c < 32 || c > 126) bad = true; s += String.fromCharCode(c); }
    return s;
  };
  if (u8() !== 1 || u(2) !== b.length || u(4) === 0) return null;
  const flags = u8(), nCh = u8(), nCt = u8(), zone = name();
  if (flags & ~3 || nCh < 1 || nCh > 80 || nCt > 32 || ((flags & 1) && nCh !== 1)) return null;
  const contacts: SharedContact[] = [], channels: SharedChannel[] = [];
  for (let k = 0; k < nCt && !bad; k++) {
    const t = u8(), id = u(3);
    if ((t & 3) === 3 || t > 15 || !id) return null;
    contacts.push({ kind: (['group', 'private', 'all'] as const)[t & 3], id, name: name() });
  }
  for (let k = 0; k < nCh && !bad; k++) {
    const f = u8(), dmr = (f & 1) !== 0, hz = u(4), offsetHz = f & 4 ? u(4) | 0 : 0;
    const d = dmr ? u8() : 0, ct = dmr ? u8() : 0;
    const rxTone = f & 8 ? tone(u(2)) : '', txTone = f & 16 ? tone(u(2)) : '';
    if (rxTone === null || txTone === null || (dmr && f & 24) || ct > nCt || d & 0xc0 || !hz || ((f & 4) !== 0 && !offsetHz)) return null;
    channels.push({ name: name(), hz, offsetHz, dmr, wide: (f & 2) !== 0, rxOnly: (f & 32) !== 0, color: d & 15, slot: d & 16 ? 2 : 1, direct: (d & 32) !== 0, contact: ct ? contacts[ct - 1] : null, rxTone, txTone });
  }
  // a modes part (flag bit 1) holds other digital systems' settings, which this reader leaves out
  if (bad || (!(flags & 2) && i !== b.length)) return null;
  return { name: zone, from, channels, lines: channels.map(line) };
}
function line(c: SharedChannel): string {
  const p = [c.name, mhz(c.hz) + (c.offsetHz ? ` ${c.offsetHz > 0 ? '+' : '-'}${mhz(Math.abs(c.offsetHz))}` : '')];
  if (c.dmr) {
    p.push(`DMR color ${c.color} slot ${c.slot}${c.direct ? ' direct' : ''}`);
    if (c.contact) p.push(`${c.contact.kind === 'group' ? `TG ${c.contact.id}` : c.contact.kind === 'all' ? 'all call' : `ID ${c.contact.id}`}${c.contact.name ? ` ${c.contact.name}` : ''}`);
  } else {
    p.push(c.wide ? 'FM' : 'FM narrow');
    if (c.rxTone) p.push(`hears ${c.rxTone}`);
    if (c.txTone) p.push(`sends ${c.txTone}`);
  }
  if (c.rxOnly) p.push('receive only');
  return p.join(' · ');
}

/** A zone in a line or more of text. */
export const zoneText = (z: SharedZone): string => `zone ${z.name}, ${z.channels.length} channel${z.channels.length === 1 ? '' : 's'}: ${z.lines.join('; ')}`;

/** Puts zones back together from their pieces, one transfer per sending radio. */
export class ZoneShareRx {
  private readonly open = new Map<number, { xfer: number; size: number; at: number; parts: (Uint8Array | null)[] }>();
  reset(): void { this.open.clear(); }
  /** One datagram from [src] at [ms]; the zone when it completes one. */
  push(b: Uint8Array, src: number, ms: number): SharedZone | null {
    if (b.length < 7 || b[0] !== 1 || b[1] !== 1) return null;
    const xfer = b[2], k = b[3] >> 4, count = b[3] & 15, off = (b[4] << 8) | b[5], piece = b.slice(6), last = k === count - 1;
    if (!count || count > 8 || k >= count || piece.length > MAX_PIECE || off + piece.length > MAX_RECORD) return null;
    const size = k ? off / k : last ? 0 : piece.length;
    if ((k ? size < MIN_PIECE || size > MAX_PIECE || size % 1 !== 0 : off !== 0) || (!last && (piece.length !== size || size < MIN_PIECE)) || (last && k > 0 && piece.length > size)) return null;
    let t = this.open.get(src);
    if (!t || t.xfer !== xfer || t.parts.length !== count || ms - t.at > STALE_MS) {
      if (this.open.size >= 16) this.open.clear();
      this.open.set(src, t = { xfer, size: 0, at: ms, parts: new Array(count).fill(null) });
    }
    if (size && t.size && size !== t.size) return null;
    t.size ||= size; t.at = ms; t.parts[k] = piece;
    if (t.parts.some(p => !p)) return null;
    this.open.delete(src);
    const rec = new Uint8Array(t.parts.reduce((n, p) => n + p!.length, 0)); let at = 0;
    for (const p of t.parts) { rec.set(p!, at); at += p!.length; }
    return parseZone(rec, src);
  }
}
