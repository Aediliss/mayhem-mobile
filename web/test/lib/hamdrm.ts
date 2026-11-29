/** Test-only HamDRM transmitter after QSSTV's (Dream's) chain: MLC → symbol interleaver → cell mapping → OFDM at 48 kHz,
 *  the DC carrier moved to 350 Hz, the real part (as OF_REAL_VAL). */
import { cellTable, HAMDRM, HamMode, CM_MSC, CM_FAC, isPilot, DC_HZ, FS48, FRAMES_PER_SUPERFRAME } from '../../src/dsp/hamdrm/tables.js';
import { facEncode, makeFac, mscParams, mlcEncode, interlTable } from '../../src/dsp/hamdrm/coding.js';

export interface TxOpts { mode: HamMode; so: number; qam: 4 | 16 | 64; prot: number; longInterleave: boolean; label: string; packetId?: number }
/** [frames] MSC data blocks (each mscParams(...).total bits; null = random) → real audio at 48 kHz. */
export function hamdrmAudio(o: TxOpts, frames: (Uint8Array | null)[], seed = 1): Float32Array {
  const t = cellTable(o.mode, o.so), d = HAMDRM[o.mode], m = mscParams(o.qam, o.prot, t.nMux), D = o.longInterleave ? 5 : 1;
  let r = seed >>> 0; const rnd = () => { r = (Math.imul(r, 1664525) + 1013904223) >>> 0; return r >>> 31; };
  const P = interlTable(t.nMux, 5), mem = Array.from({ length: 5 }, () => new Float32Array(2 * t.nMux)), cur = [0, 1, 2, 3, 4];
  const nsf = Math.ceil(frames.length / 3) * 3, ts = d.N + d.Tg, out = new Float32Array(nsf * d.ns * ts);
  const dummy = o.qam === 64 ? 0.1543033499 : 0.316227766;
  let mscStream: number[] = [], n0 = 0;
  for (let f = 0; f < nsf; f++) {
    const fid = f % 3;
    // one logical frame of cells, symbol-interleaved
    const data = frames[f] ?? Uint8Array.from({ length: m.total }, rnd), cells = mlcEncode(m, data);
    mem[cur[0]].set(cells);
    for (let i = 0; i < t.nMux; i++) { const b = mem[cur[i % D]]; mscStream.push(b[2 * P[i]], b[2 * P[i] + 1]); }
    for (let j = 0; j < D; j++) { cur[j]--; if (cur[j] < 0) cur[j] = D - 1; }
    const fac = facEncode(makeFac({ frame: fid, so: o.so, longInterleave: o.longInterleave, qam: o.qam, prot: o.prot, packetId: o.packetId ?? 0, label: o.label }));
    let fc = 0;
    for (let s = 0; s < d.ns; s++) {
      const ss = fid * d.ns + s, mp = t.map[ss], cr = new Float32Array(t.nCar), ci = new Float32Array(t.nCar); let mc = 0, dc = 0;
      for (let c = 0; c < t.nCar; c++) {
        if (mp[c] === CM_MSC) {
          if (mc >= t.nMsc[ss]) { cr[c] = dummy; ci[c] = dc++ % 2 ? -dummy : dummy; }
          else { cr[c] = mscStream[2 * mc]; ci[c] = mscStream[2 * mc + 1]; }
          mc++;
        } else if (mp[c] === CM_FAC) { cr[c] = fac[fc++] ? -0.7071067811 : 0.7071067811; ci[c] = fac[fc++] ? -0.7071067811 : 0.7071067811; }
        else if (isPilot(mp[c])) { cr[c] = t.pr[ss][c]; ci[c] = t.pi[ss][c]; }
      }
      mscStream = mscStream.slice(2 * Math.min(mc, t.nMsc[ss]));
      const at = (f * d.ns + s) * ts;
      for (let n = 0; n < ts; n++) {
        let re = 0, im = 0; const tt = n - d.Tg;
        for (let c = 0; c < t.nCar; c++) { if (!cr[c] && !ci[c]) continue; const w = 2 * Math.PI * (t.kmin + c) * tt / d.N, cs = Math.cos(w), sn = Math.sin(w); re += cr[c] * cs - ci[c] * sn; im += cr[c] * sn + ci[c] * cs; }
        const a = 2 * Math.PI * DC_HZ * (n0 + at + n) / FS48;
        out[at + n] = (re * Math.cos(a) - im * Math.sin(a)) * 0.05;
      }
    }
  }
  void FRAMES_PER_SUPERFRAME;
  return out;
}

// ---- MOT over packets (after Dream's CMOTDABEnc and CDataEncoder::GeneratePacket) -----------------------------------
import { crcX25 } from '../../src/dsp/hamdrm/mot.js';
function dataGroup(type: 3 | 4, ci: number, segNum: number, last: boolean, tid: number, seg: Uint8Array): Uint8Array {
  const g = [0x70 | type, (ci & 15) << 4, (last ? 0x80 : 0) | (segNum >> 8), segNum & 255, 0x12, tid >> 8, tid & 255, seg.length >> 8, seg.length & 255, ...seg];
  const c = crcX25(g, 0, g.length); g.push(c >> 8, c & 255);
  return Uint8Array.from(g);
}
/** A file as MOT data groups sized for [bytesPerFrame]-byte MSC frames (body segments of bytesPerFrame − 14). */
export function motGroups(name: string, body: Uint8Array, bytesPerFrame: number, tid = 0x1234): Uint8Array[] {
  const nm = [...name].map(c => c.charCodeAt(0)), hs = 7 + 5 + 3 + nm.length + 2;
  const h = [body.length >> 20 & 255, body.length >> 12 & 255, body.length >> 4 & 255, ((body.length & 15) << 4) | (hs >> 9), (hs >> 1) & 255, ((hs & 1) << 7) | (2 << 1), 1,
    0x85, 0, 0, 0, 0, 0x46, 0, 0xcc, 1 + nm.length, 0, ...nm];
  const out: Uint8Array[] = [dataGroup(3, 0, 0, true, tid, Uint8Array.from(h))];
  const seg = bytesPerFrame - 14, n = Math.ceil(body.length / seg);
  for (let i = 0; i < n; i++) out.push(dataGroup(4, i, i, i === n - 1, tid, body.subarray(i * seg, (i + 1) * seg)));
  return out;
}
/** Each data group as one packet filling an MSC frame of [totalBits] (header, body or padded body, CRC; then zeros). */
export function packetFrames(groups: Uint8Array[], totalBits: number, packetId = 0): Uint8Array[] {
  const bytes = totalBits >> 3, len = bytes - 3;
  return groups.map((g, i) => {
    const p = new Uint8Array(bytes), pad = g.length < len;
    p[0] = 0x80 | 0x40 | (packetId << 4) | (pad ? 8 : 0) | (i & 7);
    if (pad) { p[1] = g.length; p.set(g, 2); } else p.set(g.subarray(0, len), 1);
    const c = crcX25(p, 0, bytes - 2); p[bytes - 2] = c >> 8; p[bytes - 1] = c & 255;
    const bits = new Uint8Array(totalBits); for (let k = 0; k < bytes * 8; k++) bits[k] = (p[k >> 3] >> (7 - (k & 7))) & 1;
    return bits;
  });
}
