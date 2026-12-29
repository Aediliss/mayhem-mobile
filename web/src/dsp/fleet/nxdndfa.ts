/**
 * FORK: NXDN Type-C sites with direct frequency assignment (DFA). SITE_INFO's Channel Access Information (octet 11: a bit
 * that says DFA, two bits of step, three of base frequency) says how the site names channels: by a 10-bit number that a
 * receiver has to learn or be told, or, under DFA, by a 16-bit number that is the frequency: base + number x step. Then
 * the assignments hold two bits of bandwidth and the outbound and inbound numbers in octets 8 to 11, CCH_INFO its two
 * control channels in octets 5 and 10, and ADJ_SITE_INFO six octets a site.
 *
 * Layouts and values: SDRTrunk, DSD-FME and the DM32-nxdn-p25 radio firmware (its test values are in the tests); no code
 * of theirs is used. They differ on base 4, 450 or 750 MHz: the control channel's own band decides. No DOM.
 */
import { nxdnLocation, type NxdnMsg } from './nxdn.js';

/** How a site turns a frequency number into Hz: the base code and the step (0: a code nobody has published). */
export interface NxdnDfa { base: number; step: number }
/** The access information of a SITE_INFO message (its octets), or null when the site uses channel numbers. */
export const nxdnDfaOf = (o: ArrayLike<number>): NxdnDfa | null =>
  o.length > 11 && o[11] & 0x80 ? { base: (o[11] >> 2) & 7, step: [0, 0, 1_250, 3_125][(o[11] >> 5) & 3] } : null;
/** The frequency of number [n] (Hz) for a site whose control channel is at [near], or 0. */
export function nxdnDfaHz(a: NxdnDfa, n: number, near: number): number {
  const base = [0, 100e6, 330e6, 400e6, near >= 700e6 ? 750e6 : 450e6][a.base] ?? 0;
  return base && a.step && n > 0 ? base + n * a.step : 0;
}
/** A message of a DFA site with its channel fields read again: [ch] and the channels of [cch] and [adj] are frequency numbers. */
export function nxdnDfaMsg(m: NxdnMsg): NxdnMsg {
  const o = Uint8Array.from(m.hex.match(/../g) ?? [], x => parseInt(x, 16)), u16 = (i: number) => i + 1 < o.length ? (o[i] << 8) | o[i + 1] : 0;
  if (m.ch !== undefined) return { ...m, ch: u16(8) || undefined };
  if (m.cch) return { ...m, cch: { ...m.cch, ch1: u16(5), ch2: u16(10) } };
  if (m.adj) {
    const adj: NonNullable<NxdnMsg['adj']> = [];
    for (let i = 1; i + 5 < o.length; i += 6) {
      const l = (u16(i) << 8) | o[i + 2], id = nxdnLocation(l), ch = u16(i + 4);
      if (l && id && ch) adj.push({ ...id, num: (o[i + 3] >> 2) & 0xf, ch });
    }
    return { ...m, adj };
  }
  return m;
}
