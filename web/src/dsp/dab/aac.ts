/**
 * FORK: DAB+ audio out: each AU (raw HE-AAC v2, 960-sample frames) to the browser's own AAC decoder (WebCodecs
 * AudioDecoder, in the worker), described by an AudioSpecificConfig built from the super frame header (ISO/IEC
 * 14496-3 1.6.2.1: explicit SBR / PS signalling, GASpecificConfig with frameLengthFlag = 1, as ETSI TS 102 563 5.1
 * says); its PCM resampled to 48 kHz when the DAC rate is 32 kHz.
 */
import { SincResampler } from '../audiorate.js';
import type { DabPlusParams } from './msc.js';

const SFI: Record<number, number> = { 48000: 3, 32000: 5, 24000: 6, 16000: 8 };

/** The AudioSpecificConfig for [p] (bytes) and its codec string. */
export function dabPlusAsc(p: DabPlusParams): { asc: Uint8Array; codec: string; rate: number; channels: number } {
  const rate = p.dac48 ? 48000 : 32000, core = p.sbr ? rate / 2 : rate, ch = p.stereo ? 2 : 1;
  const bits: number[] = []; const put = (v: number, n: number) => { for (let i = n - 1; i >= 0; i--) bits.push((v >> i) & 1); };
  if (p.sbr) { put(p.ps ? 29 : 5, 5); put(SFI[core], 4); put(ch, 4); put(SFI[rate], 4); put(2, 5); }
  else { put(2, 5); put(SFI[core], 4); put(ch, 4); }
  put(1, 1); put(0, 1); put(0, 1);   // frameLengthFlag (960), dependsOnCoreCoder, extensionFlag
  while (bits.length % 8) bits.push(0);
  const asc = new Uint8Array(bits.length / 8); bits.forEach((b, i) => { if (b) asc[i >> 3] |= 0x80 >> (i & 7); });
  return { asc, codec: p.sbr ? (p.ps ? 'mp4a.40.29' : 'mp4a.40.5') : 'mp4a.40.2', rate, channels: p.ps ? 2 : ch };
}

interface AudioDataLike { numberOfFrames: number; numberOfChannels: number; copyTo(dst: Float32Array, o: { planeIndex: number; format: string }): void; close(): void }
interface DecoderLike { configure(c: unknown): void; decode(c: unknown): void; close(): void; state: string }

export class DabAudio {
  onPcm: (l: Float32Array, r: Float32Array) => void = () => {};
  onError: (msg: string) => void = () => {};
  private dec: DecoderLike | null = null; private key = ''; private ts = 0; private rs: SincResampler[] = [];
  static get supported(): boolean { return typeof (globalThis as { AudioDecoder?: unknown }).AudioDecoder === 'function'; }
  close(): void { try { this.dec?.close(); } catch { /* closed */ } this.dec = null; this.key = ''; }
  push(au: Uint8Array, p: DabPlusParams): void {
    const g = globalThis as unknown as { AudioDecoder?: new (i: { output: (a: AudioDataLike) => void; error: (e: Error) => void }) => DecoderLike; EncodedAudioChunk?: new (i: { type: string; timestamp: number; data: Uint8Array }) => unknown };
    if (!g.AudioDecoder || !g.EncodedAudioChunk) { this.onError('this browser has no AAC decoder (WebCodecs)'); return; }
    const c = dabPlusAsc(p), key = `${c.codec}/${c.rate}/${c.channels}`;
    if (key !== this.key || !this.dec || this.dec.state === 'closed') {
      this.close(); this.key = key;
      this.rs = c.rate === 48000 ? [] : [new SincResampler(c.rate, 48000), new SincResampler(c.rate, 48000)];
      this.dec = new g.AudioDecoder({ output: a => this.out(a), error: e => { this.onError(e.message); this.key = ''; } });
      try { this.dec.configure({ codec: c.codec, sampleRate: c.rate, numberOfChannels: c.channels, description: c.asc }); }
      catch (e) { this.onError((e as Error).message); this.dec = null; return; }
    }
    try { this.dec.decode(new g.EncodedAudioChunk({ type: 'key', timestamp: this.ts, data: au })); } catch (e) { this.onError((e as Error).message); }
    this.ts += 960 / ((p.dac48 ? 48000 : 32000) / (p.sbr ? 2 : 1)) * 1e6;   // 960 core samples an AU
  }
  private out(a: AudioDataLike): void {
    const n = a.numberOfFrames, l = new Float32Array(n), r = new Float32Array(n);
    try { a.copyTo(l, { planeIndex: 0, format: 'f32-planar' }); if (a.numberOfChannels > 1) a.copyTo(r, { planeIndex: 1, format: 'f32-planar' }); else r.set(l); } finally { a.close(); }
    if (!this.rs.length) { this.onPcm(l, r); return; }
    const m = Math.ceil(n * 1.5) + 64, ol = new Float32Array(m), or = new Float32Array(m);
    const k = this.rs[0].process(l, n, ol); this.rs[1].process(r, n, or);
    this.onPcm(ol.slice(0, k), or.slice(0, k));
  }
}
