/**
 * FORK: FreeDV 700D / 700E in Ham Radio → DIGITAL (USB): 48 kHz → 8 kHz, the OFDM receiver (ofdm700.ts), Codec 2 700C
 * speech back up to 48 kHz while the modem is synced, the varicode text line by line. No DOM.
 */
import { FreeDv700Rx, MODE_700D, MODE_700E } from './ofdm700.js';
import { VaricodeRx } from './freedv1600.js';
import { SincResampler } from '../audiorate.js';
import type { DigitalDecoder } from '../ham/digital.js';

export class FreeDv700Decoder implements DigitalDecoder {
  readonly name: string;
  confidence = 0;
  onText: (text: string, meta?: string) => void = () => undefined;
  onAudio: (pcm48k: Float32Array) => void = () => undefined;
  volume = 1;
  readonly rx: FreeDv700Rx;
  private readonly down = new SincResampler(48_000, 8_000); private readonly up = new SincResampler(8_000, 48_000);
  private d8 = new Float32Array(0); private u48 = new Float32Array(4096);
  private vc = new VaricodeRx(); private line = ''; private wasSync = false; private pow = 0;
  constructor(readonly mode: '700D' | '700E') {
    this.name = `FREEDV${mode}`;
    this.rx = new FreeDv700Rx(mode === '700D' ? MODE_700D : MODE_700E);
    this.rx.onAudio = pcm => {
      const f = new Float32Array(pcm.length); for (let i = 0; i < pcm.length; i++) f[i] = pcm[i] / 32768 * this.volume;
      const n = this.up.process(f, f.length, this.u48); if (n) this.onAudio(this.u48.slice(0, n));
    };
    this.rx.onTxtBits = bits => { for (const b of bits) { const c = this.vc.push(b); if (c === null) continue; if (c === '\r' || c === '\n') this.flush(); else if (c >= ' ') { this.line += c; if (this.line.length >= 64) this.flush(); } } };
  }
  get sync(): boolean { return this.rx.state === 'synced'; }
  private flush(): void { if (this.line.trim()) this.onText(`${this.line}\n`, 'TEXT'); this.line = ''; }
  reset(): void { this.rx.state = 'search'; this.down.reset(); this.up.reset(); this.line = ''; this.confidence = 0; this.wasSync = false; this.pow = 0; }
  push(audio: Float32Array, n: number): void {
    if (this.d8.length < n) this.d8 = new Float32Array(n);
    const m = this.down.process(audio, n, this.d8);
    // a gentle AGC to the level the transmitter test signals have (the receiver is scale-free, this keeps numbers tame)
    for (let i = 0; i < m; i++) { const x = this.d8[i]; this.pow += 0.0005 * (x * x - this.pow); this.d8[i] = x / Math.sqrt(this.pow + 1e-12); }
    this.rx.push(this.d8.subarray(0, m));
    const s = this.sync, st = this.rx.st;
    this.confidence = s ? Math.max(0.4, Math.min(1, st.ok / Math.max(1, st.ok + st.bad))) : 0;
    if (s !== this.wasSync) { this.wasSync = s; this.onText(s ? `[FreeDV ${this.mode} sync · ${this.rx.foffEst.toFixed(1)} Hz]\n` : `[FreeDV ${this.mode} sync lost]\n`, 'STATUS'); }
  }
}
