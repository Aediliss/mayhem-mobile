/**
 * FORK: what RDS carries beyond the name and the text, and how North America reads it (RBDS, NRSC-4-B): its own program types,
 * the call sign inside the PI code, RadioText Plus (which part of the text is the title and which the artist), the clock.
 * The table of three-letter call signs as redsea (Oona Räisänen, MIT) gives it.
 */
import { PROGRAM_TYPES } from './hd/sis.js';

/** The RBDS name of a program type: the same table as HD Radio's. */
export const rbdsName = (pty: number): string => PROGRAM_TYPES[pty] ?? '';

const THREE = new Map(('50KEX 51KFH 52KFI 53KGA 54KGO 55KGU 56KGW 57KGY 58KID 59KIT 5AKJR 5BKLO 5CKLZ 5DKMA 5EKMJ 5FKNX 60KOA 64KQV 65KSL 66KUJ 67KVI 68KWG 6BKYW 6DWBZ 6EWDZ 6FWEW 71WGL 72WGN 73WGR 75WHA 76WHB 77WHK 78WHO 7AWIP 7BWJR '
  + '7CWKY 7DWLS 7EWLW 81WOC 83WOL 84WOR 88WWJ 89WWL 90KDB 91KGB 92KOY 93KPQ 94KSD 95KUT 96KXL 97KXO 99WBT 9AWGH 9BWGY 9CWHP 9DWIL 9EWMC 9FWMT A0WOI A1WOW A2WRR A3WSB A4WSM A5KBW A6KCY A7KDF AAKHQ ABKOB B3WIS B4WJW B5WJZ B9WRC').split(' ').map(x => [0x9900 + parseInt(x.slice(0, 2), 16), x.slice(2)]));
/** NRSC-4-B D.7: PI to call sign, or '' (national networks, codes given out some other way). */
export function callSign(pi: number): string {
  if ((pi & 0xfff0) === 0xafa0 && (pi & 15) < 10) pi = (pi & 15) << 12;        // a code ending in zeros is sent with the zeros moved out
  else if ((pi & 0xff00) === 0xaf00) pi = (pi & 0xff) << 8;
  else if (pi >> 12 === 0xa) pi = ((pi & 0x0f00) << 4) | (pi & 0xff);
  if (pi >= 0x9950) return THREE.get(pi) ?? '';
  if (pi < 0x1000) return '';
  const k = pi <= 0x54a7, v = pi - (k ? 0x1000 : 0x54a8), l = (x: number) => String.fromCharCode(65 + x % 26);
  return (k ? 'K' : 'W') + l(Math.floor(v / 676)) + l(Math.floor(v / 26)) + l(v);
}

/** A 4A group's time: the station's own local time of day, and the UTC moment it means. */
export interface RdsClock { hh: number; mm: number; utcMs: number }
export function clockOf(b: number, c: number, d: number): RdsClock | null {
  const mjd = ((b & 3) << 15) | (c >> 1), h = ((c & 1) << 4) | (d >> 12), m = (d >> 6) & 63, off = (d & 31) * (d & 32 ? -30 : 30);
  if (h > 23 || m > 59 || mjd < 50_000 || Math.abs(off) > 14 * 60) return null;
  const local = ((h * 60 + m + off) % 1440 + 1440) % 1440;
  return { hh: Math.floor(local / 60), mm: local % 60, utcMs: (mjd - 40_587) * 86_400_000 + (h * 60 + m) * 60_000 };
}

/** RadioText Plus (RDS Forum R06/040): a 3A group says which group carries it, and that one points into the RadioText. */
export class RdsMore {
  title = ''; artist = ''; clock: RdsClock | null = null; /** North America: from the extended country code, null until one is heard. */ us: boolean | null = null;
  private code = -1; private toggle = -1;
  reset(): void { this.title = this.artist = ''; this.clock = null; this.us = null; this.code = this.toggle = -1; }
  /** One whole group; `text(from, n)` gives characters of the RadioText, or null while they are not all here. True when something changed. */
  group(b: number, c: number, d: number, text: (from: number, n: number) => string | null): boolean {
    const kind = b >> 11, was = `${this.title}|${this.artist}|${this.clock?.utcMs}|${this.us}`;
    if (kind === 3 << 1 && d === 0x4bd7) this.code = b & 31;
    else if (kind === 4 << 1) this.clock = clockOf(b, c, d) ?? this.clock;
    else if (kind === 1 << 1 && ((c >> 12) & 7) === 0) { const e = c & 0xff; if (e === 0xa0 || e === 0xa1) this.us = true; else if (e >= 0xe0 && e <= 0xe4) this.us = false; }
    else if (kind === this.code && this.code > 0) {
      const toggle = (b >> 4) & 1, running = (b >> 3) & 1;
      if (toggle !== this.toggle || !running) this.title = this.artist = '';
      this.toggle = toggle;
      if (running) for (const [type, from, n] of [[((b & 7) << 3) | (c >> 13), (c >> 7) & 63, (c >> 1) & 63], [((c & 1) << 5) | (d >> 11), (d >> 5) & 63, d & 31]]) {
        if (type !== 1 && type !== 4) continue;
        const s = text(from, n + 1)?.trim(); if (!s) continue;
        if (type === 1) this.title = s; else this.artist = s;
      }
    }
    return was !== `${this.title}|${this.artist}|${this.clock?.utcMs}|${this.us}`;
  }
}
