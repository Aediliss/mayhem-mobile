// FORK: DAB mode I (dsp/dab): the FIC code round trip (ETSI EN 300 401: the PRBS's first bits from table 12), FIBs and
// FIGs, and whole frames: an ensemble built here, OFDM-modulated, put through a carrier offset, a delay and noise,
// is found and named by the receiver; noise finds nothing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ficDecode, ficEncode, figLabel, makeFib, newEnsemble, parseFib, prbs } from '../src/dsp/dab/fic.js';
import { dabFrame, FRAME, FREQ_MAP } from '../src/dsp/dab/ofdm.js';
import { DabProcessor, dabChannels, ensembleView } from '../src/dsp/dab/dab.js';

test('the PRBS starts as table 12 says, the frequency map is table 25, the FIC code round-trips', () => {
  assert.equal(Array.from(prbs(16)).join(''), '0000011110111110');
  assert.deepEqual(Array.from(FREQ_MAP.subarray(0, 13)), [-513, -14, 329, 692, -733, 13, 680, 273, -36, 43, 85, -432, -318]);
  assert.deepEqual(Array.from(FREQ_MAP.subarray(1533)), [652, 606, 197]);
  const b = Uint8Array.from({ length: 768 }, (_, i) => (i * 13 + (i >> 4)) & 1), c = ficEncode(b), soft = Array.from(c, x => x ? 1 : -1);
  for (let i = 0; i < soft.length; i += 23) soft[i] = -soft[i];   // one in 23 code bits wrong
  assert.deepEqual(Array.from(ficDecode(soft)), Array.from(b));
});

/** The FIGs of a small ensemble: 0/0, 0/1 (one UEP, one EEP), 0/2 (two services), 1/0 and 1/1 labels. */
function fibs(): Uint8Array[] {
  const f00 = [0x05, 0x00, 0xC1, 0x23, 0x00, 0x07];
  const f01 = [0x08, 0x01, (1 << 2) | 0, 0x00, 37, (2 << 2) | 0, 140, 0x80 | (2 << 2) | 0, 72];   // sub-ch 1: UEP index 37; sub-ch 2: EEP 3-A, 72 CU
  const f02 = [0x0b, 0x02, 0xC2, 0x21, 0x01, 0x00, (1 << 2) | 2, 0xC2, 0x22, 0x01, 63, (2 << 2) | 2];
  return [makeFib([f00, f01, f02]), makeFib([figLabel(0, 0xC123, 'MAD ENSEMBLE')]), makeFib([figLabel(1, 0xC221, 'Radio One')]), makeFib([figLabel(1, 0xC222, 'Jazz Plus')])];
}
test('FIBs parse into the ensemble; a bad CRC is refused', () => {
  const e = newEnsemble(); for (const f of fibs()) assert.ok(parseFib(f, e));
  const v = ensembleView(e);
  assert.equal(v.label, 'MAD ENSEMBLE'); assert.equal(v.eid, 0xC123);
  assert.deepEqual(v.services.map(s => [s.label, s.kind, s.kbps, s.protection]), [['Jazz Plus', 'DAB+', 96, 'EEP 3-A'], ['Radio One', 'DAB (MP2)', 128, 'UEP 1']]);
  const bad = fibs()[1]; bad[5] ^= 1; assert.equal(parseFib(bad, newEnsemble()), false);
});

function frameBits(): Uint8Array {
  // 12 FIBs a frame (4 CIFs × 3): cycle the four
  const f = fibs(), out = new Uint8Array(9216);
  for (let r = 0; r < 4; r++) {
    const bits = new Uint8Array(768);
    for (let j = 0; j < 3; j++) { const fib = f[(r * 3 + j) % 4]; for (let i = 0; i < 256; i++) bits[j * 256 + i] = (fib[i >> 3] >> (7 - (i & 7))) & 1; }
    out.set(ficEncode(bits), r * 2304);
  }
  return out;
}
function channel(frames: number, cfoHz: number, delay: number, snrDb: number): Int8Array {
  const one = dabFrame(frameBits()), n = frames * FRAME + delay, out = new Int8Array(2 * n);
  let s = 5; const g = () => { s = (s * 1664525 + 1013904223) >>> 0; const u = s / 2 ** 32; s = (s * 1664525 + 1013904223) >>> 0; return Math.sqrt(-2 * Math.log(u + 1e-12)) * Math.cos(2 * Math.PI * s / 2 ** 32); };
  const sig = 10 ** (-snrDb / 20) / Math.SQRT2, w = 2 * Math.PI * cfoHz / 2_048_000;
  for (let i = 0; i < n; i++) {
    const j = i - delay, x = j >= 0 ? one[2 * (j % FRAME)] : 0, y = j >= 0 ? one[2 * (j % FRAME) + 1] : 0, c = Math.cos(w * i), sn = Math.sin(w * i);
    out[2 * i] = Math.max(-127, Math.min(127, Math.round(40 * (x * c - y * sn + sig * g()))));
    out[2 * i + 1] = Math.max(-127, Math.min(127, Math.round(40 * (x * sn + y * c + sig * g()))));
  }
  return out;
}
test('frames through 6.3 kHz of carrier offset, a delay and 10 dB SNR name the ensemble and its services', () => {
  const msgs: Record<string, unknown>[] = [], p = new DabProcessor(m => msgs.push(m as Record<string, unknown>));
  const iq = channel(4, 6_300, 77_777, 10);
  for (let i = 0; i < iq.length; i += 262_144) p.onIq(iq.subarray(i, Math.min(iq.length, i + 262_144)), 2_048_000);
  const ens = msgs.filter(m => m.type === 'dabEnsemble').pop() as { label: string; services: { label: string }[] } | undefined;
  const sig = msgs.filter(m => m.type === 'dabSignal').pop() as { cfoHz: number; fibOk: number; fibs: number } | undefined;
  assert.ok(sig, 'frames found'); assert.ok(Math.abs(sig.cfoHz - 6300) < 30, `cfo ${sig.cfoHz}`);
  assert.equal(sig.fibOk, sig.fibs, `${sig.fibOk}/${sig.fibs} FIBs`);
  assert.equal(ens?.label, 'MAD ENSEMBLE'); assert.deepEqual(ens.services.map(s => s.label), ['Jazz Plus', 'Radio One']);
});

test('noise finds no FIBs; the channel list is Band III', () => {
  const msgs: Record<string, unknown>[] = [], p = new DabProcessor(m => msgs.push(m as Record<string, unknown>));
  const n = new Int8Array(2 * 2_048_000); let s = 1; for (let i = 0; i < n.length; i++) { s = (s * 1664525 + 1013904223) >>> 0; n[i] = (s >> 24) / 4; }
  p.onIq(n, 2_048_000);
  assert.equal(msgs.filter(m => m.type === 'dabSignal' && (m.fibOk as number) > 0).length, 0);
  const ch = dabChannels(); assert.equal(ch.length, 41); assert.equal(ch.find(c => c.name === '12B')!.hz, 225_648_000);
});
