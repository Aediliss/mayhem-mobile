// FORK: DAB+ audio transport (dsp/dab/msc.ts), from ETSI EN 300 401 (EEP, time interleaving) and TS 102 563 (super
// frames): AUs → super frame (Fire code, RS) → logical frames → EEP coding and time interleaving → CIFs, and back;
// also through whole OFDM frames with noise. Every EEP profile's plan has the length its sub-channel size says.
import test from 'node:test';
import assert from 'node:assert/strict';
import { CIF_BITS, eepPlan, SubChannelRx, SubChannelTx, SuperframeRx, superframe, type DabPlusParams } from '../src/dsp/dab/msc.js';
import { dabFrame, DabOfdm, FRAME } from '../src/dsp/dab/ofdm.js';

test('EEP plans: the punctured length is the sub-channel size, for set A and B at every level', () => {
  for (const [set, per] of [['A', [12, 8, 6, 4]], ['B', [27, 21, 18, 15]]] as const) for (let lvl = 1; lvl <= 4; lvl++) for (const n of [1, 2, 3, 6]) {
    const sizeCu = per[lvl - 1] * n, p = eepPlan({ set, level: lvl, sizeCu })!;
    assert.equal(p.plan.reduce((a, b) => a + b, 0), sizeCu * 64, `${lvl}-${set} n=${n}`);
    assert.equal(p.bits, set === 'A' ? 192 * n : 768 * n);
  }
});

const P: DabPlusParams = { dac48: true, sbr: true, stereo: true, ps: false, surround: 0 };
function aus(seed: number, kbps: number): Uint8Array[] {
  let s = seed; const total = 110 * kbps / 8 - 6 - 6, sizes = [Math.floor(total / 3), Math.floor(total / 3), total - 2 * Math.floor(total / 3)];
  return sizes.map(n => Uint8Array.from({ length: n }, () => { s = (s * 1664525 + 1013904223) >>> 0; return s >>> 24; }));
}

test('super frames: AUs back out, through RS-correctable byte errors, found at any frame offset', () => {
  const kbps = 72, got: Uint8Array[] = [], rx = new SuperframeRx(kbps); rx.onAu = a => { got.push(a.au); assert.deepEqual(a.params, P); };
  const junk = new Uint8Array(24 * kbps / 8).fill(0x55);
  rx.push(junk); rx.push(junk);   // start mid-way
  const sent: Uint8Array[] = [];
  for (let k = 0; k < 3; k++) { const a = aus(k + 1, kbps); sent.push(...a); const fr = superframe(a, P, kbps); fr[1][7] ^= 0xff; fr[3][100] ^= 0x0f; for (const f of fr) rx.push(f); }
  assert.equal(got.length, 9); got.forEach((g, i) => assert.deepEqual(Array.from(g), Array.from(sent[i])));
  assert.ok(rx.stats.fixed >= 6);
});

test('a sub-channel through EEP 3-A and time interleaving gives its logical frames back', () => {
  const e = { set: 'A' as const, level: 3, sizeCu: 54 }, kbps = 72, tx = new SubChannelTx(e), rx = new SubChannelRx(100, e), out: Uint8Array[] = [], frames: Uint8Array[] = [];
  rx.onFrame = f => out.push(f);
  for (let k = 0; k < 30; k++) {
    const f = Uint8Array.from({ length: 24 * kbps / 8 }, (_, i) => (i * 31 + k * 7) & 255); frames.push(f);
    const slice = tx.next(f), cif = new Float32Array(CIF_BITS);
    for (let i = 0; i < slice.length; i++) cif[100 * 64 + i] = slice[i] ? 1 : -1;
    for (let i = 0; i < cif.length; i += 41) cif[i] = -cif[i];   // errors
    rx.pushCif(cif);
  }
  assert.equal(out.length, 15);
  out.forEach((o, i) => assert.deepEqual(Array.from(o), Array.from(frames[i])));
});

