// FORK: ATSC 3.0 bootstrap (dsp/atsc3/bootstrap.ts), from ATSC A/321:2026-06: the Gray-coded cyclic shifts round-trip;
// bootstraps of versions 0.0 and 1.0 built from the standard's formulas (CAB / BCA, ZC × PN, shifts, inversion) are
// found among noise and other signal, through a carrier offset, and their fields read; noise gives none.
import test from 'node:test';
import assert from 'node:assert/strict';
import { BootstrapRx, bitsFromShift, bootstrapSignal, fieldBits, relShift, pn, type Bootstrap } from '../src/dsp/atsc3/bootstrap.js';

test('cyclic shift coding: every 8-bit value round-trips, and ±3 samples of error still decode', () => {
  for (let v = 0; v < 256; v++) {
    const bits = Array.from({ length: 8 }, (_, i) => (v >> (7 - i)) & 1), m = relShift(bits);
    assert.equal(m & 7, 4);
    for (const e of [-3, 0, 3]) assert.deepEqual(bitsFromShift((m + e + 2048) % 2048), bits);
  }
  assert.equal(pn(0x019D, 16).length, 16);
});

function run(major: number, minor: number, f: Parameters<typeof fieldBits>[0], cfoHz: number, snrDb: number): Bootstrap[] {
  const bs = bootstrapSignal(major, minor, fieldBits(f)), lead = 20_000, n = lead + bs.length / 2 + 20_000, iq = new Float32Array(2 * n);
  let s = 5; const g = () => { s = (s * 1664525 + 1013904223) >>> 0; const u = s / 2 ** 32; s = (s * 1664525 + 1013904223) >>> 0; return Math.sqrt(-2 * Math.log(u + 1e-12)) * Math.cos(2 * Math.PI * s / 2 ** 32); };
  const sg = 10 ** (-snrDb / 20) / Math.SQRT2, w = 2 * Math.PI * cfoHz / 6_144_000;
  for (let i = 0; i < n; i++) {
    const j = i - lead, inB = j >= 0 && j < bs.length / 2;
    // before and after: other OFDM-like signal of the same power
    let x = inB ? bs[2 * j] : g() / Math.SQRT2, y = inB ? bs[2 * j + 1] : g() / Math.SQRT2;
    const c = Math.cos(w * i), sn = Math.sin(w * i); [x, y] = [x * c - y * sn, x * sn + y * c];
    iq[2 * i] = x + sg * g(); iq[2 * i + 1] = y + sg * g();
  }
  const rx = new BootstrapRx(), got: Bootstrap[] = []; rx.onBootstrap = b => got.push(b);
  for (let i = 0; i < n; i += 16384) { rx.push(iq.subarray(2 * i, 2 * Math.min(n, i + 16384))); rx.flush(); }
  return got;
}

test('version 0.0: found through 1.2 kHz offset and 3 dB SNR, fields read', () => {
  const got = run(0, 0, { ea: 2, minTime: 10, bw: 0, bsr: 2, preamble: 0x5A }, 1200, 3);
  assert.equal(got.length, 1);
  const b = got[0];
  assert.equal(b.major, 0); assert.equal(b.minor, 0); assert.equal(b.symbols, 4);
  assert.equal(b.eaWakeUp, 2); assert.equal(b.minTimeToNextMs, 700); assert.equal(b.systemBandwidth, '6 MHz');
  assert.equal(b.sampleRateMHz, 6.912); assert.equal(b.preambleStructure, 0x5A);
  assert.ok(Math.abs(b.cfoHz - 1200) < 60, `cfo ${b.cfoHz}`);
});

test('version 1.0 is told apart and read', () => {
  const got = run(1, 0, { ea: 1, minTime: 20, bw: 2, bsr: 50, preamble: 7 }, -500, 10);
  assert.equal(got.length, 1);
  assert.equal(got[0].major, 1); assert.equal(got[0].minTimeToNextMs, 2100); assert.equal(got[0].systemBandwidth, '8 MHz');
  assert.equal(got[0].sampleRateMHz, Math.round(60 * 0.384 * 1000) / 1000); assert.equal(got[0].eaWakeUp, 1);
});

test('noise and OFDM-like signal alone give no bootstrap', () => {
  const rx = new BootstrapRx(); let n = 0; rx.onBootstrap = () => n++;
  const iq = new Float32Array(2 * 400_000); let s = 9; for (let i = 0; i < iq.length; i++) { s = (s * 1664525 + 1013904223) >>> 0; iq[i] = s / 2 ** 32 - 0.5; }
  rx.push(iq); rx.flush(); assert.equal(n, 0);
});
