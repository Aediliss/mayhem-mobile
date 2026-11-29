/**
 * FORK: 802.11 MAC frames as far as a listener needs them: management frames' addresses; beacons and probe responses
 * (SSID, the channel from the DS Parameter Set, security from RSN / WPA, the beacon interval); Remote ID (ASTM F3411 /
 * ASD-STAN prEN 4709-002) in a beacon's vendor element (OUI FA:0B:BC, type 0x0D: a counter, then the message pack) or in
 * a NAN Service Discovery Frame (a public action frame, Wi-Fi Alliance OUI 50:6F:9A type 0x13, whose Service Descriptor
 * attribute carries service ID 88:69:19:9D:92:09, "org.opendroneid.remoteid", and the same counter + pack). Written from
 * IEEE 802.11-2020 clause 9, the Wi-Fi Alliance NAN specification and opendroneid-core-c's wifi.c (Apache-2.0) for the
 * layout. No DOM.
 */
export interface WifiFrame {
  kind: 'beacon' | 'probe-resp' | 'probe-req' | 'nan' | 'action' | 'mgmt' | 'data' | 'ctrl';
  subtype: number; src: string; dst: string; bssid: string;
  ssid?: string; channel?: number; interval?: number; security?: string;
  /** The Remote ID message pack (or single message) bytes, with its counter. */
  rid?: { counter: number; pack: number[]; via: 'beacon' | 'NAN' };
}
const mac = (b: ArrayLike<number>, at: number) => Array.from({ length: 6 }, (_, i) => b[at + i].toString(16).padStart(2, '0')).join(':').toUpperCase();
const RID_SERVICE = [0x88, 0x69, 0x19, 0x9d, 0x92, 0x09];

/** A PSDU with its FCS already checked (the FCS is the last four bytes). */
export function parseFrame(p: ArrayLike<number>): WifiFrame | null {
  const n = p.length - 4;
  if (n < 10) return null;
  const type = (p[0] >> 2) & 3, sub = (p[0] >> 4) & 15;
  if (type === 1) return { kind: 'ctrl', subtype: sub, src: n >= 16 ? mac(p, 10) : '', dst: mac(p, 4), bssid: '' };
  if (n < 24) return null;
  const f: WifiFrame = { kind: type === 2 ? 'data' : 'mgmt', subtype: sub, dst: mac(p, 4), src: mac(p, 10), bssid: mac(p, 16) };
  if (type !== 0) return f;
  if (sub === 8 || sub === 5) { f.kind = sub === 8 ? 'beacon' : 'probe-resp'; f.interval = p[32] | (p[33] << 8); elements(p, 36, n, f); }
  else if (sub === 4) { f.kind = 'probe-req'; elements(p, 24, n, f); }
  else if (sub === 13) { f.kind = 'action'; action(p, 24, n, f); }
  return f;
}
function elements(p: ArrayLike<number>, at: number, end: number, f: WifiFrame): void {
  const caps = at >= 36 ? p[34] | (p[35] << 8) : 0;
  let sec = caps & 0x10 ? 'WEP' : 'open';
  for (let q = at; q + 2 <= end;) {
    const id = p[q], len = p[q + 1], d = q + 2; if (d + len > end) break;
    if (id === 0) f.ssid = len && Array.from({ length: len }, (_, i) => p[d + i]).every(c => c === 0) ? '(hidden)' : String.fromCharCode(...Array.from({ length: len }, (_, i) => p[d + i])).replace(/[^\x20-\x7e]/g, '·');
    else if (id === 3 && len >= 1) f.channel = p[d];
    else if (id === 48) sec = 'WPA2/3';
    else if (id === 221 && len >= 4) {
      const oui = (p[d] << 16) | (p[d + 1] << 8) | p[d + 2], t = p[d + 3];
      if (oui === 0x0050f2 && t === 1 && sec !== 'WPA2/3') sec = 'WPA';
      if (oui === 0xfa0bbc && t === 0x0d && len >= 6) f.rid = { counter: p[d + 4], pack: Array.from({ length: len - 5 }, (_, i) => p[d + 5 + i]), via: 'beacon' };
    }
    q = d + len;
  }
  f.security = sec;
}
/** Public action, vendor specific, Wi-Fi Alliance NAN: its attributes; the Service Descriptor with the Remote ID service. */
function action(p: ArrayLike<number>, at: number, end: number, f: WifiFrame): void {
  if (end - at < 6 || p[at] !== 0x04 || p[at + 1] !== 0x09 || p[at + 2] !== 0x50 || p[at + 3] !== 0x6f || p[at + 4] !== 0x9a || p[at + 5] !== 0x13) return;
  f.kind = 'nan';
  for (let q = at + 6; q + 3 <= end;) {
    const id = p[q], len = p[q + 1] | (p[q + 2] << 8), d = q + 3; if (d + len > end) break;
    if (id === 0x03 && len >= 9 && RID_SERVICE.every((v, i) => p[d + i] === v)) {
      const ctrl = p[d + 8]; let r = d + 9;
      if (ctrl & 0x40) r += 2;   // binding bitmap
      if (ctrl & 0x04) r += 1 + p[r];   // matching filter
      if (ctrl & 0x08) r += 1 + p[r];   // service response filter
      if (ctrl & 0x10 && r < d + len) { const sl = p[r]; if (sl >= 2 && r + 1 + sl <= end) f.rid = { counter: p[r + 1], pack: Array.from({ length: sl - 1 }, (_, i) => p[r + 2 + i]), via: 'NAN' }; }
    }
    q = d + len;
  }
}
