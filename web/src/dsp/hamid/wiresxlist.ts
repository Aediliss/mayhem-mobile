/**
 * FORK: the room lists WIRES-X nodes send to a radio that asks (command 46): a page of up to twenty rooms, more than one
 * block of frames holds. A block is data full rate frames FN 0 to FT; its data are the second unit of FN 1 (20 octets) and
 * both units of FN 2 on (40 a frame), so 260 octets when FT is 7. The FICH's BN and BT say which block and the last one,
 * and every block after the first starts with an octet that holds nothing. The message (as wiresx.ts, then): '21' all rooms
 * or '02' found ('01' nothing found), the node's ID (5) and callsign (10), a count (3), how many there are (3), 0D, then
 * from octet 29 twenty places of 50 octets: a mark, the room's ID (5), its name (16), its members (3), spaces and 0D. It
 * ends in 03 and the sum of everything before.
 *
 * Layout after Jeff Gustafson's directory reader for the DM32-nxdn-p25 radio firmware (GPL-3.0-or-later; reply
 * compatibility 9V1BF) and YSFClients' gateway. No DOM.
 */
import { asciiField } from './fec.js';
import type { WiresX } from './wiresx.js';

export interface WiresRoom { id: string; name: string; count: number }
const LIST = 29, PLACE = 50;

/** A whole room list message, or null for anything else. */
export function wiresxRooms(b: ArrayLike<number>): WiresX | null {
  if (b[1] !== 0x5d || b[2] !== 0x46 || b[3] !== 0x5f || b.length < LIST + PLACE + 2) return null;
  for (let e = 0, sum = 0; e + 1 < b.length; e++) {
    sum = (sum + b[e]) & 255;
    if (e < LIST + PLACE || (e - LIST) % PLACE || b[e] !== 0x03 || b[e + 1] !== sum) continue;
    const rooms: WiresRoom[] = [];
    for (let i = LIST; i < e; i += PLACE) { const id = asciiField(b, i + 1, 5); if (/^\d{5}$/.test(id)) rooms.push({ id, name: asciiField(b, i + 6, 16), count: Number(asciiField(b, i + 22, 3)) || 0 }); }
    return { kind: 'list', nodeId: asciiField(b, 7, 5), node: asciiField(b, 12, 10), name: '', roomId: '', room: '', count: '', description: '', rooms, total: Number(asciiField(b, 25, 3)) || rooms.length };
  }
  return null;
}

/** Puts a message of several blocks together from the data full rate frames that carry it. */
export class WiresxBlocks {
  private got: number[] = []; private bn = -1; private fn = 0; private ft = 0; private key = '';
  reset(): void { this.bn = -1; this.got = []; }
  /** One frame: its block, frame and DG-ID numbers and its two units (null: not read); the message once the last is in. */
  push(f: { bn: number; bt: number; fn: number; ft: number; sc: number }, a: Uint8Array | null, b: Uint8Array | null): number[] | null {
    const key = `${f.bt}:${f.sc}`;
    // FN 0 of each block holds callsigns: it need not have been read
    if (f.fn === 0) return null;
    if (f.fn === 1 && f.bn === 0) { this.got = []; this.bn = 0; this.key = key; }
    else if (this.bn < 0) return null;
    else if (f.fn === 1 ? f.bn !== this.bn + 1 || this.fn !== this.ft : f.bn !== this.bn || f.fn !== this.fn + 1 || f.ft !== this.ft) { this.reset(); return null; }
    // every block but the last is full, and nothing in the middle may be missing
    if (key !== this.key || !b || (f.fn > 1 && !a) || (f.bn < f.bt && f.ft !== 7)) { this.reset(); return null; }
    this.bn = f.bn; this.fn = f.fn; this.ft = f.ft;
    if (f.fn > 1) this.got.push(...a!);
    this.got.push(...(f.fn === 1 && f.bn ? b.subarray(1) : b));
    if (f.bn !== f.bt || f.fn !== f.ft) return null;
    const m = this.got; this.reset(); return m;
  }
}
