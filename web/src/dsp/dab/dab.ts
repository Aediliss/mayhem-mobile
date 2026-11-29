/**
 * FORK: the DAB app's processor: OFDM frames (ofdm.ts) → the FIC's four codewords per frame → FIBs → the ensemble
 * (fic.ts). Posts the ensemble (label, services, sub-channels) when it changes, and the signal's state each frame.
 */
import type { Emit, IqProcessor } from '../core.js';
import { DabOfdm, FS } from './ofdm.js';
import { ficDecode, newEnsemble, parseFib, type DabEnsemble } from './fic.js';

export function ensembleView(e: DabEnsemble): { eid: number; label: string; services: { sid: number; label: string; kind: string; kbps: number; protection: string; subCh: number }[] } {
  const services = [...e.services.values()].map(s => {
    const c = s.components.find(x => x.primary) ?? s.components[0];
    const sc = c ? e.subChannels.get(c.subCh) : undefined;
    const kind = !c ? '' : c.tmid === 0 ? (c.ascty === 63 ? 'DAB+' : c.ascty === 0 ? 'DAB (MP2)' : `audio ${c.ascty}`) : c.tmid === 3 ? 'packet data' : 'data';
    return { sid: s.sid, label: s.label, kind, kbps: sc?.kbps ?? 0, protection: sc?.protection ?? '', subCh: c?.subCh ?? -1 };
  }).sort((a, b) => a.label.localeCompare(b.label) || a.sid - b.sid);
  return { eid: e.eid, label: e.label, services };
}

export class DabProcessor implements IqProcessor {
  readonly ofdm = new DabOfdm();
  ens = newEnsemble();
  private fibs = 0; private good = 0; private key = ''; private frames = 0;
  constructor(private readonly emit: Emit) {
    this.ofdm.onFrame = f => {
      this.frames++;
      for (let r = 0; r < 4; r++) {
        const bits = ficDecode(f.fic.subarray(r * 2304, (r + 1) * 2304));
        for (let j = 0; j < 3; j++) {
          const fib = new Uint8Array(32);
          for (let i = 0; i < 256; i++) fib[i >> 3] |= bits[j * 256 + i] << (7 - (i & 7));
          this.fibs++; if (parseFib(fib, this.ens)) this.good++;
        }
      }
      const v = ensembleView(this.ens), key = JSON.stringify(v);
      if (key !== this.key) { this.key = key; this.emit({ type: 'dabEnsemble', ...v }); }
      this.emit({ type: 'dabSignal', cfoHz: Math.round(f.cfoHz), snrDb: f.snrDb, fibOk: this.good, fibs: this.fibs, frames: this.frames });
    };
  }
  /** A new channel: forget the ensemble. */
  clear(): void { this.ens = newEnsemble(); this.key = ''; this.fibs = 0; this.good = 0; this.frames = 0; this.ofdm.reset(); }
  reset(rate: number): void { this.ofdm.reset(); void rate; }
  onIq(iq: Int8Array, rate: number): void { if (Math.abs(rate - FS) > 1000) return; this.ofdm.push(iq, iq.length >> 1); }
}

/** Band III channels (Hz): 5A-13F (the European plan, EN 50248 / ETSI TS 101 758; Canada and others reuse it). */
const BAND3 = '5A 174.928 5B 176.640 5C 178.352 5D 180.064 6A 181.936 6B 183.648 6C 185.360 6D 187.072 7A 188.928 7B 190.640 7C 192.352 7D 194.064 8A 195.936 8B 197.648 8C 199.360 8D 201.072 9A 202.928 9B 204.640 9C 206.352 9D 208.064 10A 209.936 10N 210.096 10B 211.648 10C 213.360 10D 215.072 11A 216.928 11N 217.088 11B 218.640 11C 220.352 11D 222.064 12A 223.936 12N 224.096 12B 225.648 12C 227.360 12D 229.072 13A 230.784 13B 232.496 13C 234.208 13D 235.776 13E 237.488 13F 239.200';
export function dabChannels(): { name: string; hz: number }[] {
  const t = BAND3.split(' '), out: { name: string; hz: number }[] = [];
  for (let i = 0; i < t.length; i += 2) out.push({ name: t[i], hz: Math.round(Number(t[i + 1]) * 1e6) });
  return out;
}
