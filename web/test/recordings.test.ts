// FORK: signals recorded off the air by other people, and the faults they showed (docs/ROADMAP.md, "Real recordings").
// Fixtures: vhf-dsc-*.wav from github.com/blackwellj/vhf-dsc (MIT); satellite-recordings-ao73-9600.s8 from
// github.com/daniestevez/satellite-recordings (public domain; brought to 9600 Hz, 8 bits). The GSM bits are bursts of a
// German cell in gr-gsm's test data (github.com/ptrkrysik/test_data, vf_call6; its rate is 100 MS/s / 174).
// The NXDN symbols are the first 38 after the frame sync of one frame each of the Signal Identification Wiki's NXDN IQ recordings.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DscDecoder, type DscCall } from '../src/dsp/dsc.js';
import { FuncubeDecoder } from '../src/dsp/sat/funcube.js';
import { schDecode, schEncode, xcchDecode, xcchEncode } from '../src/dsp/gsm/coding.js';
import { parseSi } from '../src/dsp/gsm/si.js';
import { nxdnSacch, nxdnScrambler } from '../src/dsp/fleet/nxdn.js';
import { SameDecoder } from '../src/dsp/same.js';
import { Beacon406Decoder } from '../src/dsp/beacon406/beacon406.js';
import { frameBits } from '../src/dsp/beacon406/frame.js';
import { afsk, rng } from './lib/iq.js';

const fixture = (n: string) => readFileSync(new URL(`../test/fixtures/${n}`, import.meta.url));

test('DSC off the air: a test call\'s acknowledgement and a distress relay, as their page decodes them', () => {
  const hear = (name: string) => {
    const b = fixture(name), x = Float32Array.from({ length: (b.length - 44) >> 1 }, (_, i) => b.readInt16LE(44 + 2 * i) / 32768), out: DscCall[] = [];
    const d = new DscDecoder(m => { if (m.type === 'dsc') out.push(m.call as DscCall); });
    for (let i = 0; i < x.length; i += 1024) { const c = x.slice(i, i + 1024); d.onFm(c, c.length, b.readUInt32LE(24)); }
    return out;
  };
  const [a] = hear('vhf-dsc-individual_call_2.wav'); assert.deepEqual([a.from, a.to, a.categoryName, a.tc1, a.eccOk], ['002275100', '209479000', 'Safety', 118, true]);
  const [r] = hear('vhf-dsc-distress_relay.wav'); assert.deepEqual([r.from, r.tc1, r.utc, r.pos!.lat.toFixed(2), r.pos!.lon.toFixed(2)], ['002275300', 112, '01:31', '48.18', '-4.60']);
});

test('AO-73 off the air: its telemetry, though the carrier is near 600 Hz\'s false line and the frame starts at once', () => {
  // the sound card that recorded it ran 0.174 % slow: put right here, five samples out for each in
  const b = fixture('satellite-recordings-ao73-9600.s8'), n = b.length, k = 5 * 1.00174, x = new Float32Array(Math.floor(n * k));
  for (let i = 0; i < x.length; i++) {
    const t = i / k, i0 = Math.floor(t); let v = 0;
    for (let j = -7; j <= 8; j++) { const q = i0 + j; if (q < 0 || q >= n) continue; const z = t - q; v += b.readInt8(q) / 128 * (Math.abs(z) < 1e-9 ? 1 : Math.sin(Math.PI * z) / (Math.PI * z)) * (0.5 + 0.5 * Math.cos(Math.PI * z / 9)); }
    x[i] = v;
  }
  const d = new FuncubeDecoder(), got: string[] = []; d.onText = t => got.push(t);
  for (let i = 0; i < x.length; i += 2048) { const c = x.slice(i, i + 2048); d.push(c, c.length); }
  assert.equal(got.length, 1); assert.match(got[0], /^AO-73 \(FUNcube-1\) WO10 · seq 2543 · batt 8140 mV/);
});

test('GSM off the air: the cell\'s identity burst and its System Information 3', () => {
  const soft = (s: string) => Array.from(s, c => c === '1' ? 1 : -1);
  const SCH = '110100111100111001111110001100011110000101010111011100100011111101110110110011';
  const s = schDecode(soft(SCH))!; assert.deepEqual([s?.ncc, s?.bcc, s?.fn], [6, 0, 860_901]);
  assert.equal(schEncode(6, 0, 860_901).join(''), SCH);      // the encoder the other tests lean on sends what a real cell sends
  const BCCH = ['85d30235709c42ad99e42589ecf30', '85c5809080698ff9690ba2dca0394', '153c636f524b1072a0384a8a493dc', '214a5a501c7ef62260e64c705e0d8']
    .map(h => Array.from(h, c => parseInt(c, 16).toString(2).padStart(4, '0')).join('').slice(0, 114));
  const block = xcchDecode(BCCH.map(soft))!; assert.ok(block);
  const si = parseSi(block)!; assert.deepEqual([si.type, si.mcc, si.mnc, si.lac, si.cellId], ['SI3', '262', '02', 318, 11_225]);
  assert.deepEqual(xcchEncode(block).map(b => b.join('')), BCCH);
});

