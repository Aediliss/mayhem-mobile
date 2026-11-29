/*
 * FORK: HamDRM's data layer, receive side: each MSC logical frame carries one packet (DRM packet mode: header,
 * body, CRC-16; a padded packet's first body byte counts its useful bytes); packets make MSC data groups (ETSI EN 300
 * 401 5.3.3: group header, segment field, user access with the transport ID, CRC-16); data groups carry the
 * segments of MOT objects (ETSI EN 301 234: header type 3, body type 4). An object is whole when every segment up
 * to the last has come: its header gives the size, the content type and the ContentName (the file name).
 *
 * The layout follows QSSTV's transmitter (Dream: datadecoding/DataDecoder.cpp CDataEncoder::GeneratePacket,
 * datadecoding/DABMOT.cpp SetMOTObject / PartitionUnits / GenMOTObj; GPL-2.0-or-later); the decoder is written
 * here. No DOM.
 */
import { crc16ccitt } from '../sonde/rs.js';

/** The X.25 CRC DRM uses: register FFFF, complemented. */
export const crcX25 = (b: ArrayLike<number>, at: number, n: number) => crc16ccitt(b, at, n) ^ 0xffff;

export function bitsToBytes(bits: ArrayLike<number>): Uint8Array {
  const out = new Uint8Array(bits.length >> 3);
  for (let i = 0; i < out.length; i++) { let v = 0; for (let k = 0; k < 8; k++) v = (v << 1) | (bits[8 * i + k] & 1); out[i] = v; }
  return out;
}

export interface MotObject {
  transportId: number; name: string; contentType: number; contentSubType: number; body: Uint8Array;
  /** e.g. image/jpeg, by the name's ending first (JPEG 2000 rides as "image, JFIF"), then the content type. */
  mime: string;
}
export interface MotProgress { transportId: number; name: string; have: number; total: number | null; bodySize: number | null }

interface Pending { header: Map<number, Uint8Array>; headerLast: number | null; body: Map<number, Uint8Array>; bodyLast: number | null; done: boolean }

export function mimeOf(name: string, type: number, sub: number): string {
  const ext = name.toLowerCase().split('.').pop() ?? '';
  const byExt: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', jfif: 'image/jpeg', png: 'image/png', gif: 'image/gif', bmp: 'image/bmp', jp2: 'image/jp2', webp: 'image/webp', txt: 'text/plain' };
  if (byExt[ext]) return byExt[ext];
  if (type === 2) return ['image/gif', 'image/jpeg', 'image/bmp', 'image/png'][sub] ?? 'application/octet-stream';
  return 'application/octet-stream';
}

export class MotRx {
  onObject: (o: MotObject) => void = () => undefined;
  onProgress: (p: MotProgress) => void = () => undefined;
  packets = 0; badPackets = 0; groups = 0; badGroups = 0;
  private group: number[] | null = null; private lastCi = -1;
  private readonly objects = new Map<number, Pending>();
  reset(): void { this.group = null; this.lastCi = -1; this.objects.clear(); this.packets = this.badPackets = this.groups = this.badGroups = 0; }

