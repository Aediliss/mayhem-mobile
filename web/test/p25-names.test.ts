// FORK: what a talking P25 radio adds to its voice: its name in the low speed data of the voice frames, and its position
// in Motorola's link control 06. Whole voice frames are built and read back as symbols (the HAM receiver) and as a
// 4FSK signal with noise (Dispatch); a damaged copy, a lost frame and another call give no name.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LsdName, lsdNameCheck, lsdOctet } from '../src/dsp/fleet/p25lsd.js';
import { p25GpsLc } from '../src/dsp/fleet/p25data.js';
import { P25Identity } from '../src/dsp/hamid/p25id.js';
import { P25Decoder } from '../src/dsp/ham/p25.js';
import { FleetProcessor } from '../src/dsp/fleet/fleet.js';
import { addNoise } from './lib/iq.js';
import { c4fm, groupLc, ldu, levelOf, lsdWord, tdu } from './lib/p25.js';

const NAC = 0x293;
/** The message a radio repeats: 02 08, the name in eight characters, two check octets. */
const message = (name: string) => { const c = Array.from(name.padEnd(8), x => x.charCodeAt(0)); return [2, 8, ...c, ...lsdNameCheck(c)]; };
/** [n] octets of [m] repeated, from octet [at]. */
const stream = (m: number[], n: number, at = 0) => Array.from({ length: n }, (_, i) => m[(i + at) % m.length]);
/** Voice frames, LDU1 and LDU2 in turn, whose low speed data is [o]. */
const over = (o: number[], lc: ArrayLike<number> = groupLc(1201, 7001)) => { const d: number[] = []; for (let i = 0; i + 1 < o.length; i += 2) d.push(...ldu(NAC, (i / 2) % 2 === 0, [o[i], o[i + 1]], lc)); return d; };
const push = (p: P25Identity, d: number[]) => { for (const x of d) p.pushSymbol(levelOf(x)); };

test('the check octets match the two examples RadioFoundry publishes', () => {
  assert.deepEqual(lsdNameCheck(Array.from('N0CALL  ', c => c.charCodeAt(0))), [0x63, 0xb7]);
  assert.deepEqual(lsdNameCheck(new Array(8).fill(0x20)), [0x81, 0xfa]);
});

test('a low speed data octet reads through two wrong bits, and not through three', () => {
  for (const d of [0x00, 0x01, 0x41, 0xff]) {
    const w = lsdWord(d);
    assert.equal(lsdOctet(w), d); assert.equal(lsdOctet(w ^ 0x8001), d);
    assert.notEqual(lsdOctet(w ^ 0x8111), d);
  }
  assert.equal(lsdWord(0x01), 0x0139);
});

test('a name is taken from one whole copy, wherever it starts', () => {
  for (const at of [0, 1, 7]) {
    const s = new LsdName(), got: string[] = [], o = stream(message('UNIT 12'), 26, at);
    for (let i = 0; i < o.length; i += 2) { const n = s.push(i % 4 ? 10 : 5, o[i], o[i + 1]); if (n) got.push(n); }
    assert.ok(got.length && got.every(n => n === 'UNIT 12'), `from octet ${at}: ${got}`);
  }
});

test('no name from a blank one, a damaged copy, an unprintable character or a lost frame', () => {
  const run = (o: number[], duids = (i: number) => i % 4 ? 10 : 5) => { const s = new LsdName(); let n = ''; for (let i = 0; i < o.length; i += 2) n ||= s.push(duids(i), o[i], o[i + 1]); return n; };
  assert.equal(run(message('UNIT 12')), 'UNIT 12');
  assert.equal(run(message('')), '');
  const bad = message('UNIT 12'); bad[4] ^= 1; assert.equal(run(bad), '');
  const ctl = [2, 8, 7, 65, 66, 67, 68, 69, 70, 71]; assert.equal(run([...ctl, ...lsdNameCheck(ctl.slice(2))]), '');
  assert.equal(run(message('UNIT 12'), i => i === 6 ? 5 : i % 4 ? 10 : 5), '', 'two LDU2 in a row: one between them was lost');
  const err = message('UNIT 12'); err[5] = -1; assert.equal(run(err), '');
});

test('the HAM receiver names the talker from whole voice frames, and the next call starts with no name', () => {
  const p = new P25Identity();
  push(p, over(stream(message('N0CALL'), 28, 5)));
  assert.equal(p.id.src, 7001); assert.equal(p.id.tg, 1201); assert.equal(p.id.alias, 'N0CALL');
  push(p, tdu(NAC)); push(p, over([0, 0, 0, 0], groupLc(1201, 7002)));
  assert.equal(p.id.src, 7002); assert.equal(p.id.alias, '');
});

