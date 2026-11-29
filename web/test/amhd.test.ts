// FORK: AM HD Radio (dsp/hd/am.ts), from SY_IDD_1012s: the E3 code round trip, the PIDS interleaver, the system control
// word, and whole blocks of an MA1 hybrid signal (carrier, reference subcarriers, PIDS) found and read through a
// carrier offset, a delay and noise: the station's short name arrives through sis.ts; noise gives nothing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { AmHdRx, amHdSignal, controlWord, e3Decode, e3Encode, pidsBlock, pidsDecode, SYM } from '../src/dsp/hd/am.js';
import { sisCrc, type SisPdu } from '../src/dsp/hd/sis.js';

const CH = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ ?-*$';
function shortName(name: string): Uint8Array {
  const b = new Uint8Array(80); let p = 0; const put = (v: number, n: number) => { for (let i = n - 1; i >= 0; i--) b[p++] = (v >> i) & 1; };
  put(0, 1); put(0, 1); put(1, 4); for (let i = 0; i < 4; i++) put(CH.indexOf(name[i] ?? ' '), 5); put(0, 2);
  const c = sisCrc(b); p = 68; put(c, 12); return b;
}

test('E3 (K = 9) round-trips with errors; PIDS interleaving round-trips; training rows hold 1.5 − 0.5j', () => {
  const bits = Uint8Array.from({ length: 80 }, (_, i) => (i * 7 + (i >> 3)) & 1), g = e3Encode(bits), soft = Array.from(g, x => x ? 1 : -1);
  for (const i of [5, 50, 100, 170, 230]) soft[i] = -soft[i];
  assert.deepEqual(Array.from(e3Decode(soft, 80)), Array.from(bits));
  const pdu = shortName('WXYZ'), [c0, c1] = pidsBlock(pdu);
  assert.deepEqual(Array.from(pidsDecode(c0, c1)), Array.from(pdu));
  assert.equal(c0[8], 9); assert.equal(c1[24], 9);
  const w = controlWord(5, 1); assert.deepEqual(w.slice(0, 7), [0, 1, 1, 0, 0, 1, 0]); assert.equal((w[17] << 2) | (w[18] << 1) | w[19], 5);
});

test('MA1 blocks through 300 Hz of offset, a delay and noise give the station name and service mode', () => {
  const sig = amHdSignal(Array.from({ length: 16 }, () => shortName('WXYZ'))), delay = 3333, n = sig.length / 2 + delay, iq = new Float32Array(2 * n);
  let s = 7; const g = () => { s = (s * 1664525 + 1013904223) >>> 0; const u = s / 2 ** 32; s = (s * 1664525 + 1013904223) >>> 0; return Math.sqrt(-2 * Math.log(u + 1e-12)) * Math.cos(2 * Math.PI * s / 2 ** 32); };
  const w = 2 * Math.PI * 300 / (1_488_375 / 32), sg = 0.003;
  for (let i = 0; i < n; i++) { const j = i - delay, x = j >= 0 ? sig[2 * j] : 0, y = j >= 0 ? sig[2 * j + 1] : 0, c = Math.cos(w * i), sn = Math.sin(w * i); iq[2 * i] = x * c - y * sn + sg * g(); iq[2 * i + 1] = x * sn + y * c + sg * g(); }
  const rx = new AmHdRx(), got: SisPdu[] = []; rx.onSis = p => got.push(p);
  for (let i = 0; i < n; i += 4096) rx.push(iq.subarray(2 * i, 2 * Math.min(n, i + 4096)));
  assert.ok(rx.status.locked, 'locked'); assert.equal(rx.status.mode, 'MA1');
  assert.ok(got.length >= 8, `PIDS ${got.length}, bad ${rx.status.pidsBad}`);
  const m = got[0].msgs[0]; assert.equal(m.kind, 'short'); assert.equal((m as { name: string }).name, 'WXYZ');
  assert.ok(Math.abs(rx.status.cfoHz - 300) < 30, `cfo ${rx.status.cfoHz}`);
  void SYM;
});

test('noise gives no PIDS', () => {
  const rx = new AmHdRx(), n = 46_512 * 3, iq = new Float32Array(2 * n); let s = 3; for (let i = 0; i < iq.length; i++) { s = (s * 1664525 + 1013904223) >>> 0; iq[i] = s / 2 ** 32 - 0.5; }
  let got = 0; rx.onSis = () => got++; rx.push(iq); assert.equal(got, 0);
});

test('the app processor: an MA1 signal 100 kHz off the centre at 64 × the AM HD rate is brought down and named', async () => {
  const { AmHdProcessor, AMHD_RATE } = await import('../src/dsp/hd/amproc.js');
  const msgs: Record<string, unknown>[] = [], p = new AmHdProcessor(m => msgs.push(m as Record<string, unknown>)); p.tune(100_000);
  const base = amHdSignal(Array.from({ length: 10 }, () => shortName('KABC'))), n = base.length / 2, chunk = new Int8Array(2 * 262_144); let o = 0;
  for (let i = 0; i < n * 64; i++) {
    const j = Math.floor(i / 64), w = 2 * Math.PI * 100_000 * i / AMHD_RATE, x = base[2 * j] * 60, y = base[2 * j + 1] * 60;   // (90 would pass 127 at the peaks: int8 wraps)
    chunk[o++] = Math.round(x * Math.cos(w) - y * Math.sin(w)); chunk[o++] = Math.round(x * Math.sin(w) + y * Math.cos(w));
    if (o === chunk.length) { p.onIq(chunk, AMHD_RATE); o = 0; }
  }
  p.onIq(chunk.subarray(0, o), AMHD_RATE);
  const last = msgs.filter(m => m.type === 'amhd').pop()!;
  assert.equal(last.callsign, 'KABC'); assert.equal(last.mode, 'MA1');
});
