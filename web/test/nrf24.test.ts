// FORK: nRF24L01+ (dsp/nrf24.ts): Enhanced ShockBurst frames found without knowing the address, at 2 and 1 Mbit/s and
// 250 kbit/s, 3-5 byte addresses, CRC-8 and CRC-16, a carrier 80 kHz off; legacy ShockBurst; a corrupted frame and noise
// give nothing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { NrfConfirm, NrfProcessor, NrfReceiver, crc16Bits, nrfBits, nrfIq, type NrfFrame } from '../src/dsp/nrf24.js';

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

test('an address counts from its second packet on: chance CRC-8 matches on a busy channel list no device', () => {
  // Wi-Fi-like traffic: 2 Mbit/s bursts of random bits, each behind a preamble (the live test: 40 made-up devices in 6 s)
  const msgs: Record<string, unknown>[] = [], p = new NrfProcessor(m => msgs.push(m)); p.rx.offsetHz = 1e6; p.reset(8e6);
  let s = 9; const r = () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32;
  const feed = (bits: number[]) => {
    const x = nrfIq(bits, 2e6, 320e3, 8e6, 1e6, 60), gap = 4000, q = new Int8Array(4 * gap + x.length);
    for (let k = 0; k < q.length; k++) q[k] = Math.round((x[k - 2 * gap] ?? 0) + 6 * (r() - 0.5));
    p.onIq(q);
  };
  for (let n = 0; n < 1500; n++) { const a = r() < 0.5 ? 1 : 0; feed([a, 1 - a, a, 1 - a, a, 1 - a, a, 1 - a, a, ...Array.from({ length: 330 }, () => r() < 0.5 ? 0 : 1)]); }
  assert.ok(msgs.filter(m => m.type === 'nrfMaybe').length >= 3, 'the chance matches are there');
  assert.equal(msgs.filter(m => m.type === 'nrf' || m.type === 'packet').length, 0);
  msgs.length = 0;
  for (let k = 0; k < 3; k++) { if (k === 1) p.reset(8e6); feed(nrfBits(KB, [k, 2, 3], 1, { pid: k, noAck: false })); }   // a retune between them
  assert.deepEqual(msgs.map(m => m.type), ['nrfMaybe', 'nrf', 'packet', 'nrf', 'packet']);
  // a bare tone or an idle carrier repeats, but is no address; and two packets an hour apart are no pair
  const f = (address: string, atS: number) => ({ esb: true, address, addrBytes: address.length / 2, pid: 0, noAck: false, payload: [], crcBytes: 1 as const, rateBps: 2e6, atS });
  const c = new NrfConfirm(); for (const a of ['AAAAAAAAAA', '555555', 'FFFFFFFF', '55AA55']) for (let k = 0; k < 4; k++) assert.equal(c.add(f(a, k)), false, a);
  assert.deepEqual([c.add(f('E7E7E7E7', 1)), c.add(f('E7E7E7E7', 2)), c.add(f('123456', 1)), c.add(f('123456', 3601)), c.add(f('123456', 3602))], [false, true, false, false, true]);
});
