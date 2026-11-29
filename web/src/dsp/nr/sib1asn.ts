/**
 * FORK: SIB1 (3GPP TS 38.331 6.2.1 BCCH-DL-SCH-Message, 6.2.2 SIB1, 6.3.2 CellAccessRelatedInfo / PLMN-IdentityInfo),
 * unaligned PER, as far as a listener wants it: cell selection (q-RxLevMin), and every PLMN-IdentityInfo: the
 * networks (MCC-MNC), the tracking area code, the RAN area code, the 36-bit NR cell identity (gNB and cell part). The
 * rest of SIB1 (scheduling, serving cell config, timers, barring) is only flagged present. Written from the ASN.1; no
 * code used. No DOM.
 */
import { operatorName } from '../cell/sysinfo.js';

class Bits {
  p = 0;
  constructor(private readonly b: Uint8Array) {}
  get left(): number { return 8 * this.b.length - this.p; }
  u(n: number): number { let v = 0; for (let i = 0; i < n; i++) { if (this.p >= 8 * this.b.length) throw new Error('short'); v = v * 2 + ((this.b[this.p >> 3] >> (7 - (this.p & 7))) & 1); this.p++; } return v; }
  /** A constrained whole number in [lo, hi]. */
  int(lo: number, hi: number): number { const r = hi - lo; return lo + (r ? this.u(Math.ceil(Math.log2(r + 1))) : 0); }
}
export interface NrPlmnInfo { plmns: { mcc: string; mnc: string; operator: string }[]; tac?: number; ranac?: number; cellId: number; gnbHint: string; reservedForOperator: boolean }
export interface Sib1 { qRxLevMinDbm?: number; plmn: NrPlmnInfo[]; reservedForOtherUse: boolean; present: string[] }

/** A BCCH-DL-SCH message → SIB1, or null (SystemInformation, an extension, or bits that do not parse). */
export function parseSib1(bytes: Uint8Array): Sib1 | null {
  const r = new Bits(bytes);
  try {
    if (r.u(1)) return null;   // messageClassExtension
    if (!r.u(1)) return null;  // c1: systemInformation (not SIB1)
    const opt = Array.from({ length: 11 }, () => r.u(1));
    const [hasSel, hasConnEst, hasSiSched, hasServing, hasIms, hasEcall, hasTimers, hasUac, hasResume, hasLate, hasNonCrit] = opt;
    const out: Sib1 = { plmn: [], reservedForOtherUse: false, present: [] };
    if (hasSel) {
      const o = [r.u(1), r.u(1), r.u(1), r.u(1)];
      out.qRxLevMinDbm = 2 * r.int(-70, -22);
      if (o[0]) r.int(1, 8); if (o[1]) r.int(-70, -22); if (o[2]) r.int(-43, -12); if (o[3]) r.int(1, 8);
    }
    // CellAccessRelatedInfo ::= SEQUENCE { plmn-IdentityList, cellReservedForOtherUse OPTIONAL, ... }
    r.u(1); const reserved = r.u(1);
    const nInfo = r.int(1, 12);
    for (let i = 0; i < nInfo; i++) {
      r.u(1);   // extension bit of PLMN-IdentityInfo
      const hasTac = r.u(1), hasRanac = r.u(1), n = r.int(1, 12), plmns: NrPlmnInfo['plmns'] = [];
      let lastMcc = '';
      for (let j = 0; j < n; j++) {
        const hasMcc = r.u(1); let mcc = lastMcc;
        if (hasMcc) { mcc = ''; for (let d = 0; d < 3; d++) mcc += r.int(0, 9); }
        const nd = r.int(2, 3); let mnc = ''; for (let d = 0; d < nd; d++) mnc += r.int(0, 9);
        lastMcc = mcc; plmns.push({ mcc, mnc, operator: operatorName(`${mcc}-${mnc}`) });
      }
      const tac = hasTac ? r.u(24) : undefined, ranac = hasRanac ? r.u(8) : undefined;
      const cellId = r.u(36), opRes = r.u(1) === 0;
      out.plmn.push({ plmns, tac, ranac, cellId, gnbHint: `${Math.floor(cellId / 2 ** 14)}/${cellId % 2 ** 14} (22+14) · ${Math.floor(cellId / 2 ** 12)}/${cellId % 2 ** 12} (24+12)`, reservedForOperator: opRes });
    }
    out.reservedForOtherUse = !!reserved;
    const names: [number, string][] = [[hasConnEst, 'connEstFailureControl'], [hasSiSched, 'si-SchedulingInfo'], [hasServing, 'servingCellConfigCommon'], [hasIms, 'ims-EmergencySupport'], [hasEcall, 'eCallOverIMS-Support'], [hasTimers, 'ue-TimersAndConstants'], [hasUac, 'uac-BarringInfo'], [hasResume, 'useFullResumeID'], [hasLate, 'lateNonCriticalExtension'], [hasNonCrit, 'nonCriticalExtension']];
    out.present = names.filter(([v]) => v).map(([, n]) => n);
    return out.plmn.length ? out : null;
  } catch { return null; }
}
