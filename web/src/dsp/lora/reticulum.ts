/**
 * FORK: Reticulum over LoRa (RNode), receive only. Written from the Reticulum manual ("Understanding Reticulum": packet
 * format, announces, destinations) and the RNode firmware's framing; no code used. An RNode puts one header byte before
 * each packet (a random sequence in the high nibble, bit 0 set when a packet is split over two frames). A Reticulum
 * packet: flags (IFAC, header type, context flag, propagation, destination type, packet type), hops, one 16-byte
 * destination hash (or a transport ID first), a context byte, the data. Only what can be checked is taken as
 * Reticulum: an announce whose destination hash is SHA-256(name hash + SHA-256(public key)[0..16])[0..16], and later
 * packets addressed to a destination already announced. Payloads are end-to-end encrypted and are not opened; an
 * announce's app data is shown (LXMF puts the display name there).
 */
import { Sha256 } from './sha256.js';

const hex = (b: ArrayLike<number>, at: number, n: number) => Array.from({ length: n }, (_, i) => b[at + i].toString(16).padStart(2, '0')).join('');
const TYPES = ['DATA', 'ANNOUNCE', 'LINK REQUEST', 'PROOF'], DEST = ['single', 'group', 'plain', 'link'];
/** Name hashes (SHA-256 of the full name, 10 bytes) of the aspects most often heard. */
const KNOWN = ['lxmf.delivery', 'lxmf.propagation', 'nomadnetwork.node', 'rnstransport.remote.management', 'rnstransport.probe', 'rnsh', 'reticulum.meshchat', 'lxst.telephony'];
let names: Map<string, string> | null = null;
export function nameHash(name: string): Uint8Array { return Sha256.hash(Array.from(new TextEncoder().encode(name))).subarray(0, 10); }
function aspectOf(h: string): string | null { if (!names) names = new Map(KNOWN.map(n => [hex(nameHash(n), 0, 10), n])); return names.get(h) ?? null; }

export interface RnsPacket { type: string; destType: string; hops: number; dest: string; transport: string | null; context: number; announce: { identity: string; aspect: string | null; name: string | null; appData: string } | null; fields: [string, string][] }

/** The display name in an announce's app data: LXMF's msgpack [name (bin or str), ...], or plain UTF-8. */
function appName(d: ArrayLike<number>): string | null {
  if (!d.length) return null;
  let p = 0;
  if ((d[0] & 0xf0) === 0x90) p = 1;   // a fixarray
  const t = d[p]; let len = -1, at = 0;
  if (t >= 0xa0 && t <= 0xbf) { len = t - 0xa0; at = p + 1; } else if (t === 0xc4 || t === 0xd9) { len = d[p + 1]; at = p + 2; }
  if (len < 0 && p === 0) { len = d.length; at = 0; }
  if (len < 0 || at + len > d.length) return null;
  try { const s = new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(Array.from({ length: len }, (_, i) => d[at + i]))); return /^[\p{L}\p{N}\p{P}\p{S} ]{1,64}$/u.test(s) ? s : null; } catch { return null; }
}

/**
 * An RNode frame's payload → the packet, when it checks: an announce that verifies, or a packet to a destination in
 * [known] (hex of announced destination hashes). Split packets (the second half of a frame pair) are not joined.
 */
export function parse(b: Uint8Array, known: Set<string>): RnsPacket | null {
  if (b.length < 1 + 2 + 16 + 1) return null;
  const f = b[1], ifac = f >> 7, h2 = (f >> 6) & 1, ctxFlag = (f >> 5) & 1, transport = (f >> 4) & 1, dt = (f >> 2) & 3, pt = f & 3;
  if (ifac) return null;   // an interface access code (authenticated interface): not readable here
  let q = 3, tid: string | null = null;
  if (h2) { if (b.length < q + 33) return null; tid = hex(b, q, 16); q += 16; }
  const dest = hex(b, q, 16); q += 16;
  const context = b[q++];
  const pkt: RnsPacket = { type: TYPES[pt], destType: DEST[dt], hops: b[2], dest, transport: tid, context, announce: null, fields: [] };
  const prop = transport ? 'transport' : 'broadcast';
  if (pt === 1) {
    // announce: public key (64), name hash (10), random hash (10), [ratchet (32)], signature (64), app data
    const need = 64 + 10 + 10 + (ctxFlag ? 32 : 0) + 64;
    if (b.length - q < need || dt !== 0) return null;
    const pub = b.subarray(q, q + 64), nh = b.subarray(q + 64, q + 74);
    const idHash = Sha256.hash(Array.from(pub)).subarray(0, 16);
    const check = Sha256.hash([...nh, ...idHash]).subarray(0, 16);
    if (hex(check, 0, 16) !== dest) return null;
    const app = b.subarray(q + need), aspect = aspectOf(hex(nh, 0, 10));
    pkt.announce = { identity: hex(idHash, 0, 16), aspect, name: appName(app), appData: hex(app, 0, Math.min(app.length, 48)) };
    pkt.fields.push(['DESTINATION', dest], ['IDENTITY', pkt.announce.identity], ['ASPECT', aspect ?? `name hash ${hex(nh, 0, 10)}`]);
    if (pkt.announce.name) pkt.fields.push(['NAME', pkt.announce.name]);
    if (ctxFlag) pkt.fields.push(['RATCHET', 'yes']);
    pkt.fields.push(['HOPS', String(b[2])], ['PROPAGATION', prop]);
    if (tid) pkt.fields.push(['VIA TRANSPORT', tid]);
    return pkt;
  }
  if (!known.has(dest)) return null;
  pkt.fields.push(['TO', dest], ['DESTINATION TYPE', pkt.destType], ['HOPS', String(b[2])], ['CONTEXT', `0x${context.toString(16).padStart(2, '0')}`], ['DATA', `${b.length - q} bytes (encrypted)`], ['PROPAGATION', prop]);
  if (tid) pkt.fields.push(['VIA TRANSPORT', tid]);
  return pkt;
}
