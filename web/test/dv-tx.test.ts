/**
 * Digital voice transmit (dsp/dvtx/): each mode's transmission, made from the test voice, is received by this app's own
 * receivers for that mode. The call must be named, the voice heard, and the end heard as an end.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { DV_MODES, dvMode, DvTransmission } from '../src/dsp/dvtx/modulator.js';
import type { CallSetup, TxCipher } from '../src/dsp/dvtx/frames.js';
import { FleetProcessor } from '../src/dsp/fleet/fleet.js';
import { HamIdChannel } from '../src/dsp/hamid/channel.js';
import { DmrDecoder } from '../src/dsp/ham/dmr.js';
import { parseKey, type VoiceKey } from '../src/dsp/voicekey/keyring.js';
import type { CallRow } from '../src/dsp/fleet/calls.js';
import { addNoise } from './lib/iq.js';
import { bandsOf, dbOf, madeUpVoice, pitchOf, slice } from './lib/voice.js';

const SETUP: CallSetup = { src: 7001, dst: 1201, group: true, code: 1, call: 'N0CALL', to: '', rpt1: '', rpt2: '', text: '', cipher: null };
/** A transmission as complex baseband at 48 kHz, with noise [snr] dB under it. */
function send(id: string, o: Partial<CallSetup> = {}, snr = 30, voice = madeUpVoice()): Float32Array {
  const t = new DvTransmission(dvMode(id)!, { ...SETUP, code: dvMode(id)!.code?.def ?? 0, ...o }), hz: number[] = new Array(2400).fill(0), on: number[] = new Array(2400).fill(0), add = (s: { hz: Float32Array; on: Float32Array }) => { for (const v of s.hz) hz.push(v); for (const v of s.on) on.push(v); };
  add(t.start()); for (let i = 0; i < voice.length; i += 377) add(t.speak(voice.subarray(i, i + 377))); add(t.end()); for (let i = 0; i < 9600; i++) { hz.push(0); on.push(0); }
  const iq = new Float32Array(2 * hz.length); let ph = 0; hz.forEach((f, i) => { ph += 2 * Math.PI * f / 48_000; iq[2 * i] = on[i] * Math.cos(ph); iq[2 * i + 1] = on[i] * Math.sin(ph); });
  return addNoise(iq, snr, 3);
}
/** Dispatch on it: the audio, the call. */
function dispatch(iq: Float32Array, keys: VoiceKey[] = [], nx = false): { pcm: Float32Array; call: CallRow; calls: CallRow[] } {
  const f = new FleetProcessor(null), out: number[] = [], n = iq.length / 2; let ms = 1_000_000; f.now = () => ms;
  f.calls.setPrefs({ mute: [], hold: '', prio: [], voiceKeys: keys }); f.calls.onAudio = p => { for (const v of p) out.push(v); };
  for (let a = 0; a + 480 <= n; a += 480) {
    const zi = new Float32Array(480), zq = new Float32Array(480); for (let i = 0; i < 480; i++) { zi[i] = iq[2 * (a + i)]; zq[i] = iq[2 * (a + i) + 1]; }
    ms += 10; f.feedBaseband(446_000_000, 48_000, zi, zq, 480); if (nx && a === 0) f.nxdnNow(446_000_000);
  }
  f.flush(); const calls = f.snapshot().calls as unknown as CallRow[]; assert.ok(calls.length, 'a call'); return { pcm: Float32Array.from(out), call: calls[0], calls };
}
/** The HAM ID receivers on it. */
function hamId(iq: Float32Array): { pcm: Float32Array; ch: HamIdChannel } {
  const ch = new HamIdChannel(48_000), out: number[] = [], n = iq.length / 2, d = new Float32Array(n);
  ch.onPcm = p => { if (p.pcm) for (const v of p.pcm) out.push(v); }; ch.onM17Pcm = p => { for (const v of p) out.push(v / 32768); };
  for (let i = 1; i < n; i++) d[i] = Math.atan2(iq[2 * i + 1] * iq[2 * i - 2] - iq[2 * i] * iq[2 * i - 1], iq[2 * i] * iq[2 * i - 2] + iq[2 * i + 1] * iq[2 * i - 1]);
  for (let a = 0; a < n; a += 960) { const p = d.subarray(a, a + 960); ch.push(p, p.length); }
  return { pcm: Float32Array.from(out), ch };
}
/** The test voice is in there: its three vowels at their pitches, in order, at one level, with their formants. */
function heard(pcm: Float32Array, name: string, minS = 2): void {
  assert.ok(pcm.length > minS * 8000, `${name}: ${(pcm.length / 8000).toFixed(2)} s of audio`);
  const p: number[] = []; for (let i = 0; i + 1200 < pcm.length; i += 400) { const s = pcm.subarray(i, i + 1200); p.push(dbOf(s) > -45 ? pitchOf(s) : 0); }
  const near = (f: number) => p.filter(x => Math.abs(x - f) < 0.05 * f).length;
  assert.ok(near(205) + near(214) >= 5, `${name}: the 210 Hz vowel, ${p.map(x => x.toFixed(0))}`); assert.ok(near(125) + near(140) >= 5, `${name}: the gliding vowel, ${p.map(x => x.toFixed(0))}`);
  const at = p.findIndex(x => Math.abs(x - 210) < 8), b = bandsOf(pcm.subarray(400 * at + 800, 400 * at + 2800)), src = bandsOf(slice(madeUpVoice(), 1.8, 2.1)), top = Math.max(...src); let e = 0, n = 0, m = 0;
  src.forEach((w, i) => { if (w > top - 12) { m += w - b[i]; n++; } }); m /= n; src.forEach((w, i) => { if (w > top - 12) e += Math.abs(w - b[i] - m); }); assert.ok(e / n < 5, `${name}: formants off by ${(e / n).toFixed(1)} dB`);
}
const kIV = Uint8Array.of(0x12, 0x34, 0x56, 0x78, 0x9a, 0xbc, 0xde, 0xf1), un = (h: string) => Uint8Array.from(h.match(/../g)!, x => parseInt(x, 16)), HEX32 = '0123456789ABCDEF'.repeat(4);
const cipher = (alg: number, kid: number, hex: string): TxCipher => ({ alg, kid, key: un(hex), iv: kIV });
const ring = (kind: string, kid: string, hex: string) => { const k = parseKey(kind, kid, hex); assert.ok(!('error' in k)); return [k as VoiceKey]; };

