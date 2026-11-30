/**
 * FORK: the Wi-Fi HaLow app's processor: int8 IQ at 2 MS/s (any other rate is resampled to it) into the S1G receiver
 * (phy.ts), the frames into a table of access points and the stations heard in them. Identity and metadata only: who
 * is on the air, on which channel, with which security; no payload is shown.
 */
import type { IqProcessor } from '../core.js';
import { HalowRx, type S1gPpdu } from './phy.js';
import { parseS1g, s1gInfo, shortSsidOf, s1gFreqMhz } from './mac.js';
import { ssidOf, security as secOf } from '../wlan/mac.js';

type Emit = (m: Record<string, unknown>) => void;
export interface HalowAp {
  bssid: string; ssid?: string; shortSsid?: string; security?: string; beaconTu?: number;
  widthMhz?: number; primaryMhz?: number; opClass?: number; primaryCh?: number; centerCh?: number; freqMhz?: number;
  /** the PPDU format and MCS its beacons came in, where in the window, the SNR */
  bw: number; offsetMhz: number; mcs: number; snrDb: number; beacons: number; frames: number; stations: number; first: number; last: number;
}
const RATE = 2e6;

export class HalowProcessor implements IqProcessor {
  readonly rx = new HalowRx();
  /** the window's center (Hz), for the frequency of what is heard */
  centerHz = 0;
  private aps = new Map<string, HalowAp>();
  private stas = new Map<string, Set<string>>();
  private names = new Map<number, string>();   // short SSID → SSID, from probe responses and full beacons
  private stats = { ppdu: 0, ok: 0, bad: 0, other: 0, s1g1: 0, s1g2: 0 };
  private postAt = 0; private rate = RATE; private frac = 0; private pr = 0; private pi = 0;
  private re = new Float32Array(0); private im = new Float32Array(0);
  constructor(private readonly emit: Emit) {
    this.rx.onPpdu = p => this.onPpdu(p);
  }
  reset(rate: number): void { this.rate = rate; this.frac = 0; }
  tuned(): void { this.reset(this.rate); }
  clear(): void { this.aps.clear(); this.stas.clear(); this.stats = { ppdu: 0, ok: 0, bad: 0, other: 0, s1g1: 0, s1g2: 0 }; }

  onIq(iq: Int8Array, rate = this.rate): void {
    const n = iq.length >> 1;
    if (rate !== this.rate) this.reset(rate);
    // to 2 MS/s: as is, or linear interpolation (a HaLow window is 2 MHz wide; any rate from 2 MS/s up keeps it)
    const step = rate / RATE, out = Math.ceil(n / step) + 2;
    if (this.re.length < out) { this.re = new Float32Array(out); this.im = new Float32Array(out); }
    let m = 0;
    if (step === 1) { for (let i = 0; i < n; i++) { this.re[i] = iq[2 * i] / 128; this.im[i] = iq[2 * i + 1] / 128; } m = n; }
    else {
      let t = this.frac;
      while (t < n) {
        const i = Math.floor(t), f = t - i, a0 = i === 0 ? this.pr : iq[2 * (i - 1)] / 128, b0 = i === 0 ? this.pi : iq[2 * (i - 1) + 1] / 128;
        this.re[m] = a0 + f * (iq[2 * i] / 128 - a0); this.im[m] = b0 + f * (iq[2 * i + 1] / 128 - b0); m++; t += step;
      }
      this.frac = t - n; this.pr = iq[2 * (n - 1)] / 128; this.pi = iq[2 * (n - 1) + 1] / 128;
    }
    this.rx.push(this.re, this.im, m);
    const now = Date.now(); if (now - this.postAt < 700) return; this.postAt = now;
    this.post();
  }

  private post(): void {
    const aps = [...this.aps.values()].map(a => ({ ...a, ssid: a.ssid ?? (a.shortSsid ? this.names.get(parseInt(a.shortSsid, 16)) : undefined), stations: this.stas.get(a.bssid)?.size ?? 0 }));
    this.emit({ type: 'halow', aps, stats: { ...this.stats, sig: this.rx.rx2.st.sig + this.rx.lo.st.sig + this.rx.hi.st.sig } });
  }

  private ap(bssid: string, p: S1gPpdu): HalowAp {
    let a = this.aps.get(bssid);
    if (!a) { a = { bssid, bw: p.bw, offsetMhz: p.offsetMhz, mcs: p.sig.mcs, snrDb: p.snrDb, beacons: 0, frames: 0, stations: 0, first: Date.now(), last: Date.now() }; this.aps.set(bssid, a); }
    a.last = Date.now(); a.snrDb = a.snrDb * 0.7 + p.snrDb * 0.3; a.frames++;
    return a;
  }

