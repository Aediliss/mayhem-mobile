/**
 * FORK: BLE long range, receive only: a 20 MS/s span (2399–2419 MHz) holds advertising channel 37 and data channels 0–6.
 * Channel 37 is cut out and decoded all the time (1M and LE Coded, as the BLE app); when an ADV_EXT_IND's AuxPtr points
 * at a data channel inside the span, that channel is cut out of the kept raw samples around the time it names and
 * decoded too. That is where Bluetooth 5 long range Remote ID (and other extended advertising) puts its data: the
 * AUX_ADV_IND, on a data channel, usually on the Coded PHY. Auxiliary packets on the 2M PHY, or on data channels outside
 * the span, are not followed (the span covers about a fifth of the data channels).
 *
 * A channel is cut out by a mix to 0 Hz and two cascaded 10-sample running sums (a CIC of order 2) taken every tenth
 * sample: 2 MS/s, with the sum's nulls on the neighbouring 2 MHz channel centres. Written from the Core specification
 * (Vol 6 Part B 2.3.4, 4.4.2.4); no code used.
 */
import type { Emit, IqProcessor } from './core.js';
import { BtleDecoder } from './btle.js';
import { parseExtHeader } from './ble-ext.js';

export const WIDE_RATE = 20_000_000, WIDE_CENTRE = 2_409_000_000;
const DEC = 10, KEEP_S = 0.45;
/** Centre frequency of BLE RF channel index [ch] (0–36 data, 37–39 advertising). */
export function bleFreq(ch: number): number { return ch === 37 ? 2_402_000_000 : ch === 38 ? 2_426_000_000 : ch === 39 ? 2_480_000_000 : ch <= 10 ? 2_404_000_000 + 2_000_000 * ch : 2_428_000_000 + 2_000_000 * (ch - 11); }
/** Inside the span with room for the channel's 2 MHz (the HackRF's filter passes about ±7.5 MHz at 20 MS/s). */
export const inSpan = (ch: number) => Math.abs(bleFreq(ch) - WIDE_CENTRE) <= 7_000_000;

/** Cuts one 2 MHz channel out of 20 MS/s int8 IQ, by absolute sample index (the mix keeps its phase across calls). */
class Cutter {
  private readonly cr = new Float32Array(20); private readonly ci = new Float32Array(20);
  private i1r = 0; private i1i = 0; private i2r = 0; private i2i = 0;
  private readonly h1r = new Float32Array(DEC); private readonly h1i = new Float32Array(DEC);
  private readonly h2r = new Float32Array(DEC); private readonly h2i = new Float32Array(DEC);
  constructor(offsetHz: number) {
    // every offset is a whole number of MHz: the mix repeats every 20 samples
    for (let k = 0; k < 20; k++) { const w = -2 * Math.PI * offsetHz * k / WIDE_RATE; this.cr[k] = Math.cos(w); this.ci[k] = Math.sin(w); }
  }
  /** Samples [from, to) of [get] (absolute index → I, Q) → 2 MS/s int8 IQ for the decoders (outputs on multiples of 10). */
  run(get: (k: number) => number, from: number, to: number): Int8Array {
    const out: number[] = [];
    for (let k = from; k < to; k++) {
      const x = get(2 * k), y = get(2 * k + 1), m = k % 20, p = k % DEC;
      const r = x * this.cr[m] - y * this.ci[m], q = x * this.ci[m] + y * this.cr[m];
      this.i1r += r - this.h1r[p]; this.i1i += q - this.h1i[p]; this.h1r[p] = r; this.h1i[p] = q;
      this.i2r += this.i1r - this.h2r[p]; this.i2i += this.i1i - this.h2i[p]; this.h2r[p] = this.i1r; this.h2i[p] = this.i1i;
      if (p === DEC - 1) out.push(Math.max(-127, Math.min(127, Math.round(this.i2r / 100))), Math.max(-127, Math.min(127, Math.round(this.i2i / 100))));
    }
    return Int8Array.from(out);
  }
}

interface AuxJob { ch: number; from: number; to: number; phy: string }

export class BleWide implements IqProcessor {
  /** Auxiliary packets followed and decoded; pointers seen that were out of the span or on 2M. */
  followed = 0; decoded = 0; missed = 0;
  private buf = new Int8Array(2 * Math.round(WIDE_RATE * KEEP_S)); private base = 0; private n = 0;   // raw samples [base, n)
  private readonly c37 = new Cutter(bleFreq(37) - WIDE_CENTRE);
  private readonly d37: BtleDecoder;
  private jobs: AuxJob[] = [];
  private fed = 0;   // raw samples already through the channel 37 cutter
  constructor(private readonly emit: Emit) {
    this.d37 = new BtleDecoder(m => this.primary(m)); this.d37.channel = 37;
  }
  reset(rate: number): void {
    this.d37.reset(rate / DEC); this.base = 0; this.n = 0; this.fed = 0; this.jobs = [];
    this.followed = this.decoded = this.missed = 0;
  }
  private get = (i: number) => this.buf[i - 2 * this.base];
  onIq(iq: Int8Array): void {
    const m = iq.length >> 1;
    if (2 * (this.n - this.base + m) > this.buf.length) {   // keep the newest KEEP_S seconds
      const keep = Math.max(0, this.buf.length / 2 - m), drop = this.n - this.base - keep;
      if (drop > 0) { this.buf.copyWithin(0, 2 * drop, 2 * (this.n - this.base)); this.base += drop; }
    }
    this.buf.set(iq.subarray(0, 2 * m), 2 * (this.n - this.base)); this.n += m;
    const from = Math.max(this.fed, this.base);
    this.d37.onIq(this.c37.run(this.get, from, this.n)); this.fed = this.n;
    this.runJobs();
  }
  /** Channel 37's messages: passed on; an AuxPtr inside the span becomes a job over the time it names. */
  private primary(msg: Record<string, unknown>): void {
    this.emit(msg);
    if (msg.type !== 'ble') return;
    const h = parseExtHeader(msg.pdu as number[]);
    if (!h?.aux) return;
    const a = h.aux;
    if (!inSpan(a.channel) || a.phy === '2M') { this.missed++; return; }
    // the pointer counts from the start of this packet, which ended inside the last block: allow the block, the longest
    // primary packet (Coded S8, ~4 ms for a short extended header) and the longest auxiliary packet (Coded S8, 17 ms)
    const per = WIDE_RATE / 1e6, blockLen = this.n - this.fed;
    const from = this.n - blockLen - Math.round(5_000 * per) + Math.round(a.offsetUs * per);
    const to = this.n + Math.round((a.offsetUs + (a.phy === 'Coded' ? 18_000 : 2_500) + 500) * per);
    this.jobs.push({ ch: a.channel, from: Math.max(from, this.base), to, phy: a.phy });
    this.followed++;
  }
  private runJobs(): void {
    this.jobs = this.jobs.filter(j => {
      if (j.to > this.n) return true;
      if (j.from < this.base) return false;
      const d = new BtleDecoder(m => {
        if (m.type === 'ble') { this.decoded++; this.emit({ ...m, ch: j.ch, aux: true }); }
        else if (m.type === 'packet') this.emit({ ...m, line: `${String(m.line)} · AUX ch ${j.ch}` });
      });
      d.channel = j.ch; d.reset(WIDE_RATE / DEC);
      d.onIq(new Cutter(bleFreq(j.ch) - WIDE_CENTRE).run(this.get, j.from, j.to));
      return false;
    });
  }
}
