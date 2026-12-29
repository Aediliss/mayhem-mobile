/**
 * FORK: Motorola patches on P25. A dispatcher joins talkgroups into a patch, which the system carries as one new
 * talkgroup (the supergroup): its calls are granted by the manufacturer's own messages (MFID 90), and the talkgroups in
 * it have no calls of their own while it lasts. The control channel announces every patch over and over.
 *
 * Trunking blocks (payload octets): add 00 and delete 01: the supergroup, then three talkgroups (repeated when there are
 * fewer); grant 02 and grant update 03: as the standard group voice grant (00) and update (02), see tsbk.ts.
 * Phase 2 MAC messages (octet 0 the opcode, 1 the manufacturer): add 81 and delete 89 with a length in octet 2, the
 * supergroup, then talkgroups to the end; voice user 80 and A0; grant update 83 and A5; grant A3 and A4.
 *
 * The layouts are the ones OP25, SDRTrunk, DSD-FME and RadioFoundry (as built into the DM32-nxdn-p25 radio firmware)
 * agree on; no code of theirs is used. No DOM.
 */
import { parseTsbk, type Tsbk } from './tsbk.js';

const MOTOROLA = 0x90;
/** How long a patch stands after it was last announced (the control channel repeats it every few seconds). */
export const PATCH_MS = 30_000;
/** What a message says of patches: talkgroups put into supergroup [sg], or taken out of it (the supergroup itself: all). */
export interface PatchMsg { add: boolean; sg: number; members: number[] }
/** The voice user of a patch call on a Phase 2 channel. */
export interface PatchUser { svc: number; sg: number; src: number }

const u16 = (b: ArrayLike<number>, i: number) => (b[i] << 8) | b[i + 1];
const u24 = (b: ArrayLike<number>, i: number) => (b[i] << 16) | (b[i + 1] << 8) | b[i + 2];

/** A Phase 2 MAC message (its octets, whole) read as what it says of patches, or null when it is none of these. */
export function patchMac(b: ArrayLike<number>): { patch?: PatchMsg; user?: PatchUser; grant?: Tsbk } | null {
  if (b[1] !== MOTOROLA) return null;
  // the grants go through the trunking block parser: [svc, channel, group, source] or [channel, group, channel, group]
  const block = (op: number, from: number, n: number): Tsbk => { const o = new Uint8Array(12); o[0] = op; o[1] = MOTOROLA; for (let i = 0; i < n; i++) o[2 + i] = b[from + i]; return parseTsbk(o); };
  switch (b[0]) {
    case 0x80: return b.length >= 8 ? { user: { svc: b[2], sg: u16(b, 3), src: u24(b, 5) } } : null;
    case 0xa0: return b.length >= 9 ? { user: { svc: b[3], sg: u16(b, 4), src: u24(b, 6) } } : null;
    case 0x81: case 0x89: {
      if (b.length < 7) return null;
      const members: number[] = []; for (let i = 5; i + 1 < b.length; i += 2) members.push(u16(b, i));
      return { patch: { add: b[0] === 0x81, sg: u16(b, 3), members } };
    }
    case 0x83: {
      if (b.length < 7) return null;
      const o = new Uint8Array(12); o[0] = 0x03; o[1] = MOTOROLA; o[2] = b[5]; o[3] = b[6]; o[4] = b[3]; o[5] = b[4]; return { grant: parseTsbk(o) };
    }
    case 0xa3: return b.length >= 11 ? { grant: block(0x02, 3, 8) } : null;
    case 0xa4: {
      if (b.length < 13) return null;
      const o = new Uint8Array(12); o[0] = 0x02; o[1] = MOTOROLA; o[2] = b[3]; o[3] = b[4]; o[4] = b[5]; for (let i = 0; i < 5; i++) o[5 + i] = b[8 + i]; return { grant: parseTsbk(o) };
    }
    case 0xa5: return b.length >= 11 ? { grant: block(0x03, 3, 8) } : null;
  }
  return null;
}

/** The patches of one system, as announced. */
export class PatchBook {
  private readonly by = new Map<number, Map<number, number>>();   // supergroup → talkgroup → when last announced
  /** Takes one announcement; true when a patch changed. */
  push(m: PatchMsg, now: number): boolean {
    const before = this.members(m.sg, now).join();
    if (!m.sg) return false;
    if (m.add) {
      for (const tg of m.members) {
        if (!tg || tg === m.sg) continue;
        // a talkgroup is in one patch at a time
        for (const [sg, g] of this.by) if (sg !== m.sg && g.delete(tg) && !g.size) this.by.delete(sg);
        (this.by.get(m.sg) ?? this.by.set(m.sg, new Map()).get(m.sg)!).set(tg, now);
      }
    } else {
      const g = this.by.get(m.sg);
      if (m.members.includes(m.sg)) this.by.delete(m.sg); else for (const tg of m.members) g?.delete(tg);
    }
    return this.members(m.sg, now).join() !== before;
  }
  /** The talkgroups patched into [sg], the lowest first; empty when it is no patch. */
  members(sg: number, now: number): number[] {
    const g = this.by.get(sg); if (!g) return [];
    for (const [tg, ms] of g) if (now - ms > PATCH_MS) g.delete(tg);
    if (!g.size) this.by.delete(sg);
    return [...g.keys()].sort((a, b) => a - b);
  }
}

/** 'patch of FIRE DISPATCH, TG 102 and 2 more', or '' for a call that is no patch. */
export function patchText(members: number[], name: (tg: number) => string): string {
  if (!members.length) return '';
  const shown = members.slice(0, 3).map(name).join(', ');
  return `patch of ${shown}${members.length > 3 ? ` and ${members.length - 3} more` : ''}`;
}
