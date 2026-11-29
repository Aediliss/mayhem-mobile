// FORK: DRM modes A / B (dsp/drm/drm.ts), from ETSI ES 201 980: the FAC code round trip (PRBS table 26, the 3/5
// puncturing, the interleaver), FAC fields, and whole frames (pilots, FAC cells) found and read through a carrier
// offset, a delay and noise; noise gives no FAC.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DrmRx, drmFrames, facDecode, facEncode, interleave, makeFac, parseFac, pilots, prbs, type DrmFac, type DrmMode } from '../src/dsp/drm/drm.js';

const F = { occ: 3, interleaver: 0 as const, msc: 0, sdc: 1, nserv: 4, sid: 0x1234AB, short: 0, lang: 5, audio: true, desc: 1, identity: 0 };

test('PRBS (table 26), the interleaver is a permutation, the FAC code round-trips with errors', () => {
  assert.equal(Array.from(prbs(16)).join(''), '0000011110111110');
  const P = interleave(130, 21); assert.equal(new Set(P).size, 130);
  const b = makeFac(F), y = Array.from(facEncode(b), x => x ? 1 : -1);
  for (const i of [3, 40, 77, 101, 120]) y[i] = -y[i];
  const d = facDecode(y); assert.ok(d); assert.deepEqual(Array.from(d), Array.from(b));
  const f = parseFac(d);
  assert.equal(f.serviceId, '1234AB'); assert.equal(f.language, 'English'); assert.equal(f.programme, 'News'); assert.equal(f.bandwidthKhz, 10); assert.equal(f.msc, '64-QAM'); assert.equal(f.sdc, '4-QAM'); assert.equal(f.services, '1 audio');
  const wrong = b.slice(); wrong[30] ^= 1;   // a data bit changed after the CRC was computed
  assert.equal(facDecode(Array.from(facEncode(wrong), x => x ? 1 : -1)), null);
});

test('gain references fall where table 58 puts them; frequency references are in every symbol', () => {
  for (let s = 0; s < 15; s++) {
    const p = pilots('B', 3, s); for (const k of [16, 48, 64]) assert.ok(p.has(k));
    assert.ok(p.has(1 + 2 * (s % 3) + 6 * 4));
  }
  assert.equal(pilots('B', 3, 0).get(14)!.phase, 304);   // a time reference (table 54)
});

for (const mode of ['B', 'A'] as DrmMode[]) test(`mode ${mode}: frames through 37 Hz of offset, a delay and 12 dB SNR give the FAC`, () => {
  const facs = [0, 1, 2, 0, 1].map(id => makeFac({ ...F, identity: id }));
  const sig = drmFrames(mode, 3, facs), delay = 7777, n = sig.length / 2 + delay + 2000, iq = new Float32Array(2 * n);
  let s = 3; const g = () => { s = (s * 1664525 + 1013904223) >>> 0; const u = s / 2 ** 32; s = (s * 1664525 + 1013904223) >>> 0; return Math.sqrt(-2 * Math.log(u + 1e-12)) * Math.cos(2 * Math.PI * s / 2 ** 32); };
  let pw = 0; for (let i = 0; i < sig.length; i++) pw += sig[i] * sig[i]; pw /= sig.length;
  const sg = Math.sqrt(pw / 10 ** 1.2), w = 2 * Math.PI * 37 / 48000;
  for (let i = 0; i < n; i++) { const j = i - delay, x = j >= 0 && j < sig.length / 2 ? sig[2 * j] : 0, y = j >= 0 && j < sig.length / 2 ? sig[2 * j + 1] : 0, c = Math.cos(w * i), sn = Math.sin(w * i); iq[2 * i] = x * c - y * sn + sg * g(); iq[2 * i + 1] = x * sn + y * c + sg * g(); }
  const rx = new DrmRx(), got: DrmFac[] = []; rx.onFac = f => got.push(f);
  for (let i = 0; i < n; i += 4800) rx.push(iq.subarray(2 * i, 2 * Math.min(n, i + 4800)));
  assert.equal(rx.status.mode, mode);
  assert.ok(got.length >= 3, `FACs ${got.length}, bad ${rx.status.facBad}`);
  assert.equal(got[0].serviceId, '1234AB'); assert.ok(Math.abs(rx.status.cfoHz - 37) < 3, `cfo ${rx.status.cfoHz}`);
});

test('noise gives no FAC', () => {
  const rx = new DrmRx(), n = 48000 * 4, iq = new Float32Array(2 * n); let s = 5; for (let i = 0; i < iq.length; i++) { s = (s * 1664525 + 1013904223) >>> 0; iq[i] = (s / 2 ** 32 - 0.5); }
  let got = 0; rx.onFac = () => got++; rx.push(iq); assert.equal(got, 0);
});

test('the app processor: a mode B signal 100 kHz off the centre at 2.4 MS/s is brought down and read', async () => {
  const { DrmProcessor } = await import('../src/dsp/drm/proc.js');
  const msgs: Record<string, unknown>[] = [], p = new DrmProcessor(m => msgs.push(m as Record<string, unknown>)); p.tune(100_000);
  const base = drmFrames('B', 3, [0, 1, 2, 0, 1, 2].map(id => makeFac({ ...F, identity: id }))), n = base.length / 2, R = 2_400_000, up = R / 48000;
  const chunk = new Int8Array(2 * 240_000); let o = 0;
  const flush = () => { p.onIq(chunk.subarray(0, o), R); o = 0; };
  for (let i = 0; i < n * up; i++) {
    const j = Math.floor(i / up), w = 2 * Math.PI * 100_000 * i / R, x = base[2 * j] * 60, y = base[2 * j + 1] * 60;
    chunk[o++] = Math.round(x * Math.cos(w) - y * Math.sin(w)); chunk[o++] = Math.round(x * Math.sin(w) + y * Math.cos(w));
    if (o === chunk.length) flush();
  }
  flush();
  const facs = msgs.filter(m => m.type === 'drmFac');
  assert.ok(facs.length >= 2, `FACs ${facs.length}`);
  assert.equal((facs[0].f as DrmFac).serviceId, '1234AB');
});
