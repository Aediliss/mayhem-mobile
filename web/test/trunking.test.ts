// FORK: upstream's trunking decoders (dsp/fleet: edacs.ts, ltr.ts, mpt1327.ts, slc.ts), which replaced the fork's own in
// the upstream merge: synthetic round trips through their receivers (EDACS 2-FSK at 9600 bit/s either polarity, LTR's
// sub-audible 300 bit/s NRZ, MPT 1327 FFSK on the audio, the DMR Short LC over four CACHs) and the negative cases
// (noise, a broken check). Upstream's own tests are private; these stand in for the fork's tests of its own decoders.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EdacsRx, edacsFrame, edacsParse, edacsVote, type EdacsFrame } from '../src/dsp/fleet/edacs.js';
import { LtrRx, encodeLtr, readLtr, ltrTg, ltrTgText, type LtrWord } from '../src/dsp/fleet/ltr.js';
import { MptRx, encodeMpt, readMpt, mptParse, MPT_SYNC, type MptWord } from '../src/dsp/fleet/mpt1327.js';
import { SlcAssembler, encodeSlc, cachOf, parseSlc, type Slc } from '../src/dsp/fleet/slc.js';
import { afsk, fsk, gauss, rng } from './lib/iq.js';

test('EDACS: frames at 9600 bit/s through noise, either polarity, give both messages; a group grant reads back', () => {
  // a Standard group voice grant: a = 0, LID high 7 bits, LCN 7, group 0x123; the second message carries the LID's low bits
  const lid = 0x1abc, m1 = ((lid >> 7) << 18) | (7 << 12) | 0x123, m2 = (lid & 0x7f) << 17;
  for (const inv of [false, true]) {
    const bits: number[] = []; for (let r = 0; r < 4; r++) bits.push(...Array.from(edacsFrame(m1, m2), b => (inv ? 1 - b : b)));
    const iq = fsk(bits.map(b => !!b), 9600, 48_000, 2400), g = gauss(rng(3)), m = iq.length / 2, zi = new Float32Array(m), zq = new Float32Array(m);
    for (let i = 0; i < m; i++) { zi[i] = iq[2 * i] + 0.15 * g(); zq[i] = iq[2 * i + 1] + 0.15 * g(); }
    const rx = new EdacsRx(48_000, 9600), got: EdacsFrame[] = []; rx.onFrame = f => got.push(f);
    rx.push(zi, zq, m);
    assert.ok(got.length >= 3, `inv ${inv}: ${got.length} frames`);
    assert.ok(got.every(f => f.m1 === m1 && f.m2 === m2));
  }
  const ev = edacsParse({ m1, m2, baud: 9600 }, false).find(e => e.kind === 'grant');
  assert.ok(ev && ev.kind === 'grant'); assert.equal(ev.lcn, 7); assert.equal(ev.tg, 0x123); assert.equal(ev.src, lid); assert.equal(ev.group, true);
  // one copy of a message broken: the vote fixes it; all three copies broken in the same bit: the check catches it
  const f = edacsFrame(m1, m2); f[60] ^= 1; assert.equal(edacsVote(f, 48), m1);
  f[100] ^= 1; f[140] ^= 1; assert.equal(edacsVote(f, 48), -1);
});

test('EDACS: noise gives no frame', () => {
  const g = gauss(rng(8)), m = 96_000, zi = new Float32Array(m), zq = new Float32Array(m); for (let i = 0; i < m; i++) { zi[i] = g(); zq[i] = g(); }
  const rx = new EdacsRx(48_000, 9600); let n = 0; rx.onFrame = () => n++; rx.push(zi, zq, m);
  assert.equal(n, 0);
});

