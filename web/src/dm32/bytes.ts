/** FORK: byte helpers for the DM-32 tools: checksums and the small number formats its memories use. No DOM. */
export function concat(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const o = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0;
  for (const p of parts) { o.set(p, at); at += p.length; }
  return o;
}
const T32 = Uint32Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
/** The usual CRC-32; pass an earlier result to go on from it. */
export function crc32(b: Uint8Array, from = 0): number { let c = ~from; for (let i = 0; i < b.length; i++) c = T32[(c ^ b[i]) & 255] ^ (c >>> 8); return ~c >>> 0; }
/** CRC-16/CCITT-FALSE, as RadioFoundry's link frames carry it. */
export function crc16(b: Uint8Array): number { let c = 0xffff; for (const x of b) { c ^= x << 8; for (let i = 0; i < 8; i++) c = c & 0x8000 ? ((c << 1) ^ 0x1021) & 0xffff : (c << 1) & 0xffff; } return c; }
export async function sha256(b: Uint8Array): Promise<string> { return [...new Uint8Array(await crypto.subtle.digest('SHA-256', b as BufferSource))].map(x => x.toString(16).padStart(2, '0')).join(''); }
export const u16 = (b: Uint8Array, o: number): number => b[o] | (b[o + 1] << 8);
export const u24 = (b: Uint8Array, o: number): number => b[o] | (b[o + 1] << 8) | (b[o + 2] << 16);
export const u32 = (b: Uint8Array, o: number): number => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
export const u32be = (b: Uint8Array, o: number): number => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
export const be32 = (n: number): Uint8Array => Uint8Array.of(n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255);
export const le32 = (n: number): Uint8Array => Uint8Array.of(n & 255, (n >>> 8) & 255, (n >>> 16) & 255, n >>> 24);
export const put16 = (b: Uint8Array, o: number, v: number): void => { b[o] = v & 255; b[o + 1] = (v >> 8) & 255; };
export const put24 = (b: Uint8Array, o: number, v: number): void => { put16(b, o, v); b[o + 2] = (v >> 16) & 255; };
export const same = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((x, i) => x === b[i]);
export const blank = (b: Uint8Array): boolean => b.every(x => x === 0xff);
export function find(b: Uint8Array, pat: ArrayLike<number>, from = 0): number {
  next: for (let i = from; i + pat.length <= b.length; i++) { for (let k = 0; k < pat.length; k++) if (b[i + k] !== pat[k]) continue next; return i; }
  return -1;
}
export const ascii = (s: string): Uint8Array => Uint8Array.from(s, c => c.charCodeAt(0) & 255);
/** A text field: up to its first 0x00 or 0xFF. */
export function text(b: Uint8Array, o: number, n: number): string { let s = ''; for (let i = 0; i < n; i++) { const c = b[o + i]; if (!c || c === 0xff) break; s += String.fromCharCode(c); } return s; }
export function putText(b: Uint8Array, o: number, n: number, s: string, pad: number): void { b.fill(pad, o, o + n); for (let i = 0; i < n && i < s.length; i++) { const c = s.charCodeAt(i); b[o + i] = c >= 0x20 && c < 0x7f ? c : 0x3f; } }
/** Packed decimal digits to a number, or null where a digit is above 9. */
export function fromBcd(w: number, digits: number): number | null { let v = 0; for (let i = digits - 1; i >= 0; i--) { const d = Math.floor(w / 16 ** i) % 16; if (d > 9) return null; v = v * 10 + d; } return v; }
export function toBcd(v: number, digits: number): number { let w = 0; for (let i = 0; i < digits; i++) { w += (v % 10) * 16 ** i; v = Math.floor(v / 10); } return w; }
/** A frequency as eight packed digits of 10 Hz, low byte first; null for none. */
export const freqAt = (b: Uint8Array, o: number): number | null => { const v = fromBcd(u32(b, o), 8); return v ? v * 10 : null; };
export const putFreq = (b: Uint8Array, o: number, hz: number): void => b.set(le32(toBcd(Math.round(hz / 10), 8)), o);
export const sleep = (ms: number): Promise<void> => new Promise(r => setTimeout(r, ms));
