/**
 * FORK: Wi-Fi HaLow frames, identity and metadata only: the S1G Beacon (IEEE Std 802.11-2024 9.3.4.3: an Extension
 * frame, type 3 subtype 1, with its own Frame Control bits, Figure 9-6) and the elements that say who the access point
 * is (SSID, S1G Beacon Compatibility, S1G Operation, RSN); ordinary management frames through upstream's parseMac
 * (probe responses carry the full SSID). Encrypted bodies are not looked into.
 */
import { parseIes, parseMac, macStr, security, ssidOf, crc32, type Ie, type MacFrame } from '../wlan/mac.js';

export interface S1gBeacon {
  kind: 's1g-beacon'; sa: string; timestamp: number; changeSeq: number; nextTbtt?: number;
  /** CRC-32 of the SSID (9.2.4.9), when the beacon carries only that */
  shortSsid?: number; ano?: number;
  /** Table 9-8: the BSS's minimum / maximum operating width, as sent (0–4) */
  bssBw: number; secure: boolean; apPm: boolean;
  ies: Ie[];
}
export interface S1gInfo {
  ssid?: string; beaconTu?: number; security?: string;
  /** S1G Operation: the BSS width (MHz), the primary width, the operating class, primary and center channel numbers */
  widthMhz?: number; primaryMhz?: number; opClass?: number; primaryCh?: number; centerCh?: number;
}
export type S1gFrame = S1gBeacon | { kind: 'mac'; f: MacFrame } | { kind: 'other'; fc: number; pv: number };

export function parseS1g(p: Uint8Array): S1gFrame | null {
  if (p.length < 6) return null;
  const fc = p[0] | p[1] << 8, pv = fc & 3, type = (fc >> 2) & 3, subtype = (fc >> 4) & 15;
  if (pv === 0 && type === 3 && subtype === 1) {
    if (p.length < 2 + 2 + 6 + 4 + 1 + 4) return null;
    const b: S1gBeacon = { kind: 's1g-beacon', sa: macStr(p, 4), timestamp: (p[10] | p[11] << 8 | p[12] << 16 | p[13] << 24) >>> 0, changeSeq: p[14], bssBw: (fc >> 11) & 7, secure: !!(fc & 0x4000), apPm: !!(fc & 0x8000), ies: [] };
    let at = 15; const end = p.length - 4;
    if (fc & 0x100) { b.nextTbtt = p[at] | p[at + 1] << 8 | p[at + 2] << 16; at += 3; }
    if (fc & 0x200) { b.shortSsid = (p[at] | p[at + 1] << 8 | p[at + 2] << 16 | p[at + 3] << 24) >>> 0; at += 4; }
    if (fc & 0x400) { b.ano = p[at]; at += 1; }
    if (at > end) return null;
    b.ies = parseIes(p, at, end);
    return b;
  }
  if (pv === 0 && type !== 3) { const f = parseMac(p); return f ? { kind: 'mac', f } : null; }
  return { kind: 'other', fc, pv };
}

const WIDTH = [1, 2, 4, 8, 16];
/** What the elements say: the SSID, the beacon interval, security, and the S1G Operation element's channel. */
export function s1gInfo(ies: Ie[] | undefined, secureBit = false): S1gInfo {
  const o: S1gInfo = {};
  if (!ies) return o;
  const f = { type: 0, subtype: 8, name: '', flags: 0, a1: '', toDs: false, fromDs: false, protected: false, ies, capability: secureBit ? 0x10 : 0 } as MacFrame;
  const s = ssidOf(f); if (s !== undefined && s !== '') o.ssid = s;
  const compat = ies.find(e => e.id === 213)?.data;   // S1G Beacon Compatibility (9.4.2.195)
  if (compat && compat.length >= 4) o.beaconTu = compat[2] | compat[3] << 8;
  const op = ies.find(e => e.id === 232)?.data;       // S1G Operation (9.4.2.211)
  if (op && op.length >= 4) {
    // Table 10-39: B0 the primary width (0 = 2 MHz, 1 = 1 MHz), B1–B4 the BSS operating width
    const w = op[0], bss = (w >> 1) & 15;
    o.primaryMhz = w & 1 ? 1 : 2;
    o.widthMhz = bss === 0 ? 1 : bss === 1 ? 2 : bss === 3 ? 4 : bss === 7 ? 8 : bss === 15 ? 16 : WIDTH[Math.min(4, Math.round(Math.log2(bss + 1)))];
    o.opClass = op[1]; o.primaryCh = op[2]; o.centerCh = op[3];
  }
  o.security = ies.some(e => e.id === 48) || secureBit ? security(f) : 'Open';
  return o;
}

/** The short SSID of a name (9.2.4.9: the CRC-32 the S1G Beacon carries), to match it against probe responses. */
export const shortSsidOf = (ssid: string) => crc32(new TextEncoder().encode(ssid)) >>> 0;

/** S1G operating classes (Annex E, Table E-5) → the region and the channel starting frequency in MHz. */
export const S1G_START: Record<number, [string, number]> = {
  1: ['US', 902], 2: ['US', 902], 3: ['US', 902], 4: ['US', 902], 5: ['US', 902],
  6: ['EU', 863], 7: ['EU', 863], 8: ['JP', 916.5], 14: ['KR', 917.5], 15: ['KR', 917.5], 16: ['KR', 917.5],
  17: ['SG', 863], 18: ['SG', 902], 19: ['SG', 863], 20: ['SG', 902],
  // global operating classes (Table E-4)
  66: ['EU', 863], 67: ['EU', 863], 68: ['US', 902], 69: ['US', 902], 70: ['US', 902], 71: ['US', 902], 72: ['US', 902], 73: ['JP', 916.5],
};
/** 23.3.14: fc = start + 0.5 MHz × channel number. */
export const s1gFreqMhz = (opClass: number | undefined, ch: number | undefined) => opClass !== undefined && ch !== undefined && S1G_START[opClass] ? S1G_START[opClass][1] + 0.5 * ch : undefined;
