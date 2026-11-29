/**
 * FORK: Rice decompression of LRIT / HRIT image lines (CCSDS 121.0-B "Lossless Data Compression", the adaptive entropy
 * coder), as NOAA's GOES LRIT mission data document and goestools (BSD-2-Clause, Pieter Noordhuis) use it: one call a
 * packet (a scan line), szip options from the Rice compression header (49 = K13 | MSB | NN: big-endian samples, the
 * unit-delay predictor), J pixels a block, one reference sample interval per line. Written from CCSDS 121.0; no code
 * used. No DOM.
 *
 * Each block of J samples starts with an option ID (3 bits for 8-bit samples, 4 up to 16 bits): 0 a low-entropy block
 * (then 1 bit: 0 zero blocks with a fundamental-sequence count, 1 the second extension), 1 … top − 1 split samples with
 * k = ID − 1 (J fundamental sequence codes, then J k-bit tails), the top ID no compression. With the predictor the
 * first block of the interval carries the reference sample (n bits after the ID) and J − 1 more samples.
 */
export const SZ_ALLOW_K13 = 1, SZ_EC = 4, SZ_LSB = 8, SZ_MSB = 16, SZ_NN = 32, SZ_RAW = 128;

class BitIn {
  private p = 0;
  constructor(private readonly b: Uint8Array) {}
  get left(): number { return 8 * this.b.length - this.p; }
  bit(): number { if (this.p >= 8 * this.b.length) throw new Error('short'); const v = (this.b[this.p >> 3] >> (7 - (this.p & 7))) & 1; this.p++; return v; }
  bits(n: number): number { let v = 0; for (let i = 0; i < n; i++) v = v * 2 + this.bit(); return v; }
  /** A fundamental-sequence code: the number of zeros before a 1. */
  fs(): number { let n = 0; while (this.bit() === 0) { if (++n > 1 << 16) throw new Error('fs'); } return n; }
}

/** The second extension's pairs: m → (β, α + β index) as CCSDS 121.0 Table 5-? defines it (m = (α+β)(α+β+1)/2 + β). */
const SE: [number, number][] = (() => { const t: [number, number][] = []; for (let s = 0; t.length < 256; s++) for (let b = 0; b <= s && t.length < 256; b++) t.push([s - b, b]); return t; })();

/**
 * One packet of compressed data → [samples] pixel values (n bits each). [opts] are the szip options; [J] pixels a
 * block. Returns null when the data run out or do not parse.
 */
export function riceDecode(data: Uint8Array, samples: number, n: number, J: number, opts = 49): Uint16Array | null {
  const out = new Uint16Array(samples), r = new BitIn(data), nn = (opts & SZ_NN) !== 0, idLen = n <= 2 ? 1 : n <= 4 ? 2 : n <= 8 ? 3 : n <= 16 ? 4 : 5;
  const top = (1 << idLen) - 1, xmax = (1 << n) - 1, blocks = Math.ceil(samples / J);
  const raw = new Uint32Array(blocks * J);   // mapped residuals (or samples without the predictor)
  let ref = -1;
  try {
    for (let b = 0; b < blocks;) {
      const first = b === 0, hasRef = nn && first, at = b * J;
      const id = r.bits(idLen);
      if (hasRef) ref = r.bits(n);
      const start = hasRef ? 1 : 0;
      if (id === 0) {
        if (r.bit() === 0) {
          // zero blocks: a count, 4 meaning "to the end of the segment (64 blocks) or the interval"
          const f = r.fs();
          let zb = f < 4 ? f + 1 : f === 4 ? -1 : f;
          if (zb === -1) { const segEnd = Math.min(blocks, (Math.floor(b / 64) + 1) * 64); zb = segEnd - b; }
          for (let z = 0; z < zb && b < blocks; z++, b++) for (let i = b === 0 && nn ? 1 : 0; i < J; i++) raw[b * J + i] = 0;
          continue;
        }
        // second extension: J / 2 codes, each a pair; with the reference the first pair gives only its second value
        for (let i = start; i < J;) { const [a, c] = SE[r.fs()] ?? [0, 0]; if ((i & 1) === 0) raw[at + i++] = a; raw[at + i++] = c; }
      } else if (id === top) {
        for (let i = start; i < J; i++) raw[at + i] = r.bits(n);
      } else {
        const k = id - 1;
        for (let i = start; i < J; i++) raw[at + i] = r.fs() << k;
        if (k) for (let i = start; i < J; i++) raw[at + i] |= r.bits(k);
      }
      b++;
    }
  } catch { return null; }
  if (!nn) { for (let i = 0; i < samples; i++) out[i] = raw[i] & xmax; return out; }
  // the unit-delay predictor undone: each mapped residual δ around the sample before
  let x = ref; out[0] = ref;
  for (let i = 1; i < samples; i++) {
    const d = raw[i], th = Math.min(x, xmax - x);
    if (d <= 2 * th) x = d & 1 ? x - ((d + 1) >> 1) : x + (d >> 1);
    else x = th === x ? d : xmax - d;
    out[i] = x;
  }
  return out;
}