test('DAB+ through OFDM frames with noise: every AU arrives', () => {
  const e = { set: 'A' as const, level: 3, sizeCu: 54 }, kbps = 72, tx = new SubChannelTx(e), start = 200;
  const lf: Uint8Array[] = [], sent: Uint8Array[] = [];
  for (let k = 0; k < 8; k++) { const a = aus(10 + k, kbps); sent.push(...a); lf.push(...superframe(a, P, kbps)); }   // 40 logical frames = 10 OFDM frames
  const nFrames = 10, iqAll = new Float32Array(2 * nFrames * FRAME);
  for (let f = 0; f < nFrames; f++) {
    const msc: Uint8Array[] = Array.from({ length: 72 }, () => new Uint8Array(3072));
    for (let c = 0; c < 4; c++) {
      const slice = tx.next(lf[f * 4 + c]), cif = new Uint8Array(CIF_BITS); cif.set(slice, start * 64);
      for (let i = 0; i < CIF_BITS; i++) { const j = c * CIF_BITS + i; msc[Math.floor(j / 3072)][j % 3072] = cif[i]; }
    }
    iqAll.set(dabFrame(new Uint8Array(9216), msc, f + 1), 2 * f * FRAME);
  }
  let s = 9; const g = () => { s = (s * 1664525 + 1013904223) >>> 0; const u = s / 2 ** 32; s = (s * 1664525 + 1013904223) >>> 0; return Math.sqrt(-2 * Math.log(u + 1e-12)) * Math.cos(2 * Math.PI * s / 2 ** 32); };
  for (let i = 0; i < iqAll.length; i++) iqAll[i] += 0.2 * g();   // about 11 dB SNR
  const ofdm = new DabOfdm(); ofdm.wantMsc = true;
  const rx = new SubChannelRx(start, e), sfr = new SuperframeRx(kbps), got: Uint8Array[] = [];
  sfr.onAu = a => got.push(a.au); rx.onFrame = f => sfr.push(f);
  ofdm.onFrame = fr => { for (let c = 0; c < 4; c++) { const cif = new Float32Array(CIF_BITS); for (let i = 0; i < CIF_BITS; i++) { const j = c * CIF_BITS + i; cif[i] = fr.msc[Math.floor(j / 3072)][j % 3072]; } rx.pushCif(cif); } };
  const pad = new Float32Array(2 * 5000); ofdm.push(pad); ofdm.push(iqAll); ofdm.push(pad);
  // the null of the first frame is not seen (no signal before it): frames 2-10 decode; 15 CIFs of interleaver delay
  assert.ok(got.length >= 9, `AUs ${got.length}`);
  for (const a of got) assert.ok(sent.some(x => x.length === a.length && x.every((v, i) => v === a[i])));
  assert.equal(sfr.stats.auBad, 0);
});

test('the AudioSpecificConfig for HE-AAC 48 kHz stereo, HE-AAC v2 and AAC-LC 32 kHz mono', async () => {
  const { dabPlusAsc } = await import('../src/dsp/dab/aac.js');
  const he = dabPlusAsc({ dac48: true, sbr: true, stereo: true, ps: false, surround: 0 });
  assert.deepEqual(Array.from(he.asc), [0x2B, 0x11, 0x8A, 0x00]); assert.equal(he.codec, 'mp4a.40.5'); assert.equal(he.rate, 48000);
  const v2 = dabPlusAsc({ dac48: true, sbr: true, stereo: false, ps: true, surround: 0 });
  assert.equal(v2.codec, 'mp4a.40.29'); assert.equal(v2.channels, 2); assert.equal(v2.asc[0] >> 3, 29);
  const lc = dabPlusAsc({ dac48: false, sbr: false, stereo: false, ps: false, surround: 0 });
  assert.deepEqual(Array.from(lc.asc), [0x12, 0x8C]); assert.equal(lc.codec, 'mp4a.40.2');   // AOT 2, 32 kHz (5), mono, 960
});