  /** One MSC logical frame's decoded bits (the packet fills its bytes). */
  pushFrame(bits: ArrayLike<number>): void {
    const b = bitsToBytes(bits); if (b.length < 4) return;
    this.packet(b, b.length);
  }
  /** A packet of [n] bytes (header, body, CRC). */
  packet(b: Uint8Array, n: number): void {
    const crc = (b[n - 2] << 8) | b[n - 1];
    if (crcX25(b, 0, n - 2) !== crc) { this.badPackets++; this.group = null; return; }
    this.packets++;
    const first = b[0] >> 7, last = (b[0] >> 6) & 1, ppi = (b[0] >> 3) & 1, ci = b[0] & 7;
    let body = b.subarray(1, n - 2);
    if (ppi) body = body.subarray(1, 1 + Math.min(body[0], body.length - 1));
    if (first) this.group = [];
    else if (!this.group || ci !== ((this.lastCi + 1) & 7)) { this.group = null; this.lastCi = ci; return; }
    this.lastCi = ci;
    for (const x of body) this.group.push(x);
    if (last) { const g = Uint8Array.from(this.group); this.group = null; this.dataGroup(g); }
  }
  /** An MSC data group. */
  dataGroup(g: Uint8Array): void {
    if (g.length < 4) return;
    const ext = g[0] >> 7, crcFlag = (g[0] >> 6) & 1, segFlag = (g[0] >> 5) & 1, uaFlag = (g[0] >> 4) & 1, type = g[0] & 15;
    let n = g.length;
    if (crcFlag) { if (crcX25(g, 0, n - 2) !== ((g[n - 2] << 8) | g[n - 1])) { this.badGroups++; return; } n -= 2; }
    this.groups++;
    let p = 2 + (ext ? 2 : 0), lastSeg = 0, segNum = 0, tid = -1;
    if (segFlag) { lastSeg = g[p] >> 7; segNum = ((g[p] & 0x7f) << 8) | g[p + 1]; p += 2; }
    if (uaFlag) { const tidFlag = (g[p] >> 4) & 1, len = g[p] & 15; p++; if (tidFlag && len >= 2) tid = (g[p] << 8) | g[p + 1]; p += len; }
    if ((type !== 3 && type !== 4) || tid < 0 || p + 2 > n) return;
    const segSize = ((g[p] & 0x1f) << 8) | g[p + 1], seg = g.slice(p + 2, Math.min(n, p + 2 + segSize));
    let o = this.objects.get(tid);
    if (!o) {
      o = { header: new Map(), headerLast: null, body: new Map(), bodyLast: null, done: false }; this.objects.set(tid, o);
      if (this.objects.size > 8) this.objects.delete(this.objects.keys().next().value!);
    }
    if (type === 3) { o.header.set(segNum, seg); if (lastSeg) o.headerLast = segNum; }
    else { o.body.set(segNum, seg); if (lastSeg) o.bodyLast = segNum; }
    this.check(tid, o);
  }
  private check(tid: number, o: Pending): void {
    const head = o.headerLast !== null && [...Array(o.headerLast + 1).keys()].every(i => o.header.has(i)) ? concat(o.header, o.headerLast) : null;
    const h = head ? parseHeader(head) : null;
    this.onProgress({ transportId: tid, name: h?.name ?? '', have: o.body.size, total: o.bodyLast !== null ? o.bodyLast + 1 : null, bodySize: h?.bodySize ?? null });
    if (o.done || !h || o.bodyLast === null) return;
    for (let i = 0; i <= o.bodyLast; i++) if (!o.body.has(i)) return;
    const body = concat(o.body, o.bodyLast);
    if (body.length < h.bodySize) return;
    o.done = true;
    this.onObject({ transportId: tid, name: h.name, contentType: h.contentType, contentSubType: h.contentSubType, body: body.subarray(0, h.bodySize), mime: mimeOf(h.name, h.contentType, h.contentSubType) });
  }
}
function concat(m: Map<number, Uint8Array>, last: number): Uint8Array {
  let len = 0; for (let i = 0; i <= last; i++) len += m.get(i)!.length;
  const out = new Uint8Array(len); let at = 0; for (let i = 0; i <= last; i++) { out.set(m.get(i)!, at); at += m.get(i)!.length; }
  return out;
}
/** MOT header core (body size, header size, content type and subtype) and its extension (ContentName). */
export function parseHeader(h: Uint8Array): { bodySize: number; contentType: number; contentSubType: number; name: string } | null {
  if (h.length < 7) return null;
  const bodySize = (h[0] << 20) | (h[1] << 12) | (h[2] << 4) | (h[3] >> 4), headerSize = ((h[3] & 15) << 9) | (h[4] << 1) | (h[5] >> 7);
  const contentType = (h[5] >> 1) & 63, contentSubType = ((h[5] & 1) << 8) | h[6];
  let p = 7, name = ''; const end = Math.min(h.length, headerSize || h.length);
  while (p < end) {
    const pli = h[p] >> 6, id = h[p] & 63; p++;
    let len = [0, 1, 4, 0][pli];
    if (pli === 3) { if (h[p] & 0x80) { len = ((h[p] & 0x7f) << 8) | h[p + 1]; p += 2; } else { len = h[p] & 0x7f; p++; } }
    if (id === 12 && len >= 1) name = String.fromCharCode(...h.subarray(p + 1, p + len)).replace(/[^\x20-\x7e]/g, '');
    p += len;
  }
  return { bodySize, contentType, contentSubType, name };
}
