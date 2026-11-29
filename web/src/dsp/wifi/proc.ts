/** FORK: the Wi-Fi app's processor: one 20 MHz channel at 20 MS/s through the OFDM and DSSS receivers; access points from beacons
 *  and probe responses, drones from Remote ID (beacon vendor element or NAN); a table posted twice a second. */
import type { Emit, IqProcessor } from '../core.js';
import { OfdmRx } from './ofdm.js';
import { DsssRx } from './dsss.js';
import { parseFrame } from './mac.js';
import { readRid, ridFields, type RidState } from '../remoteid.js';

export const WIFI_RATE = 20_000_000;
/** Channel number → centre frequency (2.4 GHz 1–14, 5 GHz 32–177). */
export function wifiFreq(ch: number): number { return ch === 14 ? 2_484_000_000 : ch <= 13 ? 2_407_000_000 + 5_000_000 * ch : 5_000_000_000 + 5_000_000 * ch; }

export interface WifiAp { bssid: string; ssid: string; channel: number | null; security: string; mbps: number; snrDb: number; count: number; last: number; interval: number | null }
export interface WifiDrone { mac: string; via: string; count: number; last: number; snrDb: number; fields: { name: string; value: string }[]; lat?: number; lon?: number; opLat?: number; opLon?: number }

export class WifiProcessor implements IqProcessor {
  readonly rx = new OfdmRx();
  /** 802.11b (1 and 2 Mbit/s DSSS), on the same samples. */
  readonly dsss = new DsssRx();
  private aps = new Map<string, WifiAp>();
  private drones = new Map<string, WifiDrone & { rid: RidState }>();
  private frames = 0; private bad = 0; private postAt = 0; private dirty = false;
  constructor(private readonly emit: Emit) {
    const onFrame = (f: { psdu: Uint8Array; fcsOk: boolean; mbps: number; snrDb: number }) => {
      if (!f.fcsOk) { this.bad++; return; }
      this.frames++;
      const m = parseFrame(f.psdu); if (!m) return;
      const now = Date.now();
      if ((m.kind === 'beacon' || m.kind === 'probe-resp') && !m.rid) {
        const a = this.aps.get(m.bssid) ?? { bssid: m.bssid, ssid: '', channel: null, security: '', mbps: f.mbps, snrDb: f.snrDb, count: 0, last: now, interval: null };
        Object.assign(a, { ssid: m.ssid ?? a.ssid, channel: m.channel ?? a.channel, security: m.security ?? a.security, mbps: f.mbps, snrDb: f.snrDb, last: now, interval: m.interval ?? a.interval }); a.count++;
        this.aps.set(m.bssid, a); this.dirty = true;
      }
      if (m.rid) {
        const d = this.drones.get(m.src) ?? { mac: m.src, via: m.rid.via, count: 0, last: now, snrDb: f.snrDb, fields: [], rid: { types: [] } };
        readRid(m.rid.pack, d.rid);
        Object.assign(d, { via: m.rid.via, last: now, snrDb: f.snrDb, fields: ridFields(d.rid), lat: d.rid.lat, lon: d.rid.lon, opLat: d.rid.opLat, opLon: d.rid.opLon }); d.count++;
        this.drones.set(m.src, d); this.dirty = true;
        this.emit({ type: 'packet', line: `Remote ID (${m.rid.via}) ${m.src} · ${d.rid.uasId ?? ''} ${f.snrDb.toFixed(0)} dB · ${f.mbps} Mbit/s` });
      }
    };
    this.rx.onFrame = onFrame; this.dsss.onFrame = onFrame;
  }
  reset(_rate: number): void { this.rx.reset(); this.dsss.reset(); }
  clear(): void { this.aps.clear(); this.drones.clear(); this.frames = this.bad = 0; this.dirty = true; }
  onIq(iq: Int8Array): void {
    this.rx.push(iq); this.dsss.push(iq);
    const now = Date.now();
    if (now - this.postAt < 500 || !this.dirty && now - this.postAt < 3000) return;
    this.postAt = now; this.dirty = false;
    this.emit({ type: 'wifi', aps: [...this.aps.values()], drones: [...this.drones.values()].map(({ rid, ...d }) => { void rid; return d; }), frames: this.frames, bad: this.bad, packets: this.rx.packets });
  }
}
