// FORK: IEEE 802.15.4 O-QPSK (dsp/zigbee.ts): the chip table's structure, then frames through the standard's modulator,
// noise and a frequency offset at 4 MS/s: a Zigbee beacon, a Thread beacon, a data frame; a bad FCS and noise give nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CHIPS, oqpsk, crc16itu, ZigbeeProcessor, parseMac } from '../src/dsp/zigbee.js';
import { rng, gauss } from './lib/iq.js';

function ppdu(mpdu: number[]): number[] {
  const c = crc16itu(mpdu, mpdu.length), psdu = [...mpdu, c & 255, c >> 8], syms: number[] = [];
  for (const b of [0, 0, 0, 0, 0xa7, psdu.length, ...psdu]) syms.push(b & 15, b >> 4);
  return syms.flatMap(s => CHIPS[s]);
}
function air(chipSets: number[][], snrDb: number, cfoHz: number, seed: number): Int8Array {
  const parts = chipSets.map(c => oqpsk(c, 2)), gap = 4000, n = parts.reduce((a, p) => a + p.length / 2 + gap, gap), x = new Float32Array(2 * n);
  let at = gap; for (const p of parts) { x.set(p, 2 * at); at += p.length / 2 + gap; }
  const s = Math.sqrt(0.5 / 10 ** (snrDb / 10)), g = gauss(rng(seed)), w = 2 * Math.PI * cfoHz / 4e6;
  for (let i = 0; i < n; i++) { const re = x[2 * i], im = x[2 * i + 1], cs = Math.cos(w * i), sn = Math.sin(w * i); x[2 * i] = re * cs - im * sn + s * g(); x[2 * i + 1] = re * sn + im * cs + s * g(); }
  return Int8Array.from(x, v => Math.max(-127, Math.min(127, Math.round(v * 60))));
}
const ZB_BEACON = [0x00, 0x80, 7, 0x34, 0x12, 0x00, 0x00, 0xff, 0xcf, 0x00, 0x00, 0x00, 0x22, 0x84, 0x88, 0x77, 0x66, 0x55, 0x44, 0x33, 0x22, 0x11, 0xff, 0xff, 0xff, 0x00];
const TH_NAME = [...'OpenThreadDemo'].map(c => c.charCodeAt(0));
const TH_BEACON = [0x00, 0xc0, 9, 0xce, 0xfa, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08, 0xff, 0x0f, 0x00, 0x00, 0x03, 0x91, ...TH_NAME, 0, 0, 0xde, 0xad, 0x00, 0xbe, 0xef, 0x00, 0xca, 0xfe];
const DATA = [0x41, 0x88, 42, 0x34, 0x12, 0xff, 0xff, 0x00, 0x00, 0x08, 0x10, 0xfc, 0xff, 0x00, 0x00, 0x01, 0x02];

test('the chip table: symbols 1–7 rotate symbol 0, 8–15 invert their odd chips', () => {
  assert.deepEqual(CHIPS[1].join(''), '11101101100111000011010100100010');
  assert.deepEqual(CHIPS[8].join(''), '10001100100101100000011101111011');
  assert.equal(new Set(CHIPS.map(c => c.join(''))).size, 16);
});

test('MAC parsing: Zigbee and Thread beacons, a data frame', () => {
  assert.match(parseMac([...ZB_BEACON, 0, 0], ZB_BEACON.length + 2).network!, /Zigbee · stack profile 2 · protocol 2 · ext PAN 11:22:33:44:55:66:77:88 · joining permitted/);
  assert.match(parseMac([...TH_BEACON, 0, 0], TH_BEACON.length + 2).network!, /Thread · "OpenThreadDemo"/);
  const d = parseMac([...DATA, 0, 0], DATA.length + 2);
  assert.deepEqual([d.type, d.seq, d.panId, d.dst, d.src], ['data', 42, '1234', 'FFFF', '0000']);
});

test('802.15.4 O-QPSK: three frames through noise (6 dB) and a 60 kHz offset at 4 MS/s', () => {
  const iq = air([ppdu(ZB_BEACON), ppdu(TH_BEACON), ppdu(DATA)], 6, 60_000, 3);
  const msgs: Record<string, unknown>[] = [], p = new ZigbeeProcessor(m => msgs.push(m)); p.reset(4e6);
  for (let i = 0; i < iq.length; i += 16384) p.onIq(iq.subarray(i, i + 16384));
  const fr = msgs.filter(m => m.type === 'zigbee').map(m => m.f as { type: string; network?: string; seq: number });
  assert.deepEqual(fr.map(f => f.type), ['beacon', 'beacon', 'data']);
  assert.match(fr[0].network!, /^Zigbee/); assert.match(fr[1].network!, /^Thread · "OpenThreadDemo"/); assert.equal(fr[2].seq, 42);
});

test('802.15.4: a frame with a wrong symbol fails its FCS, noise gives nothing', () => {
  // one payload symbol replaced by another (the spreading itself shrugs off a few dozen chip errors)
  const bad = ppdu(DATA), at = 20 * 32, was = CHIPS.findIndex(c => c.join('') === bad.slice(at, at + 32).join(''));
  bad.splice(at, 32, ...CHIPS[(was + 5) & 15]);
  const iq = air([bad], 20, 0, 5), msgs: unknown[] = [], p = new ZigbeeProcessor(m => msgs.push(m)); p.reset(4e6);
  p.onIq(iq);
  const g = gauss(rng(8)), q = Int8Array.from({ length: 2 * 2_000_000 }, () => Math.round(g() * 30)); p.onIq(q);
  assert.equal(msgs.length, 0); assert.equal(p.rx.frames, 0);
});
