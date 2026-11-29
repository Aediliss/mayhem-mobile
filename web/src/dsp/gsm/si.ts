/**
 * FORK: GSM System Information on the BCCH (3GPP TS 44.018 9.1.31–9.1.43), as far as a listener wants it: the type,
 * and from SI3 / SI4 the network (MCC, MNC, the operator), the location area and the cell identity; SI1 / SI2 the
 * frequency lists' formats and sizes; SI2quater / SI13 named. No DOM.
 */
import { operatorName } from '../cell/sysinfo.js';

export interface GsmSi { type: string; mcc?: string; mnc?: string; operator?: string; lac?: number; cellId?: number; fields: [string, string][] }
const NAMES: Record<number, string> = { 0x19: 'SI1', 0x1a: 'SI2', 0x1b: 'SI3', 0x1c: 'SI4', 0x1d: 'SI5', 0x1e: 'SI6', 0x02: 'SI2bis', 0x03: 'SI2ter', 0x07: 'SI2quater', 0x00: 'SI13', 0x1f: 'SI1 (dummy)' };

/** Location Area Identification: MCC (3 BCD digits), MNC (2 or 3), LAC. */
export function lai(b: ArrayLike<number>, at: number): { mcc: string; mnc: string; lac: number } {
  const d = (v: number) => (v & 15) <= 9 ? String(v & 15) : '';
  const mcc = d(b[at]) + d(b[at] >> 4) + d(b[at + 1]), mnc = d(b[at + 2]) + d(b[at + 2] >> 4) + d(b[at + 1] >> 4);
  return { mcc, mnc, lac: (b[at + 3] << 8) | b[at + 4] };
}
/** The frequency list format of a Cell Channel / Neighbour Cell Description (its first octet). */
function listFormat(o: number): string {
  if ((o & 0xc0) === 0x00) return 'bit map 0';
  const f = (o >> 1) & 7;
  return f === 0 ? '1024 range' : f === 4 ? '512 range' : f === 5 ? '256 range' : f === 6 ? '128 range' : f === 7 ? 'variable bit map' : 'reserved';
}
/** ARFCNs of a bit map 0 list (16 octets: ARFCN 124 down to 1). */
function bitmap0(b: ArrayLike<number>, at: number): number[] {
  const out: number[] = [];
  for (let n = 1; n <= 124; n++) { const bit = n - 1, byte = 15 - (bit >> 3); if ((b[at + byte] >> (bit & 7)) & 1) out.push(n); }
  return out.sort((a, c) => a - c);
}

/** A 23-byte BCCH block (L2 pseudo length, PD, message type, ...) → the System Information, or null. */
export function parseSi(b: Uint8Array): GsmSi | null {
  if ((b[0] & 3) !== 1 || (b[1] & 0x0f) !== 0x06) return null;
  const mt = b[2], name = NAMES[mt];
  if (!name) return null;
  const si: GsmSi = { type: name, fields: [] };
  const net = (at: number) => {
    const l = lai(b, at); si.mcc = l.mcc; si.mnc = l.mnc; si.lac = l.lac;
    si.operator = operatorName(`${l.mcc}-${l.mnc}`) || undefined;
    si.fields.push(['NETWORK', `${l.mcc}-${l.mnc}${si.operator ? ` · ${si.operator}` : ''}`], ['LAC', `${l.lac} (0x${l.lac.toString(16).toUpperCase()})`]);
  };
  if (mt === 0x1b) {   // SI3: cell identity, LAI, control channel description, cell options, cell selection, RACH, rest
    si.cellId = (b[3] << 8) | b[4];
    si.fields.push(['CELL ID', `${si.cellId} (0x${si.cellId.toString(16).toUpperCase()})`]);
    net(5);
    // control channel description (10–12): ATT, BS-AG-BLKS-RES, CCCH-CONF; BS-PA-MFRMS; T3212. Cell options (13).
    const bsAgBlks = (b[10] >> 3) & 7, combined = (b[10] & 7) === 1, mfrms = (b[11] & 7) + 2, t3212 = b[12];
    si.fields.push(['CCCH', `${combined ? 'combined with SDCCH · ' : ''}${bsAgBlks} AGCH blocks reserved · paging every ${mfrms} multiframes`]);
    if (t3212) si.fields.push(['PERIODIC LOCATION UPDATE', `every ${t3212 * 6} min`]);
    // cell selection parameters (14–15): hysteresis, MS TX power max; RXLEV-ACCESS-MIN
    const csp = b[14], rxlevMin = b[15] & 0x3f;
    si.fields.push(['CELL RESELECT HYSTERESIS', `${(csp >> 5) * 2} dB`], ['RXLEV ACCESS MIN', `${-110 + rxlevMin} dBm`]);
  } else if (mt === 0x1c) {   // SI4: LAI, cell selection, RACH control, ...
    net(3);
  } else if (mt === 0x19 || mt === 0x1a) {   // SI1 (cell channel description) / SI2 (neighbour cells)
    const fmt = listFormat(b[3]);
    const list = fmt === 'bit map 0' ? bitmap0(b, 3) : null;
    si.fields.push([mt === 0x19 ? 'CELL CHANNELS' : 'NEIGHBOURS', list ? `${list.length}: ARFCN ${list.join(', ')}` : `${fmt} format`]);
  }
  return si;
}
