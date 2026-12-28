import test from 'node:test';
import assert from 'node:assert/strict';
import { BtleDecoder } from '../dist/dsp/btle.js';

const RATE = 4_000_000, SPS = 4, CH = 37;
const lsb = bytes => bytes.flatMap(v => Array.from({ length: 8 }, (_, i) => (v >> i) & 1));
/** An advertisement as sent on [CH]: preamble, access address, whitened PDU and CRC. */
function bits(pdu) {
  let crc = 0x555555; const p = lsb(pdu);
  for (const b of p) { const fb = ((crc >> 23) & 1) ^ b; crc = (crc << 1) & 0xffffff; if (fb) crc ^= 0x00065b; }
  let l = 0x40 | CH;
  const white = [...p, ...Array.from({ length: 24 }, (_, k) => (crc >> (23 - k)) & 1)].map(b => { const o = l & 1; l = (l >>> 1) | (o << 6); if (o) l ^= 0x04; return b ^ o; });
  return [...lsb([0xaa, 0xd6, 0xbe, 0x89, 0x8e]), ...white];
}
/** FSK, 250 kHz each way, [amp] counts. */
function packet(pdu, amp) {
  const b = bits(pdu), iq = new Int8Array(2 * SPS * b.length); let ph = 0;
  for (let i = 0; i < SPS * b.length; i++) { ph += 2 * Math.PI * (b[Math.floor(i / SPS)] ? 1 : -1) * 250_000 / RATE; iq[2 * i] = Math.round(amp * Math.cos(ph)); iq[2 * i + 1] = Math.round(amp * Math.sin(ph)); }
  return iq;
}

test('a packet gives its own strength, not that of a louder one in the same buffer', () => {
  const db = [], d = new BtleDecoder(m => { if (m.type === 'ble') db.push(m.db); });
  d.channel = CH; d.reset(RATE);
  const pdu = [0x42, 13, 0x56, 0x34, 0x12, 0xee, 0xff, 0xc0, 2, 0x01, 0x06, 3, 0x09, 0x4d, 0x4d], gap = new Int8Array(4000);
  const parts = [gap, packet(pdu, 110), gap, packet(pdu, 11), gap], all = new Int8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0; for (const p of parts) { all.set(p, at); at += p.length; }
  d.onIq(all);
  assert.equal(db.length, 2);
  assert.ok(Math.abs(db[0] - 20 * Math.log10(110 / 128)) < 1, `the loud one: ${db[0]}`);
  assert.ok(Math.abs(db[0] - db[1] - 20) < 1.5, `${db[0]} and ${db[1]}`);
});