  private onPpdu(p: S1gPpdu): void {
    this.stats.ppdu++; if (p.bw === 1) this.stats.s1g1++; else this.stats.s1g2++;
    const where = `${p.bw} MHz${p.bw === 1 ? (p.offsetMhz < 0 ? ' low' : ' high') : ''} MCS ${p.sig.mcs}`;
    if (!p.psdu) { this.stats.other++; if (p.why && p.why !== 'NDP') this.emit({ type: 'packet', line: `${where} · ${p.sig.len} ${p.sig.aggregation ? 'symbols' : 'bytes'} · ${p.why} (not decoded) · ${p.snrDb.toFixed(0)} dB` }); return; }
    if (!p.fcsOk) { this.stats.bad++; return; }
    this.stats.ok++;
    const f = parseS1g(p.psdu); if (!f) return;
    const hz = (mhz: number) => this.centerHz ? `${((this.centerHz + mhz * 1e6) / 1e6).toFixed(1)} MHz` : '';
    if (f.kind === 's1g-beacon') {
      const a = this.ap(f.sa, p), info = s1gInfo(f.ies, f.secure);
      a.beacons++; a.bw = p.bw; a.offsetMhz = p.offsetMhz; a.mcs = p.sig.mcs;
      if (f.shortSsid !== undefined) a.shortSsid = f.shortSsid.toString(16).padStart(8, '0');
      if (info.ssid) { a.ssid = info.ssid; this.names.set(shortSsidOf(info.ssid), info.ssid); }
      if (info.security) a.security = info.security;
      if (info.beaconTu) a.beaconTu = info.beaconTu;
      if (info.opClass !== undefined) { Object.assign(a, { widthMhz: info.widthMhz, primaryMhz: info.primaryMhz, opClass: info.opClass, primaryCh: info.primaryCh, centerCh: info.centerCh }); a.freqMhz = s1gFreqMhz(info.opClass, info.primaryCh); }
      if (a.beacons === 1) this.emit({ type: 'packet', line: `S1G beacon · ${f.sa}${a.ssid ? ` · "${a.ssid}"` : a.shortSsid ? ` · short SSID ${a.shortSsid}` : ''}${a.security ? ` · ${a.security}` : ''}${a.primaryCh !== undefined ? ` · ch ${a.primaryCh} (${a.widthMhz} MHz)` : ''} · ${where} ${hz(p.offsetMhz)} · ${p.snrDb.toFixed(0)} dB` });
      return;
    }
    if (f.kind === 'mac') {
      const m = f.f;
      if (m.type === 0 && (m.subtype === 5 || m.subtype === 8) && m.a3) {
        const a = this.ap(m.a3, p), s = ssidOf(m);
        if (s) { a.ssid = s; this.names.set(shortSsidOf(s), s); }
        a.security = secOf(m);
        const info = s1gInfo(m.ies);
        if (info.opClass !== undefined) { Object.assign(a, { widthMhz: info.widthMhz, primaryMhz: info.primaryMhz, opClass: info.opClass, primaryCh: info.primaryCh, centerCh: info.centerCh }); a.freqMhz = s1gFreqMhz(info.opClass, info.primaryCh); }
        this.emit({ type: 'packet', line: `${m.name} · ${m.a3}${s ? ` · "${s}"` : ''} → ${m.a1} · ${where}` });
        return;
      }
      // anything else: who talks to which BSS (data and management frames carry the BSSID); no payload
      const bss = m.toDs ? m.a1 : m.fromDs ? m.a2 : m.a3, sta = m.toDs ? m.a2 : m.fromDs ? m.a1 : m.a2;
      if (bss && sta && sta !== bss && this.aps.has(bss)) { let set = this.stas.get(bss); if (!set) this.stas.set(bss, set = new Set()); set.add(sta); this.ap(bss, p); }
      this.emit({ type: 'packet', line: `${m.name}${m.protected ? ' (protected)' : ''} · ${m.a2 ?? '?'} → ${m.a1} · ${where}` });
      return;
    }
    this.emit({ type: 'packet', line: `frame (protocol version ${f.pv}, FC ${f.fc.toString(16).padStart(4, '0')}) · ${where}` });
  }
}