test('SAME: an alert for thirty-one counties is voted from its three copies and told once', () => {
  const counties = Array.from({ length: 31 }, (_, i) => `0201${String(2 * i + 1).padStart(2, '0')}`).join('-');
  const head = `ZCZC-WXR-TOR-${counties}+0045-3580123-KICT/NWS-`, rate = 24_000;
  const bits = (s: string) => [...Array<number>(16).fill(0xab), ...Array.from(s, c => c.charCodeAt(0))].flatMap(v => Array.from({ length: 8 }, (_, i) => (v >> i) & 1));
  const quiet = new Float32Array(rate), parts: Float32Array[] = [quiet];
  // each copy with a different letter spoilt: only all three together give the text back
  for (const at of [40, 120, 200]) parts.push(afsk(bits(head.slice(0, at) + '#' + head.slice(at + 1)), 520 + 5 / 6, rate, 2083.33, 1562.5), quiet);
  parts.push(quiet, quiet, quiet);
  const out: Record<string, unknown>[] = [], d = new SameDecoder(m => { if (m.type === 'same' && m.event === 'header') out.push(m); });
  for (const p of parts) for (let i = 0; i < p.length; i += 1000) { const c = p.slice(i, i + 1000); d.onFm(c, c.length, rate); }
  assert.equal(out.length, 1); assert.deepEqual([out[0].raw, out[0].repeats], [head, 3]);
});

test('406 MHz: a beacon whose carrier jumps in phase is read, either way up', () => {
  const HEX = 'FFFE2FCE3000000000000DBD0E4022417500', rate = 96_000, r = rng(5), n = rate;
  for (const [jumpAt, flip] of [[0.0887, 1], [0.31, 1], [0.0887, -1]]) {
    const bits = frameBits(HEX), iq = new Int8Array(2 * n), t0 = 0.3;
    for (let i = 0; i < n; i++) {
      const t = i / rate - t0; let a = 0, b = 0;
      if (t >= 0 && t < 0.16 + bits.length / 400) {
        const k = Math.floor((t - 0.16) * 400), first = (t - 0.16) * 400 - k < 0.5, th = t < 0.16 ? 0 : (bits[k] ? 1 : -1) * (first ? 1.1 : -1.1), ph = flip * (2 * Math.PI * 5_000 * t + th + (t > jumpAt ? 1.9 : 0));
        a = 60 * Math.cos(ph); b = 60 * Math.sin(ph);
      }
      iq[2 * i] = Math.round(a + 8 * (r() - 0.5)); iq[2 * i + 1] = Math.round(b + 8 * (r() - 0.5));
    }
    const out: Record<string, unknown>[] = [], d = new Beacon406Decoder(m => { if (m.type === 'beacon406') out.push(m); });
    for (let i = 0; i < iq.length; i += 16_384) d.onIq(iq.subarray(i, i + 16_384), rate);
    assert.equal(out.length, 1, `jump at ${jumpAt} s`);
    assert.equal((out[0].b as { id: string }).id, '9C6000000000001');
  }
});

test('NXDN off the air: the scrambler is the one radios use, so a frame\'s SACCH passes its check', () => {
  const S = nxdnScrambler(182);
  for (let n = 0; n + 9 < 182; n++) assert.equal(S[n + 9], S[n + 4] ^ S[n]);
  // symbol levels: 1 = +1, 3 = +3, 2 = -1, 4 = -3; the LICH (8 symbols), then the SACCH (30)
  for (const [frame, lich, ran] of [['43334334424432212132332322433244422114', '10101110', 1], ['43333444112141212411112211242311124223', '10100000', 0]] as const) {
    const v = Array.from(frame, (c, i) => ({ 1: 1, 2: -1, 3: 3, 4: -3 } as Record<string, number>)[c] * (S[i] ? -1 : 1));
    assert.equal(v.slice(0, 8).map(x => x < 0 ? 1 : 0).join(''), lich);
    const { sacch } = nxdnSacch(v.slice(8).flatMap(x => [x < 0 ? 1 : 0, Math.abs(x) > 2 ? 1 : 0])); assert.ok(sacch);
    assert.equal(parseInt(sacch.slice(2, 8).join(''), 2), ran);
  }
});
