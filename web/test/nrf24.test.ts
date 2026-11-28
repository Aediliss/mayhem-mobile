// FORK: nRF24L01+ (dsp/nrf24.ts): Enhanced ShockBurst frames found without knowing the address, at 2 and 1 Mbit/s and
// 250 kbit/s, 3-5 byte addresses, CRC-8 and CRC-16, a carrier 80 kHz off; legacy ShockBurst; a corrupted frame and noise
// give nothing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { NrfReceiver, crc16Bits, nrfBits, nrfIq, type NrfFrame } from '../src/dsp/nrf24.js';

function run(frames: { bits: number[]; rate: number }[], fs: number, opts: { off?: number; snr?: number; legacy?: boolean; offHz?: number } = {}): NrfFrame[] {
  const parts: Float32Array[] = [];
  const gap = new Float32Array(2 * Math.round(fs * 0.002));
  parts.push(gap);
  for (const f of frames) { parts.push(nrfIq(f.bits, f.rate, f.rate >= 2e6 ? 320e3 : 160e3, fs, (opts.offHz ?? 0) + (opts.off ?? 0), 1)); parts.push(gap); }
  const n = parts.reduce((a, p) => a + p.length, 0), x = new Float32Array(n); let o = 0; for (const p of parts) { x.set(p, o); o += p.length; }
  const sigma = Math.sqrt(0.5 / 10 ** ((opts.snr ?? 30) / 10)); let s = 3;
  for (let k = 0; k < n; k++) { s = (s * 1664525 + 1013904223) >>> 0; const u = s / 2 ** 32 + 1e-12; s = (s * 1664525 + 1013904223) >>> 0; x[k] += sigma * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * s / 2 ** 32); }
  const rx = new NrfReceiver(); rx.rateBps = frames[0]?.rate ?? 2e6; rx.offsetHz = opts.off ?? 0; rx.legacy = !!opts.legacy; rx.reset(fs);
  const got: NrfFrame[] = []; rx.onFrame = f => got.push(f);
  rx.push(x, n / 2);
  return got;
}
const KB = [0x9F, 0x2A, 0x4C, 0x71, 0xE3];   // a 5-byte address

test('Enhanced ShockBurst at 2 Mbit/s: address, PID, payload, CRC-16; 80 kHz off, a 1 MHz IF', () => {
  const pay = [0x00, 0xC1, 0x04, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x3B];
  const got = run([{ bits: nrfBits(KB, pay, 2, { pid: 2, noAck: false }), rate: 2e6 }], 8e6, { off: 1e6, offHz: 80e3, snr: 20 });
  assert.equal(got.length, 1, JSON.stringify(got));
  assert.deepEqual([got[0].esb, got[0].address, got[0].pid, got[0].noAck, got[0].crcBytes, got[0].payload], [true, '9F2A4C71E3', 2, false, 2, pay]);
});

test('1 Mbit/s with a 3-byte address and CRC-8; 250 kbit/s with a 4-byte address; an empty ACK payload', () => {
  const g1 = run([{ bits: nrfBits([0x35, 0x77, 0x01], [1, 2, 3, 4], 1, { pid: 1, noAck: true }), rate: 1e6 }], 4e6, { off: 1e6, snr: 20 });
  assert.deepEqual(g1.map(f => [f.address, f.crcBytes, f.noAck, f.payload.join(',')]), [['357701', 1, true, '1,2,3,4']]);
  const g2 = run([{ bits: nrfBits([0xE7, 0xE7, 0xE7, 0xE7], [0x55, 0xAA], 2, { pid: 0, noAck: false }), rate: 250e3 }], 4e6, { off: 1e6, snr: 20 });
  assert.deepEqual(g2.map(f => [f.address, f.rateBps]), [['E7E7E7E7', 250e3]]);
  const g3 = run([{ bits: nrfBits(KB, [], 2, { pid: 3, noAck: false }), rate: 2e6 }], 8e6, { off: 1e6 });
  assert.deepEqual(g3.map(f => [f.address, f.payload.length, f.pid]), [['9F2A4C71E3', 0, 3]]);
});

test('legacy ShockBurst (no control field) when asked for; a corrupted frame and noise give nothing', () => {
  const sb = nrfBits(KB, [9, 8, 7, 6, 5, 4], 2);
  assert.deepEqual(run([{ bits: sb, rate: 1e6 }], 4e6, { off: 1e6, legacy: true }).map(f => [f.esb, f.payload.length]), [[false, 6]]);
  const bad = nrfBits(KB, [1, 2, 3], 2, { pid: 0, noAck: false }); bad[60] ^= 1;
  assert.deepEqual(run([{ bits: bad, rate: 2e6 }], 8e6, { off: 1e6 }), []);
  const rx = new NrfReceiver(); rx.offsetHz = 1e6; rx.reset(8e6); let n = 0; rx.onFrame = () => n++;
  const x = new Float32Array(2 * 8e6 * 0.25); let s = 5; for (let k = 0; k < x.length; k++) { s = (s * 1664525 + 1013904223) >>> 0; x[k] = (s / 2 ** 32 - 0.5); }
  rx.push(x); assert.equal(n, 0);
  assert.equal(crc16Bits([0, 0, 1, 1, 0, 0, 0, 1], 8), 0xC782);   // CRC-16/CCITT-FALSE of '1' (0x31)
});
