/**
 * FORK: AES (FIPS 197) with 128 and 256-bit keys, one block forward, and output feedback (SP 800-38A 6.4): all a voice
 * keystream needs. Synchronous, because WebCrypto answers later than the next voice frame. lora/aes128.ts has the
 * 128-bit cipher both ways for LoRa; this one adds the long key.
 */
const xt = (x: number) => ((x << 1) ^ (x & 0x80 ? 0x11b : 0)) & 0xff;
const S = (() => {
  // the S-box worked out: the inverse in GF(2^8), then the affine map
  const s = new Uint8Array(256); let p = 1, q = 1;
  do {
    p = p ^ xt(p);
    q ^= q << 1; q ^= q << 2; q ^= q << 4; q &= 0xff; if (q & 0x80) q ^= 0x09;
    const r = (n: number) => ((q << n) | (q >> (8 - n))) & 0xff;
    s[p] = q ^ r(1) ^ r(2) ^ r(3) ^ r(4) ^ 0x63;
  } while (p !== 1);
  s[0] = 0x63; return s;
})();

/** The round keys: 176 octets for a 16-octet key, 240 for 32. */
export function aesExpand(key: ArrayLike<number>): Uint8Array {
  const n = key.length; if (n !== 16 && n !== 32) throw new Error('an AES key here is 16 or 32 octets');
  const w = new Uint8Array(16 * (n / 4 + 7)); for (let i = 0; i < n; i++) w[i] = key[i];
  for (let i = n, rc = 1; i < w.length; i += 4) {
    let t = [w[i - 4], w[i - 3], w[i - 2], w[i - 1]];
    if (i % n === 0) { t = [S[t[1]] ^ rc, S[t[2]], S[t[3]], S[t[0]]]; rc = xt(rc); }
    else if (n === 32 && i % n === 16) t = t.map(x => S[x]);
    for (let k = 0; k < 4; k++) w[i + k] = w[i + k - n] ^ t[k];
  }
  return w;
}
export function aesEncrypt(rk: Uint8Array, block: ArrayLike<number>): Uint8Array {
  const rounds = rk.length / 16 - 1; let s = new Uint8Array(16);
  for (let i = 0; i < 16; i++) s[i] = block[i] ^ rk[i];
  for (let r = 1; r <= rounds; r++) {
    const t = new Uint8Array(16);
    for (let i = 0; i < 16; i++) t[i] = S[s[(i + 4 * (i & 3)) & 15]];
    if (r < rounds) for (let c = 0; c < 16; c += 4) {
      const [a, b, d, e] = [t[c], t[c + 1], t[c + 2], t[c + 3]], x = a ^ b ^ d ^ e;
      t[c] = a ^ x ^ xt(a ^ b); t[c + 1] = b ^ x ^ xt(b ^ d); t[c + 2] = d ^ x ^ xt(d ^ e); t[c + 3] = e ^ x ^ xt(e ^ a);
    }
    for (let i = 0; i < 16; i++) t[i] ^= rk[16 * r + i];
    s = t;
  }
  return s;
}
/** [n] octets of output feedback from [iv]. */
export function aesOfb(key: ArrayLike<number>, iv: ArrayLike<number>, n: number): Uint8Array {
  const rk = aesExpand(key), out = new Uint8Array(n); let b: ArrayLike<number> = iv;
  for (let at = 0; at < n; at += 16) { const o = aesEncrypt(rk, b); out.set(o.subarray(0, Math.min(16, n - at)), at); b = o; }
  return out;
}