test('LTR: words at 300 bit/s under the voice give area, channel, home, group and free repeater; a broken check does not', () => {
  const w = { area: 0, ch: 5, home: 5, group: 4, free: 3 }, fs = 24_000, sps = fs / 300, g = gauss(rng(4));
  const bits: number[] = []; for (let r = 0; r < 6; r++) bits.push(...encodeLtr(w));
  const disc = new Float32Array(bits.length * sps + 2000);
  // NRZ deviation in radians a sample, with a voice-band tone and noise on top
  bits.forEach((b, i) => { for (let k = 0; k < sps; k++) disc[1000 + i * sps + k] = (b ? 0.05 : -0.05); });
  for (let i = 0; i < disc.length; i++) disc[i] += 0.08 * Math.sin(2 * Math.PI * 1000 * i / fs) + 0.02 * g();
  const rx = new LtrRx(fs), got: LtrWord[] = []; rx.onLtr = x => got.push(x); rx.push(disc, disc.length);
  assert.ok(got.length >= 4, String(got.length));
  assert.ok(got.every(x => x.area === 0 && x.ch === 5 && x.home === 5 && x.group === 4 && x.free === 3));
  assert.equal(ltrTgText(ltrTg(0, 5, 4)), '0-05-004');
  const bad = encodeLtr(w); bad[22] ^= 1; assert.equal(readLtr(bad), null);
});

test('MPT 1327: FFSK codewords after the sync give a GO TO CHANNEL grant; a broken codeword does not read', () => {
  // address codeword: 1, prefix 42, IDENT1 1234, 0 (GTC), data 0, channel 288, IDENT2 777
  const put = (v: number, n: number) => Array.from({ length: n }, (_, i) => Math.floor(v / 2 ** (n - 1 - i)) & 1);
  const infoBits = [1, ...put(42, 7), ...put(1234, 13), 0, 0, ...put(288, 10), ...put(777, 13), ...put(0, 2)];
  let info = 0; for (const b of infoBits) info = info * 2 + b;
  const cw = Array.from(encodeMpt(info)), bits: number[] = [];
  for (let r = 0; r < 3; r++) bits.push(...put(0xaaaa, 16), ...put(MPT_SYNC, 16), ...cw, ...cw, ...cw);
  const fs = 24_000, audio = afsk(bits.map(b => !!b), 1200, fs, 1200, 1800), g = gauss(rng(5));
  const disc = Float32Array.from(audio, v => 0.3 * v + 0.03 * g());
  const rx = new MptRx(fs), got: MptWord[] = []; rx.onWord = x => got.push(x); rx.push(disc, disc.length);
  assert.ok(got.length >= 4 && got.every(x => x.info === info), String(got.length));
  const ev = mptParse(got[0]);
  assert.equal(ev.kind, 'grant');
  if (ev.kind === 'grant') { assert.equal(ev.pfix, 42); assert.equal(ev.to, 1234); assert.equal(ev.ch, 288); assert.equal(ev.from, 777); assert.equal(ev.data, false); }
  const bad = encodeMpt(info); bad[10] ^= 1; assert.equal(readMpt(bad), -1);
});

test('DMR Short LC: four CACH fragments (LCSS 1, 3, 3, 2) put back together; one flipped bit corrected; a lost fragment gives nothing', () => {
  // system parameters (control): op 2, model SMALL (1), network 5 (7 bits), site 3 (5 bits, sent as 2), registration, counter 77
  const put = (v: number, n: number) => Array.from({ length: n }, (_, i) => (v >> (n - 1 - i)) & 1);
  const d = [...put(2, 4), ...put(1, 2), ...put(5, 7), ...put(2, 5), 1, ...put(77, 9)];
  const frags = encodeSlc(d), lcss = [1, 3, 3, 2];
  const run = (drop = -1, flip = -1) => { const a = new SlcAssembler(), out: Slc[] = []; a.onSlc = s => out.push(s); frags.forEach((p, j) => { if (j === drop) return; const c = cachOf(0, j & 1, lcss[j], p); if (j === flip) c[c.length - 1] ^= 1; a.push(c); }); return out; };
  const s = run(); assert.equal(s.length, 1);
  assert.equal(s[0].model, 'SMALL'); assert.equal(s[0].net, 5); assert.equal(s[0].site, 3);
  assert.deepEqual(parseSlc(Uint8Array.from(d)).text, s[0].text);
  assert.equal(run(-1, 2).length, 1);
  assert.equal(run(1).length, 0);
});