test("Motorola's position link control 06 is read; other manufacturers' and an empty one are not", () => {
  const lc = [0x06, 0x90, 0, 0x38, 0xe3, 0x8e, 0xca, 0xaa, 0xab], g = p25GpsLc(lc, 7001)!;
  assert.ok(g?.position); assert.ok(Math.abs(g.position!.lat - 40) < 1e-4); assert.ok(Math.abs(g.position!.lon + 75) < 1e-4); assert.equal(g.unit, 7001);
  assert.equal(p25GpsLc([0x06, 0, ...lc.slice(2)], 1), null);
  assert.equal(p25GpsLc([0x86, ...lc.slice(1)], 1), null, 'protected');
  assert.equal(p25GpsLc([0x06, 0x90, 0, 0, 0, 0, 0, 0, 0], 1), null);
  const p = new P25Identity(); push(p, [...ldu(NAC, true, [0, 0], groupLc(1201, 7001)), ...ldu(NAC, false, [0, 0]), ...ldu(NAC, true, [0, 0], lc), ...ldu(NAC, false, [0, 0])]);
  assert.ok(Math.abs(p.id.position!.lat - 40) < 1e-4); assert.equal(p.id.dataUnit, 7001);
});

test("a manufacturer's link control is not read as service options or as a call between two radios", () => {
  const dec = new P25Decoder(); let t = 0;
  const run = (d: number[]) => { dec.sync(t); for (const x of d.slice(24)) dec.push(x, ++t); };
  run(ldu(NAC, true, [0, 0], groupLc(1201, 7001)));
  // the header of a talker alias (15) whose third octet looks like emergency and encrypted; a patch announced (03)
  run(ldu(NAC, true, [0, 0], [0x15, 0x90, 0xc0, 1, 2, 3, 4, 5, 6])); assert.equal(dec.status(t).encrypted, false); assert.equal(dec.status(t).emergency, false);
  run(ldu(NAC, true, [0, 0], [0x03, 0x90, 0x13, 0x89, 0, 101, 0, 102, 0]));
  assert.equal(dec.status(t).talkgroup, 1201); assert.equal(dec.status(t).source, 7001);
  run(ldu(NAC, true, [0, 0], groupLc(1201, 7001, 0xc0))); assert.equal(dec.status(t).encrypted, true); assert.equal(dec.status(t).emergency, true);
  const p = new P25Identity(); push(p, [...ldu(NAC, true, [0, 0], groupLc(1201, 7001)), ...ldu(NAC, false, [0, 0]), ...ldu(NAC, true, [0, 0], [0x03, 0x90, 0x13, 0x89, 0, 101, 0, 102, 0]), ...ldu(NAC, false, [0, 0])]);
  assert.equal(p.id.src, 7001); assert.equal(p.id.group, true); assert.equal(p.id.calls, 1);
});

/** A signal at [snr] dB through Dispatch, as a recorded channel at [hz]. */
function dispatch(d: number[], snr: number, hz: number): FleetProcessor {
  const fs = 48_000, iq = addNoise(c4fm(d, fs), snr, 11), n = iq.length / 2, zi = new Float32Array(n), zq = new Float32Array(n);
  for (let i = 0; i < n; i++) { zi[i] = iq[2 * i]; zq[i] = iq[2 * i + 1]; }
  const f = new FleetProcessor(null); let ms = 1_000_000; f.now = () => ms;
  for (let a = 0; a + 480 <= n; a += 480) { ms += 10; f.feedBaseband(hz, fs, zi.subarray(a, a + 480), zq.subarray(a, a + 480), 480); }
  return f;
}

test('Dispatch: voice that happens to look like a frame sync does not cost the voice frame it is in', () => {
  // each run is 3 s of chance voice bits holding the name twice; 24 symbols near the sync come by every few seconds
  const read = Array.from({ length: 8 }, () => dispatch(over(stream(message('ENGINE 5'), 32, 3)), 30, 853_000_000).snapshot().calls[0]?.alias);
  assert.deepEqual(read, new Array(8).fill('ENGINE 5'));
});

test('Dispatch reads name and position off a noisy signal, onto the call and the unit', () => {
  const HZ = 853_000_000, gps = [0x06, 0x90, 0, 0x38, 0xe3, 0x8e, 0xca, 0xaa, 0xab];
  const o = stream(message('ENGINE 5'), 32, 3), d: number[] = [];
  for (let i = 0; i < 16; i++) d.push(...ldu(NAC, i % 2 === 0, [o[2 * i], o[2 * i + 1]], i === 6 ? gps : groupLc(1201, 7001)));
  const f = dispatch(d, 15, HZ);
  const s = f.snapshot(), c = s.calls.find(x => x.tg === 1201)!;
  assert.ok(c, 'the call'); assert.equal(c.src, 7001); assert.equal(c.alias, 'ENGINE 5'); assert.equal(c.encrypted, false);
  const u = s.units.find(x => x.id === 7001)!;
  assert.ok(u, 'the unit'); assert.equal(u.alias, 'ENGINE 5'); assert.ok(Math.abs(u.lat! - 40) < 1e-3 && Math.abs(u.lon! + 75) < 1e-3);
});
