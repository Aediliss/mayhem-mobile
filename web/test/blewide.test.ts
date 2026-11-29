// FORK: BLE long range (dsp/blewide.ts): an ADV_EXT_IND on channel 37 points at an AUX_ADV_IND on data channel 3; both
// on the Coded PHY in one 20 MS/s capture with noise. The auxiliary packet (a Remote ID message pack) is followed and
// decoded; a pointer outside the span is counted, not followed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { BleWide, WIDE_CENTRE, WIDE_RATE, bleFreq, inSpan } from '../src/dsp/blewide.js';
import { extAdvPdu, parseExtHeader } from '../src/dsp/ble-ext.js';
import { codedSymbols } from '../src/dsp/blecoded.js';
import { nrfIq } from '../src/dsp/nrf24.js';
import { ridEncode, readRidServiceData, type RidState } from '../src/dsp/remoteid.js';

const ADV = '12:34:56:78:9A:BC';
function capture(auxCh: number, ms = 30): Int8Array {
  const n = Math.round(WIDE_RATE * ms / 1000), x = new Float32Array(2 * n);
  const add = (iq: Float32Array, atUs: number) => { const o = Math.round(atUs * 20); for (let i = 0; i < iq.length && 2 * o + i < x.length; i++) x[2 * o + i] += iq[i]; };
  const prim = extAdvPdu({ advA: ADV, adi: { did: 5, sid: 1 }, aux: { channel: auxCh, offset: 100, phy: 2 } });
  const msg = ridEncode.serviceData(7, ridEncode.pack([ridEncode.basicId(1, 2, '1581F5FKD229400B0JZM'), ridEncode.operatorId('NLD87astrdge12k8-xyz')]));
  const aux = extAdvPdu({ advA: ADV, adi: { did: 5, sid: 1 }, adData: [msg.length + 1, 0x16, ...msg] });
  add(nrfIq(codedSymbols(prim, 8, 37), 1e6, 250_000, WIDE_RATE, bleFreq(37) - WIDE_CENTRE + 20_000, 60), 1000);
  add(nrfIq(codedSymbols(aux, 8, auxCh), 1e6, 250_000, WIDE_RATE, bleFreq(auxCh) - WIDE_CENTRE + 20_000, 60), 1000 + 100 * 30);
  let s = 9; for (let i = 0; i < x.length; i++) { s = (s * 1664525 + 1013904223) >>> 0; x[i] += (s / 2 ** 32 - 0.5) * 40; }
  return Int8Array.from(x, v => Math.max(-127, Math.min(127, Math.round(v))));
}
function run(iq: Int8Array) {
  const msgs: Record<string, unknown>[] = [], w = new BleWide(m => msgs.push(m)); w.reset(WIDE_RATE);
  for (let i = 0; i < iq.length; i += 131072) w.onIq(iq.subarray(i, i + 131072));
  return { w, ble: msgs.filter(m => m.type === 'ble') };
}

test('the span: advertising channel 37 and data channels 0–6', () => {
  assert.deepEqual(Array.from({ length: 40 }, (_, c) => c).filter(inSpan), [0, 1, 2, 3, 4, 5, 6, 37]);
});

test('an AUX_ADV_IND on data channel 3 (Coded) is followed and decoded: Remote ID', () => {
  const { w, ble } = run(capture(3));
  assert.equal(w.followed, 1);
  const aux = ble.find(m => m.aux);
  assert.ok(aux, `messages: ${ble.map(m => m.ch).join(',')}`);
  assert.equal(aux!.ch, 3);
  const h = parseExtHeader(aux!.pdu as number[])!;
  assert.equal(h.advA, ADV);
  const s: RidState = { types: [] }; readRidServiceData(h.adData.slice(4), s);
  assert.equal(s.uasId, '1581F5FKD229400B0JZM'); assert.equal(s.operatorId, 'NLD87astrdge12k8-xyz');
  assert.ok(ble.some(m => m.ch === 37 && !m.aux), 'the primary packet is reported too');
});

test('a pointer outside the span is counted and not followed', () => {
  const { w, ble } = run(capture(20));
  assert.equal(w.followed, 0); assert.equal(w.missed, 1);
  assert.ok(!ble.some(m => m.aux));
});
