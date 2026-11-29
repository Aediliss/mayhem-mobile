/** FORK: the DIGITAL mode HAMDRM (digital SSTV: EasyPal, QSSTV): the HAM receiver's USB audio (48 kHz) → the HamDRM
 *  receiver → the MSC data → MOT files. Status as text lines; each finished file through [onFile]. */
import { HamDrmRx } from './rx.js';
import { mscParams, mlcDecode } from './coding.js';
import { MotRx, MotObject, MotProgress } from './mot.js';
import type { DigitalDecoder } from '../ham/digital.js';

export interface HamDrmInfo { callsign: string; mode: string; qam: number; prot: number; interleave: string; snrDb: number; cfoHz: number; frames: number; facOk: number; file: string; have: number; total: number | null }

export class HamDrmDecoder implements DigitalDecoder {
  readonly name = 'HAMDRM';
  confidence = 0;
  onText: (text: string, meta?: string) => void = () => undefined;
  onFile: (o: MotObject) => void = () => undefined;
  onInfo: (i: HamDrmInfo) => void = () => undefined;
  readonly rx = new HamDrmRx();
  readonly mot = new MotRx();
  private prog: MotProgress | null = null; private lastLabel = ''; private lastOkAt = -1e9; private frames = 0;
  constructor() {
    this.rx.onMsc = (y, w, _j, t, fac) => this.mot.pushFrame(mlcDecode(mscParams(fac.qam, fac.prot, t.nMux), y, w));
    this.rx.onFrame = f => {
      this.frames++;
      if (f.fac) this.lastOkAt = this.frames;
      const s = this.rx.status;
      if (s.label && s.label !== this.lastLabel) { this.lastLabel = s.label; this.onText(`[HamDRM ${s.label} · mode ${f.mode} · ${f.fac?.qam ?? '?'}-QAM · SNR ${f.snrDb} dB]\n`, 'STATUS'); }
      this.info();
    };
    this.mot.onProgress = p => { this.prog = p; };
    this.mot.onObject = o => { this.onText(`received ${o.name || `object ${o.transportId}`} (${o.body.length} bytes, ${o.mime})\n`, 'FILE'); this.onFile(o); };
  }
  private info(): void {
    const s = this.rx.status, f = s.fac;
    this.onInfo({ callsign: s.label, mode: s.mode ?? '', qam: f?.qam ?? 0, prot: f?.prot ?? 0, interleave: f ? (f.longInterleave ? 'long' : 'short') : '', snrDb: s.snrDb, cfoHz: s.cfoHz,
      frames: s.frames, facOk: s.facOk, file: this.prog?.name ?? '', have: this.prog?.have ?? 0, total: this.prog?.total ?? null });
  }
  reset(): void { this.rx.reset(); this.mot.reset(); this.prog = null; this.lastLabel = ''; this.confidence = 0; this.frames = 0; this.lastOkAt = -1e9; }
  push(audio: Float32Array, n: number): void {
    this.rx.push(audio, n);
    this.confidence = this.rx.status.mode && this.frames - this.lastOkAt < 3 ? 1 : 0;
  }
}