for (const [id, nx] of [['p25', false], ['dmr', false], ['nxdn48', true], ['nxdn96', true]] as const)
  test(`${id}: Dispatch names the call and plays it`, () => {
    const r = dispatch(send(id, {}, 25), [], nx); assert.equal(r.calls.length, 1, `${r.calls.length} calls`);
    assert.equal(r.call.tg, 1201); assert.equal(r.call.src, 7001); assert.equal(r.call.encrypted, false); heard(r.pcm, id);
  });
test('a private call is one, on P25, DMR and NXDN', () => {
  for (const [id, nx] of [['p25', false], ['dmr', false], ['nxdn48', true]] as const) { const r = dispatch(send(id, { group: false }), [], nx); assert.equal(r.call.group, false, id); assert.equal(r.call.tg, 1201, id); assert.equal(r.call.src, 7001, id); }
});
test('P25: the talker\'s name goes in the low speed data, the terminator ends it', () => {
  const r = dispatch(send('p25', { text: 'ENGINE 5' })); assert.equal(r.call.alias, 'ENGINE 5');
});
for (const id of ['ysf-dn', 'ysf-vd1', 'ysf-vw'])
  test(`${id}: the Fusion receiver names the talker and plays it`, () => { const { pcm, ch } = hamId(send(id, { code: 12 }, 25)); assert.equal(ch.ysf.id.src, 'N0CALL'); assert.equal(ch.ysf.id.dest, '**********'); assert.equal(ch.ysf.id.dgid, 12); assert.equal(ch.ysf.id.active, false, 'ended'); heard(pcm, id); });
