/**
 * FORK: the GOES HRIT processor: the radio on 1694.1 MHz at 2.4 MS/s (an RTL-SDR or a HackRF, behind a dish and an
 * LNA), BPSK at 927 kbaud (bpsk.ts) into the HRIT layers (hrit.ts), the files it delivers sorted out (goestools'
 * handlers as the guide): images (file type 0; GOES-R ABI products are NOAA product 16–19, the satellite's number)
 * assembled from their segments and scaled to at most 1024 pixels across; text (file type 2: administrative messages,
 * EMWIN text, product 9) and EMWIN's ZIP files (NOAA compression 10) inflated; everything else listed. No DOM.
 */
import type { Emit, IqProcessor } from '../core.js';
import { BpskDemod } from './bpsk.js';
import { HritDecoder, HRIT_BAUD, LRIT_BAUD, type LritFile } from './hrit.js';

export const GOES_RATE = 2_400_000, GOES_HRIT_HZ = 1_694_100_000;
const MAX_W = 1024;
export interface GoesFileRow { name: string; type: string; bytes: number; vcid: number; apid: number; product: number; at: number }
interface Img { key: string; name: string; w: number; h: number; step: number; px: Uint8Array; segs: Set<number>; maxSeg: number; at: number; product: number; ancillary: string }
const TYPES: Record<number, string> = { 0: 'image', 1: 'GTS message', 2: 'text', 3: 'encryption key', 128: 'DCS', 130: 'EMWIN' };

/** An EMWIN ZIP's first entry → its name and bytes (stored or deflated; inflated with the platform's DecompressionStream). */
export async function unzipFirst(z: Uint8Array): Promise<{ name: string; data: Uint8Array } | null> {
  if (z.length < 30 || z[0] !== 0x50 || z[1] !== 0x4b || z[2] !== 3 || z[3] !== 4) return null;
  const le16 = (i: number) => z[i] | (z[i + 1] << 8), le32 = (i: number) => (le16(i) | (le16(i + 2) << 16)) >>> 0;
  const method = le16(8), csize = le32(18), nlen = le16(26), xlen = le16(28), name = String.fromCharCode(...z.subarray(30, 30 + nlen)), at = 30 + nlen + xlen;
  const body = z.subarray(at, csize ? at + csize : z.length);
  if (method === 0) return { name, data: body.slice() };
  if (method !== 8 || typeof DecompressionStream === 'undefined') return null;
  try {
    const s = new Blob([body]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return { name, data: new Uint8Array(await new Response(s).arrayBuffer()) };
  } catch { return null; }
}

export class GoesProcessor implements IqProcessor {
  baud = HRIT_BAUD;
  private demod = new BpskDemod(GOES_RATE, HRIT_BAUD, 0.5);
  readonly dec = new HritDecoder();
  private files: GoesFileRow[] = []; private imgs = new Map<string, Img>(); private postAt = 0;
  constructor(private readonly emit: Emit) {
    this.dec.onLog = line => this.emit({ type: 'packet', line });
    this.dec.onFile = f => this.file(f);
  }
  reset(rate: number): void {
    this.demod = new BpskDemod(rate || GOES_RATE, this.baud, 0.5);
    this.demod.onSymbol = s => this.dec.pushSymbol(s);
  }
  clear(): void { this.files = []; this.imgs.clear(); }
  onIq(iq: Int8Array): void {
    this.demod.push(iq);
    const now = Date.now(); if (now - this.postAt < 1000) return; this.postAt = now;
    this.emit({ type: 'goes', demod: this.demod.stats(), link: { ...this.dec.st, vcids: { ...this.dec.st.vcids } }, files: this.files.slice(-200) });
  }
  /** For the tests and onIq: one file delivered. */
  file(f: LritFile): void {
    const product = f.noaa?.product ?? -1, at = Date.now();
    this.files.push({ name: f.name || `APID ${f.apid}`, type: TYPES[f.fileType] ?? `type ${f.fileType}`, bytes: f.data.length, vcid: f.vcid, apid: f.apid, product, at });
    if (this.files.length > 400) this.files.splice(0, 200);
    if (f.fileType === 0 && f.image) { this.image(f); return; }
    if (f.noaa?.compression === 10) {
      void unzipFirst(f.data).then(u => { if (u) this.text(`${f.name} → ${u.name}`, u.data, product); });
      return;
    }
    if (f.fileType === 2 || product === 9) this.text(f.name, f.data, product);
  }
  private text(name: string, d: Uint8Array, product: number): void {
    const t = new TextDecoder('latin1').decode(d.subarray(0, 8192)).replace(/\r\n?/g, '\n');
    this.emit({ type: 'goesText', name, product, text: t });
    this.emit({ type: 'packet', line: `TEXT ${name} · ${d.length} bytes` });
  }
  private image(f: LritFile): void {
    const im = f.image!, seg = f.segment, totalH = seg?.maxLine || im.lines, totalW = seg?.maxCol || im.columns;
    const key = seg ? `${f.noaa?.product ?? 0}:${seg.image}` : f.name, step = Math.max(1, Math.ceil(totalW / MAX_W));
    let g = this.imgs.get(key);
    if (!g) {
      g = { key, name: f.name, w: Math.ceil(totalW / step), h: Math.ceil(totalH / step), step, px: new Uint8Array(Math.ceil(totalW / step) * Math.ceil(totalH / step)), segs: new Set(), maxSeg: seg?.maxSeg || 1, at: Date.now(), product: f.noaa?.product ?? -1, ancillary: f.ancillary ?? '' };
      this.imgs.set(key, g);
      if (this.imgs.size > 12) this.imgs.delete(this.imgs.keys().next().value!);
    }
    const y0 = seg?.startLine ?? 0, x0 = seg?.startCol ?? 0, d = f.data;
    for (let y = 0; y < im.lines; y += step) for (let x = 0; x < im.columns; x += step) {
      const v = d[y * im.columns + x]; if (v === undefined) break;
      const yy = Math.floor((y0 + y) / step), xx = Math.floor((x0 + x) / step); if (yy < g.h && xx < g.w) g.px[yy * g.w + xx] = v;
    }
    g.segs.add(seg?.seq ?? 1); g.name = f.name;
    this.emit({ type: 'goesImage', key, name: g.name, w: g.w, h: g.h, px: g.px.slice(), segs: g.segs.size, maxSeg: g.maxSeg, product: g.product, ancillary: g.ancillary });
    if (g.segs.size === g.maxSeg) this.emit({ type: 'packet', line: `IMAGE ${g.name} · ${totalW}×${totalH} · ${g.maxSeg} segment${g.maxSeg > 1 ? 's' : ''}` });
  }
}
export { LRIT_BAUD };
