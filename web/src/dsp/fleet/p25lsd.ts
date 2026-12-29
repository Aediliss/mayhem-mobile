/**
 * FORK: the talker's name in a P25 Phase 1 call. Every voice frame carries two octets of low speed data, each in a
 * (16,8,5) code; in the order sent they are one stream, in which some radios repeat their name over and over:
 *
 *   02 08 c1 .. c8 k1 k2      eight characters padded with spaces, then two check octets: Reed-Solomon parity over
 *                             GF(256) (x^8 + x^4 + x^3 + x^2 + 1), generator x^2 + 6x + 8, over 08 c1 .. c8
 *
 * The format is not published: RadioFoundry (MIT, The RadioFoundry Authors) learned it from the air, and this follows its
 * notes and p25_lsd.c as built into the DM32-nxdn-p25 radio firmware. A copy takes six frames (1.1 s); a name is taken
 * from one whole copy whose check is right. It says nothing of who sent it: it is the name of the call's own unit.
 * No DOM.
 */

/** The code word of an octet: the octet, then the remainder of the generator x^8 + x^5 + x^4 + x^3 + 1. */
const CODE = Uint16Array.from({ length: 256 }, (_, d) => { let r = d << 8; for (let i = 15; i >= 8; i--) if (r & (1 << i)) r ^= 0x139 << (i - 8); return (d << 8) | r; });
const ones = (x: number) => { let n = 0; for (; x; x &= x - 1) n++; return n; };
/** The octet of a received code word (up to two wrong bits), or -1. */
export function lsdOctet(w: number): number {
  for (let d = 0; d < 256; d++) if (ones(CODE[d] ^ w) <= 2) return d;
  return -1;
}
const x2 = (a: number) => ((a << 1) ^ (a & 0x80 ? 0x11d : 0)) & 0xff;
/** The two check octets of a name's eight characters. */
export function lsdNameCheck(chars: ArrayLike<number>): [number, number] {
  let r0 = 0, r1 = 0;
  for (let i = 0; i <= 8; i++) { const f = (i ? chars[i - 1] : 8) ^ r0, f2 = x2(f), f4 = x2(f2); r0 = r1 ^ f4 ^ f2; r1 = x2(f4); }
  return [r0, r1];
}

/** Finds the name in the low speed data of one transmission. */
export class LsdName {
  private got: number[] = []; private duid = -1;
  reset(): void { this.got = []; this.duid = -1; }
  /** The two octets (-1: past correcting) of a voice frame of kind [duid]; the name when they complete a good copy, or ''. */
  push(duid: number, a: number, b: number): string {
    // LDU1 and LDU2 take turns: the same kind twice means a frame between them was lost
    if (duid === this.duid) this.got = [];
    this.duid = duid;
    const x = this.octet(a), y = this.octet(b);
    return x || y;
  }
  private octet(v: number): string {
    const g = this.got, n = g.length;
    if (n < 2 ? v !== [2, 8][n] : n < 10 && (v < 0x20 || v > 0x7e) || v < 0) { this.got = v === 2 ? [2] : []; return ''; }
    g.push(v);
    if (g.length < 12) return '';
    this.got = [];
    const c = g.slice(2, 10), k = lsdNameCheck(c);
    return k[0] === g[10] && k[1] === g[11] ? String.fromCharCode(...c).trimEnd() : '';
  }
}