test('DMR simplex: the HAM receiver follows the one slot and plays it', () => {
  const d = new DmrDecoder(), out: number[] = [], iq = send('dmr', {}, 25), n = iq.length / 2, x = new Float32Array(960); d.onAudio = p => { for (let i = 0; i < p.length; i += 6) out.push(p[i]); };
  for (let a = 1; a + 960 <= n; a += 960) { for (let i = 0; i < 960; i++) { const k = 2 * (a + i); x[i] = Math.atan2(iq[k + 1] * iq[k - 2] - iq[k] * iq[k - 1], iq[k] * iq[k - 2] + iq[k + 1] * iq[k - 1]); } d.push(x, 960); }
  const s = d.status(); assert.equal(s.cc, 1); assert.ok(s.slots.some(t => t.src === 7001 && t.tg === 1201)); heard(Float32Array.from(out), 'dmr');
});
test('M17: the receiver names the talker, reads the text and plays it', () => { const { pcm, ch } = hamId(send('m17', { code: 3, text: 'HELLO' }, 25)); const s = ch.m17.id; assert.equal(s.src, 'N0CALL'); assert.equal(s.dst, '@ALL'); assert.equal(s.can, 3); assert.equal(s.ended, true); assert.equal(s.text.trim(), 'HELLO'); assert.equal(s.lsfFrom, 'lsf'); heard(pcm, 'm17'); });
test('D-STAR: the receiver names the talker, reads the message and plays it', () => { const { pcm, ch } = hamId(send('dstar', { text: 'HELLO FROM HERE' }, 25)); const s = ch.dstar.id; assert.equal(s.header?.my, 'N0CALL'); assert.equal(s.header?.ur, 'CQCQCQ'); assert.equal(s.message.trim(), 'HELLO FROM HERE'); assert.equal(s.active, false); heard(pcm, 'dstar'); });

test('encrypted calls open with the right key only, and sound as they do in the clear', () => {
  const cases: [string, TxCipher, VoiceKey[], VoiceKey[], boolean][] = [
    ['p25', cipher(0x84, 0x4d2, HEX32), ring('p25-aes', '4D2', HEX32), ring('p25-aes', '4D3', HEX32), false],
    ['p25', cipher(0x81, 2, '0123456789ABCDEF'), ring('p25-des', '2', '0123456789ABCDEF'), [], false],
    ['p25', cipher(0xaa, 3, '1234567890'), ring('p25-adp', '3', '1234567890'), [], false],
    ['dmr', cipher(0x25, 14, HEX32), ring('dmr-aes256', '14', HEX32), ring('dmr-aes256', '15', HEX32), false],
    ['dmr', cipher(0x24, 14, HEX32.slice(32)), ring('dmr-aes128', '14', HEX32.slice(32)), [], false],
    ['dmr', cipher(0x21, 14, '1234567890'), ring('dmr-ep', '14', '1234567890'), [], false],
    ['dmr', cipher(0x100, 0, '00B3'), ring('dmr-basic', '', '179'), [], false],
    ['nxdn48', cipher(3, 5, HEX32), ring('nxdn-aes', '5', HEX32), ring('nxdn-aes', '6', HEX32), true],
    ['nxdn96', cipher(3, 5, HEX32), ring('nxdn-aes', '5', HEX32), [], true],
    ['nxdn48', cipher(1, 0, '3039'), ring('nxdn-scr', '', '12345'), [], true],
  ];
  for (const [id, c, good, bad, nx] of cases) {
    const name = `${id} ${good[0].kind}`, iq = send(id, { cipher: c }), r = dispatch(iq, good, nx);
    heard(r.pcm, name, 1.5); assert.ok(r.call.opened, `${name}: says what opened it`);
    const s = dispatch(iq, bad, nx); assert.equal(s.pcm.length, 0, `${name}: silent without the key`); assert.equal(s.call.encrypted, true, name); assert.ok(s.call.why, `${name}: says why`);
  }
});
test('a mode is listed once and says what it needs', () => { assert.equal(new Set(DV_MODES.map(m => m.id)).size, 9); for (const m of DV_MODES) assert.ok(m.ids || m.vocoder); });
